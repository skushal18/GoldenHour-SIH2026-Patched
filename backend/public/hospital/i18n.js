/* ============================================================================
   GoldenHour language layer — English, ಕನ್ನಡ, हिन्दी, தமிழ், తెలుగు, मराठी.

   The pages are written in English. In another language, every text node
   and the placeholder / aria-label / title attributes are looked up in that
   language's dictionary (exact English phrase → translation) and in a few
   patterns for sentences with numbers or names in them. New content is
   translated as it appears (MutationObserver), and switching back restores
   the English exactly. Case codes, names, numbers and anything marked .mono
   or [data-no-i18n] are never touched.

   Dictionaries:
     Kannada   window.GH_KN / GH_KN_PATTERNS (i18n-kn.js, loaded with the page)
     others    window.GH_LANGS[code] = { dict, patterns } (i18n-<code>.js,
               fetched the first time that language is chosen)
   The same file runs in the ambulance app, the ER desk and the admin
   console; each ships its own dictionary files next to it.

   [data-lang-toggle] opens a small language menu; [data-lang-choice="hi"]
   picks a language directly.
   ========================================================================== */
(function () {
  'use strict';
  var KEY = 'goldenhour.lang';
  var LANGS = [
    { code: 'en', name: 'English' }, { code: 'kn', name: 'ಕನ್ನಡ' }, { code: 'hi', name: 'हिन्दी' },
    { code: 'ta', name: 'தமிழ்' }, { code: 'te', name: 'తెలుగు' }, { code: 'mr', name: 'मराठी' },
  ];
  var CODES = LANGS.map(function (l) { return l.code; });
  var ATTRS = ['placeholder', 'aria-label', 'title'];
  var SKIP = 'script,style,svg,code,.mono,[data-no-i18n],textarea,.leaflet-container';
  var orig = new WeakMap(), wrote = new WeakMap(), attrOrig = new WeakMap(), attrWrote = new WeakMap();
  var lang = 'en';
  try { var saved = localStorage.getItem(KEY); if (CODES.indexOf(saved) !== -1) lang = saved; } catch (_) {}
  var BASE = (function () {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/[^/]*$/, '') : '';
  })();

  function pack(code) {
    if (code === 'kn') return { dict: window.GH_KN || {}, patterns: window.GH_KN_PATTERNS || [] };
    var all = window.GH_LANGS || {};
    return all[code] || null;
  }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  /* Translate one phrase (keeping its surrounding whitespace) into the current language, or null. */
  function tr(s) {
    if (s == null || lang === 'en') return null;
    var p = pack(lang); if (!p) return null;
    var t = String(s).replace(/\s+/g, ' ').trim();
    if (!t || !/[A-Za-z]/.test(t)) return null;
    if (has(p.dict, t)) return String(s).replace(/\S[\s\S]*\S|\S/, p.dict[t]);
    var pats = p.patterns || [];
    for (var i = 0; i < pats.length; i++) {
      var re = pats[i][0];
      if (re.test(t)) { re.lastIndex = 0; return String(s).replace(/\S[\s\S]*\S|\S/, t.replace(re, pats[i][1])); }
    }
    return null;
  }
  function skip(el) { return !el || (el.closest && el.closest(SKIP)); }

  function doText(node) {
    var el = node.parentElement; if (skip(el)) return;
    var cur = node.nodeValue;
    if (wrote.get(node) !== cur) orig.set(node, cur);           /* the page changed it: that is the new English */
    var en = orig.get(node); if (en == null) return;
    var want = lang !== 'en' ? (tr(en) || en) : en;
    if (cur !== want) { node.nodeValue = want; }
    wrote.set(node, want);
  }
  function doAttrs(el) {
    if (skip(el) && el.tagName !== 'TEXTAREA') return;
    var o = attrOrig.get(el) || {}, w = attrWrote.get(el) || {};
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i]; if (!el.hasAttribute(a)) continue;
      var cur = el.getAttribute(a);
      if (w[a] !== cur) o[a] = cur;
      var want = lang !== 'en' ? (tr(o[a]) || o[a]) : o[a];
      if (cur !== want) el.setAttribute(a, want);
      w[a] = want;
    }
    attrOrig.set(el, o); attrWrote.set(el, w);
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (root.closest && root.closest(SKIP)) return; doAttrs(root); }
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    var n; while ((n = tw.nextNode())) { if (n.nodeType === 3) doText(n); else if (!skip(n)) doAttrs(n); }
  }

  var queued = [], scheduled = false, anyTranslated = false;
  function flush() { scheduled = false; var list = queued; queued = []; for (var i = 0; i < list.length; i++) walk(list[i]); }
  var mo = window.MutationObserver ? new MutationObserver(function (muts) {
    if (lang === 'en' && !anyTranslated) return;
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === 'childList') for (var j = 0; j < m.addedNodes.length; j++) queued.push(m.addedNodes[j]);
      else if (m.type === 'characterData') queued.push(m.target);
      else if (m.type === 'attributes') queued.push(m.target);
    }
    if (!scheduled) { scheduled = true; (window.queueMicrotask || setTimeout)(flush); }
  }) : null;

  function apply() {
    var root = document.documentElement;
    root.lang = lang;
    CODES.forEach(function (c) { root.classList.toggle('lang-' + c, c === lang); });
    root.classList.toggle('lang-indic', lang !== 'en');
    if (lang !== 'en') anyTranslated = true;
    walk(document.body);
    if (document.title) {
      if (!apply.title) apply.title = document.title;
      var tt = tr(apply.title);
      document.title = lang !== 'en' && tt ? tt : apply.title;
    }
  }
  /* Fetch a dictionary the first time its language is chosen. */
  var loading = {};
  function ensure(code, done) {
    if (code === 'en' || pack(code)) return done(true);
    if (loading[code]) { loading[code].push(done); return; }
    loading[code] = [done];
    var s = document.createElement('script');
    s.src = BASE + 'i18n-' + code + '.js';
    s.async = true;
    var finish = function (ok) { var cbs = loading[code] || []; delete loading[code]; cbs.forEach(function (cb) { cb(ok); }); };
    s.onload = function () { finish(!!pack(code)); };
    s.onerror = function () { finish(false); };
    document.head.appendChild(s);
  }
  function set(l) {
    var want = CODES.indexOf(l) !== -1 ? l : 'en';
    ensure(want, function (ok) {
      lang = ok ? want : 'en';
      try { if (lang !== 'en') localStorage.setItem(KEY, lang); else localStorage.removeItem(KEY); } catch (_) {}
      apply(); paintToggles();
      try { document.dispatchEvent(new CustomEvent('gh:lang', { detail: { lang: lang } })); } catch (_) {}
    });
  }

  /* The small language menu behind every [data-lang-toggle]. */
  var menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function openMenu(anchor) {
    closeMenu();
    menu = document.createElement('div');
    menu.className = 'gh-lang-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-no-i18n', '');
    menu.style.cssText = 'position:fixed;z-index:100000;min-width:170px;padding:6px;border-radius:14px;background:#fff;color:#1b1b1f;' +
      'box-shadow:0 18px 40px -12px rgba(0,0,0,.35),0 0 0 1px rgba(0,0,0,.08);display:grid;gap:2px;font:inherit';
    LANGS.forEach(function (l) {
      var b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', l.code === lang ? 'true' : 'false');
      b.setAttribute('lang', l.code); b.setAttribute('data-lang-choice', l.code);
      b.textContent = l.name;
      b.style.cssText = 'all:unset;box-sizing:border-box;display:flex;align-items:center;min-height:44px;padding:0 14px;border-radius:10px;cursor:pointer;font-size:15px;' +
        (l.code === lang ? 'background:#F3EADF;font-weight:700' : '');
      b.addEventListener('mouseenter', function () { if (l.code !== lang) b.style.background = '#F7F3EE'; });
      b.addEventListener('mouseleave', function () { if (l.code !== lang) b.style.background = ''; });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    var r = anchor.getBoundingClientRect(), mw = menu.offsetWidth, mh = menu.offsetHeight;
    var left = Math.min(Math.max(8, r.left), window.innerWidth - mw - 8);
    var top = r.bottom + 6 + mh > window.innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6;
    menu.style.left = left + 'px'; menu.style.top = top + 'px';
    var first = menu.querySelector('[aria-checked="true"]') || menu.firstChild; if (first) first.focus();
  }
  function start() {
    if (mo) mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    if (lang !== 'en') set(lang);
    document.addEventListener('click', function (e) {
      var c = e.target.closest && e.target.closest('[data-lang-choice]');
      if (c) { e.preventDefault(); closeMenu(); set(c.getAttribute('data-lang-choice')); return; }
      var b = e.target.closest && e.target.closest('[data-lang-toggle]');
      if (b) { e.preventDefault(); e.stopPropagation(); if (menu) closeMenu(); else openMenu(b); return; }
      if (menu && !menu.contains(e.target)) closeMenu();
    }, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && menu) closeMenu(); });
    window.addEventListener('resize', closeMenu);
    paintToggles();
  }
  function nameOf(code) { for (var i = 0; i < LANGS.length; i++) if (LANGS[i].code === code) return LANGS[i].name; return 'English'; }
  function paintToggles() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-toggle]'), function (b) {
      b.setAttribute('data-no-i18n', '');
      b.setAttribute('aria-haspopup', 'menu');
      var label = b.querySelector('.lang-label') || b;
      label.textContent = lang === 'en' ? 'Language' : nameOf(lang);
      b.setAttribute('lang', lang);
      b.setAttribute('title', 'Language · भाषा · ಭಾಷೆ');
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-choice]'), function (b) {
      if (menu && menu.contains(b)) return;
      var on = b.getAttribute('data-lang-choice') === lang;
      b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.setAttribute('data-no-i18n', '');
    });
  }
  window.GHLang = { get: function () { return lang; }, set: set, languages: LANGS.slice(),
    t: function (s) { return lang !== 'en' ? (tr(s) || s) : s; }, apply: apply };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
