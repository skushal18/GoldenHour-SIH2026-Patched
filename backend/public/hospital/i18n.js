/* ============================================================================
   GoldenHour language layer — English / ಕನ್ನಡ (Kannada).

   The pages are written in English. In Kannada, every text node and the
   placeholder / aria-label / title attributes are looked up in a dictionary
   (window.GH_KN, exact English phrase → Kannada) and in a few patterns for
   sentences with numbers or names in them (window.GH_KN_PATTERNS). New
   content is translated as it appears (MutationObserver), and switching
   back restores the English exactly. Case codes, names, numbers and
   anything marked .mono or [data-no-i18n] are never touched.

   The same file runs in the ambulance app, the ER desk and the admin
   console; each loads its own dictionary file first.
   ========================================================================== */
(function () {
  'use strict';
  var KEY = 'goldenhour.lang';
  var ATTRS = ['placeholder', 'aria-label', 'title'];
  var SKIP = 'script,style,svg,code,.mono,[data-no-i18n],textarea,.leaflet-container';
  var orig = new WeakMap(), wrote = new WeakMap(), attrOrig = new WeakMap(), attrWrote = new WeakMap();
  var lang = 'en';
  try { lang = localStorage.getItem(KEY) === 'kn' ? 'kn' : 'en'; } catch (_) {}

  function dict() { return window.GH_KN || {}; }
  function patterns() { return window.GH_KN_PATTERNS || []; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  /* Translate one phrase (keeping its surrounding whitespace), or null. */
  function tr(s) {
    if (s == null) return null;
    var t = String(s).replace(/\s+/g, ' ').trim();
    if (!t || !/[A-Za-z]/.test(t)) return null;
    var d = dict();
    if (has(d, t)) return String(s).replace(/\S[\s\S]*\S|\S/, d[t]);
    var p = patterns();
    for (var i = 0; i < p.length; i++) {
      var re = p[i][0];
      if (re.test(t)) { re.lastIndex = 0; return String(s).replace(/\S[\s\S]*\S|\S/, t.replace(re, p[i][1])); }
    }
    return null;
  }
  function skip(el) { return !el || (el.closest && el.closest(SKIP)); }

  function doText(node) {
    var el = node.parentElement; if (skip(el)) return;
    var cur = node.nodeValue;
    if (wrote.get(node) !== cur) orig.set(node, cur);           /* the page changed it: that is the new English */
    var en = orig.get(node); if (en == null) return;
    var want = lang === 'kn' ? (tr(en) || en) : en;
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
      var want = lang === 'kn' ? (tr(o[a]) || o[a]) : o[a];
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

  var queued = [], scheduled = false;
  function flush() { scheduled = false; var list = queued; queued = []; for (var i = 0; i < list.length; i++) walk(list[i]); }
  var mo = window.MutationObserver ? new MutationObserver(function (muts) {
    if (lang !== 'kn' && !anyTranslated) return;
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === 'childList') for (var j = 0; j < m.addedNodes.length; j++) queued.push(m.addedNodes[j]);
      else if (m.type === 'characterData') queued.push(m.target);
      else if (m.type === 'attributes') queued.push(m.target);
    }
    if (!scheduled) { scheduled = true; (window.queueMicrotask || setTimeout)(flush); }
  }) : null;
  var anyTranslated = false;

  function apply() {
    document.documentElement.lang = lang === 'kn' ? 'kn' : 'en';
    document.documentElement.classList.toggle('lang-kn', lang === 'kn');
    if (lang === 'kn') anyTranslated = true;
    walk(document.body);
    if (document.title) { var tt = tr(document.title); if (lang === 'kn' && tt) { if (!apply.title) apply.title = document.title; document.title = tt; } else if (lang === 'en' && apply.title) document.title = apply.title; }
  }
  function set(l) {
    lang = l === 'kn' ? 'kn' : 'en';
    try { if (lang === 'kn') localStorage.setItem(KEY, 'kn'); else localStorage.removeItem(KEY); } catch (_) {}
    apply();
    try { document.dispatchEvent(new CustomEvent('gh:lang', { detail: { lang: lang } })); } catch (_) {}
  }
  function start() {
    if (mo) mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    if (lang === 'kn') apply();
    /* Any element with data-lang-toggle switches language and shows the other one's name. */
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-lang-toggle]');
      if (b) { e.preventDefault(); set(lang === 'kn' ? 'en' : 'kn'); paintToggles(); }
      var c = e.target.closest && e.target.closest('[data-lang-choice]');
      if (c) { set(c.getAttribute('data-lang-choice')); paintToggles(); }
    });
    paintToggles();
  }
  function paintToggles() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-toggle]'), function (b) {
      b.setAttribute('data-no-i18n', '');
      var label = b.querySelector('.lang-label') || b;
      label.textContent = lang === 'kn' ? 'English' : 'ಕನ್ನಡ';
      b.setAttribute('lang', lang === 'kn' ? 'en' : 'kn');
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-choice]'), function (b) {
      var on = b.getAttribute('data-lang-choice') === lang;
      b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.setAttribute('data-no-i18n', '');
    });
  }
  window.GHLang = { get: function () { return lang; }, set: set, t: function (s) { return lang === 'kn' ? (tr(s) || s) : s; }, apply: apply };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
