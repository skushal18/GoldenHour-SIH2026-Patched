'use strict';
function haversine(lat1,lng1,lat2,lng2){
  if ([lat1,lng1,lat2,lng2].some(v => v==null||v===''||Number.isNaN(Number(v)))) return null;
  const R=6371, toRad=d=>Number(d)*Math.PI/180;
  const dLat=toRad(lat2-lat1), dLng=toRad(lng2-lng1);
  const A = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLng/2)**2;
  return R*2*Math.atan2(Math.sqrt(A),Math.sqrt(1-A));
}
function roundKm(km){ return km==null?null:Math.round(km*10)/10; }
const num = v => (v==null||v===''||Number.isNaN(Number(v)))?null:Number(v);
function computePriority(vitals, consciousness, caseTypeId){
  const v=vitals||{};
  const sbp=num(v.systolic_bp), spo2=num(v.spo2), hr=num(v.heart_rate), rr=num(v.resp_rate);
  if (Number(caseTypeId)===9) return 'RED';
  if (consciousness==='Unconscious') return 'RED';
  if (sbp!=null && sbp<90) return 'RED';
  if (spo2!=null && spo2<90) return 'RED';
  if (hr!=null && (hr>150||hr<40)) return 'RED';
  if (rr!=null && (rr>30||rr<8)) return 'RED';
  if (consciousness==='Semi-Conscious') return 'AMBER';
  if (sbp!=null && sbp<110) return 'AMBER';
  if (spo2!=null && spo2<95) return 'AMBER';
  if (hr!=null && (hr>120||hr<50)) return 'AMBER';
  if (rr!=null && (rr>24||rr<10)) return 'AMBER';
  return 'GREEN';
}
/* What the crew suspects or found, whatever the vitals say. A stroke or a
   heart attack often comes with normal vitals, and minutes decide the outcome,
   so neither may ever read "GREEN, stable":
     * suspected stroke, TIA or heart attack             → at least AMBER
     * a stroke within 4.5 h of onset or a likely large-vessel stroke, STEMI on
       the ECG, circulation back after an arrest, major trauma → RED
     * any other positive field check                    → at least AMBER */
const RANK = { GREEN: 1, AMBER: 2, RED: 3 };
const higher = (a, b) => ((RANK[b] || 0) > (RANK[a] || 0) ? b : a);
const SUSPECTED = new Set([8, 12, 13]);   // chest pain / heart attack, stroke, TIA
const RED_RESULTS = new Set(['lvo', 'stemi', 'rosc', 'major_trauma']);
const STROKE_WINDOW_H = 4.5;
function minimumPriority(c) {
  let floor = SUSPECTED.has(Number(c.case_type_id)) ? 'AMBER' : 'GREEN';
  const inWindow = h => num(h) !== null && num(h) <= STROKE_WINDOW_H;
  const s = c.screen;
  if (s && s.result) floor = higher(floor, RED_RESULTS.has(s.result) || (s.kind === 'stroke' && inWindow(s.onset_hours)) ? 'RED' : 'AMBER');
  const fast = c.stroke_assessment;
  if (fast && (fast.face || fast.arm || fast.speech)) floor = higher(floor, inWindow(fast.onset_hours) ? 'RED' : 'AMBER');
  /* The colour given at a mass-casualty incident raises, never lowers. */
  if (c.incident && c.incident.triage_priority) floor = higher(floor, c.incident.triage_priority);
  return floor;
}
/** The priority of a case: its vitals, never below what the crew suspects or found. */
function casePriority(c) {
  const p = c.patient || c;
  return higher(computePriority(p.vitals, p.consciousness, c.case_type_id), minimumPriority(c));
}
/** The priority a case has now: the latest one once the patient has changed. */
function currentPriority(record) { return record ? record.priority_now || record.priority || null : null; }
function criticalFlags(vitals, consciousness, caseTypeId){
  const v=vitals||{};
  return {
    shock: num(v.systolic_bp)!=null && num(v.systolic_bp)<90,
    hypoxia: num(v.spo2)!=null && num(v.spo2)<90,
    low_gcs: consciousness==='Unconscious',
    cardiac_arrest: Number(caseTypeId)===9,
    airway_compromise: Number(caseTypeId)===18,
  };
}
const PRIORITY_TO_DB = { RED:'CRITICAL', AMBER:'HIGH', GREEN:'MEDIUM' };
module.exports = { haversine, roundKm, computePriority, minimumPriority, casePriority, currentPriority, RANK, criticalFlags, PRIORITY_TO_DB };
