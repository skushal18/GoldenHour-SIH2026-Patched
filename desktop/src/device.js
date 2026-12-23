/* This PC's identity for the ER desk: a key pair made here on first use. The
   private half is sealed by Windows (DPAPI) for this Windows user on this PC,
   so the file is useless when copied to another one; the page can ask for a
   signature but never gets the key. */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let asked = null;
async function load(dir, store) {
  const file = path.join(dir, 'device.key');
  if (!(await store.isAsyncEncryptionAvailable())) {
    /* Windows can always seal it; without that there is no identity. Only a
       developer's machine without a keyring falls through. */
    if (process.platform === 'win32') return null;
    if (store.setUsePlainTextEncryption) store.setUsePlainTextEncryption(true);
  }
  try {
    const open = await store.decryptStringAsync(fs.readFileSync(file));
    return crypto.createPrivateKey({ key: Buffer.from(open.result, 'base64'), format: 'der', type: 'pkcs8' });
  } catch (_) { /* first start, or a file from another PC: a new identity */ }
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const sealed = await store.encryptStringAsync(privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file + '.tmp', sealed); fs.renameSync(file + '.tmp', file);
  return privateKey;
}
function key(dir, store) { if (!asked) { asked = load(dir, store); asked.then(k => { if (!k) asked = null; }, () => { asked = null; }); } return asked; }

async function publicKey(dir, store) {
  try {
    const k = await key(dir, store); if (!k) return null;
    const { x, y } = crypto.createPublicKey(k).export({ format: 'jwk' });
    return { kty: 'EC', crv: 'P-256', x, y };
  } catch (_) { return null; }
}
/* Signs only what the ER desk's sign-in uses. */
async function sign(dir, store, text) {
  if (typeof text !== 'string' || text.length > 400 || !/^goldenhour-(device|proof)-v1\n/.test(text)) return null;
  const k = await key(dir, store); if (!k) return null;
  return crypto.sign('sha256', Buffer.from(text), { key: k, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}
module.exports = { publicKey, sign, reset: () => { asked = null; } };
