/* ============================================================================
   v9.8 field tools — pure functions, no DOM, unit-tested in tests/test.js:

   * FAST-ED (stroke), the heart check and the major-trauma check: what the
     crew sees while answering. The server scores again and decides; these
     only show the crew what will happen.
   * Spoken vitals: "BP 120 over 80, pulse 96, sats 94, sugar 180" → fields.
   * The ATMIST handover read-out.
   * The live-beds ticker line, the family text message, "today".
   ========================================================================== */

export const FAST_ED_MAX = 9;

/** face: bool; armGrade/speechGrade: 1|2 (used only when arm/speech is yes); eye, neglect: 0–2 */
export function fastEdScore(a) {
  const x = a || {};
  const g = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));
  return (x.face ? 1 : 0) + (x.arm ? g(x.armGrade || 1, 2) : 0) + (x.speech ? g(x.speechGrade || 1, 2) : 0) + g(x.eye, 2) + g(x.neglect, 2);
}
export function strokeVerdict(score, onsetHours) {
  const onset = onsetHours === '' || onsetHours == null ? null : Number(onsetHours);
  if (score >= 4) return { level: 'critical', text: 'FAST-ED ' + score + ' / 9 — large-vessel stroke likely. Only hospitals that can remove a clot are alerted (if any are in range).' };
  if (onset != null && Number.isFinite(onset) && onset <= 4.5) return { level: 'caution', text: 'FAST-ED ' + score + ' / 9 — within 4.5 h of onset: stroke-ready hospitals (clot-busting drugs) are alerted.' };
  return { level: 'muted', text: 'FAST-ED ' + score + ' / 9' + (onset != null && onset > 4.5 ? ' — over 4.5 h since onset.' : '.') };
}
export function cardiacVerdict(stemi, rosc) {
  if (stemi === 'yes') return { level: 'critical', text: 'STEMI — only hospitals with a 24×7 cath lab are alerted (if any are in range).' };
  if (rosc) return { level: 'critical', text: 'Pulse back after arrest — cath-lab hospitals are alerted (if any are in range).' };
  return { level: 'muted', text: stemi === 'no' ? 'No STEMI on the ECG — every hospital in range is alerted.' : 'Do a 12-lead ECG if you can: a STEMI changes where you go.' };
}
export function traumaVerdict(criteria, burnsPercent) {
  const n = (criteria || []).length;
  const burns = burnsPercent === '' || burnsPercent == null ? null : Number(burnsPercent);
  const bits = [];
  if (n) bits.push('Major trauma (' + n + ') — trauma centres');
  if (burns != null && burns > 20) bits.push('burns over 20 % — burns unit');
  return bits.length ? { level: 'critical', text: bits.join(' + ') + ' are alerted (if any are in range).' } : { level: 'muted', text: 'No major-trauma sign ticked — every hospital in range is alerted.' };
}

/** The screen the server wants, or null. */
export function buildScreen(category, f) {
  const x = f || {};
  if (category === 'STROKE') {
    return { kind: 'stroke', facial_palsy: x.face ? 1 : 0, arm_weakness: x.arm ? (Number(x.armGrade) || 1) : 0,
      speech: x.speech ? (Number(x.speechGrade) || 1) : 0, eye_deviation: Number(x.eye) || 0, denial_neglect: Number(x.neglect) || 0,
      onset_hours: x.onsetHours === '' || x.onsetHours == null ? null : Number(x.onsetHours) };
  }
  if (category === 'CARDIAC') {
    return { kind: 'cardiac', stemi_on_ecg: x.stemi === 'yes' ? true : (x.stemi === 'no' ? false : null), rosc: !!x.rosc, chest_pain: !!x.chestPain };
  }
  if (category === 'TRAUMA') {
    const burns = x.burns === '' || x.burns == null ? null : Number(x.burns);
    return { kind: 'trauma', criteria: (x.criteria || []).slice(), burns_percent: Number.isFinite(burns) ? burns : null };
  }
  return null;
}

/* ── Spoken vitals ──────────────────────────────────────────────────────── */
const WORDS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export function parseSpokenVitals(text) {
  const t = String(text || '').toLowerCase()
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, w => String(WORDS[w]))
    .replace(/,/g, ' ');
  const out = {};
  const grab = (re, key, min, max) => { const m = re.exec(t); if (m) { const n = Number(m[1]); if (Number.isFinite(n) && n >= min && n <= max) out[key] = n; } };
  const bp = /(?:bp|b\.p\.|blood pressure|pressure)\D{0,12}(\d{2,3})\s*(?:\/|over|by|upon)\s*(\d{2,3})/.exec(t);
  if (bp) { out.systolic_bp = Number(bp[1]); out.diastolic_bp = Number(bp[2]); }
  else grab(/(?:bp|blood pressure|systolic)\D{0,12}(\d{2,3})/, 'systolic_bp', 40, 300);
  grab(/(?:pulse|heart rate|hr|heart)\D{0,10}(\d{2,3})/, 'heart_rate', 20, 300);
  grab(/(?:resp(?:iratory)?(?: rate)?|rr|breathing)\D{0,10}(\d{1,2})/, 'resp_rate', 4, 80);
  grab(/(?:sats?|saturation|spo2|sp o2|oxygen|o2)\D{0,10}(\d{2,3})/, 'spo2', 50, 100);
  grab(/(?:sugar|glucose|grbs|cbg|rbs)\D{0,10}(\d{2,3})/, 'glucose', 10, 900);
  return out;
}

/* ── ATMIST ─────────────────────────────────────────────────────────────── */
export const TREATMENT_LABELS = {
  oxygen: 'Oxygen', iv_access: 'IV access', iv_fluids: 'IV fluids', cpr: 'CPR', defib: 'Defibrillation', airway: 'Airway adjunct',
  c_collar: 'C-collar', splint: 'Splint', tourniquet: 'Tourniquet', dressing: 'Pressure dressing', aspirin: 'Aspirin', nitrate: 'GTN',
  glucose: 'Glucose given', nebuliser: 'Nebuliser', pain_relief: 'Pain relief', adrenaline: 'Adrenaline',
};
export function agoText(min) {
  const m = Number(min);
  if (!Number.isFinite(m)) return null;
  if (m <= 5) return 'Just now';
  if (m < 60) return m + ' min ago';
  return (m % 60 ? (m / 60).toFixed(1) : m / 60) + ' h ago';
}
/** [[letter, title, text]] for the read-out at the door. */
export function atmistRows(p, caseLabel, ageText) {
  const x = p || {}; const h = x.handover || {}; const v = x.vitals || {};
  const vit = [];
  if (v.systolic_bp != null) vit.push('BP ' + v.systolic_bp + (v.diastolic_bp != null ? '/' + v.diastolic_bp : ''));
  if (v.heart_rate != null) vit.push('HR ' + v.heart_rate);
  if (v.resp_rate != null) vit.push('RR ' + v.resp_rate);
  if (v.spo2 != null) vit.push('SpO₂ ' + v.spo2 + '%');
  if (v.glucose != null) vit.push('Glucose ' + v.glucose);
  if (x.consciousness) vit.push(x.consciousness);
  return [
    ['A', 'Age', [ageText, ({ M: 'male', F: 'female', O: 'other' })[x.gender] || null].filter(Boolean).join(', ') || 'Not known'],
    ['T', 'Time', agoText(h.minutes_ago) || 'Not recorded'],
    ['M', 'Mechanism', h.mechanism || caseLabel || 'Not recorded'],
    ['I', 'Injuries / illness', h.injuries || 'Not recorded'],
    ['S', 'Signs', vit.join(' · ') || 'Not measured'],
    ['T', 'Treatment', (h.treatment || []).map(t => TREATMENT_LABELS[t] || t).join(', ') || 'None'],
  ];
}

/* ── Live beds ticker ───────────────────────────────────────────────────── */
export function tickerItem(h) {
  if (!h) return '';
  if (h.diversion) return h.name + ' · ' + h.distance_km + ' km · ON DIVERSION';
  if (h.stale || h.resus_beds == null) return h.name + ' · ' + h.distance_km + ' km · beds not reported';
  return h.name + ' · ' + h.distance_km + ' km · ' + h.resus_beds + ' bed' + (h.resus_beds === 1 ? '' : 's') + ' · ' + h.ventilators + ' ventilator' + (h.ventilators === 1 ? '' : 's');
}
export function tickerTone(h) { return h.diversion ? 'bad' : (h.stale || h.resus_beds == null ? 'unknown' : (h.resus_beds > 0 ? 'good' : 'full')); }

/* ── Family text ────────────────────────────────────────────────────────── */
export function familySms(hospital, caseCode) {
  const h = hospital || {};
  const where = h.lat != null && h.lng != null ? ' Map: https://maps.google.com/?q=' + h.lat + ',' + h.lng : '';
  return 'GoldenHour ambulance: your family member is being taken to ' + (h.name || 'hospital') + '.' + (h.phone ? ' ER phone: ' + h.phone + '.' : '') + where + (caseCode ? ' Ref ' + caseCode : '');
}
export function smsHref(phone, body) {
  const p = String(phone || '').replace(/[^\d+]/g, '');
  return p ? 'sms:' + p + '?body=' + encodeURIComponent(body) : null;
}

/* ── Today ──────────────────────────────────────────────────────────────── */
export function sameLocalDay(a, b) {
  const x = new Date(a), y = new Date(b || Date.now());
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}
