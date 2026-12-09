/* Copies the video-call core (src/modules/rtc-call.js) to the ER desk as a
   plain script (backend/public/hospital/rtc-call.js). Run after editing:
     node app/scripts/sync-rtc.mjs
   tests/rtc.test.mjs fails when the two differ. */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url));
export function deskCopy(src) {
  const body = src.replace(/^export function createCall/m, 'function createCall');
  return '/* GENERATED from app/src/modules/rtc-call.js by app/scripts/sync-rtc.mjs — edit that file, not this one. */\n' +
    '(function () {\n\'use strict\';\n' + body + '\nwindow.GHRtc = { createCall: createCall };\n})();\n';
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const src = fs.readFileSync(path.join(here, '../src/modules/rtc-call.js'), 'utf8');
  fs.writeFileSync(path.join(here, '../../backend/public/hospital/rtc-call.js'), deskCopy(src));
  console.log('backend/public/hospital/rtc-call.js updated');
}
