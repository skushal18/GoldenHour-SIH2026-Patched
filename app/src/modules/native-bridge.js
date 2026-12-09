/* ============================================================================
   Native helpers for trips that run with the app in the background.

   - BackgroundGeolocation: GPS through an Android foreground service, so the
     hospital keeps seeing the ambulance when the crew switches apps.
   - nativeFetch: a fetch() lookalike over Capacitor's native HTTP. After five
     minutes in the background Android throttles the WebView's own requests;
     native ones keep going, so background position reports use this.
   - notify(): a phone notification (Android notification shade, or the
     browser's Notification in the web app) for what happens while the crew
     is not looking: accepted, a message from the ER, a bay, a transfer.
   ========================================================================== */
import { registerPlugin, CapacitorHttp } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');

/** fetch(url, { method, headers, body, signal }) over native HTTP; resolves to { ok, status, json() }. */
export function nativeFetch(url, opts) {
  const o = opts || {};
  let data;
  if (o.body != null) { try { data = JSON.parse(o.body); } catch (_) { data = o.body; } }
  const req = CapacitorHttp.request({ url, method: o.method || 'GET', headers: o.headers || {}, data, connectTimeout: 8000, readTimeout: 8000 });
  return req.then(res => {
    const body = res.data;
    return { ok: res.status >= 200 && res.status < 300, status: res.status,
      json: () => Promise.resolve(typeof body === 'string' ? (() => { try { return JSON.parse(body); } catch (_) { return {}; } })() : (body || {})) };
  });
}

let nextId = 1;
let permission = null;   // 'granted' | 'denied' | null (not asked yet)

/** Ask once, at the start of a trip (Android 13+ also needs it for the GPS notification). */
export async function prepareNotifications(native) {
  try {
    if (native) {
      const p = await LocalNotifications.checkPermissions();
      permission = p.display === 'granted' ? 'granted' : (await LocalNotifications.requestPermissions()).display;
      try { await LocalNotifications.createChannel({ id: 'trip', name: 'Trip updates', description: 'Accepted, messages from the ER, bay and transfers', importance: 5, vibration: true }); } catch (_) {}
    } else if (typeof Notification !== 'undefined') {
      permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    }
  } catch (_) { permission = 'denied'; }
  return permission;
}

/** Show a notification now. Never throws. */
export async function notify(native, title, body) {
  try {
    if (permission !== 'granted') return false;
    if (native) {
      await LocalNotifications.schedule({ notifications: [{ id: (nextId++ % 100000) + 1, title, body, channelId: 'trip', smallIcon: 'ic_stat_goldenhour' }] });
    } else if (typeof Notification !== 'undefined') {
      new Notification(title, { body, tag: 'goldenhour-trip-' + nextId++ });
    }
    return true;
  } catch (_) { return false; }
}
