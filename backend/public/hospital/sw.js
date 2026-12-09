/* ============================================================================
   GoldenHour ER desk — phone and browser alerts (service worker).

   The server sends a small JSON message through the browser's push service:
   { kind, title, body, case_code, priority, url }. We show it as a
   notification; RED alerts, "patient got worse" and "arriving" stay on screen
   until someone dismisses them. Tapping one opens (or focuses) the desk.

   Nothing is cached here: the desk always loads fresh from the server.
   ========================================================================== */
'use strict';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var m = {};
  try { m = e.data ? e.data.json() : {}; } catch (_) { m = { title: 'GoldenHour', body: e.data ? e.data.text() : '' }; }
  var urgent = m.priority === 'RED' || m.kind === 'worse' || m.kind === 'arriving';
  var tag = m.case_code ? m.case_code + ':' + (m.kind || 'alert') : 'goldenhour:' + (m.kind || 'alert');
  e.waitUntil(self.registration.showNotification(m.title || 'GoldenHour', {
    body: m.body || '',
    tag: tag,
    renotify: true,
    requireInteraction: urgent,
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-72.png',
    vibrate: urgent ? [300, 120, 300, 120, 300] : [200],
    timestamp: Date.now(),
    data: { url: m.url || './', case_code: m.case_code || null },
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url.indexOf(self.registration.scope) === 0 && 'focus' in list[i]) return list[i].focus();
    }
    return self.clients.openWindow ? self.clients.openWindow(target) : null;
  }));
});
