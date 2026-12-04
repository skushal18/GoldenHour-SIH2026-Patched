/* ============================================================================
   Hospital branding: each hospital's logo, shown on its own ER desk after
   sign-in (and to administrators). GoldenHour stays the product identity on
   every sign-in screen; a hospital's logo appears only once the server has
   said which hospital this login belongs to.

   * Set by an administrator (PUT/DELETE /api/v1/admin/hospitals/:id/logo).
   * PNG, JPEG or WebP only (no SVG: it can carry script), at most 200 KB,
     and the bytes must really be that format. The console shrinks images to
     256 px before uploading.
   * Served at GET /api/v1/branding/:hospitalId/logo — a logo is public, like
     the hospital's name in the national directory.
   * Kept in memory, written through to MySQL table hospital_branding.
   ========================================================================== */
'use strict';

const MAX_BYTES = 200 * 1024;
const TYPES = {
  'image/png': b => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47,
  'image/jpeg': b => b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,
  'image/webp': b => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
};

const logos = new Map();   // hospital_id → { type, bytes, updated_at, updated_by }
let pool = null;

function parseDataUrl(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'Use a PNG, JPEG or WebP image.' };
  const bytes = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (!bytes.length) return { error: 'The image is empty.' };
  if (bytes.length > MAX_BYTES) return { error: 'The image is larger than 200 KB. Use a smaller one.' };
  if (!TYPES[m[1]](bytes)) return { error: 'The file is not a valid ' + m[1].slice(6).toUpperCase() + ' image.' };
  return { type: m[1], bytes };
}

async function set(hospitalId, dataUrl, by) {
  const id = Number(hospitalId);
  const p = parseDataUrl(dataUrl);
  if (p.error) return { ok: false, status: 400, reason: 'BAD_IMAGE', message: p.error };
  const rec = { type: p.type, bytes: p.bytes, updated_at: new Date().toISOString(), updated_by: by || null };
  if (pool) {
    await pool.query('INSERT INTO hospital_branding (hospital_id, logo_type, logo, updated_by, updated_at) VALUES (?,?,?,?,?) ' +
      'ON DUPLICATE KEY UPDATE logo_type=VALUES(logo_type), logo=VALUES(logo), updated_by=VALUES(updated_by), updated_at=VALUES(updated_at)',
      [id, rec.type, rec.bytes, rec.updated_by, new Date(rec.updated_at)]);
  }
  logos.set(id, rec);
  return { ok: true, logo_url: logoUrl(id), bytes: rec.bytes.length };
}

async function remove(hospitalId) {
  const id = Number(hospitalId);
  if (pool) await pool.query('DELETE FROM hospital_branding WHERE hospital_id=?', [id]);
  logos.delete(id);
  return { ok: true };
}

function get(hospitalId) { return logos.get(Number(hospitalId)) || null; }

/* A versioned address, so a new logo replaces a cached old one at once. */
function logoUrl(hospitalId) {
  const rec = get(hospitalId);
  return rec ? '/api/v1/branding/' + Number(hospitalId) + '/logo?v=' + Date.parse(rec.updated_at) : null;
}

async function attachPersistence(mysqlPool) {
  pool = mysqlPool;
  try {
    const [rows] = await pool.query('SELECT hospital_id, logo_type, logo, updated_by, updated_at FROM hospital_branding');
    for (const r of rows) {
      logos.set(Number(r.hospital_id), { type: r.logo_type, bytes: Buffer.from(r.logo),
        updated_by: r.updated_by, updated_at: (r.updated_at instanceof Date ? r.updated_at : new Date(r.updated_at)).toISOString() });
    }
    return rows.length;
  } catch (err) { console.warn('⚠️  could not load hospital logos:', err.message); return 0; }
}

function reset() { logos.clear(); pool = null; }

module.exports = { set, remove, get, logoUrl, attachPersistence, reset, parseDataUrl, MAX_BYTES };
