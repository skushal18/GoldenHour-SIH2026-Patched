/* ============================================================================
   Case transfer on the real MySQL store (store/mysqlStore.js transfer()).

   Needs TEST_MYSQL_URL=mysql://user:pass@host:port/<db with "test" in its
   name>; without it the test is skipped (CI runs it against MySQL 8.4).

   Run:  TEST_MYSQL_URL=... node tests/transfer.mysql.test.js
   ========================================================================== */
'use strict';
const assert = require('assert');
const URL_ = process.env.TEST_MYSQL_URL;
if (!URL_) { console.log('\ncase transfer on MySQL\n  skipped — set TEST_MYSQL_URL to run'); process.exit(0); }
if (!/test/i.test(new URL(URL_).pathname)) { console.error('Refusing: the database name must contain "test".'); process.exit(1); }

const mysql = require('mysql2/promise');
const { ensureSchema } = require('../src/store/migrate');
const { createMysqlStore } = require('../src/store/mysqlStore');

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}

(async () => {
  const pool = mysql.createPool({ uri: URL_, allowPublicKeyRetrieval: /^(1|true|yes)$/i.test(process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL || '') });
  await ensureSchema(pool, { log() {}, warn() {} });
  const store = createMysqlStore(pool);
  const code = 'GH-TX-' + Date.now().toString().slice(-8);
  const t = (id, name, km) => ({ hospital_id: id, name, contact: null, lat: 12.9, lng: 77.6, distance_km: km, status: 'PENDING' });
  console.log('\ncase transfer on MySQL');
  try {
    await store.insertBroadcast({ case_code: code, priority: 'RED', expires_at: new Date(Date.now() + 180000).toISOString(),
      created_at: new Date().toISOString(), chief_complaint: 'Test', patient: { age: 40 }, targets: [t(901, 'Alpha', 1.2), t(902, 'Beta', 2.5)] });
    await store.claim(code, 901);

    await check('a hospital that did not accept cannot transfer', async () => {
      const r = await store.transfer(code, 902, [t(903, 'Gamma', 3.1)], new Date(Date.now() + 180000), { from_hospital_id: 902 });
      assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'NOT_YOURS');
    });
    await check('the accepting hospital transfers: case pending again, old target declined, new targets offered', async () => {
      const r = await store.transfer(code, 901, [t(902, 'Beta', 2.0), t(903, 'Gamma', 3.1)], new Date(Date.now() + 180000),
        { from_hospital_id: 901, from_name: 'Alpha', reason: 'no_bed', at: new Date().toISOString() });
      assert.strictEqual(r.ok, true);
      assert.strictEqual(r.record.status, 'PENDING'); assert.strictEqual(r.record.accepted_hospital_id, null);
      const by = id => r.record.targets.find(x => x.hospital_id === id);
      assert.strictEqual(by(901).status, 'DECLINED'); assert.strictEqual(by(902).status, 'PENDING'); assert.strictEqual(by(903).status, 'PENDING');
      assert.strictEqual(by(902).distance_km, 2);
      assert.strictEqual(r.record.transfers.length, 1); assert.strictEqual(r.record.transfers[0].reason, 'no_bed');
    });
    await check('the first hospital no longer lists it; a new target does', async () => {
      const a = await store.listForHospital(901);
      assert.ok(!a.some(x => x.case_code === code));
      const g = await store.listForHospital(903);
      assert.ok(g.some(x => x.case_code === code));
    });
    await check('first accept after the transfer wins, as for a new alert', async () => {
      assert.strictEqual((await store.claim(code, 903)).ok, true);
      assert.strictEqual((await store.claim(code, 902)).ok, false);
    });
  } finally {
    await pool.query('DELETE FROM broadcast_targets WHERE case_code=?', [code]);
    await pool.query('DELETE FROM broadcasts WHERE case_code=?', [code]);
    await pool.end();
  }
  console.log(`\n${failed ? 'FAIL' : 'PASS'} — ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
