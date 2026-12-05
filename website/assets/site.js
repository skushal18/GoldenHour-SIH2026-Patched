/* GoldenHour product site — interactions and animations. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var G = window.gsap, ST = window.ScrollTrigger;
  var motion = !!(G && !reduce);
  if (motion && ST) G.registerPlugin(ST);

  /* ---------- Header ---------- */
  var head = $('.site-head');
  function onScroll() { if (head) head.classList.toggle('scrolled', window.scrollY > 8); }
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  var menu = $('#menuBtn');
  if (menu) {
    menu.addEventListener('click', function () {
      var open = !head.classList.contains('open');
      head.classList.toggle('open', open); menu.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    $$('#navLinks a').forEach(function (a) { a.addEventListener('click', function () { head.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && head.classList.contains('open')) { head.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); menu.focus(); } });
  }

  /* ---------- Reveal on scroll ---------- */
  var reveals = $$('[data-reveal]');
  if (motion && ST) {
    ST.batch(reveals, { start: 'top 88%', once: true, onEnter: function (els) { G.to(els, { opacity: 1, y: 0, duration: .9, ease: 'power3.out', stagger: .08, overwrite: true }); } });
  } else if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.style.transition = 'opacity .8s ease, transform .8s ease'; e.target.style.opacity = 1; e.target.style.transform = 'none'; io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -10% 0px' });
    reveals.forEach(function (el) { io.observe(el); });
  } else reveals.forEach(function (el) { el.style.opacity = 1; el.style.transform = 'none'; });

  /* ---------- Hero title ---------- */
  if (motion) {
    G.from('.hero h1 .line > span', { yPercent: 110, duration: 1.1, ease: 'power4.out', stagger: .12, delay: .1 });
    G.from('.hero .badge, .hero .lead, .hero-actions, .hero-meta', { opacity: 0, y: 20, duration: .9, ease: 'power3.out', stagger: .08, delay: .35 });
    G.from('.page-hero .eyebrow, .page-hero h1, .page-hero .lead', { opacity: 0, y: 26, duration: 1, ease: 'power3.out', stagger: .1, delay: .05 });
  }

  /* ---------- Hero city animation ---------- */
  var stage = $('#stage');
  if (stage) {
    var route = $('#routePath'), amb = $('#amb'), rings = $$('#rings circle');
    var pins = { h0: $('#h0'), h1: $('#h1'), h2: $('#h2'), h3: $('#h3'), h4: $('#h4'), h5: $('#h5') };
    var cards = { alert: $('.fc-alert'), accept: $('.fc-accept'), arrive: $('.fc-arrive') };
    var len = route.getTotalLength();
    function at(f) { var p = route.getPointAtLength(len * f); amb.setAttribute('transform', 'translate(' + p.x + ' ' + p.y + ')'); }
    function cls(id, c) { pins[id].classList.add(c); }
    function reset() {
      Object.keys(pins).forEach(function (k) { pins[k].classList.remove('lit', 'win', 'declined'); });
      route.style.strokeDashoffset = 1; at(0);
    }
    if (!motion) {
      Object.keys(pins).forEach(function (k) { pins[k].classList.add('lit'); });
      pins.h0.classList.add('win'); pins.h3.classList.add('declined'); route.style.strokeDashoffset = 0; at(.62);
    } else {
      var state = { f: 0 };
      var tl = G.timeline({ repeat: -1, repeatDelay: .6, onRepeat: reset, paused: true });
      tl.call(reset)
        .fromTo([cards.alert, cards.accept, cards.arrive], { opacity: 0, y: 16 }, { opacity: 0, y: 16, duration: .01 })
        .to(cards.alert, { opacity: 1, y: 0, duration: .6, ease: 'back.out(1.6)' }, .2);
      rings.forEach(function (r, i) {
        tl.fromTo(r, { attr: { r: 18 }, opacity: .9 }, { attr: { r: 330 }, opacity: 0, duration: 2.2, ease: 'power1.out' }, .5 + i * .45);
      });
      [['h2', .9], ['h4', 1.15], ['h1', 1.4], ['h3', 1.6], ['h0', 1.85], ['h5', 2.1]].forEach(function (p) { tl.call(cls, [p[0], 'lit'], p[1]); });
      tl.call(cls, ['h3', 'declined'], 2.9)
        .call(cls, ['h0', 'win'], 3.2)
        .to(cards.accept, { opacity: 1, y: 0, duration: .6, ease: 'back.out(1.6)' }, 3.25)
        .to(route, { strokeDashoffset: 0, duration: 1.3, ease: 'power2.inOut' }, 3.5)
        .fromTo(state, { f: 0 }, { f: 1, duration: 4, ease: 'power1.inOut', onUpdate: function () { at(state.f); } }, 4.6)
        .to(cards.arrive, { opacity: 1, y: 0, duration: .6, ease: 'back.out(1.6)' }, 7.4)
        .to([cards.alert, cards.accept, cards.arrive], { opacity: 0, y: -10, duration: .5, stagger: .08 }, 10.2)
        .to({}, { duration: .3 });
      /* Only animate while it is on screen. */
      if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { es.forEach(function (e) { e.isIntersecting ? tl.play() : tl.pause(); }); }).observe(stage);
      else tl.play();
      /* A little tilt with the mouse. */
      stage.addEventListener('pointermove', function (e) {
        var b = stage.getBoundingClientRect(), x = (e.clientX - b.left) / b.width - .5, y = (e.clientY - b.top) / b.height - .5;
        G.to(stage, { rotateY: x * 6, rotateX: -y * 6, transformPerspective: 1200, duration: .6, ease: 'power2.out' });
      });
      stage.addEventListener('pointerleave', function () { G.to(stage, { rotateY: 0, rotateX: 0, duration: .8, ease: 'power3.out' }); });
    }
  }

  /* ---------- Count-up ---------- */
  $$('[data-count]').forEach(function (el) {
    var to = parseFloat(el.dataset.count), dec = parseInt(el.dataset.dec || '0', 10), loc = el.dataset.locale || 'en-IN';
    var fmt = function (v) { return v.toLocaleString(loc, { minimumFractionDigits: dec, maximumFractionDigits: dec }); };
    if (!motion || !ST) { el.textContent = fmt(to); return; }
    var o = { v: 0 }; el.textContent = fmt(0);
    ST.create({ trigger: el, start: 'top 90%', once: true, onEnter: function () { G.to(o, { v: to, duration: 2, ease: 'power2.out', onUpdate: function () { el.textContent = fmt(dec ? o.v : Math.round(o.v)); } }); } });
  });

  /* ---------- Story steps ---------- */
  var steps = $$('.step'), layers = $$('.shot-layer');
  if (steps.length && 'IntersectionObserver' in window) {
    var stepIO = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var i = e.target.dataset.step;
        steps.forEach(function (s) { s.classList.toggle('on', s.dataset.step === i); });
        layers.forEach(function (l) { l.classList.toggle('on', l.dataset.layer === i); });
      });
    }, { rootMargin: '-45% 0px -45% 0px' });
    steps.forEach(function (s) { stepIO.observe(s); });
  }

  /* ---------- Videos: play when on screen, one at a time ---------- */
  var auto = $$('video[data-autoplay]');
  auto.forEach(function (v) { v.dataset.userPaused = ''; v.addEventListener('pause', function () { if (!v.dataset.sysPause) v.dataset.userPaused = '1'; v.dataset.sysPause = ''; }); v.addEventListener('play', function () { v.dataset.userPaused = ''; }); });
  if (auto.length && 'IntersectionObserver' in window && !reduce) {
    var vio = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var v = e.target;
        if (e.isIntersecting && e.intersectionRatio > .4) { if (!v.dataset.userPaused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); } }
        else if (!v.paused) { v.dataset.sysPause = '1'; v.pause(); }
      });
    }, { threshold: [0, .4, .8] });
    auto.forEach(function (v) { vio.observe(v); });
  }
  document.addEventListener('play', function (e) {
    $$('video').forEach(function (v) { if (v !== e.target && !v.paused) { v.dataset.sysPause = '1'; v.pause(); } });
  }, true);

  /* ---------- Demo chapters ---------- */
  $$('[data-player]').forEach(function (pl) {
    var v = $('video', pl), btns = $$('.chapters button', pl), bar = $('.player-bar i', pl);
    if (!v) return;
    var times = btns.map(function (b) { return parseFloat(b.dataset.t); });
    v.addEventListener('timeupdate', function () {
      var t = v.currentTime, cur = 0;
      for (var i = 0; i < times.length; i++) if (t >= times[i] - .05) cur = i;
      btns.forEach(function (b, i) { b.classList.toggle('on', i === cur); });
      if (bar && v.duration) bar.style.width = (100 * t / v.duration).toFixed(2) + '%';
    });
    btns.forEach(function (b) {
      b.addEventListener('click', function () { v.currentTime = parseFloat(b.dataset.t) + .05; var p = v.play(); if (p && p.catch) p.catch(function () {}); });
    });
  });

  /* ---------- Product tabs ---------- */
  var tabs = $$('.ptabs [role="tab"]');
  function selectTab(t, focus) {
    tabs.forEach(function (x) {
      var on = x === t; x.setAttribute('aria-selected', on ? 'true' : 'false'); x.tabIndex = on ? 0 : -1;
      var p = document.getElementById(x.getAttribute('aria-controls')); if (!p) return;
      p.hidden = !on;
      if (on && motion) G.fromTo(p.children, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: .55, ease: 'power3.out', stagger: .08 });
    });
    if (focus) t.focus();
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { selectTab(t); });
    t.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); selectTab(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length], true); }
    });
  });

  /* ---------- Card glow follows the mouse ---------- */
  $$('.fcard').forEach(function (c) {
    c.addEventListener('pointermove', function (e) { var b = c.getBoundingClientRect(); c.style.setProperty('--mx', (e.clientX - b.left) + 'px'); c.style.setProperty('--my', (e.clientY - b.top) + 'px'); });
  });

  /* ---------- Phones float a little ---------- */
  if (motion && ST) {
    $$('.phones-duo .phone').forEach(function (p, i) {
      G.to(p, { y: i ? -40 : 30, ease: 'none', scrollTrigger: { trigger: p, start: 'top bottom', end: 'bottom top', scrub: true } });
    });
    var sun = $('.cta-sun'); if (sun) G.fromTo(sun, { y: 120 }, { y: 0, ease: 'none', scrollTrigger: { trigger: '.cta', start: 'top bottom', end: 'bottom 60%', scrub: true } });
  }

  /* ---------- Showcase: filters + lightbox ---------- */
  var gal = $('#gal');
  if (gal) {
    var filters = $$('[data-filter]'), vidSec = $('[data-sec="videos"]'), shotSec = $('[data-sec="shots"]'), title = $('#shotsTitle');
    var names = { all: 'All screens', desk: 'ER desk', app: 'Ambulance app', admin: 'Admin console' };
    function applyFilter(k) {
      filters.forEach(function (f) { f.setAttribute('aria-pressed', f.dataset.filter === k ? 'true' : 'false'); });
      vidSec.hidden = false; shotSec.hidden = k === 'videos';
      $$('.vid', vidSec).forEach(function (v) { v.hidden = !(k === 'all' || k === 'videos' || v.dataset.cat === k); v.classList.toggle('wide', k === 'all' || k === 'videos' ? v.dataset.cat === 'all' || v.dataset.cat === 'admin' : true); });
      var shown = [];
      $$('.tile', gal).forEach(function (t) { var on = k === 'all' || k === 'videos' || t.dataset.cat === k || (k !== 'all' && t.dataset.cat === 'web' && false); t.hidden = !on; if (on) shown.push(t); });
      if (title) title.textContent = names[k] || 'All screens';
      if (motion) G.fromTo(shown, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: .45, stagger: .03, ease: 'power2.out' });
      try { history.replaceState(null, '', k === 'all' ? location.pathname : '#' + k); } catch (_) {}
    }
    filters.forEach(function (f) { f.addEventListener('click', function () { applyFilter(f.dataset.filter); }); });
    var start = (location.hash || '').slice(1); if (['videos', 'desk', 'app', 'admin'].indexOf(start) !== -1) applyFilter(start);

    var lb = $('#lb'), img = $('#lbImg'), lt = $('#lbTitle'), lc = $('#lbCap'), shots = window.GH_SHOTS || [], cur = 0, opener = null;
    function visible() { return $$('.tile', gal).filter(function (t) { return !t.hidden; }).map(function (t) { return parseInt($('[data-lb]', t).dataset.lb, 10); }); }
    function show(i) { var s = shots[i]; if (!s) return; cur = i; img.src = s.src; img.alt = s.title + ' — ' + s.cap; lt.textContent = s.title; lc.textContent = s.cap; }
    function open(i, btn) { opener = btn; show(i); lb.hidden = false; requestAnimationFrame(function () { lb.classList.add('open'); }); document.body.style.overflow = 'hidden'; $('[data-lb-close]', lb).focus(); }
    function close() { lb.classList.remove('open'); document.body.style.overflow = ''; setTimeout(function () { lb.hidden = true; }, 250); if (opener) opener.focus(); }
    function step(d) { var v = visible(), p = v.indexOf(cur); show(v[(p + d + v.length) % v.length]); }
    $$('[data-lb]', gal).forEach(function (b) { b.addEventListener('click', function () { open(parseInt(b.dataset.lb, 10), b); }); });
    $('[data-lb-close]', lb).addEventListener('click', close);
    $('[data-lb-prev]', lb).addEventListener('click', function () { step(-1); });
    $('[data-lb-next]', lb).addEventListener('click', function () { step(1); });
    lb.addEventListener('click', function (e) { if (e.target === lb || e.target.classList.contains('lb-fig')) close(); });
    document.addEventListener('keydown', function (e) {
      if (lb.hidden) return;
      if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'Tab') { var f = $$('button', lb); var i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
    });
  }

  /* ---------- Contact: compose an email to both of us ---------- */
  var form = $('#contactForm');
  if (form) form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!form.reportValidity()) return;
    var d = new FormData(form), name = (d.get('name') || '').trim(), org = (d.get('org') || '').trim(), topic = d.get('topic'), msg = (d.get('message') || '').trim();
    var subject = '[GoldenHour] ' + topic + ' — ' + name + (org ? ' (' + org + ')' : '');
    var body = msg + '\n\n— ' + name + (org ? '\n' + org : '');
    location.href = 'mailto:mihirmishra747@gmail.com,kushal.sentheel@gmail.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  });
})();
