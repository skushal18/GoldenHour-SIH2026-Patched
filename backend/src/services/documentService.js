'use strict';
/* ============================================================================
   Documents kept with a case — today, the signed handover PDF.

   The PDF is generated once, when the second signature arrives, and stored
   as it was signed (with its SHA-256), so a later change to the case cannot
   change what both sides signed. MySQL table case_documents; memory mode
   keeps them for the run.
   ========================================================================== */
const crypto = require('crypto');

let pool = null;
const docs = new Map();   // `${case_code}|${kind}` → { case_code, kind, content: Buffer, sha256, created_at }

async function attachPersistence(mysqlPool) { pool = mysqlPool; }

async function put(caseCode, kind, content) {
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const doc = { case_code: caseCode, kind, content, sha256, created_at: new Date().toISOString(), bytes: content.length };
  if (pool) {
    await pool.query(`INSERT INTO case_documents (case_code, kind, content, sha256, created_at) VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE content = VALUES(content), sha256 = VALUES(sha256), created_at = VALUES(created_at)`,
      [caseCode, kind, content, sha256, new Date(doc.created_at)]);
  } else docs.set(caseCode + '|' + kind, doc);
  return { sha256, created_at: doc.created_at, bytes: doc.bytes };
}

async function get(caseCode, kind) {
  if (pool) {
    const [rows] = await pool.query('SELECT case_code, kind, content, sha256, created_at FROM case_documents WHERE case_code = ? AND kind = ?', [caseCode, kind]);
    if (!rows.length) return null;
    const r = rows[0];
    return { case_code: r.case_code, kind: r.kind, content: r.content, sha256: r.sha256, created_at: new Date(r.created_at).toISOString() };
  }
  return docs.get(caseCode + '|' + kind) || null;
}

function reset() { docs.clear(); pool = null; }

module.exports = { attachPersistence, put, get, reset };
