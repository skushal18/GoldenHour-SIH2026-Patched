/* ============================================================================
   Field screens: which kind of hospital this patient needs.

   The crew answers a few bedside questions; the server scores them (it never
   trusts a score sent by a phone) and says which capability the receiving
   hospital must have:

   * Stroke — FAST-ED (Lima et al., Stroke 2016): facial palsy 0–1, arm
     weakness 0–2, speech changes 0–2, eye deviation 0–2, denial/neglect 0–2.
     Score ≥ 4 → likely large-vessel occlusion → a thrombectomy centre.
     Any stroke within 4.5 h of onset → a stroke-ready (thrombolysis) hospital.
   * Cardiac — STEMI on the 12-lead, or ROSC after cardiac arrest → a 24×7
     cath lab.
   * Trauma — the physiological and anatomical criteria of the field triage
     guidelines (ACS/CDC 2021): any one → a trauma centre; burns over 20 %
     → a burns unit; head injury with GCS ≤ 13 → neurosurgery preferred.
   * Children (under 14) prefer a paediatric emergency, a delivery or an
     obstetric emergency an obstetric one.

   A screen narrows the offer only when such hospitals are in range;
   otherwise every hospital in range gets the case, marked so the desk knows.
   ========================================================================== */
'use strict';

const FAST_ED = {
  facial_palsy: [0, 1], arm_weakness: [0, 2], speech: [0, 2], eye_deviation: [0, 2], denial_neglect: [0, 2],
};
const TRAUMA_CRITERIA = {
  gcs_13_or_less: 'GCS 13 or less', sbp_under_90: 'Systolic BP under 90', rr_abnormal: 'Resp. rate under 10 or over 29',
  penetrating: 'Penetrating injury to head, neck, chest or abdomen', chest_wall: 'Chest wall unstable or deformed (flail chest)',
  long_bones: 'Two or more long-bone fractures', amputation: 'Crushed, degloved or amputated limb',
  pelvis: 'Pelvic fracture', skull: 'Open or depressed skull fracture', paralysis: 'Paralysis',
  ejection: 'Ejected from vehicle / high-energy crash', fall_high: 'Fall over 3 m (one storey)',
};
const CARDIAC = { stemi_on_ecg: 'STEMI on the 12-lead ECG', rosc: 'Return of circulation after cardiac arrest', chest_pain: 'Ongoing chest pain' };

function num(v) { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** Validates a screen sent by the app. Returns an error string, or null. */
function validate(screen) {
  if (screen === undefined || screen === null) return null;
  if (typeof screen !== 'object' || Array.isArray(screen)) return 'screen must be an object';
  const kind = screen.kind;
  if (['stroke', 'cardiac', 'trauma'].indexOf(kind) === -1) return 'screen.kind must be stroke, cardiac or trauma';
  if (kind === 'stroke') {
    for (const k of Object.keys(FAST_ED)) if (k in screen && screen[k] !== null) {
      const n = num(screen[k]); if (n === null || n < FAST_ED[k][0] || n > FAST_ED[k][1] || Math.round(n) !== n) return 'screen.' + k + ' must be ' + FAST_ED[k][0] + '–' + FAST_ED[k][1];
    }
    if ('onset_hours' in screen && screen.onset_hours !== null) { const h = num(screen.onset_hours); if (h === null || h < 0 || h > 168) return 'screen.onset_hours must be 0–168'; }
  }
  if (kind === 'trauma') {
    const c = screen.criteria; if (c !== undefined && !Array.isArray(c)) return 'screen.criteria must be a list';
    for (const k of c || []) if (!TRAUMA_CRITERIA[k]) return 'unknown trauma criterion: ' + k;
    if ('burns_percent' in screen && screen.burns_percent !== null) { const b = num(screen.burns_percent); if (b === null || b < 0 || b > 100) return 'screen.burns_percent must be 0–100'; }
  }
  if (kind === 'cardiac') {
    for (const k of Object.keys(CARDIAC)) if (k in screen && screen[k] !== null && typeof screen[k] !== 'boolean') return 'screen.' + k + ' must be true or false';
  }
  const known = new Set(['kind', 'onset_hours', 'criteria', 'burns_percent'].concat(Object.keys(FAST_ED), Object.keys(CARDIAC)));
  for (const k of Object.keys(screen)) if (!known.has(k)) return 'screen.' + k + ' is not a known field';
  return null;
}

/**
 * Scores a case. Returns { kind, score?, findings:[], result, label, required:[caps], preferred:[caps] }
 * or null when there is nothing to say.
 */
function evaluate(screen, ctx) {
  const c = ctx || {};
  const age = num(c.age);
  const preferred = [];
  if (age !== null && age < 14) preferred.push('paediatric');
  if (c.category === 'OBSTETRIC') preferred.push('obstetric');
  if (!screen || typeof screen !== 'object') return preferred.length ? { kind: null, findings: [], result: null, label: null, required: [], preferred } : null;

  if (screen.kind === 'stroke') {
    let score = 0; const parts = [];
    for (const k of Object.keys(FAST_ED)) { const n = num(screen[k]); if (n !== null) { score += clamp(n, FAST_ED[k][0], FAST_ED[k][1]); parts.push(k); } }
    const onset = num(screen.onset_hours);
    const lvo = score >= 4;
    const inWindow = onset !== null && onset <= 4.5;
    const required = lvo ? ['thrombectomy'] : (inWindow ? ['stroke_thrombolysis'] : []);
    return {
      kind: 'stroke', score, max: 9, onset_hours: onset, findings: parts,
      result: lvo ? 'lvo' : (score > 0 ? 'stroke' : null),
      label: lvo ? 'FAST-ED ' + score + '/9 — large-vessel stroke likely: thrombectomy centre'
        : 'FAST-ED ' + score + '/9' + (inWindow ? ' — within 4.5 h: stroke-ready hospital' : ''),
      required, preferred: preferred.concat(lvo ? ['stroke_thrombolysis'] : []),
    };
  }
  if (screen.kind === 'cardiac') {
    const stemi = screen.stemi_on_ecg === true, rosc = screen.rosc === true;
    const findings = Object.keys(CARDIAC).filter(k => screen[k] === true);
    return {
      kind: 'cardiac', findings, result: stemi ? 'stemi' : (rosc ? 'rosc' : null),
      label: stemi ? 'STEMI on ECG — cath lab' : (rosc ? 'ROSC after arrest — cath lab' : (findings.length ? 'Cardiac — no STEMI reported' : null)),
      required: stemi || rosc ? ['cath_lab'] : [], preferred,
    };
  }
  if (screen.kind === 'trauma') {
    const crit = (screen.criteria || []).filter(k => TRAUMA_CRITERIA[k]);
    const burns = num(screen.burns_percent);
    const major = crit.length > 0;
    const required = [];
    if (major) required.push('trauma_centre');
    if (burns !== null && burns > 20) required.push('burns');
    const pref = preferred.slice();
    if (crit.indexOf('gcs_13_or_less') !== -1 || crit.indexOf('skull') !== -1) pref.push('neurosurgery');
    return {
      kind: 'trauma', findings: crit, burns_percent: burns, result: major ? 'major_trauma' : (required.length ? 'burns' : null),
      label: major ? 'Major trauma (' + crit.length + ' criteri' + (crit.length === 1 ? 'on' : 'a') + ') — trauma centre' + (required.indexOf('burns') !== -1 ? ' + burns unit' : '')
        : (required.length ? 'Burns ' + burns + '% — burns unit' : null),
      required, preferred: pref,
    };
  }
  return null;
}

module.exports = { FAST_ED, TRAUMA_CRITERIA, CARDIAC, validate, evaluate };
