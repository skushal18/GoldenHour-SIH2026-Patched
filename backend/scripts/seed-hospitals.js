#!/usr/bin/env node
/* ============================================================================
   Loads hospitals into MySQL (creating the schema first if it is missing):
   the whole national list, data/hospitals/india_hospitals.csv — or, with
   --starter (or HOSPITAL_SCOPE=starter), only the 100 whose ids are in
   data/hospitals/network_hospitals.csv.

   Repeatable: a hospital already in the table is left as it is, so a second
   run inserts nothing — an administrator's edits and switch-offs survive.

     npm --prefix backend run seed:hospitals            # uses the DB_* / DATABASE_URL settings
     npm --prefix backend run seed:hospitals -- --dry-run
   On AWS the instance reads its database secret first (src/config/awsSecrets.js).
   ========================================================================== */
'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

async function main() {
  await require('../src/config/awsSecrets').loadIntoEnv(console);
  const catalogue = require('../src/services/catalogueService');
  const directory = require('../src/services/directoryService');
  const national = directory.wantNational() && !process.argv.includes('--starter');
  if (national) console.log('india_hospitals.csv: ' + catalogue.count() + ' hospitals');
  const ids = catalogue.networkIds();
  const found = catalogue.networkSeed();
  if (!national) console.log('network_hospitals.csv: ' + ids.length + ' ids, ' + found.length + ' found in the catalogue');
  if (process.argv.includes('--dry-run')) return 0;

  const pool = require('../src/config/db');
  try {
    await require('../src/store/migrate').ensureSchema(pool);
    const r = national ? Object.assign({ missing: [] }, await directory.loadNational(pool)) : await directory.seedNetwork(pool);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM hospitals');
    console.log('inserted ' + r.inserted + ', already present ' + r.already + (r.missing.length ? ', not in catalogue: ' + r.missing.join(' ') : '') +
      ' — hospitals table now holds ' + n + ' (' + pool.settings.host + '/' + pool.settings.database + ')');
    return r.missing.length ? 1 : 0;
  } finally { await pool.end(); }
}

main().then(code => process.exit(code), err => { console.error('❌ seed failed: ' + err.message); process.exit(1); });
