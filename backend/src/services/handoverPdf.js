'use strict';
/* ============================================================================
   The signed handover, as a PDF.

   One A4 page (two if the case is long): who, when, the patient as handed
   over (vitals, field screen, ATMIST), what the ER had ready, and both
   signatures. Built from the case as it stood when the second person signed.
   Helvetica only: no font files, nothing to download.
   ========================================================================== */
const PDFDocument = require('pdfkit');

const NAVY = '#0b1530', MUTED = '#5b6680', LINE = '#d9dfeb', RED = '#c0262f', AMBER = '#b45309', GREEN = '#0b7a55';
const PRIO = { RED, AMBER, GREEN };

function fmt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  /* India time, written out, so the page reads the same anywhere it is opened. */
  const ist = new Date(d.getTime() + 330 * 60000);
  const p = n => String(n).padStart(2, '0');
  return p(ist.getUTCDate()) + '/' + p(ist.getUTCMonth() + 1) + '/' + ist.getUTCFullYear() + ' ' + p(ist.getUTCHours()) + ':' + p(ist.getUTCMinutes()) + ' IST';
}
function minutesBetween(a, b) { return a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null; }
/* Latin-1 only (Helvetica): anything else becomes '?'. Names typed in another script stay readable via the signature image. */
function t(v) { return String(v == null || v === '' ? '—' : v).replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\xff]/g, '?'); }
function pngBuffer(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  return m ? Buffer.from(m[1], 'base64') : null;
}

/**
 * @param {object} c   toDashboardCard(record, accepted hospital)
 * @param {object} ex  caseExtrasService.view(record)
 * @param {object} sigs record.handover_signatures { crew:{name,role,at,signature}, er:{...} }
 * @param {object} meta { hospital_name, ambulance_label, generated_at }
 * @returns {Promise<Buffer>}
 */
function build(c, ex, sigs, meta) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42, info: { Title: 'GoldenHour handover ' + c.case_code, Author: 'GoldenHour', Subject: 'Ambulance-to-ER handover' } });
    const out = [];
    doc.on('data', b => out.push(b)); doc.on('end', () => resolve(Buffer.concat(out))); doc.on('error', reject);
    const W = doc.page.width - 84;

    /* Header */
    doc.rect(0, 0, doc.page.width, 74).fill(NAVY);
    doc.fill('#ffffff').font('Helvetica-Bold').fontSize(18).text('GoldenHour', 42, 22);
    doc.font('Helvetica').fontSize(10).fill('#c9d4f0').text('Ambulance-to-ER handover', 42, 46);
    doc.font('Helvetica-Bold').fontSize(14).fill('#ffffff').text(t(c.case_code), 42, 24, { width: W, align: 'right' });
    doc.font('Helvetica').fontSize(9).fill('#c9d4f0').text('Signed handover · ' + fmt(meta.generated_at), 42, 46, { width: W, align: 'right' });
    doc.moveDown(0); doc.y = 92;

    const section = title => {
      if (doc.y > doc.page.height - 120) doc.addPage();
      doc.y += 8;
      doc.font('Helvetica-Bold').fontSize(8.5).fill(MUTED).text(title.toUpperCase(), 42, doc.y, { characterSpacing: 1, width: W });
      const y = doc.y + 2; doc.moveTo(42, y).lineTo(42 + W, y).lineWidth(0.7).strokeColor(LINE).stroke(); doc.y = y + 5;
    };
    /* Label/value pairs in three columns; each row as tall as its longest value. */
    const rows = (pairs, cols) => {
      const n = cols || 3, colW = W / n;
      for (let i = 0; i < pairs.length; i += n) {
        const y = doc.y, cells = pairs.slice(i, i + n);
        doc.font('Helvetica-Bold').fontSize(10);
        const h = Math.max.apply(null, cells.map(p => doc.heightOfString(t(p[1]), { width: colW - 10 })));
        cells.forEach((p, k) => {
          doc.font('Helvetica').fontSize(8).fill(MUTED).text(t(p[0]), 42 + k * colW, y, { width: colW - 10 });
          doc.font('Helvetica-Bold').fontSize(10).fill(NAVY).text(t(p[1]), 42 + k * colW, y + 10, { width: colW - 10 });
        });
        doc.y = y + 10 + h + 7;
      }
    };
    const line = (text, color) => { doc.font('Helvetica-Bold').fontSize(9.5).fill(color || NAVY).text(text, 42, doc.y, { width: W }); doc.y += 3; };
    const human = k => String(k).replace(/_/g, ' ');

    /* Case */
    const prio = c.priority || '—', now = (c.extras_priority_now || c.priority_now || prio);
    doc.font('Helvetica-Bold').fontSize(15).fill(NAVY).text(t(c.chief_complaint || 'Emergency'), 42, doc.y);
    doc.font('Helvetica-Bold').fontSize(10).fill(PRIO[prio] || NAVY).text('Priority at alert: ' + prio + (now !== prio ? '   ·   at handover: ' + now : ''));
    section('Who and when');
    rows([
      ['Receiving hospital', meta.hospital_name], ['Ambulance', meta.ambulance_label || c.ambulance_id],
      ['Alert sent', fmt(c.created_at)], ['Accepted', fmt(c.accepted_at)],
      ['Arrived', fmt(c.arrived_at)], ['Handed over', fmt(ex.handover_at)],
      ['Alert to arrival', minutesBetween(c.created_at, c.arrived_at) == null ? '—' : minutesBetween(c.created_at, c.arrived_at) + ' min'],
      ['Offload (arrival to handover)', ex.offload_minutes == null ? '—' : ex.offload_minutes + ' min'],
    ]);

    /* Patient */
    const p = c.patient || {}, v = p.vitals || {};
    section('Patient as handed over');
    const sex = { M: 'Male', F: 'Female', O: 'Other', U: 'Unknown' }[p.gender] || p.gender;
    rows([
      ['Age', p.age == null ? 'Unknown' : p.age], ['Sex', sex || 'Unknown'],
      ['Consciousness', p.consciousness], ['Blood pressure', v.systolic_bp ? v.systolic_bp + '/' + (v.diastolic_bp || '?') + ' mmHg' : '—'],
      ['Heart rate', v.heart_rate ? v.heart_rate + ' /min' : '—'], ['SpO2', v.spo2 ? v.spo2 + ' %' : '—'],
      ['Respiratory rate', v.respiratory_rate ? v.respiratory_rate + ' /min' : '—'], ['Blood glucose', v.blood_glucose ? v.blood_glucose + ' mg/dL' : '—'],
    ]);
    const flags = Object.keys(c.critical_flags || {}).filter(k => c.critical_flags[k]);
    if (flags.length) line('Critical signs: ' + t(flags.map(human).join(', ')), RED);
    if (c.screen && c.screen.label) line('Field screen: ' + t(c.screen.label));

    /* ATMIST */
    const h = c.handover || null;
    if (h) {
      section('ATMIST');
      const tl = (meta.labels && meta.labels.treatment) || {};
      const tr = Array.isArray(h.treatment) ? h.treatment.map(x => tl[x] || human(x)).join(', ') : h.treatment;
      rows([
        ['Age', p.age == null ? 'Unknown' : p.age], ['Time of incident', h.minutes_ago == null ? '—' : h.minutes_ago + ' min before the alert'],
        ['Mechanism', h.mechanism], ['Injuries / illness', h.injuries],
        ['Signs', [v.systolic_bp ? 'BP ' + v.systolic_bp + '/' + (v.diastolic_bp || '?') : null, v.heart_rate ? 'HR ' + v.heart_rate : null, v.spo2 ? 'SpO2 ' + v.spo2 + '%' : null].filter(Boolean).join(' · ') || '—'],
        ['Treatment given', tr],
      ]);
    }
    if (c.notes) { doc.font('Helvetica').fontSize(9.5).fill(NAVY).text('Crew note: ' + t(c.notes), 42, doc.y, { width: W }); doc.y += 3; }

    /* ER readiness */
    section('At the ER');
    const teams = (ex.teams || []).map(x => x.label || x.team).join(', ');
    const L = meta.labels || {};
    const named = (obj, labels) => Object.keys(obj || {}).filter(k => obj[k]).map(k => (labels || {})[k] || human(k)).join(', ');
    rows([['Bay', ex.bay || '—'], ['Teams called', teams || '—'], ['Made ready', named(ex.prep, L.prep) || '—']]);
    rows([['Crew checklist on the way', named(ex.crew_checklist, L.crew) || '—']], 1);

    /* Signatures */
    if (doc.y > doc.page.height - 215) doc.addPage();
    section('Signatures');
    const y0 = doc.y, colW = W / 2;
    [['Handed over by (ambulance crew)', sigs && sigs.crew], ['Received by (ER)', sigs && sigs.er]].forEach((pair, k) => {
      const x = 42 + k * colW, s = pair[1] || {};
      doc.font('Helvetica').fontSize(8.5).fill(MUTED).text(pair[0], x, y0, { width: colW - 12 });
      doc.roundedRect(x, y0 + 14, colW - 12, 78, 6).lineWidth(0.7).strokeColor(LINE).stroke();
      const img = pngBuffer(s.signature);
      if (img) { try { doc.image(img, x + 6, y0 + 18, { fit: [colW - 24, 70], align: 'center', valign: 'center' }); } catch (_) { /* unreadable image: the name still stands */ } }
      doc.font('Helvetica-Bold').fontSize(10.5).fill(NAVY).text(t(s.name), x, y0 + 98, { width: colW - 12 });
      doc.font('Helvetica').fontSize(8.5).fill(MUTED).text(t((s.role ? s.role + ' · ' : '') + fmt(s.at)), x, y0 + 112, { width: colW - 12 });
    });
    doc.y = y0 + 132;

    doc.font('Helvetica').fontSize(7.5).fill(MUTED).text('Generated by GoldenHour when the second signature was given. Decision support, not a certified medical device: priority is computed from the vitals, never a diagnosis.', 42, doc.page.height - 60, { width: W, align: 'center' });
    doc.end();
  });
}

module.exports = { build, pngBuffer };
