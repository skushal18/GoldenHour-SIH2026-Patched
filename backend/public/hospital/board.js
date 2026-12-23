/* ============================================================================
   GoldenHour desk — the ER board (window.GHBoard).

   Keyed rendering: each case card is created once and then updated in place,
   so an en-route card's Leaflet map survives every repaint instead of being
   torn down and rebuilt each time a vital or a GPS fix changes.
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, $ = GH.$, $$ = GH.$$, esc = GH.esc, cfg = GH.cfg;

  var DWELL = Number(cfg.ARRIVED_DWELL_MS) || 25000;
  var DELAY_LABEL = { traffic: 'traffic', road_blocked: 'road blocked', vehicle_issue: 'vehicle problem',
    patient_deteriorating: 'patient deteriorating', diverting: 'taking another route', other: 'other reason' };

  var state = null;

  function freshState(account, hospital) {
    return {
      account: account, hospital: hospital, socket: null, timers: [],
      pending: {}, active: {}, order: { pending: [], active: [] },
      els: {}, maps: {}, delays: {}, arrivals: {}, arrivedSeen: {},
      profile: null, seenMsgs: {}, arrivingSeen: {}, todayCases: [],
      filter: readFilter(),
      /* The hospital end of every map and ETA (server's answer to this desk's
         reported location), the last fix this screen sent, and which cases
         have already been announced as arriving. */
      here: null, sentFix: null, geoWatch: null, geoError: null, near: {},
      declining: {},
      /* Unknown until this hospital says so: never announced as free. */
      capacity: { resus_bays_available: null, ventilators_available: null, ct_available: null, ot_available: null, blood_available: null, cathlab_available: null, diversion_active: false, updated_at: null },
      sound: cfg.ENABLE_SOUND !== false, audio: null, started: false,
      /* The central live map (v9): one map for every case, fed by the same
         data as the cards; `selected` is the case the desk is looking at. */
      ov: null, selected: null,
    };
  }

  /* ── clinical bands (display only; triage is the server's) ─────────────── */
  function band(key, v) {
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v); if (!isFinite(n)) return null;
    var T = {
      systolic_bp: [[90, 'critical', 'Low'], [100, 'caution', 'Low'], [140, null, ''], [180, 'caution', 'High'], [1e9, 'critical', 'High']],
      diastolic_bp: [[50, 'critical', 'Low'], [60, 'caution', 'Low'], [90, null, ''], [120, 'caution', 'High'], [1e9, 'critical', 'High']],
      heart_rate: [[50, 'critical', 'Low'], [60, 'caution', 'Low'], [101, null, ''], [121, 'caution', 'High'], [1e9, 'critical', 'High']],
      resp_rate: [[9, 'critical', 'Low'], [12, 'caution', 'Low'], [21, null, ''], [30, 'caution', 'Raised'], [1e9, 'critical', 'High']],
      spo2: [[90, 'critical', 'Low'], [95, 'caution', 'Low'], [1e9, null, '']],
      glucose: [[60, 'critical', 'Low'], [70, 'caution', 'Low'], [141, null, ''], [250, 'caution', 'High'], [1e9, 'critical', 'High']],
    }[key];
    for (var i = 0; i < T.length; i++) if (n < T[i][0]) return { cls: T[i][1], word: T[i][2] };
    return null;
  }
  function worst(a, b) {
    var rank = { critical: 2, caution: 1 };
    return ((a && rank[a.cls]) || 0) >= ((b && rank[b.cls]) || 0) ? a : b;
  }

  /* ── pieces ──────────────────────────────────────────────────────────── */
  function vitalsHtml(p) {
    var v = (p && p.vitals) || {};
    var bp = (v.systolic_bp != null && v.diastolic_bp != null) ? v.systolic_bp + '/' + v.diastolic_bp : (v.systolic_bp != null ? v.systolic_bp + '/—' : '—');
    var cells = [
      ['BP', bp, worst(band('systolic_bp', v.systolic_bp), band('diastolic_bp', v.diastolic_bp))],
      ['HR', v.heart_rate != null ? v.heart_rate : '—', band('heart_rate', v.heart_rate)],
      ['RR', v.resp_rate != null ? v.resp_rate : '—', band('resp_rate', v.resp_rate)],
      ['SpO₂', v.spo2 != null ? v.spo2 + '%' : '—', band('spo2', v.spo2)],
      ['Glucose', v.glucose != null ? v.glucose : '—', band('glucose', v.glucose)],
      ['Blood', (p && p.blood_group) || '—', null],
    ];
    return '<div class="vitals">' + cells.map(function (c) {
      var b = c[2], cls = b && b.cls ? ' is-' + b.cls : '';
      var sub = c[1] === '—' ? (c[0] === 'Blood' ? 'Not reported' : 'Not taken') : (b && b.word ? b.word : (c[0] === 'Blood' ? 'Reported' : ''));
      return '<div class="vital' + cls + '"><span class="k">' + esc(c[0]) + '</span><span class="v">' + esc(c[1]) + '</span><span class="s">' + esc(sub) + '</span></div>';
    }).join('') + '</div>';
  }

  /* true, false, or null where the hospital has not said. */
  function known(c, k) { return c && c[k] != null ? !!c[k] : null; }
  function needsHtml(card) {
    var n = card.needs, c = card.capacity;
    if (!n) return '';
    var items = [
      ['Ventilator', n.needs_ventilator, c && c.ventilators_available != null ? c.ventilators_available > 0 : null],
      ['Blood', n.needs_blood, known(c, 'blood_available')],
      ['CT', n.needs_imaging, known(c, 'ct_available')],
      ['Theatre', n.needs_ot, known(c, 'ot_available')],
      ['Cath lab', n.needs_cathlab, known(c, 'cathlab_available')],
    ].filter(function (x) { return x[1]; });
    if (!items.length) return '';
    return '<div class="chips"><span class="lead">Will need</span>' + items.map(function (x) {
      var cls = x[2] === null ? 'unknown' : (x[2] ? 'met' : 'unmet');
      var word = x[2] === null ? '· not reported' : (x[2] ? '· available' : '· none free');
      return '<span class="chip ' + cls + '">' + esc(x[0]) + ' ' + word + '</span>';
    }).join('') + '</div>';
  }

  function unmet(card) {
    var n = card.needs || {}, c = card.capacity;
    if (!c) return [];
    var out = [];
    if (n.needs_ventilator && c.ventilators_available === 0) out.push('ventilator');
    if (n.needs_blood && known(c, 'blood_available') === false) out.push('blood');
    if (n.needs_imaging && known(c, 'ct_available') === false) out.push('CT');
    if (n.needs_ot && known(c, 'ot_available') === false) out.push('theatre');
    if (n.needs_cathlab && known(c, 'cathlab_available') === false) out.push('cath lab');
    return out;
  }

  function flagsHtml(card) {
    var f = card.critical_flags || {}, out = [];
    if (f.cardiac_arrest) out.push('cardiac arrest');
    if (f.airway_compromise) out.push('airway compromise');
    if (f.shock) out.push('shock');
    if (f.hypoxia) out.push('hypoxia');
    if (f.low_gcs) out.push('unconscious');
    var extra = [];
    if (card.stroke_assessment) {
      var s = card.stroke_assessment;
      var pos = ['face', 'arm', 'speech'].filter(function (k) { return s[k]; });
      extra.push('<span class="chip met">FAST: ' + esc(pos.length ? pos.join(' + ') : 'no deficit') + ' · ' + esc(s.onset_hours != null ? s.onset_hours + ' h since onset' : 'onset unknown') + '</span>');
    }
    if (card.origin && card.origin.source && card.origin.source !== 'gps') {
      extra.push('<span class="chip hand">Position ' + esc(card.origin.source === 'manual' ? 'set by hand' : card.origin.source) + ' — distance is an estimate</span>');
    }
    if (!out.length && !extra.length) return '';
    return '<div class="chips">' + out.map(function (x) { return '<span class="chip flag">' + esc(x) + '</span>'; }).join('') + extra.join('') + '</div>';
  }

  function shotsHtml(card) {
    var imgs = Array.isArray(card.images) ? card.images : [];
    if (!imgs.length) return '';
    var tags = Array.isArray(card.image_tags) ? card.image_tags : [];
    var NAMES = { ecg: 'ECG', scene: 'Scene', wound: 'Wound', medicine: 'Medicine' };
    return '<div class="shots">' + imgs.map(function (src, i) {
      var t = tags[i];
      return '<button type="button" class="shot' + (t === 'ecg' ? ' is-ecg' : '') + '" aria-label="Open ' + (NAMES[t] || 'photo') + ' ' + (i + 1) + ' of ' + imgs.length + '"><img src="' + esc(src) + '" alt="' + (NAMES[t] || 'Photograph') + ' from the crew">' +
        (NAMES[t] ? '<span class="shot-tag">' + NAMES[t] + '</span>' : '') + '</button>';
    }).join('') + '</div>';
  }

  function subline(card, extra) {
    var p = card.patient || {};
    var parts = ['<span class="mono">' + esc(card.case_code) + '</span>', esc(GH.ageBand(p.age)), esc(GH.SEX[p.gender || 'U'] || 'Sex unknown')];
    if (p.consciousness) parts.push(esc(p.consciousness));
    if (card.ambulance_id) parts.push('Ambulance ' + esc(card.ambulance_id));
    if (extra) parts.push(extra);
    return parts.join(' · ');
  }

  /* v10: a patient from a declared mass-casualty incident. */
  var TRIAGE_WORD = { IMMEDIATE: 'immediate', DELAYED: 'delayed', MINOR: 'minor' };
  function incidentTag(card) {
    var i = card && card.incident; if (!i) return '';
    return '<span class="mci-tag" title="Mass-casualty incident ' + esc(i.incident_id) + '">MCI · ' + esc(i.name) + (i.triage ? ' · ' + esc(TRIAGE_WORD[i.triage] || i.triage) : '') + '</span>';
  }
  /* "Stable" is a finding: without a single vital sign nobody has found it yet. */
  function noVitals(card) {
    var v = card && card.patient && card.patient.vitals || {};
    return !['systolic_bp', 'heart_rate', 'resp_rate', 'spo2'].some(function (k) { return v[k] != null && v[k] !== ''; });
  }
  function prioPill(card) {
    var p = card.priority;
    var word = { RED: 'RED · CRITICAL', AMBER: 'AMBER · URGENT', GREEN: noVitals(card) ? 'GREEN · NO VITALS YET' : 'GREEN · STABLE' }[p || 'GREEN'];
    return '<span class="prio prio-' + esc(p || 'GREEN') + '">' + word + '</span>';
  }

  function countdown(expires) {
    var ms = new Date(expires).getTime() - Date.now();
    if (!isFinite(ms)) return '';
    if (ms <= 0) return 'expiring';
    var s = Math.round(ms / 1000);
    return 'expires in ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /* A case another hospital accepted and then handed on: who, why, when. */
  function transferredHtml(card) {
    var t = card.transferred_from;
    if (!t) return '';
    if (t.by === 'crew') return '<div class="transfer-note" role="note"><b>Ambulance diverted from ' + esc(t.from_name) + '</b> — ' + esc(t.reason_label || '') +
      (t.note ? ': ' + esc(t.note) : '') + ' · ' + esc(GH.timeOf(t.at)) + '</div>';
    return '<div class="transfer-note" role="note"><b>Transferred from ' + esc(t.from_name) + '</b> — ' + esc(t.reason_label || 'could not take the patient') +
      (t.note ? ': ' + esc(t.note) : '') + ' · ' + esc(GH.timeOf(t.at)) + (t.mode === 'hospital' ? ' · sent to you directly' : '') + '</div>';
  }

  /* ── v9.8 coordination ──────────────────────────────────────────────────── */
  var TEAM_LABELS = { stroke: 'Stroke team', stemi: 'STEMI / cath lab team', trauma: 'Trauma team', paeds: 'Paediatric team', obstetric: 'Obstetric team', resus: 'Resuscitation team' };
  var PREP_LABELS = { resus: 'Resus bay ready', ct: 'CT warned', blood: 'Blood ready', cath: 'Cath lab ready', ventilator: 'Ventilator ready', theatre: 'Theatre warned', specialist: 'Specialist called' };
  var CREW_LABELS = { oxygen: 'Oxygen', iv: 'IV access', glucose: 'Glucose', ecg: '12-lead ECG', airway: 'Airway', bleeding: 'Bleeding controlled', splint: 'Splint / collar', pain: 'Pain relief' };
  var TREAT_LABELS = { oxygen: 'Oxygen', iv_access: 'IV access', iv_fluids: 'IV fluids', cpr: 'CPR', defib: 'Defibrillation', airway: 'Airway adjunct', c_collar: 'C-collar', splint: 'Splint',
    tourniquet: 'Tourniquet', dressing: 'Pressure dressing', aspirin: 'Aspirin', nitrate: 'GTN', glucose: 'Glucose', nebuliser: 'Nebuliser', pain_relief: 'Pain relief', adrenaline: 'Adrenaline' };
  var BAYS = ['Resus 1', 'Resus 2', 'Resus 3', 'Majors', 'Minors', 'Paeds', 'CT direct', 'Cath lab direct', 'Theatre direct'];
  function hhmm(iso) { return iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'; }
  function agoText(min) { var m = Number(min); if (!isFinite(m)) return null; return m <= 5 ? 'just now' : (m < 60 ? m + ' min ago' : (m / 60).toFixed(m % 60 ? 1 : 0) + ' h ago'); }
  /* The field screen and how it chose the hospitals. */
  function screenHtml(card) {
    var sc = card.screen, m = card.capability_match, out = '';
    if (sc && sc.label) out += '<span class="chip screen-chip' + (sc.result === 'lvo' || sc.result === 'stemi' || sc.result === 'major_trauma' ? ' is-critical' : '') + '">' + esc(sc.label) + '</span>';
    if (m && m.required && m.required.length) {
      out += '<span class="chip ' + (m.matched ? 'met' : 'unmet') + '">' + (m.matched ? 'Sent only to ' + m.capable + ' capable hospital' + (m.capable === 1 ? '' : 's')
        : 'No capable hospital in range — offered to all ' + m.in_range) + '</span>';
    }
    return out ? '<div class="chips">' + out + '</div>' : '';
  }
  /* ATMIST: Age · Time · Mechanism · Injuries · Signs · Treatment */
  function atmistHtml(card) {
    var h = card.handover; if (!h) return '';
    var rows = [];
    if (h.minutes_ago != null) rows.push(['T', 'Time', agoText(h.minutes_ago)]);
    rows.push(['M', 'Mechanism', h.mechanism || card.chief_complaint]);
    if (h.injuries) rows.push(['I', 'Injuries', h.injuries]);
    if (h.treatment && h.treatment.length) rows.push(['T', 'Treatment', h.treatment.map(function (t) { return TREAT_LABELS[t] || t; }).join(', ')]);
    return '<dl class="atmist-mini" aria-label="Handover (ATMIST)">' + rows.map(function (r) { return '<div><dt><b>' + r[0] + '</b>' + esc(r[1]) + '</dt><dd>' + esc(r[2]) + '</dd></div>'; }).join('') + '</dl>';
  }
  /* Where the case is: sent → accepted → arriving → arrived → handed over */
  function stepperHtml(card) {
    var x = card.extras || {};
    var steps = [['Alert', card.created_at], ['Accepted', card.accepted_at], ['Arrived', card.arrived_at], ['Handed over', x.handover_at]];
    var cur = steps.filter(function (st) { return st[1]; }).length;
    return '<ol class="case-steps" aria-label="Progress">' + steps.map(function (st, i) {
      var state = st[1] ? 'done' : (i === cur ? 'now' : 'todo');
      return '<li class="is-' + state + '"><i aria-hidden="true">' + (st[1] ? '✓' : i + 1) + '</i><b>' + st[0] + '</b><small>' + (st[1] ? hhmm(st[1]) : (i === cur ? 'next' : '')) + '</small></li>';
    }).join('') + '</ol>';
  }
  function unreadOf(card) {
    var msgs = (card.extras && card.extras.messages) || [];
    var seen = state.seenMsgs[card.case_code] || 0;
    return msgs.filter(function (m, i) { return m.from === 'crew' && i >= seen; }).length;
  }
  /* The working parts of an accepted case: bay, team, messages, ER prep, crew checklist. */
  function coordHtml(card) {
    var x = card.extras || {}, code = esc(card.case_code), out = '';
    if (x.deterioration) {
      out += '<div class="deteriorated" role="alert"><b>Patient getting worse</b> — ' + esc(x.deterioration.from) + ' → ' + esc(x.deterioration.to) +
        (x.deterioration.new_flags && x.deterioration.new_flags.length ? ' · ' + esc(x.deterioration.new_flags.join(', ')) : '') + ' · ' + esc(hhmm(x.deterioration.at)) + '</div>';
    }
    var teams = x.teams || [];
    var unread = unreadOf(card);
    out += '<div class="coord-row">' +
      '<button type="button" class="g-btn coord-btn' + (x.bay ? ' has-value' : '') + '" data-act="bay" data-cc="' + code + '"><span>Bay</span><b>' + esc(x.bay || 'Assign') + '</b></button>' +
      '<button type="button" class="g-btn coord-btn" data-act="team" data-cc="' + code + '"><span>Team</span><b>' + (teams.length ? esc(teams.map(function (t) { return (TEAM_LABELS[t.team] || t.label).replace(/ team$/, ''); }).join(', ')) : 'Activate') + '</b></button>' +
      '<button type="button" class="g-btn coord-btn' + (unread ? ' has-unread' : '') + '" data-act="chat" data-cc="' + code + '"><span>Crew messages</span><b>' + ((x.messages || []).length ? (x.messages || []).length + (unread ? ' · ' + unread + ' new' : '') : 'Message') + '</b></button>' +
      '<button type="button" class="g-btn coord-btn video-btn" data-act="video" data-cc="' + code + '"><span>Video call</span><b>Call crew</b></button>' +
      '<button type="button" class="g-btn coord-btn corridor-btn' + (card.corridor ? ' has-value' : '') + '" data-act="corridor" data-cc="' + code + '"><span>Green corridor</span><b>' + (card.corridor ? 'Asked ' + esc(hhmm(card.corridor.requested_at)) : 'Get link') + '</b></button>' +
      '</div>';
    var needs = card.needs || {};
    var items = ['resus', 'ct', 'blood', 'cath', 'ventilator', 'theatre', 'specialist'].filter(function (k) {
      if (k === 'cath') return needs.needs_cathlab || (x.prep || {}).cath;
      if (k === 'ventilator') return needs.needs_ventilator || (x.prep || {}).ventilator;
      if (k === 'theatre') return needs.needs_ot || (x.prep || {}).theatre;
      return true;
    });
    if (card.status !== 'ARRIVED') {
      out += '<div class="prep"><span class="lead">Get ready</span>' + items.map(function (k) {
        var on = !!(x.prep || {})[k];
        return '<button type="button" class="chip prep-chip' + (on ? ' is-on' : '') + '" data-act="prep" data-item="' + k + '" data-cc="' + code + '" aria-pressed="' + on + '">' + (on ? '✓ ' : '') + esc(PREP_LABELS[k]) + '</button>';
      }).join('') + '</div>';
    }
    var crew = Object.keys(x.crew_checklist || {});
    if (crew.length) out += '<p class="crew-done"><b>Crew has done:</b> ' + esc(crew.map(function (k) { return CREW_LABELS[k] || k; }).join(' · ')) + '</p>';
    return out;
  }
  /* Arrived: the ambulance waits at the door until the patient is handed over. */
  function offloadHtml(card) {
    var x = card.extras || {};
    var after = afterHtml(card);
    if (x.handover_at) return '<p class="offload done">Handed over ' + esc(hhmm(x.handover_at)) + ' · offload ' + esc(x.offload_minutes != null ? x.offload_minutes + ' min' : '—') +
      (x.offload_minutes != null && x.offload_minutes > 30 ? ' — over the 30-minute standard' : '') + '</p>' + after;
    return '<div class="offload" data-offload="' + esc(card.arrived_at || '') + '"><span>Ambulance at the door for <b class="offload-clock">—</b></span>' +
      '<button type="button" class="g-btn g-btn-act" data-act="handedover" data-cc="' + esc(card.case_code) + '">Patient handed over</button></div>' + after;
  }
  /* v10: signed handover and outcome, after arrival. */
  function signState(x) {
    var s = x.signatures || {};
    if (x.handover_pdf) return { label: 'Handover PDF', cls: 'is-done', act: 'pdf' };
    if (s.er && !s.crew) return { label: 'Signed · waiting for the crew', cls: 'is-wait', act: 'sign' };
    if (s.crew && !s.er) return { label: 'Crew signed · sign now', cls: 'is-todo', act: 'sign' };
    return { label: 'Sign handover', cls: '', act: 'sign' };
  }
  function afterHtml(card) {
    var x = card.extras || {}, code = esc(card.case_code), st = signState(x), o = x.outcome;
    return '<div class="after-row">' +
      '<button type="button" class="g-btn after-btn ' + st.cls + '" data-act="' + st.act + '" data-cc="' + code + '">' + esc(st.label) + '</button>' +
      '<button type="button" class="g-btn after-btn' + (o ? ' is-done' : '') + '" data-act="outcome" data-cc="' + code + '">' + (o ? 'Outcome: ' + esc(o.label) : 'Record outcome') + '</button>' +
    '</div>';
  }
  function readFilter() {
    try { var f = JSON.parse(localStorage.getItem('goldenhour.desk.filter') || 'null'); if (f && typeof f === 'object') return f; } catch (_) {}
    return { cats: null, quiet: false, from: '22:00', to: '07:00' };
  }
  function inQuiet() {
    var f = state && state.filter; if (!f || !f.quiet) return false;
    var now = new Date(), m = now.getHours() * 60 + now.getMinutes();
    var a = (f.from || '22:00').split(':'), b = (f.to || '07:00').split(':');
    var s0 = (+a[0]) * 60 + (+a[1]), e0 = (+b[0]) * 60 + (+b[1]);
    return s0 <= e0 ? (m >= s0 && m < e0) : (m >= s0 || m < e0);
  }
  function shownHere(card) { var f = state.filter; return !f || !f.cats || !f.cats.length || f.cats.indexOf(card.case_category) !== -1 || card.priority === 'RED'; }

  /* ── pending card ────────────────────────────────────────────────────── */
  function pendingBody(card) {
    var miss = unmet(card), diverting = state.capacity.diversion_active;
    var label = (miss.length || diverting) ? 'Accept anyway' : 'Accept';
    var warn = miss.length ? 'You reported no ' + miss.join(', ') + ' free' : (diverting ? 'You are on diversion' : '');
    var others = Math.max(0, (card.offered_now != null ? card.offered_now : (card.hospitals_notified || 1)) - 1);
    var eta = card.eta_minutes != null ? card.eta_minutes + ' min' : '—';
    var dist = card.distance_km != null ? card.distance_km.toFixed(1) + ' km' : '';
    return '' +
      '<div class="case-top">' + prioPill(card) + incidentTag(card) +
        '<div class="titles"><h3>' + esc(card.chief_complaint || 'Emergency') + '</h3><span class="sub">' + subline(card) + '</span></div>' +
        '<div class="eta"><b>' + esc(eta) + '</b><span>' + esc(dist) + (dist ? ' · ' : '') + '<span class="countdown" data-expires="' + esc(card.expires_at || '') + '">' + esc(countdown(card.expires_at)) + '</span></span></div>' +
      '</div>' +
      transferredHtml(card) +
      sentFromHtml(card) +
      screenHtml(card) +
      vitalsHtml(card.patient) + flagsHtml(card) + needsHtml(card) + atmistHtml(card) + shotsHtml(card) +
      (card.notes ? '<p class="note-block"><b>Crew note:</b> ' + esc(card.notes) + '</p>' : '') +
      '<div class="actions">' +
        '<button type="button" class="g-btn g-btn-act" data-act="accept" data-cc="' + esc(card.case_code) + '">' + label + '</button>' +
        '<button type="button" class="g-btn" data-act="decline" data-cc="' + esc(card.case_code) + '">Decline</button>' +
        (warn ? '<span class="warn">' + esc(warn) + '</span>' : '') +
        '<span class="why">' + (others ? 'Also offered to ' + others + ' other hospital' + (others === 1 ? '' : 's') : 'Offered only to you') + '</span>' +
      '</div>';
  }

  /* ── en-route card ───────────────────────────────────────────────────── */
  function trackView(card) {
    var p = card.last_position;
    var valid = p && p.lat != null && p.lng != null;
    var age = valid ? Date.now() - Date.parse(p.at) : Infinity;
    var stale = valid && (!isFinite(age) || age > 30000);
    var src = stale ? 'stale' : (card.eta_source || 'crew');
    var e = etaChoice(card, valid && !stale);
    return {
      valid: valid, stale: stale, age: age,
      eta: e ? e.min + ' min' : '—',
      etaNote: src === 'stalled' ? 'Not moving' : src === 'stationary' ? 'Slow / stopped' : src === 'stale' ? 'Location stale' : (e ? e.note : 'ETA unavailable'),
      etaCls: e && e.live && !stale ? 'live' : (src === 'stale' || src === 'stalled' ? 'stale' : ''),
    };
  }

  /* ── live statement ──────────────────────────────────────────────────────
     One sentence per en-route case that says what the desk needs to know
     right now — where the ambulance is, when it will be here, and whether
     to get ready — re-worded every second as fixes arrive and age. */
  function etaChoice(card, fresh) {
    if (fresh && card.eta_source === 'live' && card.live_eta_minutes != null) return { min: card.live_eta_minutes, label: 'live GPS', note: 'Live GPS', live: true };
    if (card.last_position && card.est_eta_minutes != null) return { min: card.est_eta_minutes, label: 'estimate at city speed', note: 'Estimate · city speed' };
    if (card.eta_minutes != null) {
      var since = (Date.now() - Date.parse(card.created_at)) / 60000;
      var left = Math.max(1, Math.round(card.eta_minutes - (isFinite(since) ? since : 0)));
      return { min: left, label: 'crew’s estimate', note: 'Crew estimate' };
    }
    return null;
  }
  function duration(ms) {
    var s = Math.round(ms / 1000);
    return s < 90 ? s + ' s' : Math.round(s / 60) + ' min';
  }
  function statement(card) {
    var p = card.last_position, here = hospitalPoint(card);
    var valid = p && p.lat != null && p.lng != null;
    var age = valid ? Date.now() - Date.parse(p.at) : Infinity;
    var fresh = valid && age <= 30000;
    var dist = valid ? (card.remaining_distance_km != null ? card.remaining_distance_km : GH.distanceKm(p, here)) : null;
    var e = etaChoice(card, fresh);
    var etaText = e ? 'about ' + e.min + ' min' : 'ETA not known yet';
    var rough = valid && p.approximate && p.accuracy_m != null ? ' Position approximate (±' + GH.km(p.accuracy_m / 1000) + ').' : '';
    if (!valid) {
      var from = GH.distanceKm(card.origin, here);
      var waited = Date.now() - Date.parse(card.accepted_at || card.created_at);
      return { tone: 'wait', near: false, text: 'Waiting for the ambulance’s GPS.' +
        (from != null ? ' The case was sent from ' + GH.km(from) + ' away' + (e ? ' — ' + etaText + ' (' + e.label + ')' : '') + '.' : '') +
        (isFinite(waited) && waited > 60000 ? ' Nothing for ' + duration(waited) + ': the crew’s phone may have location off, or the app closed.' : '') };
    }
    if (!fresh) return { tone: 'warn', near: false, text: 'No location update for ' + duration(age) + '. Last seen ' + GH.km(dist) + ' away.' + rough };
    if (dist != null && dist <= 0.15) return { tone: 'here', near: true, text: 'At your door — the ambulance is under 150 m away.' };
    var nearMin = Number(cfg.ARRIVING_MINUTES) || 3, nearKm = Number(cfg.ARRIVING_KM) || 1;
    if ((e && e.min <= nearMin) || (dist != null && dist <= nearKm)) {
      return { tone: 'near', near: true, text: 'Arriving in ' + etaText + ' — ' + GH.km(dist) + ' away. Get ready to receive.' + rough };
    }
    if (card.eta_source === 'stalled') return { tone: 'warn', near: false, text: 'Not moving for over a minute — ' + GH.km(dist) + ' away, ' + etaText + ' once moving.' + rough };
    var speed = card.moving_kmh != null && card.moving_kmh >= 5 ? ' · ' + card.moving_kmh + ' km/h' : '';
    var lead = card.eta_source === 'stationary' ? 'Stopped or crawling · ' : '';
    return { tone: 'live', near: false, text: lead + GH.km(dist) + ' away · ' + etaText + (e ? ' (' + e.label + ')' : '') + speed + ' · updated ' + GH.secondsAgo(p.at) + '.' + rough };
  }
  function statementHtml(card) {
    var st = statement(card);
    return '<div class="live-line tone-' + st.tone + '" data-live="' + esc(card.case_code) + '" role="status"><span class="dot" aria-hidden="true"></span><span class="txt">' + esc(st.text) + '</span></div>';
  }
  /* Announce an arriving ambulance once: banner on the card, chime, toast. */
  function checkNear(card, st) {
    var el = state.els[card.case_code];
    if (el) el.classList.toggle('is-arriving', !!st.near && card.status !== 'ARRIVED');
    if (!st.near || state.near[card.case_code] || card.status === 'ARRIVED') return;
    state.near[card.case_code] = true;
    chime();
    GH.toast(card.case_code + ': ' + st.text, 8000);
    pcAlert('arriving', 'Arriving: ' + card.case_code, st.text, true);
  }
  function sentFromHtml(card) {
    var here = hospitalPoint(card);
    var km = GH.distanceKm(card.origin, here);
    if (km == null) return '';
    var o = card.origin || {};
    var how = o.source && o.source !== 'gps' ? 'position ' + (o.source === 'manual' ? 'set by hand' : o.source) : (o.accuracy_m != null ? 'GPS ±' + Math.round(o.accuracy_m) + ' m' : 'GPS');
    return '<div class="live-line tone-wait"><span class="dot" aria-hidden="true"></span><span class="txt">Sent from ' + esc(GH.km(km)) + ' away (' + esc(how) + '), ' + esc(GH.ago(card.created_at)) + '.</span></div>';
  }

  function lastUpdateLine(card) {
    var h = card.patient_history || [];
    if (!h.length) return '';
    var last = h[h.length - 1];
    var names = { 'vitals.systolic_bp': 'Systolic', 'vitals.diastolic_bp': 'Diastolic', 'vitals.heart_rate': 'HR', 'vitals.resp_rate': 'RR',
      'vitals.spo2': 'SpO₂', 'vitals.glucose': 'Glucose', age: 'Age', gender: 'Sex', blood_group: 'Blood group', consciousness: 'Consciousness' };
    var bits = Object.keys(last.changed || {}).slice(0, 4).map(function (k) {
      var pair = last.changed[k];
      var from = k === 'age' ? GH.ageBand(pair[0]) : (pair[0] == null ? '—' : pair[0]);
      var to = k === 'age' ? GH.ageBand(pair[1]) : (pair[1] == null ? '—' : pair[1]);
      return (names[k] || k) + ' ' + from + ' → ' + to;
    });
    return '<div class="update-line">Crew update ' + esc(GH.timeOf(last.at)) + ' — ' + esc(bits.join(', ') || 'details changed') + '</div>';
  }

  function delayHtml(code) {
    var d = state.delays[code];
    if (!d) return '';
    return '<div class="alert-delay" role="alert"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 2l7.5 13h-15z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 7v3.5M9 12.6v.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
      'Crew reported a delay: ' + esc(DELAY_LABEL[d.reason] || 'other reason') + (d.extra_minutes ? ', about ' + d.extra_minutes + ' min more' : '') + ' · ' + esc(GH.ago(d.at)) + '</div>';
  }

  function activeBody(card) {
    var arrived = card.status === 'ARRIVED';
    var t = trackView(card);
    var dist = card.remaining_distance_km != null ? GH.km(card.remaining_distance_km) : (card.distance_km != null ? GH.km(card.distance_km) : '—');
    var fix = t.valid ? duration(Math.max(0, t.age)) : '—';
    var acc = card.last_position && card.last_position.accuracy_m != null ? '±' + GH.km(card.last_position.accuracy_m / 1000) + (card.last_position.approximate ? ' · approximate' : '') : 'no fix yet';
    var end = hospitalPoint(card);
    var distNote = end && end.source === 'desk' ? 'straight line to this screen' : 'straight line to hospital address';
    return '' +
      '<div class="case-top">' + prioPill(card) + incidentTag(card) +
        '<div class="titles"><h3>' + esc(card.chief_complaint || 'Emergency') + '</h3><span class="sub">' + subline(card, 'accepted ' + esc(GH.timeOf(card.accepted_at))) + '</span></div>' +
      '</div>' +
      stepperHtml(card) +
      (arrived ? '<span class="arrived-ribbon">✓ Arrived at ' + esc(GH.timeOf(card.arrived_at)) + '</span>' + offloadHtml(card) : statementHtml(card) + delayHtml(card.case_code)) +
      coordHtml(card) + screenHtml(card) +
      (arrived ? '' : '<div class="stats">' +
        '<div class="stat"><span class="k">ETA</span><span class="v">' + esc(t.eta) + '</span><span class="s ' + t.etaCls + '">' + esc(t.etaNote) + '</span></div>' +
        '<div class="stat"><span class="k">Distance</span><span class="v">' + esc(dist) + '</span><span class="s">' + esc(distNote) + '</span></div>' +
        '<div class="stat stat-fix"><span class="k">Last fix</span><span class="v">' + esc(fix) + '</span><span class="s">' + esc(acc) + '</span></div>' +
      '</div>') +
      lastUpdateLine(card) + vitalsHtml(card.patient) + flagsHtml(card) + atmistHtml(card) + shotsHtml(card) +
      (card.notes ? '<p class="note-block"><b>Crew note:</b> ' + esc(card.notes) + '</p>' : '') +
      '<div class="actions">' +
        (arrived ? '' : '<button type="button" class="g-btn g-btn-act" data-act="arrived" data-cc="' + esc(card.case_code) + '"' + (state.arrivals[card.case_code] ? ' disabled' : '') + '>' + (state.arrivals[card.case_code] ? 'Recording…' : 'Mark arrived') + '</button>') +
        '<button type="button" class="g-btn" data-act="handover" data-cc="' + esc(card.case_code) + '">Handover sheet</button>' +
        '<button type="button" class="g-btn" data-act="timeline" data-cc="' + esc(card.case_code) + '">Timeline</button>' +
        (arrived ? '' : '<button type="button" class="g-btn g-btn-transfer" data-act="transfer" data-cc="' + esc(card.case_code) + '">Transfer…</button>') +
      '</div>';
  }

  /* ── keyed rendering ─────────────────────────────────────────────────── */
  function ensureEl(card, kind) {
    var code = card.case_code, el = state.els[code];
    if (el && el.dataset.kind !== kind) { destroyMap(code); el.remove(); el = null; }
    if (!el) {
      el = document.createElement('article');
      el.dataset.case = code; el.dataset.kind = kind;
      /* v9: the live map is one panel beside the cards, and it shows an
         ambulance once its case is accepted. An incoming card has no map;
         an en-route card has its own small map only when the live map
         panel cannot load (no map service: a GPS-trail sketch instead).
         The map lives outside .body, which is re-rendered on every change,
         so it survives repaints. */
      var ownMap = kind === 'active' && !centralMap();
      el.className = 'case glass' + (ownMap ? ' case-split' : '') + (kind === 'active' ? ' case-active' : ' case-pending');
      el.innerHTML = '<div class="body"></div>' + (ownMap ? '<div class="mapbox"><div class="map"></div><div class="map-fallback" hidden></div><span class="map-tag" hidden></span></div>' : '');
      state.els[code] = el;
    }
    return el;
  }

  function paint() {
    if (!state) return;
    var allPend = Object.keys(state.pending).map(function (k) { return state.pending[k]; })
      .sort(function (a, b) { return prioRank(b) - prioRank(a) || new Date(a.created_at) - new Date(b.created_at); });
    var pend = allPend.filter(shownHere);
    var hidden = allPend.length - pend.length;
    var hn = $('#filterNote');
    if (!hn && $('#pendingList')) { hn = document.createElement('p'); hn.id = 'filterNote'; hn.className = 'filter-note'; $('#pendingList').parentNode.insertBefore(hn, $('#pendingList')); }
    if (hn) { hn.hidden = !hidden; hn.innerHTML = hidden ? hidden + ' alert' + (hidden === 1 ? '' : 's') + ' hidden by this screen’s filter (RED is always shown). <button type="button" class="c-btn-link" data-act="filter">Change</button>' : ''; }
    var act = Object.keys(state.active).map(function (k) { return state.active[k]; })
      .sort(function (a, b) { return (a.status === 'ARRIVED') - (b.status === 'ARRIVED') || new Date(a.accepted_at) - new Date(b.accepted_at); });

    var keep = {};
    var pl = $('#pendingList'), al = $('#activeList');
    pend.forEach(function (c) {
      var el = ensureEl(c, 'pending'), going = state.declining[c.case_code];
      el.classList.toggle('is-declined', !!going); pl.appendChild(el); keep[c.case_code] = 1;
      /* Left alone while the undo bar runs, so it neither restarts nor loses the focus. */
      if (going) { if (!$('.declined', el)) $('.body', el).innerHTML = declinedBody(c); return; }
      $('.body', el).innerHTML = pendingBody(c); updateMap(c, 'pending');
    });
    act.forEach(function (c) {
      var el = ensureEl(c, 'active');
      el.classList.toggle('case-arrived', c.status === 'ARRIVED');
      $('.body', el).innerHTML = activeBody(c);
      al.appendChild(el); keep[c.case_code] = 1;
      updateMap(c, 'active');
      if (c.status !== 'ARRIVED') checkNear(c, statement(c));
    });
    Object.keys(state.els).forEach(function (code) {
      if (!keep[code]) { destroyMap(code); state.els[code].remove(); delete state.els[code]; }
    });
    setEmpty(pl, pend.length, 'No incoming cases. New ones appear here with a chime.');
    setEmpty(al, act.length, 'No ambulances on their way to you.');
    $('#cntPending').textContent = pend.length;
    $('#cntActive').textContent = act.filter(function (c) { return c.status !== 'ARRIVED'; }).length;
    paintOps(pend, act);
    /* The live map is a view: if it ever fails, the alert board must not. */
    try { updateOverview(pend, act); } catch (err) { if (window.console) console.warn('live map:', err && err.message); }
    if (window.GHDesktop) window.GHDesktop.waiting(pend.length);
    document.title = (pend.length ? '(' + pend.length + ') ' : '') + 'GoldenHour · ' + (state.hospital ? state.hospital.name : 'ER desk');
  }
  function prioRank(c) { return { RED: 3, AMBER: 2, GREEN: 1 }[c.priority] || 0; }

  /* ── operations strip: counted from the cases and capacity on this screen ── */
  function setOps(id, value, cls) {
    var b = $('#' + id); if (!b) return;
    b.textContent = value;
    var tile = b.closest('.ops');
    if (tile && cls !== undefined) { tile.classList.remove('is-hot', 'is-warn'); if (cls) tile.classList.add(cls); }
  }
  function paintOps(pend, act) {
    var moving = act.filter(function (c) { return c.status !== 'ARRIVED'; });
    var red = pend.concat(moving).filter(function (c) { return c.priority === 'RED'; }).length;
    setOps('statIncoming', pend.length, pend.length ? 'is-hot' : '');
    setOps('statEnroute', moving.length, '');
    setOps('statCritical', red, red ? 'is-hot' : '');
  }

  /* ── the central live map ────────────────────────────────────────────────
     Every accepted case on one map: each en-route ambulance at its latest
     fix (or where it sent the case from until the first fix) with its GPS
     trail and starting point, and this hospital. Incoming cases are not on
     it: an ambulance appears once this hospital accepts its case. It reads the same card
     data that the per-card maps use — no extra requests, no extra feed.
     Selecting a card centres the map on it; clicking a marker selects the
     card. */
  function ovEnsure() {
    if (state.ov) return state.ov;
    var el = $('#opsMap'), fb = $('#opsMapFallback');
    if (!el) return null;
    if (!GH.maps.available()) { el.hidden = true; fb.hidden = false; fb.textContent = 'The map could not load. Each case card still shows the ambulance’s GPS trail.'; return null; }
    var hp = hospitalPoint(null);
    var map = GH.maps.create(el, { center: hp ? [hp.lat, hp.lng] : [20.6, 79], zoom: hp ? 13 : 5 });
    var ov = state.ov = { map: map, hosp: null, cases: {}, fitted: false, userAt: 0, fitting: false, ro: null, count: 0 };
    map.on('dragstart', function () { ov.userAt = Date.now(); });
    map.on('zoomstart', function () { if (!ov.fitting) ov.userAt = Date.now(); });
    if (typeof window.ResizeObserver === 'function') {
      ov.ro = new window.ResizeObserver(function () { try { map.invalidateSize(); } catch (_) {} });
      ov.ro.observe(el);
    }
    return ov;
  }
  function ovTip(card, line) {
    return '<div class="ops-tip">' + esc(card.priority || '') + ' · ' + esc(card.chief_complaint || 'Emergency') +
      '<small>' + esc(card.case_code) + (card.ambulance_id ? ' · ' + esc(card.ambulance_id) : '') + '</small><small>' + esc(line) + '</small></div>';
  }
  function updateOverview(pend, act) {
    var ov = ovEnsure(); if (!ov) return;
    var L = window.L, seen = {};
    var hp = hospitalPoint(null);
    if (hp) {
      var hll = [hp.lat, hp.lng];
      if (!ov.hosp) ov.hosp = L.marker(hll, { icon: GH.maps.icons.hospital(hp.source === 'desk'), keyboard: false, zIndexOffset: 300 }).addTo(ov.map);
      else { ov.hosp.setLatLng(hll); ov.hosp.setIcon(GH.maps.icons.hospital(hp.source === 'desk')); }
      ov.hosp.bindTooltip(hospitalLabel(hp));
    }
    function layer(code) {
      return ov.cases[code] || (ov.cases[code] = { trail: L.polyline([], { color: '#2477D4', weight: 4, opacity: .8 }).addTo(ov.map), amb: null, origin: null });
    }
    act.forEach(function (c) {
      if (c.status === 'ARRIVED') return;
      seen[c.case_code] = 1;
      var lc = layer(c.case_code), pts = trackPoints(c), org = originPoint(c);
      var last = pts.length ? pts[pts.length - 1] : null, at = last || org;
      lc.trail.setLatLngs(pts);
      if (org && !lc.origin) lc.origin = L.marker(org, { icon: L.divIcon({ className: '', html: '<div class="ops-marker-origin is-' + esc(c.priority || '') + '"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }), keyboard: false }).addTo(ov.map)
        .bindTooltip('Case ' + c.case_code + ' sent from here · ' + GH.timeOf(c.created_at));
      if (at) {
        var lp = c.last_position, icon = GH.maps.icons.ambulance(c.priority, !last || !!(lp && lp.approximate));
        if (!lc.amb) { lc.amb = L.marker(at, { icon: icon, keyboard: false, zIndexOffset: 600 }).addTo(ov.map); lc.amb.on('click', function () { select(c.case_code, true); }); }
        else { lc.amb.setLatLng(at); lc.amb.setIcon(icon); }
        lc.amb.bindTooltip(ovTip(c, statement(c).text));
      }
    });
    Object.keys(ov.cases).forEach(function (code) {
      if (seen[code]) return;
      var lc = ov.cases[code];
      [lc.trail, lc.amb, lc.origin].forEach(function (l) { if (l) ov.map.removeLayer(l); });
      delete ov.cases[code];
      if (state.selected === code) state.selected = null;
    });
    var n = Object.keys(seen).length;
    /* No live map until this hospital has accepted a case: the panel (and
       its column) only exists while an ambulance is on its way here. */
    var panel = $('#opsMapPanel');
    if (panel) {
      var wasHidden = panel.hidden;
      panel.hidden = n === 0;
      $('#viewBoard .board').classList.toggle('has-map', n > 0);
      if (wasHidden && n > 0) { try { ov.map.invalidateSize(); } catch (_) {} ov.fitted = false; }
    }
    $('#opsMapNote').textContent = n ? n + ' ambulance' + (n === 1 ? '' : 's') + ' on the way · updates live' : 'Shows each ambulance once you accept its case';
    var empty = $('#opsMapEmpty');
    if (empty) {
      empty.hidden = n > 0;
      empty.textContent = pend.length ? 'Accept an incoming case to follow its ambulance here, live.' : 'No ambulances on their way to you. When you accept a case, its ambulance appears here.';
    }
    /* Re-frame when a case appears or goes, unless someone is using the map. */
    if (!ov.fitted || (n !== ov.count && Date.now() - ov.userAt > 30000)) ovFit(false);
    ov.count = n;
    if (state.selected) markSelected();
  }
  function ovPoints() {
    var ov = state.ov, pts = [];
    if (!ov) return pts;
    if (ov.hosp) pts.push(ov.hosp.getLatLng());
    Object.keys(ov.cases).forEach(function (k) { var lc = ov.cases[k]; if (lc.amb) pts.push(lc.amb.getLatLng()); else if (lc.origin) pts.push(lc.origin.getLatLng()); });
    return pts;
  }
  function ovFit(animate) {
    var ov = state && state.ov; if (!ov) return;
    var pts = ovPoints(); if (!pts.length) return;
    ov.fitting = true;
    if (pts.length > 1) ov.map.fitBounds(window.L.latLngBounds(pts).pad(0.2), { maxZoom: 15, animate: !!animate });
    else ov.map.setView(pts[0], 14, { animate: !!animate });
    ov.fitting = false; ov.fitted = true;
  }
  function markSelected() {
    Object.keys(state.els).forEach(function (code) { state.els[code].classList.toggle('is-selected', code === state.selected); });
  }
  /* Select a case: highlight its card and centre the live map on it. */
  function select(code, fromMap) {
    if (!state) return;
    state.selected = code;
    markSelected();
    var ov = state.ov, lc = ov && ov.cases[code];
    if (lc) {
      var m = lc.amb || lc.origin;
      if (m) { ov.userAt = Date.now(); ov.map.setView(m.getLatLng(), Math.max(ov.map.getZoom(), 14), { animate: true }); m.openTooltip(); }
    }
    if (fromMap && state.els[code]) state.els[code].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function setEmpty(list, n, text) {
    var e = $('.empty', list);
    if (n) { if (e) e.remove(); return; }
    if (!e) { e = document.createElement('div'); e.className = 'empty'; list.appendChild(e); }
    e.textContent = text;
  }

  /* ── map ─────────────────────────────────────────────────────────────────
     The hospital end is this desk's own reported location (state.here, or
     the server's tracking_hospital for the case), falling back to the
     directory address. The ambulance end is the crew phone's GPS; before the
     first fix, the point the case was sent from. */
  function hospitalPoint(card) {
    var h = (card && card.tracking_hospital) || state.here;
    if (h && h.lat != null && h.lng != null) return { lat: Number(h.lat), lng: Number(h.lng), source: h.source || 'directory', accuracy_m: h.accuracy_m };
    var d = state.hospital;
    return d && d.lat != null && d.lng != null ? { lat: Number(d.lat), lng: Number(d.lng), source: 'directory' } : null;
  }
  function originPoint(card) {
    var o = card.origin;
    return o && o.lat != null && o.lng != null ? [Number(o.lat), Number(o.lng)] : null;
  }
  function trackPoints(card) {
    var pts = (card.track || []).filter(function (p) { return p && p.lat != null && p.lng != null; }).map(function (p) { return [Number(p.lat), Number(p.lng)]; });
    var lp = card.last_position;
    if (lp && lp.lat != null && (!pts.length || pts[pts.length - 1][0] !== Number(lp.lat) || pts[pts.length - 1][1] !== Number(lp.lng))) pts.push([Number(lp.lat), Number(lp.lng)]);
    return pts.slice(-120);
  }
  function hospitalLabel(h) {
    var name = state.hospital ? state.hospital.name : 'Hospital';
    return h && h.source === 'desk' ? name + ' — this screen' + (h.accuracy_m != null ? ' (±' + GH.km(h.accuracy_m / 1000) + ')' : '') : name + ' — directory address';
  }
  /* The central live map panel is in use (its map service loaded). */
  function centralMap() { return !!$('#opsMap') && GH.maps.available(); }
  function updateMap(card, kind) {
    var el = state.els[card.case_code]; if (!el) return;
    var box = $('.mapbox', el);
    if (!box) return;                       // no per-card map: the live map panel shows it
    var mapEl = $('.map', box), fb = $('.map-fallback', box), tag = $('.map-tag', box);
    var pts = kind === 'active' ? trackPoints(card) : [];
    var hp = hospitalPoint(card), hpLL = hp ? [hp.lat, hp.lng] : null, org = originPoint(card);
    if (card.status === 'ARRIVED') {
      destroyMap(card.case_code);
      mapEl.hidden = true; fb.hidden = false; tag.hidden = true;
      fb.innerHTML = '<span class="map-readout">Arrival confirmed · location sharing has ended.</span>';
      return;
    }
    var last = pts.length ? pts[pts.length - 1] : null;
    var amb = last || org;                              // where the ambulance is (or was)
    if (!GH.maps.available()) {
      mapEl.hidden = true; fb.hidden = false;
      fb.innerHTML = trailSvg(pts.length ? pts : (org ? [org] : []), hpLL);
      tag.hidden = false; tag.textContent = 'GPS trail · not a road map';
      return;
    }
    mapEl.hidden = false; fb.hidden = true;
    var m = state.maps[card.case_code];
    if (!m) {
      var map = GH.maps.create(mapEl, { center: hpLL || amb || undefined, zoom: 14 });
      m = state.maps[card.case_code] = { map: map, userAt: 0, fitted: false,
        trail: L.polyline([], { color: '#2477D4', weight: 4, opacity: .85 }).addTo(map),
        link: L.polyline([], { color: '#C98A12', weight: 2, opacity: .75, dashArray: '6 6' }).addTo(map),
        ring: null, amb: null, hosp: null, origin: null };
      map.on('dragstart', function () { m.userAt = Date.now(); });
      map.on('zoomstart', function () { if (!m.fitting) m.userAt = Date.now(); });
    }
    /* Hospital end — moves when this desk reports a better location. */
    if (hpLL) {
      if (!m.hosp) m.hosp = L.marker(hpLL, { icon: GH.maps.icons.hospital(hp.source === 'desk'), keyboard: false }).addTo(m.map);
      else { m.hosp.setLatLng(hpLL); m.hosp.setIcon(GH.maps.icons.hospital(hp.source === 'desk')); }
      m.hosp.bindTooltip(hospitalLabel(hp));
    }
    /* Where the case was sent from. */
    if (org && kind === 'active') {
      if (!m.origin) m.origin = L.marker(org, { icon: GH.maps.icons.origin(), keyboard: false }).addTo(m.map).bindTooltip('Case sent from here · ' + GH.timeOf(card.created_at));
    }
    m.trail.setLatLngs(pts);
    if (amb) {
      var lp = card.last_position, rough = !!(last && lp && lp.approximate);
      var icon = GH.maps.icons.ambulance(card.priority, rough || !last);
      if (!m.amb) m.amb = L.marker(amb, { icon: icon, keyboard: false, zIndexOffset: 500 }).addTo(m.map);
      else { m.amb.setLatLng(amb); m.amb.setIcon(icon); }
      m.amb.bindTooltip(last ? 'Ambulance · ' + GH.secondsAgo(lp.at) : 'Ambulance was here when it sent the case · ' + GH.timeOf(card.created_at));
      /* The uncertainty of the fix, drawn, so a rough position looks rough. */
      var accM = last && lp && lp.accuracy_m != null ? Number(lp.accuracy_m) : (!last && card.origin && card.origin.accuracy_m != null ? Number(card.origin.accuracy_m) : null);
      if (accM != null && accM >= 25) {
        if (!m.ring) m.ring = L.circle(amb, { radius: accM, color: '#2477D4', weight: 1, opacity: .5, fillOpacity: .08, interactive: false }).addTo(m.map);
        else { m.ring.setLatLng(amb); m.ring.setRadius(accM); }
      } else if (m.ring) { m.map.removeLayer(m.ring); m.ring = null; }
      m.link.setLatLngs(hpLL ? [amb, hpLL] : []);
    }
    /* Keep the ambulance and the hospital in view — unless someone has just
       panned or zoomed the map by hand, then leave it alone for 30 s. */
    var want = (amb ? [amb] : []).concat(hpLL ? [hpLL] : []);
    if (want.length) {
      var idle = Date.now() - m.userAt > 30000;
      var outside = amb && !m.map.getBounds().pad(-0.08).contains(amb);
      if (!m.fitted || (idle && outside)) {
        m.fitting = true;
        if (want.length > 1) m.map.fitBounds(L.latLngBounds(want).pad(0.3), { maxZoom: 16, animate: m.fitted });
        else m.map.setView(want[0], 15, { animate: m.fitted });
        m.fitting = false; m.fitted = true;
      }
    }
    if (kind === 'pending') {
      var km = org && hpLL ? GH.distanceKm({ lat: org[0], lng: org[1] }, hp) : null;
      tag.hidden = km == null; tag.textContent = km == null ? '' : 'Sent from here · ' + GH.km(km) + ' from you';
    } else if (!last) {
      tag.hidden = false; tag.textContent = org ? 'No GPS yet — showing where the case was sent from' : 'Waiting for the ambulance’s first GPS fix';
    } else tag.hidden = true;
  }
  function destroyMap(code) {
    var m = state && state.maps[code];
    if (m) { try { m.map.remove(); } catch (_) {} delete state.maps[code]; }
  }
  /* Offline fallback: a plot of the trail, north up — no map service involved. */
  function trailSvg(pts, hp) {
    if (!pts.length) return '<span class="map-readout">Waiting for the ambulance’s first GPS fix…</span>';
    var all = pts.concat(hp ? [hp] : []);
    var mid = pts[pts.length - 1][0] * Math.PI / 180;
    var xs = all.map(function (p) { return p[1] * Math.cos(mid); }), ys = all.map(function (p) { return -p[0]; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, sc = Math.max((maxX - minX) / 260, (maxY - minY) / 130, 0.000002);
    function xy(p) { return [150 + (p[1] * Math.cos(mid) - cx) / sc, 85 + (-p[0] - cy) / sc]; }
    var line = pts.map(function (p) { return xy(p).map(function (n) { return n.toFixed(1); }).join(','); }).join(' ');
    var a = xy(pts[pts.length - 1]), h = hp ? xy(hp) : null;
    return '<svg class="gps-trail" viewBox="0 0 300 170" role="img" aria-label="Ambulance GPS trail toward the hospital, north up">' +
      '<path d="M0 42H300M0 85H300M0 128H300M75 0V170M150 0V170M225 0V170" class="trail-grid"/>' +
      '<polyline points="' + line + '" class="trail-line"/>' +
      (h ? '<rect x="' + (h[0] - 7).toFixed(1) + '" y="' + (h[1] - 7).toFixed(1) + '" width="14" height="14" rx="3" class="trail-hospital"/>' : '') +
      '<circle cx="' + a[0].toFixed(1) + '" cy="' + a[1].toFixed(1) + '" r="7" class="trail-ambulance"/><text x="290" y="16" class="trail-north">N ↑</text></svg>';
  }

  /* ── data ────────────────────────────────────────────────────────────── */
  function refreshQueue() {
    return GH.api('/desk/queue').then(function (body) {
      if (!state) return;
      var pending = {}, active = {};
      (body.pending || []).forEach(function (c) { pending[c.case_code] = c; });
      (body.active || []).forEach(function (c) {
        /* A poll that left the server before the arrival was recorded still
           lists the case as en route. Once this desk has seen the arrival
           confirmed, that stale answer must not bring the case back. */
        if (state.arrivedSeen[c.case_code]) return;
        active[c.case_code] = mergeLive(state.active[c.case_code], c);
      });
      /* An arrival keeps its confirmation dwell even when the queue no
         longer lists it. */
      Object.keys(state.active).forEach(function (k) { var c = state.active[k]; if (c.status === 'ARRIVED' && !(c.extras && c.extras.handover_at)) active[k] = c; });
      (body.awaiting_handover || []).forEach(function (c) { active[c.case_code] = c; state.arrivedSeen[c.case_code] = true; });
      state.pending = pending; state.active = active;
      paint();
    }).catch(function () { /* the socket keeps us current; the next poll retries */ });
  }
  /* Keep a fresher socket position than the poll snapshot. */
  function mergeLive(prev, next) {
    if (!prev || !prev.last_position || !next.last_position) return next;
    return Date.parse(prev.last_position.at) > Date.parse(next.last_position.at)
      ? Object.assign({}, next, { last_position: prev.last_position, track: prev.track, live_eta_minutes: prev.live_eta_minutes, eta_source: prev.eta_source, remaining_distance_km: prev.remaining_distance_km,
          est_eta_minutes: prev.est_eta_minutes, moving_kmh: prev.moving_kmh })
      : next;
  }

  function loadCapacity() {
    return GH.api('/desk/capacity').then(function (b) {
      /* Nothing reported yet stays that way until someone here enters it. */
      if (b.capacity) state.capacity = Object.assign(state.capacity, b.capacity);
      paintCapacity();
    }).catch(function () {});
  }

  function loadNearby() {
    if (!$('#nearList')) return;     // v9.3: the Nearby tab was removed from the desk
    GH.api('/desk/nearby?km=5').then(function (b) {
      var list = b.hospitals || [];
      $('#nearList').innerHTML = list.length ? list.slice(0, 8).map(function (h) {
        var st = !h.on_goldenhour ? '<span class="st st-off">Not on GoldenHour</span>'
          : (h.capacity && h.capacity.diversion_active ? '<span class="st st-divert">On diversion</span>' : '<span class="st st-on">On GoldenHour</span>');
        return '<div class="net-row"><span class="n">' + esc(h.name) + '<small>' + (h.location_quality === 'listed' ? '' : '≈ ') + h.distance_km.toFixed(1) + ' km' + (h.phone ? ' · ' + esc(h.phone) : '') + '</small></span>' + st + '</div>';
      }).join('') : '<div class="map-readout">No other hospitals within 5 km in the directory.</div>';
    }).catch(function () { $('#nearList').innerHTML = '<div class="map-readout">Nearby hospitals unavailable.</div>'; });
  }

  /* v9.8 — today, by the screen's own clock: arrivals with their times, and
     what was accepted. Starts again at midnight. (The tiles used to load
     once and count 90 days.) */
  function sameDay(iso, now) { if (!iso) return false; var a = new Date(iso), b = now || new Date(); return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  /* ── v10: video call with the crew ──────────────────────────────────
     One call at a time per screen. The crew's phone shows its rear camera
     (the patient); this screen sends its camera if it has one, else voice
     only, else it just watches. Media goes peer to peer or through
     GoldenHour's own relay. */
  var video = { code: null, ctl: null, ring: null, clock: null };
  function callSend(code) {
    return function (type, data, callId) { if (state.socket) state.socket.emit('call:signal', { case_code: code, call_id: callId, type: type, data: data }); };
  }
  function newCall(code) {
    var panel = $('#callPanel');
    video.code = code;
    video.ctl = window.GHRtc.createCall({
      role: 'desk', caseCode: code, send: callSend(code),
      ice: function () { return GH.api('/desk/ice'); },
      media: function (c) { return navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? navigator.mediaDevices.getUserMedia(c) : Promise.reject(new Error('no media')); },
      Peer: window.RTCPeerConnection,
      onLocal: function (s) { var v = $('#callLocal'); if (v) { v.srcObject = s; v.hidden = !(s && s.getVideoTracks().length); } },
      onRemote: function (s) { var v = $('#callRemote'); if (v && s) { v.srcObject = s; v.play && v.play().catch(function () {}); } },
      onState: function (st, info) { paintCall(st, info); },
    });
    panel.hidden = false;
    return video.ctl;
  }
  function stopRing() { if (video.ring) { try { video.ring.stop(); } catch (_) {} video.ring = null; } }
  function ringTone() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return null;
      var ctx = new Ctx(), on = true;
      (function beep() {
        if (!on) return;
        [0, 0.25].forEach(function (t) { var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.12; o.connect(g); g.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.18); });
        setTimeout(beep, 1600);
      })();
      return { stop: function () { on = false; ctx.close(); } };
    } catch (_) { return null; }
  }
  function paintCall(st, info) {
    var panel = $('#callPanel'), status = $('#callStatus'), card = cardOf(video.code) || {};
    var who = 'Ambulance ' + (card.ambulance_id || '') + ' · ' + (video.code || '');
    $('#callWho').textContent = who;
    $('#callAnswer').hidden = st !== 'ringing'; $('#callDecline').hidden = st !== 'ringing';
    $('#callMute').hidden = st !== 'connected' && st !== 'connecting'; $('#callHang').hidden = st === 'ringing' || st === 'ended';
    panel.dataset.state = st;
    clearInterval(video.clock);
    if (st === 'ringing') { status.textContent = 'is video-calling you'; if (!video.ring) video.ring = ringTone(); GH.toast(who + ' is video-calling', 8000); }
    else stopRing();
    if (st === 'calling') status.textContent = 'Calling the crew…';
    if (st === 'connecting') status.textContent = 'Connecting…';
    if (st === 'connected') {
      var tick = function () { var s = video.ctl ? video.ctl.seconds() : 0; status.textContent = 'Live · ' + Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) + (info && info.relay === false ? ' · direct' : ''); };
      tick(); video.clock = setInterval(tick, 1000);
    }
    if (st === 'ended') {
      var why = { 'no-answer': 'No answer from the crew.', declined: 'The crew declined.', busy: 'The crew is on another call.', failed: 'The call could not connect.', 'remote-hangup': 'The crew hung up.', missed: 'Missed call.', 'answered-elsewhere': 'Answered on another screen.' }[info && info.reason] || 'Call ended.';
      status.textContent = why + (info && info.seconds ? ' (' + Math.floor(info.seconds / 60) + ':' + ('0' + (info.seconds % 60)).slice(-2) + ')' : '');
      setTimeout(function () { if (video.ctl && video.ctl.state === 'ended') { panel.hidden = true; video.ctl = null; video.code = null; ['#callRemote', '#callLocal'].forEach(function (s) { var v = $(s); if (v) v.srcObject = null; }); } }, 2500);
    }
  }
  function startVideo(code) {
    if (!window.GHRtc || !window.RTCPeerConnection) { GH.toast('This browser cannot make video calls.'); return; }
    if (video.ctl && video.ctl.state !== 'ended') { GH.toast('Finish the current call first.'); return; }
    newCall(code).start();
  }
  function onCallSignal(msg) {
    if (!msg || !window.GHRtc) return;
    if (msg.type === 'invite') {
      if (video.ctl && video.ctl.state !== 'ended' && video.ctl.state !== 'idle') { callSend(msg.case_code)('busy', {}, msg.call_id); return; }
      newCall(msg.case_code).handle(msg); return;
    }
    if (video.ctl && msg.case_code === video.code) video.ctl.handle(msg);
  }

  /* ── v10: green corridor link for traffic police ───────────────────── */
  function corridorSheet(code) {
    GH.openSheet('Green corridor', '<p class="fine">Making a private live map of this ambulance for traffic police…</p>');
    GH.api('/desk/corridor/' + encodeURIComponent(code), { method: 'POST', body: {} }).then(function (b) {
      var url = GH.server + b.path, text = b.message + url;
      var contacts = (b.contacts || []).map(function (c) { return '<li><b>' + esc(c.name) + '</b> <span class="fine">' + esc(c.phone) + (c.area ? ' · ' + esc(c.area) : '') + '</span></li>'; }).join('');
      GH.openSheet('Green corridor', '<p>Send this link to the traffic-police control room: it shows where the ambulance is, its route and your hospital — no patient details — and stops once it arrives. It works for ' + (b.link_hours || 6) + ' hours.</p>' +
        '<div class="cor-link"><input class="input" readonly value="' + esc(url) + '" aria-label="Green-corridor link"><button type="button" class="g-btn" id="corCopy">Copy message</button><a class="g-btn" href="' + esc(url) + '" target="_blank" rel="noopener">Open</a></div>' +
        (contacts ? '<h3 class="side-sec">Traffic-control contacts for this area</h3><ul class="cor-list">' + contacts + '</ul>' : '<p class="fine">No traffic-control contact is set for this area (the administrator adds them under Fleet status).</p>'));
      var copy = document.getElementById('corCopy');
      if (copy) copy.addEventListener('click', function () {
        (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { GH.toast('Message and link copied'); }, function () { GH.toast(url); });
      });
      refreshQueue();
    }).catch(function (e) { GH.openSheet('Green corridor', '<p class="fine">' + esc(e.message) + '</p>'); });
  }

  (function bindCall() {
    var bind = function (id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    bind('callAnswer', function () { if (video.ctl) video.ctl.accept(); });
    bind('callDecline', function () { if (video.ctl) video.ctl.decline(); });
    bind('callHang', function () { if (video.ctl) video.ctl.hangup(); });
    bind('callMute', function () { if (!video.ctl) return; var m = video.ctl.toggleMute(); this.textContent = m ? 'Unmute' : 'Mute'; this.classList.toggle('is-on', m); });
  })();

  /* ── v10: mass-casualty banner and this hospital's surge outlook ─────── */
  function loadIncidents() {
    GH.api('/desk/incidents').then(function (b) {
      var box = $('#mciBanner'); if (!box) return;
      var list = b.incidents || [];
      box.hidden = !list.length;
      box.innerHTML = list.map(function (i) {
        return '<div class="mci-row" role="alert"><b>Mass-casualty incident · ' + esc(i.name) + '</b>' +
          '<span>' + esc(i.kind_label) + (i.distance_km != null ? ' · ' + esc(i.distance_km) + ' km away' : '') + ' · declared ' + esc(GH.timeOf(i.declared_at)) + '</span>' +
          '<span class="mci-nums"><b>' + i.patients + '</b> patients' + (i.expected_patients ? ' of ~' + i.expected_patients : '') + ' · <b>' + i.red + '</b> RED · <b>' + i.waiting + '</b> waiting for a hospital · <b>' + i.coming_here + '</b> coming here · <b>' + i.arrived_here + '</b> arrived here</span>' +
          (i.notes ? '<span class="mci-note">' + esc(i.notes) + '</span>' : '') + '</div>';
      }).join('');
    }).catch(function () {});
  }
  function loadForecast() {
    GH.api('/desk/forecast').then(function (f) {
      var el = $('#deskForecast'); if (!el) return;
      if (!f.enough_history) { el.innerHTML = '<b>Outlook</b> Not enough history yet for a forecast (it needs a few weeks of cases).'; el.className = 'forecast-line'; return; }
      var run = f.network_today && f.network_today.running === 'hot' ? ' The network is running hot today (×' + f.network_today.factor + ').' : '';
      el.className = 'forecast-line' + (f.stretched ? ' is-stretched' : '');
      el.innerHTML = '<b>Next 6 hours</b> About ' + esc(f.expected_6h) + ' patients for you, ' + esc(f.expected_red_6h) + ' of them RED (up to ' + esc(f.likely_red_6h) + ').' +
        (f.free_resus != null ? ' You have ' + esc(f.free_resus) + ' free resus bay' + (f.free_resus === 1 ? '' : 's') + '.' : '') +
        (f.stretched ? ' <strong>Likely stretched — think about calling in staff.</strong>' : '') + run;
    }).catch(function () {});
  }
  function loadToday() {
    loadForecast();
    return GH.api('/desk/history').then(function (d) { if (!state) return; state.todayCases = d.cases || []; paintToday(); }).catch(function () {});
  }
  function paintToday() {
    var now = new Date(), cases = state.todayCases || [];
    var mine = state.hospital ? Number(state.hospital.hospital_id) : null;
    var arrivedToday = cases.filter(function (c) { return c.arrived_at && sameDay(c.arrived_at, now) && Number(c.accepted_hospital_id) === mine; })
      .sort(function (a, b) { return Date.parse(b.arrived_at) - Date.parse(a.arrived_at); });
    var acceptedToday = cases.filter(function (c) { return c.accepted_at && sameDay(c.accepted_at, now) && Number(c.accepted_hospital_id) === mine; });
    $('#tArrived').textContent = arrivedToday.length; $('#tAccepted').textContent = acceptedToday.length;
    setOps('statArrived', arrivedToday.length);
    var td = $('#todayDate'); if (td) td.textContent = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    var list = $('#arrivalsList');
    if (list) list.innerHTML = arrivedToday.map(function (c) {
      var x = c.extras || {};
      var st = signState(x), o = x.outcome;
      return '<li><time>' + esc(hhmm(c.arrived_at)) + '</time><span><b>' + esc(c.chief_complaint || 'Emergency') + '</b><small><span class="mono">' + esc(c.case_code) + '</span> · ' + esc(c.priority || '') +
        (x.offload_minutes != null ? ' · offload ' + x.offload_minutes + ' min' : (x.handover_at ? '' : ' · at the door')) + '</small>' +
        '<span class="today-acts"><button type="button" class="mini-act' + (o ? ' is-done' : '') + '" data-act="outcome" data-cc="' + esc(c.case_code) + '">' + (o ? esc(o.label) : 'Outcome') + '</button>' +
        '<button type="button" class="mini-act ' + st.cls + '" data-act="' + st.act + '" data-cc="' + esc(c.case_code) + '">' + (x.handover_pdf ? 'PDF' : (x.signatures && x.signatures.er ? 'Signed' : 'Sign')) + '</button></span></span></li>';
    }).join('');
    var em = $('#arrivalsEmpty'); if (em) em.hidden = arrivedToday.length > 0;
  }
  function tickClock() {
    var c = $('#deskClock'); if (!c) return;
    var now = new Date();
    c.innerHTML = '<b>' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '</b><small>' + now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }) + '</small>';
    if (state && state.lastDay !== now.getDate()) { state.lastDay = now.getDate(); if (state.todayCases) paintToday(); }
  }
  function loadProfile() { return GH.api('/desk/profile').then(function (p) { if (state) state.profile = p; }).catch(function () {}); }

  function loadNumbers() {
    GH.api('/desk/analytics?scope=hospital').then(function (d) {
      $('#tMedian').textContent = GH.secs(d.time_to_accept && d.time_to_accept.median);
      $('#storeNote').textContent = d.store === 'memory' ? 'resets on restart' : 'last 90 days';
    }).catch(function () {});
  }

  /* ── capacity ────────────────────────────────────────────────────────── */
  function paintCapacity() {
    var c = state.capacity;
    $$('.stepper').forEach(function (s) {
      var k = s.dataset.cap, n = c[k];
      $('b', s).textContent = n == null ? '—' : n;
      s.classList.toggle('is-unset', n == null);
      s.classList.toggle('is-zero', n === 0);
    });
    $$('.toggle[data-flag]').forEach(function (t) {
      var v = c[t.dataset.flag];
      t.setAttribute('aria-pressed', v ? 'true' : 'false'); t.classList.toggle('is-unset', v == null); t.classList.toggle('is-none', v === false);
      if (v == null) t.title = 'Not reported yet'; else t.removeAttribute('title');
    });
    var d = $('#divertBtn');
    d.classList.toggle('is-on', !!c.diversion_active);
    d.setAttribute('aria-pressed', c.diversion_active ? 'true' : 'false');
    d.textContent = c.diversion_active ? 'On diversion — end' : 'Go on diversion';
    $('#diversionBand').hidden = !c.diversion_active;
    $('#capUpdated').textContent = c.updated_at ? capSource(c) + 'updated ' + GH.ago(c.updated_at) : 'not reported yet';
    setOps('statResus', c.resus_bays_available == null ? '—' : c.resus_bays_available, c.resus_bays_available === 0 ? 'is-warn' : '');
    setOps('statVents', c.ventilators_available == null ? '—' : c.ventilators_available, c.ventilators_available === 0 ? 'is-warn' : '');
  }
  /* Only what was touched is sent: the rest is still "not reported". */
  var capTimer = null, capPatch = {};
  function publishCapacity(field) {
    capPatch[field] = state.capacity[field];
    clearTimeout(capTimer);
    capTimer = setTimeout(function () {
      var body = capPatch; capPatch = {};
      GH.api('/desk/capacity', { method: 'PUT', body: body })
        .then(function (b) { if (b.capacity) { state.capacity = Object.assign(state.capacity, b.capacity, capPatch); paintCapacity(); } })
        .catch(function (e) { GH.toast('Capacity not saved — ' + e.message); loadCapacity(); });
    }, 250);
  }

  function onBoardClick(e) {
    if (!state) return;
    var t = e.target;
    var step = t.closest && t.closest('.stepper button');
    if (step) {
      var k = step.closest('.stepper').dataset.cap;
      state.capacity[k] = Math.max(0, (state.capacity[k] | 0) + Number(step.dataset.delta));
      paintCapacity(); publishCapacity(k); return;
    }
    var tog = t.closest && t.closest('.toggle[data-flag]');
    if (tog) { var f = tog.dataset.flag; state.capacity[f] = !state.capacity[f]; paintCapacity(); publishCapacity(f); return; }
    var shot = t.closest && t.closest('.shot');
    if (shot) { var img = $('img', shot); $('#lightboxImg').src = img.src; $('#lightboxImg').alt = img.alt; $('#lightbox').hidden = false; $('#lightboxClose').focus(); return; }
    var btn = t.closest && t.closest('[data-act]');
    if (!btn) {
      var cardEl = t.closest && t.closest('.case[data-case]');
      if (cardEl && !t.closest('a, button, input, select, textarea, .mapbox')) select(cardEl.dataset.case, false);
      return;
    }
    var code = btn.dataset.cc, act = btn.dataset.act;
    if (act === 'accept') return accept(code, btn);
    if (act === 'decline') return decline(code);
    if (act === 'undo-decline') return undoDecline(code);
    if (act === 'arrived') return arrived(code);
    if (act === 'handover') return handover(code);
    if (act === 'timeline') return timeline(code);
    if (act === 'transfer') return transferSheet(code);
    if (act === 'bay') return baySheet(code);
    if (act === 'team') return teamSheet(code);
    if (act === 'chat') return chatSheet(code);
    if (act === 'corridor') return corridorSheet(code);
    if (act === 'video') return startVideo(code);
    if (act === 'prep') return togglePrep(code, btn.dataset.item, btn);
    if (act === 'handedover') return handedOver(code, btn);
    if (act === 'outcome') return outcomeSheet(code);
    if (act === 'sign') return signSheet(code);
    if (act === 'pdf') return openPdf(code, btn);
    if (act === 'filter') return filterSheet();
  }

  /* ── v9.8 sheets and actions ───────────────────────────────────────────── */
  function cardOf(code) {
    return state.active[code] || state.pending[code] || (state.todayCases || []).filter(function (c) { return c.case_code === code; })[0];
  }
  function takeToday(c) {
    if (!c || !state.todayCases) return;
    state.todayCases = state.todayCases.map(function (t) { return t.case_code === c.case_code ? Object.assign({}, t, { extras: c.extras }) : t; });
    paintToday();
  }
  function takeCase(c) { if (!c) return; if (state.active[c.case_code]) { state.active[c.case_code] = mergeLive(state.active[c.case_code], c); paint(); } takeToday(c); }
  function baySheet(code) {
    var x = (cardOf(code) || {}).extras || {};
    GH.openSheet('Bay for ' + code, '<p class="sheet-sub">The crew sees it on their screen and on arrival.</p><div class="bay-grid">' +
      BAYS.map(function (b) { return '<button type="button" class="chip bay-chip' + (x.bay === b ? ' is-on' : '') + '" data-bay="' + esc(b) + '">' + esc(b) + '</button>'; }).join('') + '</div>' +
      '<div class="bay-own"><input id="bayOwn" class="c-input" maxlength="40" placeholder="Or type a bay" value="' + esc(BAYS.indexOf(x.bay) === -1 && x.bay ? x.bay : '') + '"><button type="button" class="c-btn c-btn-primary" id="baySave">Set</button></div>' +
      (x.bay ? '<button type="button" class="c-btn-link" id="bayClear">Clear the bay</button>' : ''));
    var send = function (b) {
      GH.api('/desk/bay/' + encodeURIComponent(code), { method: 'PUT', body: { bay: b } }).then(function (r) { takeCase(r.case); GH.closeSheet(); GH.toast(b ? 'Bay ' + b + ' — the crew can see it' : 'Bay cleared'); })
        .catch(function (e) { GH.toast('Not saved — ' + e.message); });
    };
    $('#sheetBody').onclick = function (e) {
      var c = e.target.closest('[data-bay]'); if (c) return send(c.dataset.bay);
      if (e.target.closest('#baySave')) return send(($('#bayOwn').value || '').trim());
      if (e.target.closest('#bayClear')) return send('');
    };
  }
  /* ── v10: outcome, signed handover ─────────────────────────────────────── */
  var FINAL_LABELS = { TRAUMA: 'Trauma', CARDIAC: 'Cardiac', STROKE: 'Stroke', NEURO: 'Neuro', RESP: 'Breathing', PAEDIATRIC: 'Children', OBSTETRIC: 'Obstetric', METABOLIC: 'Metabolic', POISONING: 'Poisoning', ALLERGY: 'Allergy', OTHER: 'Other' };
  function outcomeSheet(code) {
    var card = cardOf(code) || {}, o = (card.extras || {}).outcome || {};
    var labels = (state.profile && state.profile.outcome_labels) || {};
    var hasScreen = !!(card.screen && card.screen.label);
    var pick = { outcome: o.code || null, screen: o.screen_confirmed || null, cat: o.final_category || '' };
    GH.openSheet('Outcome · ' + code, '<p class="sheet-sub">What happened after handover. The crew sees it; it counts towards your hospital\'s benchmarks. No names or notes are stored.</p>' +
      '<div class="chips outcome-chips">' + Object.keys(labels).map(function (k) { return '<button type="button" class="chip' + (pick.outcome === k ? ' is-on' : '') + '" data-outcome="' + k + '" aria-pressed="' + (pick.outcome === k) + '">' + esc(labels[k]) + '</button>'; }).join('') + '</div>' +
      (hasScreen ? '<div class="outcome-q"><b>Was the crew\'s field screen right?</b><small>' + esc(card.screen.label) + '</small><div class="seg3">' +
        [['yes', 'Yes'], ['no', 'No'], ['unsure', 'Not sure']].map(function (a) { return '<button type="button" class="chip' + (pick.screen === a[0] ? ' is-on' : '') + '" data-screen="' + a[0] + '">' + a[1] + '</button>'; }).join('') + '</div></div>' : '') +
      '<label class="c-field">Final diagnosis group (optional)<select id="outcomeCat" class="c-input"><option value="">—</option>' +
        Object.keys(FINAL_LABELS).map(function (k) { return '<option value="' + k + '"' + (pick.cat === k ? ' selected' : '') + '>' + esc(FINAL_LABELS[k]) + '</option>'; }).join('') + '</select></label>' +
      '<div class="sheet-actions"><button type="button" class="c-btn c-btn-primary" id="outcomeSave">' + (o.code ? 'Update outcome' : 'Save outcome') + '</button></div>');
    $('#sheetBody').onclick = function (e) {
      var b = e.target.closest('[data-outcome]');
      if (b) { pick.outcome = b.dataset.outcome; $$('[data-outcome]').forEach(function (x) { var on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', on); }); return; }
      var sc = e.target.closest('[data-screen]');
      if (sc) { pick.screen = sc.dataset.screen; $$('[data-screen]').forEach(function (x) { x.classList.toggle('is-on', x === sc); }); return; }
      if (e.target.closest('#outcomeSave')) {
        if (!pick.outcome) { GH.toast('Pick what happened first'); return; }
        GH.api('/desk/outcome/' + encodeURIComponent(code), { method: 'POST', body: { outcome: pick.outcome, screen_confirmed: pick.screen, final_category: $('#outcomeCat').value || null } })
          .then(function (r) { takeCase(r.case); GH.closeSheet(); GH.toast('Outcome saved — the crew can see it'); })
          .catch(function (err) { GH.toast('Not saved — ' + err.message); });
      }
    };
  }
  function signSheet(code) {
    var card = cardOf(code) || {}, x = card.extras || {}, s = x.signatures || {};
    if (x.handover_pdf) { openPdf(code); return; }
    if (s.er) { GH.openSheet('Signed handover · ' + code, '<p class="sheet-sub">You signed as <b>' + esc(s.er.name) + '</b> at ' + esc(hhmm(s.er.at)) + '. The PDF is made as soon as the crew signs on their phone.</p>'); return; }
    /* Desk logins belong to the hospital, not a person: remember the last signer on this screen. */
    var who = ''; try { who = localStorage.getItem('goldenhour.desk.signer') || ''; } catch (_) {}
    GH.openSheet('Sign the handover · ' + code, '<p class="sheet-sub">Confirms the patient was handed over to your ER as described on the card. When both sides have signed, GoldenHour keeps a PDF with the case.</p>' +
      '<p class="sign-crew ' + (s.crew ? 'is-done' : '') + '">' + (s.crew ? 'Crew signed: <b>' + esc(s.crew.name) + '</b>' + (s.crew.role ? ' (' + esc(s.crew.role) + ')' : '') + ' at ' + esc(hhmm(s.crew.at)) : 'The crew has not signed yet — they sign on their phone.') + '</p>' +
      '<div class="sign-fields"><label class="c-field">Your name<input id="signName" class="c-input" maxlength="60" autocomplete="name" value="' + esc(who) + '"></label>' +
      '<label class="c-field">Role<input id="signRole" class="c-input" maxlength="40" placeholder="e.g. Charge nurse"></label></div>' +
      '<div class="sign-pad"><canvas id="signCanvas" width="560" height="180" aria-label="Sign here"></canvas><span class="sign-hint">Sign here</span></div>' +
      '<div class="sheet-actions"><button type="button" class="c-btn" id="signClear">Clear</button><button type="button" class="c-btn c-btn-primary" id="signSave">Sign</button></div>');
    var pad = GH.signaturePad($('#signCanvas'));
    $('#sheetBody').onclick = function (e) {
      if (e.target.closest('#signClear')) { pad.clear(); return; }
      if (e.target.closest('#signSave')) {
        var name = ($('#signName').value || '').trim();
        if (name.length < 2) { GH.toast('Type your name'); $('#signName').focus(); return; }
        if (pad.empty()) { GH.toast('Sign in the box first'); return; }
        var btn = $('#signSave'); btn.disabled = true;
        try { localStorage.setItem('goldenhour.desk.signer', name); } catch (_) {}
        GH.api('/desk/sign/' + encodeURIComponent(code), { method: 'POST', body: { name: name, role: ($('#signRole').value || '').trim(), signature: pad.toDataURL() } })
          .then(function (r) { takeCase(r.case); GH.closeSheet(); GH.toast(r.case.extras.handover_pdf ? 'Signed — the handover PDF is ready' : 'Signed — waiting for the crew'); })
          .catch(function (err) { btn.disabled = false; GH.toast('Not signed — ' + err.message); });
      }
    };
  }
  function openPdf(code) {
    GH.openFile('/desk/handover-pdf/' + encodeURIComponent(code)).catch(function (err) { GH.toast(err.message); });
  }

  function teamSheet(code) {
    var card = cardOf(code) || {}, x = card.extras || {}, done = {};
    (x.teams || []).forEach(function (t) { done[t.team] = t.at; });
    var prof = state.profile || {}, contacts = prof.teams || {};
    GH.openSheet('Activate a team', '<p class="sheet-sub">Recorded on the case, shown on every screen of this hospital and to the crew. Call the people listed — GoldenHour does not page them itself.</p>' +
      '<div class="team-list">' + Object.keys(TEAM_LABELS).map(function (k) {
        var people = contacts[k] || [];
        return '<div class="team-row' + (done[k] ? ' is-on' : '') + '"><div><b>' + esc(TEAM_LABELS[k]) + '</b><small>' + (done[k] ? 'Activated ' + esc(hhmm(done[k])) : (people.length ? people.length + ' contact' + (people.length === 1 ? '' : 's') : 'No contacts set')) + '</small></div>' +
          (done[k] ? '<span class="st st-on">Active</span>' : '<button type="button" class="c-btn c-btn-primary" data-team="' + k + '">Activate</button>') + '</div>' +
          (people.length ? '<div class="team-people">' + sortOnDuty(people).map(function (p) { var on = onDutyNow(p); return '<a class="c-btn' + (on ? ' is-duty' : ' is-off') + '" href="tel:' + esc(String(p.phone || '').replace(/[^\d+]/g, '')) + '">' + esc(p.name || p.phone) + (p.role ? ' · ' + esc(p.role) : '') + '<small>' + (on ? 'on duty' : 'off shift · ' + esc(shiftText(p.shift))) + '</small></a>'; }).join('') + '</div>' : '');
      }).join('') + '</div><button type="button" class="c-btn-link" id="editTeamsLink">Edit teams &amp; contacts</button>');
    $('#sheetBody').onclick = function (e) {
      var b = e.target.closest('[data-team]');
      if (b) {
        b.disabled = true;
        GH.api('/desk/team/' + encodeURIComponent(code), { method: 'POST', body: { team: b.dataset.team } }).then(function (r) {
          takeCase(r.case); teamSheet(code);
          var on = (r.contacts || []).filter(function (c) { return c.on_duty; });
          GH.toast(TEAM_LABELS[b.dataset.team] + ' activated' + (on.length ? ' — on duty: ' + on.map(function (c) { return c.name; }).join(', ') : ''));
        })
          .catch(function (err) { b.disabled = false; GH.toast(err.message); });
        return;
      }
      if (e.target.closest('#editTeamsLink')) teamsEditor();
    };
  }
  /* v10: shifts. "Mon-Fri 08:00-20:00", "Sat,Sun 20:00-08:00" or blank = always on call. */
  var DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function shiftText(sh) {
    if (!sh) return 'always';
    var d = sh.days.slice().sort(), run = d.length > 2 && d[d.length - 1] - d[0] === d.length - 1;
    return (d.length === 7 ? 'Every day' : run ? DAY[d[0]] + '-' + DAY[d[d.length - 1]] : d.map(function (x) { return DAY[x]; }).join(',')) + ' ' + sh.from + '-' + sh.to;
  }
  function parseShift(txt) {
    var t = String(txt || '').trim(); if (!t || /^always$/i.test(t)) return null;
    var m = /^(.*?)\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(t); if (!m) return undefined;
    var dayPart = m[1].trim(), days = [];
    if (!dayPart || /^every\s*day|daily$/i.test(dayPart)) days = [0, 1, 2, 3, 4, 5, 6];
    else dayPart.split(',').forEach(function (bit) {
      var r = bit.trim().split('-').map(function (x) { return DAY.map(function (d) { return d.toLowerCase(); }).indexOf(x.trim().slice(0, 3).toLowerCase()); });
      if (r.some(function (i) { return i < 0; })) { days = null; return; }
      if (days === null) return;
      if (r.length === 1) days.push(r[0]); else { for (var i = r[0]; ; i = (i + 1) % 7) { days.push(i); if (i === r[1]) break; } }
    });
    if (!days || !days.length) return undefined;
    var p = function (h, mm) { return ('0' + h).slice(-2) + ':' + mm; };
    return { days: days, from: p(m[2], m[3]), to: p(m[4], m[5]) };
  }
  function onDutyNow(c) {
    var sh = c && c.shift; if (!sh) return true;
    var now = new Date(), day = now.getDay(), m = now.getHours() * 60 + now.getMinutes();
    var a = sh.from.split(':'), b = sh.to.split(':'), s0 = (+a[0]) * 60 + (+a[1]), e0 = (+b[0]) * 60 + (+b[1]);
    if (s0 < e0) return sh.days.indexOf(day) !== -1 && m >= s0 && m < e0;
    return (sh.days.indexOf(day) !== -1 && m >= s0) || (sh.days.indexOf((day + 6) % 7) !== -1 && m < e0);
  }
  function sortOnDuty(list) { return list.slice().sort(function (a, b) { return Number(onDutyNow(b)) - Number(onDutyNow(a)); }); }
  function teamsEditor() {
    var prof = state.profile || {}, teams = prof.teams || {};
    GH.openSheet('Teams & contacts', '<p class="sheet-sub">Who to call for each team. One per line: <i>name, role, phone, shift</i> — e.g. <i>Dr Rao, Neurologist, +91 98450 00000, Mon-Fri 08:00-20:00</i>. Leave the shift out for someone always on call; a shift may run past midnight (<i>Sat,Sun 20:00-08:00</i>). Team calls list who is on duty first.</p>' +
      Object.keys(TEAM_LABELS).map(function (k) {
        var lines = (teams[k] || []).map(function (p) { return [p.name, p.role, p.phone].concat(p.shift ? [shiftText(p.shift)] : []).filter(function (x, i) { return x || i < 3; }).join(', ').replace(/(, )+$/, ''); }).join('\n');
        return '<label class="c-field">' + esc(TEAM_LABELS[k]) + '<textarea class="c-input team-ta" rows="2" data-team-ta="' + k + '">' + esc(lines) + '</textarea></label>';
      }).join('') + '<p class="sheet-error" id="teamsErr" hidden></p><div class="sheet-actions"><button type="button" class="c-btn c-btn-primary" id="teamsSave">Save</button></div>');
    $('#sheetBody').onclick = function (e) {
      if (!e.target.closest('#teamsSave')) return;
      var out = {}, bad = null;
      $$('[data-team-ta]').forEach(function (ta) {
        out[ta.dataset.teamTa] = ta.value.split('\n').map(function (l) {
          var p = l.split(',').map(function (x) { return x.trim(); });
          if (!(p[0] || p[2])) return null;
          /* name, role, phone[, shift] — the shift may itself contain commas ("Sat,Sun 20:00-08:00"). */
          var shiftTxt = p.length > 3 ? p.slice(3).join(',') : '', sh = parseShift(shiftTxt);
          if (sh === undefined) { bad = bad || (TEAM_LABELS[ta.dataset.teamTa] + ': could not read the shift "' + shiftTxt + '"'); sh = null; }
          var c = { name: p[0] || '', role: p.length > 2 ? p[1] : '', phone: p.length > 2 ? p[2] : (p[1] || '') };
          if (sh) c.shift = sh;
          return c;
        }).filter(Boolean);
      });
      if (bad) { var er = $('#teamsErr'); er.textContent = bad + ' — write it like Mon-Fri 08:00-20:00.'; er.hidden = false; return; }
      GH.api('/desk/teams', { method: 'PUT', body: { teams: out } }).then(function (r) { state.profile = Object.assign({}, state.profile, { teams: r.teams }); GH.closeSheet(); GH.toast('Teams saved'); })
        .catch(function (err) { GH.toast('Not saved — ' + err.message); });
    };
  }
  function chatSheet(code) {
    var card = cardOf(code) || {};
    var msgs = (card.extras && card.extras.messages) || [];
    state.seenMsgs[code] = msgs.length;
    var quick = (state.profile && state.profile.quick_replies) || ['Received'];
    var x = card.extras || {};
    if (x.bay) quick = ['Go to ' + x.bay].concat(quick);
    GH.openSheet('Messages · ' + code, '<ol class="chat-thread" id="deskThread">' + (msgs.length ? msgs.map(function (m) {
      return '<li class="chat-msg from-' + m.from + '"><span>' + esc(m.text) + '</span><small>' + (m.from === 'crew' ? 'Crew' : 'ER') + ' · ' + esc(hhmm(m.at)) + '</small></li>';
    }).join('') : '<li class="chat-empty">No messages yet. The crew sees what you send on their screen.</li>') + '</ol>' +
      '<div class="chips chat-quick">' + quick.map(function (q) { return '<button type="button" class="chip" data-quick="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div>' +
      '<div class="chat-compose"><input id="deskChatInput" class="c-input" maxlength="300" placeholder="Message to the crew" aria-label="Message to the crew"><button type="button" class="c-btn c-btn-primary" id="deskChatSend">Send</button></div>');
    var th = $('#deskThread'); if (th) th.scrollTop = th.scrollHeight;
    var send = function (t) {
      t = String(t || '').trim(); if (!t) return;
      GH.api('/desk/message/' + encodeURIComponent(code), { method: 'POST', body: { text: t } }).then(function (r) { takeCase(r.case); chatSheet(code); })
        .catch(function (err) { GH.toast('Not sent — ' + err.message); });
    };
    $('#sheetBody').onclick = function (e) {
      var q = e.target.closest('[data-quick]'); if (q) return send(q.dataset.quick);
      if (e.target.closest('#deskChatSend')) send($('#deskChatInput').value);
    };
    $('#deskChatInput').onkeydown = function (e) { if (e.key === 'Enter') send(e.target.value); };
    paint();
  }
  function togglePrep(code, item, btn) {
    var on = btn.getAttribute('aria-pressed') !== 'true';
    btn.disabled = true;
    GH.api('/desk/prep/' + encodeURIComponent(code), { method: 'POST', body: { item: item, done: on } }).then(function (r) { takeCase(r.case); })
      .catch(function (err) { btn.disabled = false; GH.toast(err.message); });
  }
  function handedOver(code, btn) {
    btn.disabled = true;
    GH.api('/desk/handed-over/' + encodeURIComponent(code), { method: 'POST', body: {} }).then(function (r) {
      GH.toast('Handed over · offload ' + (r.offload_minutes != null ? r.offload_minutes + ' min' : ''));
      var c = state.active[code]; if (c) { c.extras = r.case.extras; paint(); }
      state.timers.push(setTimeout(function () { if (state && state.active[code]) { delete state.active[code]; paint(); } }, DWELL));
      loadToday();
    }).catch(function (err) { btn.disabled = false; GH.toast(err.message); });
  }
  var CATS = [['TRAUMA', 'Trauma'], ['CARDIAC', 'Cardiac'], ['STROKE', 'Stroke'], ['NEURO', 'Neuro'], ['RESP', 'Breathing'], ['PAEDIATRIC', 'Children'], ['OBSTETRIC', 'Obstetric'], ['METABOLIC', 'Metabolic'], ['POISONING', 'Poisoning'], ['ALLERGY', 'Allergy'], ['OTHER', 'Other']];
  function filterSheet() {
    var f = state.filter, cats = f.cats || [];
    GH.openSheet('Alerts on this screen', '<p class="sheet-sub">For a screen that serves one team (e.g. the paediatric ER). Only this screen changes. RED cases always show, and always sound.</p>' +
      '<div class="chips filter-cats">' + CATS.map(function (c) { var on = !cats.length || cats.indexOf(c[0]) !== -1; return '<button type="button" class="chip' + (on ? ' is-on' : '') + '" data-cat="' + c[0] + '" aria-pressed="' + on + '">' + c[1] + '</button>'; }).join('') + '</div>' +
      '<label class="switch-line"><input type="checkbox" id="quietOn"' + (f.quiet ? ' checked' : '') + '> Quiet hours — no sound except RED</label>' +
      '<div class="quiet-times"><label>From <input type="time" id="quietFrom" class="c-input" value="' + esc(f.from || '22:00') + '"></label><label>To <input type="time" id="quietTo" class="c-input" value="' + esc(f.to || '07:00') + '"></label></div>' +
      '<div class="sheet-actions"><button type="button" class="c-btn" id="filterAll">Show everything</button><button type="button" class="c-btn c-btn-primary" id="filterSave">Save</button></div>');
    $('#sheetBody').onclick = function (e) {
      var c = e.target.closest('[data-cat]');
      if (c) { var on = c.getAttribute('aria-pressed') !== 'true'; c.setAttribute('aria-pressed', on); c.classList.toggle('is-on', on); return; }
      if (e.target.closest('#filterAll')) { $$('[data-cat]').forEach(function (x) { x.setAttribute('aria-pressed', 'true'); x.classList.add('is-on'); }); return; }
      if (e.target.closest('#filterSave')) {
        var sel = $$('[data-cat]').filter(function (x) { return x.getAttribute('aria-pressed') === 'true'; }).map(function (x) { return x.dataset.cat; });
        state.filter = { cats: sel.length === CATS.length ? null : sel, quiet: $('#quietOn').checked, from: $('#quietFrom').value || '22:00', to: $('#quietTo').value || '07:00' };
        try { localStorage.setItem('goldenhour.desk.filter', JSON.stringify(state.filter)); } catch (_) {}
        if (window.GHPush) window.GHPush.syncFilter(state.filter);
        GH.closeSheet(); paint(); GH.toast('Saved for this screen');
      }
    };
  }

  /* ── Transfer: we accepted, but cannot take the patient after all ──────── */
  function transferSheet(code) {
    var card = state.active[code];
    GH.api('/desk/transfer-options/' + encodeURIComponent(code)).then(function (b) {
      var reasons = b.reasons || {};
      var hs = b.hospitals || [];
      var capLine = function (h) {
        var c = h.capacity;
        if (!c) return 'capacity not reported';
        return (c.diversion_active ? 'on diversion · ' : '') + (c.resus_bays_available == null ? '—' : c.resus_bays_available) + ' resus · ' + (c.ventilators_available == null ? '—' : c.ventilators_available) + ' vent.';
      };
      GH.openSheet('Transfer ' + code,
        '<p class="sub">Use this when your hospital accepted ' + esc(card ? (card.chief_complaint || 'this case') : 'this case') +
        ' but cannot take the patient now. The ambulance is told at once, and the case goes to the hospital you choose — first to accept takes it.</p>' +
        '<h3 class="tx-h">Why?</h3><div class="tx-reasons">' + Object.keys(reasons).map(function (k, i) {
          return '<label><input type="radio" name="txReason" value="' + esc(k) + '"' + (i === 0 ? ' checked' : '') + '> ' + esc(reasons[k]) + '</label>';
        }).join('') + '</div>' +
        '<label class="c-field tx-note">Note for the next hospital (optional; required for “Other”)<input id="txNote" maxlength="200" placeholder="e.g. CT down until 6 pm"></label>' +
        '<h3 class="tx-h">Send to</h3>' +
        '<label class="tx-dest tx-all"><input type="radio" name="txDest" value="nearby" checked><span><b>Every nearby hospital on GoldenHour</b><small>First to accept takes the patient (hospitals on diversion are skipped)</small></span></label>' +
        '<input id="txSearch" class="tx-search" type="search" placeholder="Or find one hospital — your other branch, a neighbour" aria-label="Find a hospital">' +
        '<div class="tx-list" id="txList">' + (hs.length ? hs.map(function (h) {
          return '<label class="tx-dest" data-name="' + esc((h.name + ' ' + (h.district || '')).toLowerCase()) + '"><input type="radio" name="txDest" value="' + h.hospital_id + '"><span><b>' + esc(h.name) + '</b><small>' +
            (h.distance_km != null ? GH.km(h.distance_km) + ' from the ambulance · ' : '') + esc(capLine(h)) + '</small></span></label>';
        }).join('') : '<p class="sub">No other hospital is on GoldenHour yet.</p>') + '</div>' +
        '<div id="txError" class="c-alert c-alert-error" role="alert" hidden></div>' +
        '<div class="tx-actions"><button type="button" class="g-btn g-btn-act" id="txSend" data-cc="' + esc(code) + '">Transfer the case</button>' +
        '<button type="button" class="g-btn" id="txCancel">Keep it</button></div>');
    }).catch(function (e) { GH.toast(e.message); });
  }
  function transferSend(btn) {
    var code = btn.dataset.cc, err = $('#txError');
    var reason = (document.querySelector('input[name="txReason"]:checked') || {}).value;
    var dest = (document.querySelector('input[name="txDest"]:checked') || {}).value;
    var body = { reason: reason, note: $('#txNote').value.trim() || null };
    if (dest === 'nearby') body.mode = 'nearby'; else { body.mode = 'hospital'; body.hospital_id = Number(dest); }
    var to = dest === 'nearby' ? 'every nearby hospital on GoldenHour' : ((document.querySelector('input[name="txDest"]:checked').closest('.tx-dest').querySelector('b') || {}).textContent || 'that hospital');
    if (!window.confirm('Transfer ' + code + ' to ' + to + '? Your hospital stops receiving this patient and the ambulance is told now.')) return;
    btn.disabled = true; err.hidden = true;
    GH.api('/desk/transfer/' + encodeURIComponent(code), { method: 'POST', body: body }).then(function (b) {
      GH.closeSheet();
      var el = state.els[code];
      if (el) el.classList.add('is-leaving');
      setTimeout(function () { delete state.active[code]; paint(); }, 300);
      GH.toast(code + ' transferred — ' + b.message.toLowerCase() + '. The ambulance has been told.', 6000);
    }).catch(function (e) { err.textContent = e.message; err.hidden = false; btn.disabled = false; });
  }

  /* ── actions ─────────────────────────────────────────────────────────── */
  function accept(code, btn) {
    btn.disabled = true; btn.textContent = 'Accepting…';
    GH.api('/desk/accept/' + encodeURIComponent(code), { method: 'POST', body: {} }).then(function (b) {
      delete state.pending[code];
      if (b.case) state.active[code] = b.case;
      paint(); GH.toast('Accepted — cleared from every other hospital');
    }).catch(function (e) {
      var by = e.body && e.body.accepted_by;
      GH.toast(by ? 'Already accepted by ' + by : 'Could not accept: ' + e.message);
      refreshQueue();
    });
  }
  /* Declining cannot be taken back once the crew has been told, so the desk
     gets a few seconds to undo a slip before it is sent. */
  var UNDO_MS = 6000;
  function decline(code) {
    if (state.declining[code]) return;
    state.declining[code] = { until: Date.now() + UNDO_MS, timer: setTimeout(function () { sendDecline(code); }, UNDO_MS) };
    paint();
    var undo = $('[data-act="undo-decline"][data-cc="' + code + '"]'); if (undo) undo.focus();
  }
  function undoDecline(code) {
    var d = state.declining[code]; if (!d) return;
    clearTimeout(d.timer); delete state.declining[code]; paint();
  }
  function sendDecline(code, leaving) {
    var d = state && state.declining[code]; if (!d) return;
    clearTimeout(d.timer);
    GH.api('/desk/decline/' + encodeURIComponent(code), { method: 'POST', body: {}, keepalive: !!leaving })
      .then(function () { delete state.declining[code]; delete state.pending[code]; paint(); })
      .catch(function (e) { delete state.declining[code]; paint(); if (state.pending[code]) GH.toast('Could not decline: ' + e.message); });
  }
  /* Closing the page in those seconds: try to send it. If that fails the case
     simply stays on offer, which is the safe way round. */
  window.addEventListener('pagehide', function () { if (state) Object.keys(state.declining).forEach(function (code) { sendDecline(code, true); }); });
  function declinedBody(card) {
    return '<div class="declined"><span><b>Declined</b> <span class="mono">' + esc(card.case_code) + '</span> · ' + esc(card.chief_complaint || 'Emergency') + '</span>' +
      '<button type="button" class="g-btn" data-act="undo-decline" data-cc="' + esc(card.case_code) + '">Undo</button><i class="declined-bar" aria-hidden="true"></i></div>';
  }
  function arrived(code) {
    var card = state.active[code];
    if (!card || card.status === 'ARRIVED' || state.arrivals[code]) return;
    if (!window.confirm('Record that ' + code + ' has reached your hospital?\n\nThis closes the case and stops location sharing.')) return;
    state.arrivals[code] = true; paint();
    GH.api('/desk/arrived/' + encodeURIComponent(code), { method: 'POST', body: {} }).then(function (b) {
      paintArrived({ case_code: code, arrived_at: b.arrived_at });
      GH.toast('Arrival recorded');
    }).catch(function (e) { GH.toast('Arrival not recorded — ' + e.message); })
      .then(function () { delete state.arrivals[code]; paint(); });
  }
  function paintArrived(d) {
    state.arrivedSeen[d.case_code] = true;
    var c = state.active[d.case_code];
    if (!c || c.status === 'ARRIVED') return;
    c.status = 'ARRIVED'; c.arrived_at = d.arrived_at || new Date().toISOString();
    delete state.delays[d.case_code];
    paint();
    if (cfg.PRINT_ON_ARRIVE) handover(d.case_code);
    /* v9.8: an arrived case stays until the patient is handed over (offload). */
    loadToday();
  }

  /* ── handover sheet ──────────────────────────────────────────────────────
     A one-page A4 summary for the resus team, previewed on screen first and
     printed from there. Everything a nurse needs at the door: who is coming,
     how sick (colour AND words, so it survives a black-and-white printer),
     what changed on the way, what to have ready, and space to sign. */
  var VITALS = {
    systolic_bp: ['Systolic BP', 'mmHg', '100–139'], diastolic_bp: ['Diastolic BP', 'mmHg', '60–89'],
    heart_rate: ['Heart rate', 'bpm', '60–100'], resp_rate: ['Respiratory rate', '/min', '12–20'],
    spo2: ['SpO₂', '%', '≥ 95'], glucose: ['Glucose', 'mg/dL', '70–140'],
  };
  var PRIO = {
    RED: ['RED · CRITICAL', 'Immediate — prepare resuscitation'],
    AMBER: ['AMBER · URGENT', 'Urgent — assess on arrival'],
    GREEN: ['GREEN · STABLE', 'Stable — standard assessment'],
  };
  var FLAG_TEXT = {
    cardiac_arrest: ['Cardiac arrest', 'Case reported as cardiac arrest'], airway_compromise: ['Airway compromise', 'Airway at risk'],
    shock: ['Shock', 'Systolic BP below 90 mmHg'], hypoxia: ['Hypoxia', 'SpO₂ below 90 %'], low_gcs: ['Unconscious', 'Not responding'],
  };
  var NEED_TEXT = { needs_ventilator: 'Ventilator', needs_blood: 'Blood products', needs_imaging: 'CT / imaging', needs_ot: 'Operating theatre', needs_cathlab: 'Cath lab' };
  var FIELD_TEXT = { age: 'Age', gender: 'Sex', blood_group: 'Blood group', consciousness: 'Consciousness' };

  function hoTime(iso) { return iso ? GH.timeOf(iso) : '—'; }
  function hoDur(sec) { if (sec == null) return ''; return sec < 90 ? Math.round(sec) + ' s' : Math.round(sec / 60) + ' min'; }
  function hoVal(k, v) { return v == null || v === '' ? '—' : (k === 'spo2' ? v + ' %' : String(v)); }

  function handoverHtml(d) {
    var p = d.patient || {}, h = d.hospital || {}, pr = PRIO[d.priority] || PRIO.GREEN;
    var arrived = !!d.arrived_at;
    var flags = Object.keys(FLAG_TEXT).filter(function (k) { return d.critical_flags && d.critical_flags[k]; });
    var needs = Object.keys(NEED_TEXT).filter(function (k) { return d.needs && d.needs[k]; });
    var rows = (d.vitals_initial_vs_latest || []).map(function (v) {
      var meta = VITALS[v.key] || [v.key, '', ''];
      var b = band(v.key, v.latest), b0 = band(v.key, v.initial);
      var change = '';
      if (v.initial != null && v.latest != null && Number(v.initial) !== Number(v.latest)) {
        change = (Number(v.latest) > Number(v.initial) ? '▲ ' : '▼ ') + Math.abs(Number(v.latest) - Number(v.initial));
      }
      var status = v.latest == null ? '<span class="ho-st">Not taken</span>'
        : (b && b.cls ? '<span class="ho-st ho-' + b.cls + '">' + esc(b.cls === 'critical' ? 'CRITICAL ' : '') + esc(b.word) + '</span>' : '<span class="ho-st ho-ok">Normal</span>');
      return '<tr><th>' + esc(meta[0]) + ' <small>' + esc(meta[1]) + '</small></th>' +
        '<td class="' + (b0 && b0.cls ? 'ho-v-' + b0.cls : '') + '">' + esc(hoVal(v.key, v.initial)) + '</td>' +
        '<td class="ho-latest ' + (b && b.cls ? 'ho-v-' + b.cls : '') + '">' + esc(hoVal(v.key, v.latest)) + '</td>' +
        '<td class="ho-chg">' + esc(change) + '</td><td>' + status + '</td><td class="ho-range">' + esc(meta[2]) + '</td></tr>';
    }).join('');
    var changes = (d.patient_history || []).map(function (e) {
      var bits = Object.keys(e.changed || {}).map(function (k) {
        var pair = e.changed[k], name = k.indexOf('vitals.') === 0 ? (VITALS[k.slice(7)] || [k])[0] : (FIELD_TEXT[k] || k);
        var from = k === 'age' ? GH.ageBand(pair[0]) : (pair[0] == null ? '—' : pair[0]);
        var to = k === 'age' ? GH.ageBand(pair[1]) : (pair[1] == null ? '—' : pair[1]);
        return '<b>' + esc(name) + '</b> ' + esc(from) + ' → ' + esc(to);
      });
      return '<li><span class="ho-when">' + esc(hoTime(e.at)) + '</span> ' + bits.join(' · ') + '</li>';
    }).join('');
    var s = d.stroke_assessment, fast = '';
    if (s) {
      var pos = ['face', 'arm', 'speech'].filter(function (k) { return s[k]; });
      fast = '<div class="ho-box ho-fast"><h3>Stroke screen (FAST)</h3><p><b>' + esc(pos.length ? pos.join(' + ') + ' positive' : 'No deficit found') + '</b> · ' +
        esc(s.onset_hours != null ? s.onset_hours + ' h since onset' : 'onset time unknown') + '</p></div>';
    }
    var steps = [
      ['Alert sent by crew', d.created_at, d.hospitals_notified ? 'to ' + d.hospitals_notified + ' hospital' + (d.hospitals_notified === 1 ? '' : 's') : ''],
      ['Accepted by ' + (h.name || 'this hospital'), d.accepted_at, d.intervals && d.intervals.broadcast_to_accept != null ? hoDur(d.intervals.broadcast_to_accept) + ' after alert' : ''],
      [arrived ? 'Arrived' : 'Arrival', d.arrived_at, arrived && d.intervals && d.intervals.accept_to_arrival != null ? hoDur(d.intervals.accept_to_arrival) + ' en route' : (d.etas && d.etas.eta_minutes != null ? 'crew ETA ' + d.etas.eta_minutes + ' min' : 'not yet')],
    ];
    var photos = (d.images || []).slice(0, 4).map(function (src, i) { return '<img src="' + esc(src) + '" alt="Crew photograph ' + (i + 1) + '">'; }).join('');

    return '' +
      '<article class="ho-page" aria-label="Patient handover sheet">' +
        '<header class="ho-head">' +
          '<div class="ho-brand"><span class="ho-mark" aria-hidden="true">+</span><div><b>GoldenHour</b><small>Pre-arrival handover</small></div></div>' +
          '<div class="ho-hosp"><b>' + esc(h.name || 'Receiving hospital') + '</b><small>' + esc([h.district, h.state].filter(Boolean).join(', ')) + (h.phone ? ' · ' + esc(h.phone) : '') + '</small></div>' +
        '</header>' +
        '<section class="ho-prio ho-prio-' + esc(d.priority || 'GREEN') + '">' +
          '<div><span class="ho-prio-tag">' + esc(pr[0]) + '</span><h1>' + esc(d.chief_complaint || 'Emergency') + '</h1><p>' + esc(pr[1]) + '</p></div>' +
          '<dl><dt>Case</dt><dd class="ho-mono">' + esc(d.case_code) + '</dd><dt>Ambulance</dt><dd class="ho-mono">' + esc(d.ambulance_id || '—') + '</dd><dt>Status</dt><dd>' + esc(arrived ? 'Arrived ' + hoTime(d.arrived_at) : 'En route') + '</dd></dl>' +
        '</section>' +
        '<section class="ho-facts">' +
          [['Age group', GH.ageBand(p.age)], ['Sex', GH.SEX[p.gender || 'U'] || 'Unknown'], ['Blood group', p.blood_group || 'Not known'], ['Consciousness', p.consciousness || 'Not recorded'], ['Distance at accept', d.distance_km != null ? d.distance_km.toFixed(1) + ' km' : '—']]
            .map(function (f) { return '<div><span>' + esc(f[0]) + '</span><b>' + esc(f[1]) + '</b></div>'; }).join('') +
        '</section>' +
        (flags.length ? '<section class="ho-alerts"><h2>Red flags</h2>' + flags.map(function (k) { return '<div class="ho-alert"><b>⚠ ' + esc(FLAG_TEXT[k][0]) + '</b><span>' + esc(FLAG_TEXT[k][1]) + '</span></div>'; }).join('') + '</section>' : '') +
        '<section class="ho-cols">' +
          '<div class="ho-main">' +
            '<h2>Vital signs</h2>' +
            '<table class="ho-vitals"><thead><tr><th>Vital</th><th>At alert</th><th>Latest</th><th>Change</th><th>Status</th><th>Normal</th></tr></thead><tbody>' + (rows || '<tr><td colspan="6">No vitals recorded.</td></tr>') + '</tbody></table>' +
            fast +
            (changes ? '<h2>Updates from the crew on the way</h2><ul class="ho-changes">' + changes + '</ul>' : '') +
            (d.notes ? '<h2>Crew note</h2><blockquote class="ho-note">' + esc(d.notes) + '</blockquote>' : '') +
            (photos ? '<h2>Crew photographs</h2><div class="ho-photos">' + photos + '</div>' : '') +
          '</div>' +
          '<aside class="ho-side">' +
            '<div class="ho-box"><h3>Have ready</h3>' + (needs.length ? '<ul class="ho-ready">' + needs.map(function (k) { return '<li><span class="ho-check" aria-hidden="true"></span>' + esc(NEED_TEXT[k]) + '</li>'; }).join('') + '</ul>' : '<p>No special resources flagged.</p>') + '</div>' +
            '<div class="ho-box"><h3>Timeline</h3><ol class="ho-steps">' + steps.map(function (st) {
              return '<li class="' + (st[1] ? 'is-done' : '') + '"><b>' + esc(st[0]) + '</b><span>' + esc(hoTime(st[1])) + (st[2] ? ' · ' + esc(st[2]) : '') + '</span></li>';
            }).join('') + '</ol>' + (d.intervals && d.intervals.broadcast_to_arrival != null ? '<p class="ho-total">Alert to door: <b>' + esc(hoDur(d.intervals.broadcast_to_arrival)) + '</b></p>' : '') + '</div>' +
          '</aside>' +
        '</section>' +
        '<section class="ho-sign">' +
          '<div><span>Received by (name, role)</span><i></i></div><div><span>Signature</span><i></i></div><div><span>Time</span><i></i></div>' +
          '<div><span>Handed over by (crew)</span><i></i></div><div><span>Signature</span><i></i></div><div><span>Ambulance</span><i>' + esc(d.ambulance_id || '') + '</i></div>' +
        '</section>' +
        '<footer class="ho-foot">Printed ' + esc(new Date().toLocaleString()) + ' · GoldenHour · Priority is decision support worked out from the vitals at the alert, not a diagnosis. Confirm every value at the bedside.</footer>' +
      '</article>';
  }

  function handover(code) {
    GH.api('/desk/handover/' + encodeURIComponent(code)).then(function (d) {
      var box = $('#handover');
      box.innerHTML = '<div class="ho-bar" role="toolbar" aria-label="Handover sheet"><b>Handover sheet · ' + esc(d.case_code) + '</b>' +
        '<button type="button" class="g-btn g-btn-act" data-ho="print">Print</button><button type="button" class="g-btn" data-ho="close">Close</button></div>' +
        handoverHtml(d);
      box.classList.add('is-open');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Handover sheet for ' + d.case_code);
      var opener = document.activeElement;
      function close() { box.classList.remove('is-open'); box.innerHTML = ''; document.removeEventListener('keydown', onKey); if (opener && opener.focus) opener.focus(); }
      function onKey(e) { if (e.key === 'Escape') close(); }
      document.addEventListener('keydown', onKey);
      $('[data-ho="close"]', box).addEventListener('click', close);
      $('[data-ho="print"]', box).addEventListener('click', function () { window.print(); });
      $('[data-ho="print"]', box).focus();
      if (cfg.PRINT_ON_ARRIVE && d.arrived_at && state.arrivedSeen[code]) setTimeout(function () { window.print(); }, 300);
    }).catch(function (e) { GH.toast('Handover unavailable — ' + e.message); });
  }

  function timeline(code) {
    GH.api('/desk/timeline/' + encodeURIComponent(code)).then(function (d) {
      var rows = (d.events || []).filter(function (e) { return e.event_type !== 'POSITION'; }).map(function (e) {
        return '<div class="net-row"><span class="n">' + esc(GH.eventWord(e.event_type)) + '</span><span class="st st-off">' + esc(GH.timeOf(e.performed_at)) + '</span></div>';
      }).join('');
      GH.openSheet('Timeline · ' + code, rows || '<p class="map-readout">No events recorded.</p>');
    }).catch(function (e) { GH.toast('Timeline unavailable — ' + e.message); });
  }

  function history() {
    GH.api('/desk/history').then(function (d) {
      var rows = (d.cases || []).map(function (c) {
        var st = c.status === 'ARRIVED' ? 'Arrived ' + GH.timeOf(c.arrived_at) : c.status === 'ACCEPTED' ? 'En route' : c.status.charAt(0) + c.status.slice(1).toLowerCase();
        return '<div class="net-row"><span class="n">' + esc(c.chief_complaint || 'Emergency') + '<small><span class="mono">' + esc(c.case_code) + '</span> · ' + esc(GH.dateTime(c.created_at)) + '</small></span><span class="st st-off">' + esc(st) + '</span></div>';
      }).join('');
      GH.openSheet('Recent cases', rows || '<p class="map-readout">No cases yet.</p>');
    }).catch(function (e) { GH.toast('History unavailable — ' + e.message); });
  }

  /* ── sound ───────────────────────────────────────────────────────────── */
  /* Rising three-note chime: an ambulance is about to arrive. Distinct from
     the two-beep new-case alert so the room can tell them apart. */
  /* The Windows program shows these as notifications when it is not in front. */
  function pcAlert(kind, title, body, urgent) { if (window.GHDesktop) window.GHDesktop.alert({ kind: kind, title: title, body: body, urgent: !!urgent }); }
  function chime() { tones([660, 880, 1100], 0.18); }
  function beep() { tones([880, 880], 0.22); }
  function tones(freqs, gap) {
    if (!state || !state.sound) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
      state.audio = state.audio || new Ctx();
      if (state.audio.state === 'suspended') state.audio.resume();
      freqs.forEach(function (freq, i) {
        var o = state.audio.createOscillator(), g = state.audio.createGain(), t0 = state.audio.currentTime + i * gap;
        o.type = 'sine'; o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        o.connect(g).connect(state.audio.destination); o.start(t0); o.stop(t0 + 0.2);
      });
    } catch (_) {}
  }

  /* ── realtime ────────────────────────────────────────────────────────── */
  function setLive(up, text) {
    var pill = $('#livePill');
    pill.classList.toggle('is-down', !up);
    $('#liveText').textContent = text;
  }
  function connect() {
    if (!window.io) { setLive(false, 'Realtime unavailable — refreshing every 10 s'); return; }
    var s = state.socket = window.io(GH.server, { transports: ['websocket', 'polling'], query: { role: 'hospital' }, auth: function (cb) { window.GHDevice.proof().then(function (p) { cb({ token: (GH.session() || {}).token, device: p }); }); } });
    s.on('connect', function () {
      setLive(true, 'Live'); refreshQueue(); loadIncidents();
      /* The server keeps desk locations in memory: after a restart it has
         forgotten this one, so say it again on every (re)connect. */
      if (state.sentFix) sendDeskFix(state.sentFix);
    });
    s.on('disconnect', function () { setLive(false, 'Reconnecting…'); });
    s.on('connect_error', function () { setLive(false, 'Offline — retrying'); });
    s.on('hospital:rejected', function (d) {
      s.disconnect();
      if (d && d.reason === 'DEVICE_PROOF') { window.GHDevice.setClock(d.now); setTimeout(function () { if (state && state.socket === s) s.connect(); }, 1500); }
      else if (d && /^DEVICE_/.test(d.reason)) GH.expire(d.message);
      else if (d && (d.reason === 'REVOKED' || d.reason === 'DISABLED' || d.reason === 'EXPIRED' || d.reason === 'NO_ACCOUNT' || d.reason === 'BAD_TOKEN')) window.GHSignOut();
      else setLive(false, d && d.message ? d.message : 'Realtime refused');
    });
    s.on('broadcast:new', function (card) {
      var isNew = !state.pending[card.case_code];
      state.pending[card.case_code] = card; paint();
      if (isNew && shownHere(card) && (card.priority === 'RED' || !inQuiet())) {
        beep();
        pcAlert('new', 'New ' + (card.priority || '') + ' case · ' + card.case_code, [card.chief_complaint, card.ambulance && card.ambulance.label].filter(Boolean).join(' · ') || 'Open GoldenHour to accept or decline', card.priority === 'RED');
      }
    });
    s.on('broadcast:claimed', function (d) {
      var mine = state.hospital && Number(d.accepted_hospital_id) === Number(state.hospital.hospital_id);
      var el = state.els[d.case_code];
      if (!mine && el && state.pending[d.case_code]) {
        el.classList.add('is-leaving');
        setTimeout(function () { delete state.pending[d.case_code]; paint(); }, 280);
        GH.toast(d.accepted_by ? d.case_code + ' was taken by ' + d.accepted_by : d.case_code + ' was taken by another hospital');
      } else if (mine) { delete state.pending[d.case_code]; refreshQueue(); }
    });
    s.on('case:transferred', function (d) {
      if (!state.active[d.case_code]) return;
      delete state.active[d.case_code]; paint();
      if (d.by === 'crew') GH.toast('The ambulance for ' + d.case_code + ' is diverting — not coming here' + (d.reason_label ? ' (' + d.reason_label + ')' : ''), 8000);
      else GH.toast(d.case_code + ' was transferred' + (d.to_name ? ' to ' + d.to_name : ' to nearby hospitals'), 5000);
    });
    ['broadcast:expired', 'broadcast:cancelled', 'broadcast:declined'].forEach(function (ev) {
      s.on(ev, function (d) { delete state.pending[d.case_code]; paint(); });
    });
    s.on('patient:updated', function (d) {
      var c = state.active[d.case_code] || state.pending[d.case_code];
      if (!c) return;
      if (d.priority) c.priority = d.priority;
      if (d.priority_now) c.priority_now = d.priority_now;
      if (d.critical_flags) c.critical_flags = d.critical_flags;
      c.patient = d.patient; c.notes = d.notes; c.patient_history = d.patient_history || c.patient_history;
      paint(); GH.toast('Crew updated ' + d.case_code);
    });
    s.on('case:position', function (d) {
      var c = state.active[d.case_code];
      if (!c || c.status === 'ARRIVED' || d.lat == null) return;
      c.track = (c.track || []).concat([{ lat: d.lat, lng: d.lng, at: d.at, accuracy_m: d.accuracy_m, approximate: d.approximate, speed_kmh: d.speed_kmh }]).slice(-120);
      c.last_position = d; c.remaining_distance_km = d.distance_km; c.live_eta_minutes = d.live_eta_minutes; c.eta_source = d.eta_source;
      c.est_eta_minutes = d.est_eta_minutes; c.moving_kmh = d.moving_kmh;
      if (d.hospital) c.tracking_hospital = d.hospital;
      paint();
    });
    s.on('case:delay', function (d) {
      if (!state.active[d.case_code]) return;
      state.delays[d.case_code] = d; paint(); beep();
      GH.toast('Delay reported for ' + d.case_code + ': ' + (DELAY_LABEL[d.reason] || 'other reason'), 6000);
      pcAlert('delay', 'Delay · ' + d.case_code, DELAY_LABEL[d.reason] || 'Other reason');
    });
    s.on('case:arrived', function (d) { paintArrived(d); });
    s.on('case:extras', function (d) {
      var c = state.active[d.case_code]; if (!c) return;
      var before = (c.extras && c.extras.messages) || [];
      c.extras = d.extras; paint();
      var msgs = d.extras.messages || [];
      if (msgs.length > before.length && msgs[msgs.length - 1].from === 'crew') { GH.toast(d.case_code + ' crew: ' + msgs[msgs.length - 1].text, 8000); beep(); pcAlert('message', 'Crew message · ' + d.case_code, msgs[msgs.length - 1].text); }
    });
    s.on('case:deteriorated', function (d) {
      var c = state.active[d.case_code];
      if (c) { c.extras = Object.assign({}, c.extras || {}, { deterioration: d }); if (d.to) c.priority = d.to; paint(); }
      GH.toast(d.case_code + ': patient getting worse — now ' + d.to, 10000); tones([988, 740, 988, 740], 0.16);
      pcAlert('worse', 'Patient getting worse · ' + d.case_code, 'Now ' + d.to, true);
    });
    s.on('call:signal', onCallSignal);
    s.on('case:corridor', function (d) { refreshQueue(); if (d && d.corridor && d.corridor.by === 'crew') GH.toast(d.case_code + ': the crew asked traffic police for a green corridor', 6000); });
    s.on('incident:update', function (d) {
      loadIncidents();
      if (d && d.event === 'declared' && d.incident) { GH.toast('Mass-casualty incident declared: ' + d.incident.name, 9000); pcAlert('incident', 'Mass-casualty incident', d.incident.name, true); }
    });
    s.on('team:activated', function (d) { GH.toast(d.case_code + ': ' + d.label + ' activated', 6000); });
    s.on('capacity:changed', function (p) {
      if (state.hospital && Number(p.hospital_id) === Number(state.hospital.hospital_id)) {
        state.capacity = Object.assign(state.capacity, p.capacity); paintCapacity();
      }
    });
  }

  /* ── this desk's location ────────────────────────────────────────────────
     Read every time the desk opens and whenever the screen's location moves,
     and reported to the server, which uses it as the hospital end of the map
     and of every ETA (unless it is too rough or implausibly far — then the
     directory address, and #hereNote says why). */
  function startDeskLocation() {
    var geo = window.navigator && window.navigator.geolocation;
    if (!geo || typeof geo.watchPosition !== 'function') { state.geoError = 'This screen cannot share its location'; paintHere(); return; }
    paintHere();
    try {
      state.geoWatch = geo.watchPosition(function (pos) {
        if (!state) return;
        var c = pos && pos.coords; if (!c) return;
        var fix = { lat: c.latitude, lng: c.longitude, accuracy_m: c.accuracy == null ? null : Math.round(c.accuracy), t: Date.now() };
        var prev = state.sentFix;
        var moved = !prev || (GH.distanceKm(prev, fix) || 0) * 1000 > 25 ||
          (fix.accuracy_m != null && prev.accuracy_m != null && fix.accuracy_m < prev.accuracy_m * 0.6) || fix.t - prev.t > 300000;
        state.geoError = null;
        if (moved) { state.sentFix = fix; sendDeskFix(fix); }
      }, function (err) {
        if (!state) return;
        state.geoError = err && err.code === 1 ? 'Location permission was refused on this screen' : 'This screen could not find its location';
        paintHere();
      }, { enableHighAccuracy: true, maximumAge: 60000, timeout: 30000 });
    } catch (_) { state.geoError = 'This screen cannot share its location'; paintHere(); }
  }
  function sendDeskFix(fix) {
    GH.api('/desk/location', { method: 'PUT', body: { lat: fix.lat, lng: fix.lng, accuracy_m: fix.accuracy_m } }).then(function (b) {
      if (!state) return;
      if (b && b.location) state.here = b.location;
      paintHere(); paint();
      if (b && b.live_cases_updated) refreshQueue();
    }).catch(function () { /* reported again on the next move or reconnect */ });
  }
  function paintHere() {
    var el = $('#hereNote'); if (!el || !state) return;
    var h = state.here, txt;
    var approxAddr = h && h.coord_source && h.coord_source !== 'listed' && h.coord_source !== 'confirmed' ? ' (approximate address)' : '';
    if (h && h.source === 'desk') txt = 'Map uses this screen’s location' + (h.accuracy_m != null ? ' (±' + GH.km(h.accuracy_m / 1000) + ')' : '');
    else {
      var why = state.geoError ? state.geoError
        : h && h.reason === 'DESK_FIX_ROUGH' ? 'this screen’s location is too rough' + (h.desk_accuracy_m != null ? ' (±' + GH.km(h.desk_accuracy_m / 1000) + ')' : '')
        : h && h.reason === 'DESK_FIX_FAR' ? 'this screen reports a place far from the hospital'
        : !state.sentFix ? 'finding this screen’s location…' : 'this screen’s location is not usable';
      txt = 'Map uses the hospital address' + approxAddr + ' — ' + why;
    }
    el.textContent = txt;
    el.classList.toggle('is-desk', !!(h && h.source === 'desk'));
  }

  /* ── lifecycle ───────────────────────────────────────────────────────── */
  var bound = false;
  function bindOnce() {
    if (bound) return; bound = true;
    document.addEventListener('click', function (e) { if (state && !$('#viewBoard').hidden && $('#viewBoard').contains(e.target)) onBoardClick(e); });
    $('#divertBtn').addEventListener('click', function () {
      if (!state) return;
      var on = !state.capacity.diversion_active;
      if (on && !window.confirm('Put your hospital on diversion? Crews will still see your cases, marked as diverting.')) return;
      state.capacity.diversion_active = on; paintCapacity(); publishCapacity('diversion_active');
    });
    $('#soundBtn').addEventListener('click', function () {
      if (!state) return;
      state.sound = !state.sound;
      this.setAttribute('aria-pressed', state.sound ? 'true' : 'false');
      this.setAttribute('aria-label', state.sound ? 'New-case sound on' : 'New-case sound off');
      $('#soundWaves').style.display = state.sound ? '' : 'none';
      if (state.sound) beep();
    });
    $('#signOutBtn').addEventListener('click', function () { window.GHSignOut(); });
    $('#historyBtn').addEventListener('click', history);
    /* Side rail tabs (Capacity · Today): a gold-and-navy pill slides to the
       chosen tab, and the panel glides in from the side it came from. */
    var tabs = $$('.side-tabs [data-side]'), bar = $('.side-tabs');
    if (bar) bar.style.setProperty('--n', tabs.length);
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () {
        var from = tabs.findIndex(function (t) { return t.getAttribute('aria-selected') === 'true'; });
        if (from === i) return;
        bar.style.setProperty('--i', i);
        tabs.forEach(function (t) { t.setAttribute('aria-selected', t === tab ? 'true' : 'false'); });
        $$('[data-side-pane]').forEach(function (p) {
          var show = p.dataset.sidePane === tab.dataset.side;
          p.hidden = !show;
          if (show) { p.classList.remove('slide-l', 'slide-r'); void p.offsetWidth; p.classList.add(i > from ? 'slide-r' : 'slide-l'); }
        });
      });
    });
    /* The account menu: name, Security, Sign out — out of the way until needed. */
    var acctBtn = $('#acctBtn'), acctMenu = $('#acctMenu');
    var closeAcct = function () { if (acctMenu && !acctMenu.hidden) { acctMenu.hidden = true; acctBtn.setAttribute('aria-expanded', 'false'); } };
    if (acctBtn) {
      acctBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = acctMenu.hidden;
        acctMenu.hidden = !open; acctBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) { var first = acctMenu.querySelector('button'); if (first) first.focus(); }
      });
      document.addEventListener('click', function (e) { if (!e.target.closest || !e.target.closest('#acctMenu')) closeAcct(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeAcct(); } });
      /* Sound is a switch: the menu stays open to show it change. */
      acctMenu.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && b.id !== 'soundBtn') closeAcct(); });
    }
    /* Transfer sheet. */
    $('#sheetBody').addEventListener('click', function (e) {
      if (!state || !e.target) return;
      if (e.target.id === 'txSend') transferSend(e.target);
      if (e.target.id === 'txCancel') GH.closeSheet();
    });
    $('#sheetBody').addEventListener('input', function (e) {
      if (!e.target || e.target.id !== 'txSearch') return;
      var q = e.target.value.trim().toLowerCase();
      $$('#txList .tx-dest').forEach(function (l) { l.hidden = !!q && l.dataset.name.indexOf(q) === -1; });
    });
    if ($('#opsMapFit')) $('#opsMapFit').addEventListener('click', function () { if (state && state.ov) { state.ov.userAt = 0; state.selected = null; markSelected(); ovFit(true); } });
    if ($('#securityBtn')) $('#securityBtn').addEventListener('click', function () { if (window.GHSecurity) window.GHSecurity.open(); });
    if ($('#teamsBtn')) $('#teamsBtn').addEventListener('click', function () { if (state) { var m = $('#acctMenu'); if (m) m.hidden = true; teamsEditor(); } });
    if ($('#filterBtn')) $('#filterBtn').addEventListener('click', function () { if (state) { var m = $('#acctMenu'); if (m) m.hidden = true; filterSheet(); } });
    if ($('#pushBtn')) $('#pushBtn').addEventListener('click', function () { if (state && window.GHPush) { var m = $('#acctMenu'); if (m) m.hidden = true; window.GHPush.sheet(state.filter, (state.profile || {}).team_labels); } });
  }

  /* The hospital's own logo when one is set, else its monogram. Identity
     comes from the server's answer for this login, never from the page. */
  function paintHospitalMark(hospital) {
    var el = $('#hospLogo'); if (!el) return;
    var logo = hospital && hospital.logo_url;
    el.classList.toggle('is-monogram', !logo);
    if (logo) {
      el.innerHTML = '';
      var img = document.createElement('img');
      img.alt = ''; img.src = logo;
      img.onerror = function () { el.classList.add('is-monogram'); el.textContent = GH.initials(hospital.name || 'ER'); };
      el.appendChild(img);
    } else el.textContent = GH.initials(hospital ? hospital.name : 'ER');
  }

  function start(account, hospital) {
    stop();
    state = freshState(account, hospital);
    bindOnce();
    $('#hospName').textContent = hospital ? hospital.name : 'ER desk';
    $('#hospMeta').textContent = hospital ? [hospital.district, hospital.state, 'ID ' + hospital.hospital_id].filter(Boolean).join(' · ') : '';
    $('#acctName').textContent = account.username;
    $('#acctInitials').textContent = GH.initials(hospital ? hospital.name : account.username);
    paintHospitalMark(hospital);
    state.here = hospital && hospital.lat != null && hospital.lng != null
      ? { lat: Number(hospital.lat), lng: Number(hospital.lng), source: 'directory', coord_source: hospital.coord_source || null, reason: 'NO_DESK_FIX' } : null;
    paint(); paintCapacity(); paintHere();
    refreshQueue(); loadCapacity(); loadNearby(); loadNumbers(); loadToday(); loadProfile(); tickClock();
    GH.api('/desk/me').then(function (b) { if (state && b && b.location && !state.sentFix) { state.here = b.location; paintHere(); paint(); } }).catch(function () {});
    startDeskLocation();
    connect();
    state.timers.push(setInterval(refreshQueue, 10000));
    state.timers.push(setInterval(loadNumbers, 60000));
    state.timers.push(setInterval(loadToday, 60000));
    state.timers.push(setInterval(function () {
      $$('.countdown[data-expires]').forEach(function (el) {
        var text = countdown(el.dataset.expires); el.textContent = text;
        var ms = new Date(el.dataset.expires).getTime() - Date.now();
        el.classList.toggle('is-urgent', ms < 60000);
      });
      paintCapacityAge();
      tickLive();
      tickClock();
      tickOffload();
    }, 1000));
  }
  /* Re-word each en-route statement every second (ages, staleness) without
     re-rendering the cards — maps and focus stay put. */
  function tickLive() {
    if (!state) return;
    Object.keys(state.active).forEach(function (code) {
      var c = state.active[code], el = state.els[code];
      if (!el || c.status === 'ARRIVED') return;
      var st = statement(c), line = $('.live-line', el);
      if (line) { line.className = 'live-line tone-' + st.tone; $('.txt', line).textContent = st.text; }
      var fix = $('.stat-fix .v', el);
      if (fix && c.last_position && c.last_position.at) fix.textContent = duration(Math.max(0, Date.now() - Date.parse(c.last_position.at)));
      checkNear(c, st);
    });
  }
  /* "Arriving in 1:45" — one bar for the soonest ambulance within two
     minutes, one distinct chime per case. */
  function tickArriving() {
    var bar = $('#arrivingBar'); if (!bar) return;
    var best = null;
    Object.keys(state.active).forEach(function (code) {
      var c = state.active[code]; if (c.status === 'ARRIVED') return;
      var p = c.last_position; if (!p || !p.at) return;
      var e = etaChoice(c, Date.now() - Date.parse(p.at) <= 30000); if (!e) return;
      var secs = Math.round(e.min * 60 - (Date.now() - Date.parse(p.at)) / 1000);
      if (secs > 120) return;
      if (!best || secs < best.secs) best = { c: c, secs: Math.max(0, secs) };
    });
    bar.hidden = !best;
    if (!best) return;
    var c = best.c, x = c.extras || {};
    var mm = Math.floor(best.secs / 60), ss = String(best.secs % 60).padStart(2, '0');
    bar.className = 'arriving-bar arr-' + (c.priority_now || c.priority || 'GREEN');
    bar.innerHTML = '<b class="arr-time">' + (best.secs ? mm + ':' + ss : 'now') + '</b><span><b>' + esc(c.chief_complaint || 'Emergency') + '</b> · <span class="mono">' + esc(c.case_code) + '</span>' +
      (x.bay ? ' · Bay <b>' + esc(x.bay) + '</b>' : ' · <button type="button" class="c-btn-link" data-act="bay" data-cc="' + esc(c.case_code) + '">assign a bay</button>') + '</span><span class="arr-k">Arriving</span>';
    if (!state.arrivingSeen[c.case_code]) { state.arrivingSeen[c.case_code] = true; if (state.sound) tones([523, 659, 784, 1047], 0.2); }
  }
  function tickOffload() {
    $$('[data-offload]').forEach(function (el) {
      var t = Date.parse(el.dataset.offload); if (!isFinite(t)) return;
      var m = Math.floor((Date.now() - t) / 60000), s = Math.floor((Date.now() - t) / 1000) % 60;
      var clock = $('.offload-clock', el); if (clock) clock.textContent = m + ':' + String(s).padStart(2, '0');
      el.classList.toggle('is-late', m >= 30);
    });
    tickArriving();
  }
  /* v10: numbers from the hospital's own system say so. */
  function capSource(c) { return c && (c.source === 'hl7' || c.source === 'fhir') ? 'From your hospital system (' + c.source.toUpperCase() + ') · ' : ''; }
  function paintCapacityAge() { if (state && state.capacity.updated_at) $('#capUpdated').textContent = capSource(state.capacity) + 'updated ' + GH.ago(state.capacity.updated_at); }

  function stop() {
    if (!state) return;
    state.timers.forEach(function (t) { clearInterval(t); clearTimeout(t); });
    if (state.socket) { try { state.socket.disconnect(); } catch (_) {} }
    if (state.geoWatch != null) { try { window.navigator.geolocation.clearWatch(state.geoWatch); } catch (_) {} }
    Object.keys(state.maps).forEach(destroyMap);
    if (state.ov) { try { if (state.ov.ro) state.ov.ro.disconnect(); state.ov.map.remove(); } catch (_) {} state.ov = null; }
    Object.keys(state.els).forEach(function (k) { state.els[k].remove(); });
    state = null;
  }

  window.GHBoard = { start: start, stop: stop, _band: band, paintHospitalMark: function (h) { if (state) paintHospitalMark(h); } };
})();
