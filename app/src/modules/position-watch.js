/* Native plugin watch IDs are async; browser watch IDs are synchronous.
   Returning a cancel function immediately also handles arrival while the
   Android permission prompt / watch registration is still pending.

   `background` (optional, native only): the BackgroundGeolocation plugin.
   With it, Android keeps the GPS running when the crew switches apps or the
   screen locks, through a foreground service that shows a persistent
   "sharing your location" notification (Android requires one). If it cannot
   start, the ordinary foreground watch is used instead. */
export function toPosition(loc) {
  /* BackgroundGeolocation location → the browser's Position shape. */
  if (!loc) return null;
  return {
    coords: {
      latitude: loc.latitude, longitude: loc.longitude,
      accuracy: loc.accuracy == null ? null : loc.accuracy,
      speed: loc.speed == null ? null : loc.speed,
      heading: loc.bearing == null ? null : loc.bearing,
      altitude: loc.altitude == null ? null : loc.altitude,
    },
    timestamp: Number.isFinite(loc.time) ? loc.time : Date.now(),
  };
}

export function watchPosition({ native, plugin, geolocation, background, backgroundText, onPosition, onError, onMode }) {
  let cancelled = false, id = null, bgId = null;
  const options = { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000, minimumUpdateInterval: 10000, interval: 10000 };
  const clear = () => {
    if (bgId !== null) { Promise.resolve(background.removeWatcher({ id: bgId })).catch(() => {}); bgId = null; }
    if (id === null) return;
    if (native) Promise.resolve(plugin.clearWatch({ id })).catch(() => {});
    else geolocation.clearWatch(id);
    id = null;
  };
  const success = pos => { if (!cancelled) onPosition(pos); };
  const failure = err => { if (!cancelled) onError(err); };
  const mode = m => { if (!cancelled && onMode) onMode(m); };

  const foreground = async () => {
    const permission = await plugin.requestPermissions({ permissions: ['location'] });
    if (cancelled) return;
    if (permission.location !== 'granted') throw new Error('Allow precise location permission to share GPS.');
    id = await plugin.watchPosition(options, (pos, err) => err ? failure(err) : pos && success(pos));
    mode('foreground');
    if (cancelled) clear();
  };

  if (native && background) {
    Promise.resolve().then(async () => {
      const t = backgroundText || {};
      bgId = await background.addWatcher({
        backgroundTitle: t.title || 'GoldenHour is sharing your location',
        backgroundMessage: t.message || 'The hospital is following the ambulance. Tap to open GoldenHour.',
        requestPermissions: true, stale: false, distanceFilter: 10,
      }, (loc, err) => {
        if (err) { failure(err); return; }
        const pos = toPosition(loc);
        if (pos) success(pos);
      });
      if (cancelled) { clear(); return; }
      mode('background');
    }).catch(async err => {
      /* No background service (an old plugin, a refused notification):
         fall back to the foreground watch rather than to no GPS at all. */
      bgId = null;
      if (cancelled) return;
      try { await foreground(); } catch (e) { failure(e || err); }
    });
  } else if (native) {
    Promise.resolve().then(foreground).catch(failure);
  } else {
    try {
      if (!geolocation || !geolocation.watchPosition) throw new Error('Location service is unavailable.');
      id = geolocation.watchPosition(success, failure, options);
      mode('browser');
    } catch (err) { failure(err); }
  }
  return () => { cancelled = true; clear(); };
}
