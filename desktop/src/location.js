/* Where this PC is, from Windows itself (Settings → Privacy → Location).
   Chromium's own answer needs a paid Google key, so ask Windows' location
   service through the .NET class every Windows has. One reading per call:
   { ok, lat, lng, accuracy_m } or { ok: false, denied }. */
'use strict';
const { execFile } = require('child_process');
const path = require('path');

const SCRIPT = [
  "$ErrorActionPreference='Stop'",
  '[Threading.Thread]::CurrentThread.CurrentCulture=[Globalization.CultureInfo]::InvariantCulture',
  'Add-Type -AssemblyName System.Device',
  '$w=New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::High)',
  '[void]$w.TryStart($true,[TimeSpan]::FromSeconds(5))',
  'for($i=0;$i -lt 50;$i++){',
  " if($w.Permission -eq 'Denied'){'denied';exit}",
  ' $c=$w.Position.Location',
  " if(-not $c.IsUnknown){'fix '+$c.Latitude.ToString()+' '+$c.Longitude.ToString()+' '+$c.HorizontalAccuracy.ToString();exit}",
  ' Start-Sleep -Milliseconds 500}',
  "'none'",
].join('\n');

let running = null;
function locate() {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, denied: false });
  if (running) return running;
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  running = new Promise(resolve => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 45000 }, (_err, out) => { running = null; resolve(parse(out)); });
  });
  return running;
}
function parse(out) {
  const line = String(out || '').trim().split(/\r?\n/).pop() || '';
  const m = /^fix (-?[\d.]+) (-?[\d.]+) ([\d.]+|NaN)$/.exec(line);
  if (!m) return { ok: false, denied: line === 'denied' };
  const lat = Number(m[1]), lng = Number(m[2]), acc = Number(m[3]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return { ok: false, denied: false };
  return { ok: true, lat, lng, accuracy_m: isFinite(acc) ? acc : null };
}
module.exports = { locate, parse };
