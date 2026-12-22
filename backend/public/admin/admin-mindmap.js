/* ============================================================================
   A mind map of one level at a time (window.GHMindMap).

   The current place sits in the middle and its children flow out from it on
   curved branches; choosing one glides it to the middle and opens its own
   children. One level is always laid out to fit the width, so there is no
   panning or zooming to get lost in, and every node is a real button.

   show({ key, depth, centre: {label, count}, up, items: [{ id, label, count,
          quiet, leaf, tone, hint, act }] | null while they load })
   ========================================================================== */
(function () {
  'use strict';
  var GH = window.GH, esc = GH.esc, $ = GH.$;
  var stage = $('#mindStage'), now = null, chosen = null, timer = null;
  var HUES = [28, 200, 262, 152, 344, 44, 222, 176, 312, 96];
  var SVG = 'http://www.w3.org/2000/svg';
  function still() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function n(x) { return Number(x || 0).toLocaleString('en-IN'); }

  /* Where everything goes for this width. Wide: children on both sides, each
     side zigzagging between an inner and an outer column so that a branch to
     the outer one passes between two inner nodes. Narrow: the centre on top
     and two columns under it, the branches running down the gap between. */
  function layout(items, W) {
    var leaf = items.length && items[0].leaf, h = leaf ? 48 : 36, count = items.length, at = [];
    if (W < 760) {
      var w1 = Math.floor((W - 44) / 2), step1 = Math.max(h, 44) + 8, top = 128;
      items.forEach(function (_, i) {
        var left = i % 2 === 0;
        at.push({ x: left ? 0 : W - w1, y: top + Math.floor(i / 2) * step1, w: w1, h: Math.max(h, 44), side: left ? -1 : 1 });
      });
      return { H: top + Math.ceil(count / 2) * step1, cx: W / 2, cy: 46, cw: Math.min(220, W - 40), ch: 84, at: at, narrow: true };
    }
    var both = W >= 1060, cw = 178, ch = 104, gap = 70, far = 28;     /* centre → first column → second column */
    var w = Math.min(leaf ? 250 : 200, Math.floor(both ? (W - cw - (gap + far) * 2) / 4 : (W - cw - gap * 2) / 2));
    var per = Math.ceil(count / 2), step = both ? (h + 13) / 2 : h + 8;
    var H = Math.max(both ? 420 : 340, per * step + h + 20), cy = H / 2, cx = W / 2;
    items.forEach(function (_, i) {
      var right = i >= per, row = right ? i - per : i, rows = right ? count - per : per;
      var y = cy + (row - (rows - 1) / 2) * step, outer = both && row % 2 === 1;
      /* A gentle bow: the middle of each side reaches out furthest. */
      var t = rows > 1 ? Math.abs(row / (rows - 1) * 2 - 1) : 0, reach = cw / 2 + gap + (outer ? w + far : 0);
      var spare = W / 2 - (cw / 2 + gap + w + (both ? far + w : 0)), bow = Math.min(46, Math.max(0, spare)) * (1 - t * t);
      var near = cx + (right ? 1 : -1) * (reach + bow);
      at.push({ x: right ? near : near - w, y: y - h / 2, w: w, h: h, side: right ? 1 : -1, bend: cx + (right ? 1 : -1) * (cw / 2 + gap + bow) });
    });
    return { H: H, cx: cx, cy: cy, cw: cw, ch: ch, at: at };
  }
  function curve(L, p) {
    var y = p.y + p.h / 2, x = p.side < 0 ? p.x + p.w : p.x;
    if (L.narrow) return 'M' + L.cx + ' ' + L.cy + ' C' + L.cx + ' ' + (y - 40) + ' ' + L.cx + ' ' + y + ' ' + x + ' ' + y;
    /* Curve as far as the first column, then straight on between its nodes. */
    var from = L.cx + p.side * L.cw / 2 * 0.8, dx = p.bend - from;
    return 'M' + from + ' ' + L.cy + ' C' + (from + dx * 0.62) + ' ' + L.cy + ' ' + (from + dx * 0.45) + ' ' + y + ' ' + p.bend + ' ' + y + ' L' + x + ' ' + y;
  }

  function draw(d, animate) {
    var items = d.items || [], W = stage.clientWidth, L = layout(items, W);
    var most = items.reduce(function (m, i) { return Math.max(m, i.count || 0); }, 1);
    var refocus = stage.contains(document.activeElement);
    stage.className = 'mind-stage'; stage.style.height = L.H + 'px';
    stage.innerHTML = '<svg class="mind-lines" aria-hidden="true"></svg>';
    var svg = stage.firstChild, moves = [];

    var c = document.createElement(d.up ? 'button' : 'div');
    c.className = 'mind-centre';
    if (d.up) { c.type = 'button'; c.addEventListener('click', d.up); c.setAttribute('aria-label', d.centre.label + ', ' + n(d.centre.count) + '. Go back one level'); }
    c.style.width = L.cw + 'px'; c.style.minHeight = L.ch + 'px';
    c.innerHTML = '<b>' + esc(d.centre.label) + '</b><span>' + n(d.centre.count) + '</span>' + (d.up ? '<small>‹ Back</small>' : '<small>hospitals</small>');
    stage.appendChild(c);
    c.style.transform = 'translate(' + (L.cx - L.cw / 2) + 'px,' + (L.cy - c.offsetHeight / 2) + 'px)';

    items.forEach(function (it, i) {
      var p = L.at[i], hue = HUES[i % HUES.length], wait = Math.min(i * 9, 260);
      var line = document.createElementNS(SVG, 'path');
      line.setAttribute('d', curve(L, p)); line.setAttribute('pathLength', '1');
      line.setAttribute('stroke', 'hsl(' + hue + ' 62% 58%)');
      line.setAttribute('stroke-width', it.leaf ? 1.8 : (1.6 + 4.4 * Math.sqrt((it.count || 0) / most)).toFixed(1));
      if (it.quiet) line.setAttribute('class', 'is-quiet');
      line.style.transitionDelay = wait + 'ms';
      svg.appendChild(line);

      var b = document.createElement('button');
      b.type = 'button'; b.title = it.label;
      b.className = 'mind-node' + (it.leaf ? ' mind-leaf' : '') + (it.quiet ? ' is-quiet' : '');
      b.style.cssText = 'width:' + p.w + 'px;height:' + p.h + 'px;--tint:hsl(' + hue + ' 55% 78%);--deep:hsl(' + hue + ' 60% 30%);--wash:hsl(' + hue + ' 80% 96%)';
      b.innerHTML = it.leaf ? '<i class="t-' + it.tone + '" aria-hidden="true"></i><span>' + esc(it.label) + '</span><em class="sr-only">, ' + esc(it.hint) + '</em>'
        : '<span>' + esc(it.label) + '</span><b>' + n(it.count) + '</b>';
      b.style.transitionDelay = wait + 'ms';
      var home = 'translate(' + p.x + 'px,' + p.y + 'px)';
      b.style.transform = animate ? 'translate(' + (L.cx - p.w / 2) + 'px,' + (L.cy - p.h / 2) + 'px) scale(.4)' : home;
      moves.push(function () { b.style.transform = home; });
      var hot = function (on) { return function () { line.classList.toggle('is-hot', on); }; };
      b.addEventListener('mouseenter', hot(true)); b.addEventListener('mouseleave', hot(false));
      b.addEventListener('focus', hot(true)); b.addEventListener('blur', hot(false));
      b.addEventListener('click', function () { if (!it.leaf) chosen = b; it.act(); });
      stage.appendChild(b);
    });
    if (d.items && !items.length) { var none = document.createElement('p'); none.className = 'table-empty mind-none'; none.textContent = 'No hospital here matches the filters.'; stage.appendChild(none); }
    if (refocus && d.up) c.focus({ preventScroll: true });
    if (!animate) { stage.classList.add('is-open'); return; }
    stage.getBoundingClientRect();                         /* start from the centre, then flow out */
    requestAnimationFrame(function () {
      stage.classList.add('is-open'); moves.forEach(function (m) { m(); });
      setTimeout(function () { Array.prototype.forEach.call(stage.querySelectorAll('.mind-node'), function (b) { b.style.transitionDelay = '0ms'; }); }, 900);
    });
  }

  function show(d) {
    var same = now && now.key === d.key, from = chosen, moving = !same && !still() && stage.clientWidth > 0;
    chosen = null; now = d;
    clearTimeout(timer);
    if (!stage.clientWidth) return;                         /* the tab is closed: drawn when it opens */
    if (!moving || !from || !stage.contains(from)) { draw(d, moving); return; }
    /* The chosen node glides to the middle while the others fade. */
    var box = stage.getBoundingClientRect(), b = from.getBoundingClientRect(), c = stage.querySelector('.mind-centre').getBoundingClientRect();
    from.classList.add('is-chosen'); stage.classList.add('is-leaving');
    from.style.transform = 'translate(' + (c.left - box.left + c.width / 2 - b.width / 2) + 'px,' + (c.top - box.top + c.height / 2 - b.height / 2) + 'px)';
    timer = setTimeout(function () { draw(now, true); }, 330);
  }

  var last = 0, wait = null;
  if (window.ResizeObserver) new ResizeObserver(function () {
    var w = stage.clientWidth;
    if (!w || !now || w === last) return;
    var first = !last; last = w;
    clearTimeout(wait);
    wait = setTimeout(function () { draw(now, first && !still()); }, first ? 0 : 120);
  }).observe(stage);

  window.GHMindMap = { show: show };
})();
