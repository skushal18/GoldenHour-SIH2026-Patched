/* ============================================================================
   Schema, applied by the server itself at boot.

   Previously the schema lived only in database/schema.sql, which began by
   dropping every table — run it twice and production was empty — and had to
   be loaded by hand into the managed database. Now the server creates what is
   missing and adds missing columns, and never drops or rewrites anything.
   Safe to run on every start, on an empty database or a v5 one.

   database/schema.sql is generated from the same definitions for anyone who
   wants to read or apply the schema by hand.
   ========================================================================== */
'use strict';

const TABLES = {
  accounts: `CREATE TABLE IF NOT EXISTS accounts (
    account_id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(64) NULL,
    password_hash VARCHAR(100) NULL,
    role ENUM('SUPER_ADMIN','HOSPITAL_STAFF') NOT NULL,
    hospital_id INT NULL,
    status ENUM('PENDING','ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
    must_change_password TINYINT(1) NOT NULL DEFAULT 1,
    failed_attempts INT NOT NULL DEFAULT 0,
    locked_until DATETIME NULL,
    token_version INT NOT NULL DEFAULT 0,
    last_login_at DATETIME NULL,
    activation_code_hash CHAR(64) NULL,
    activation_expires_at DATETIME NULL,
    activated_at DATETIME NULL,
    mfa_secret VARCHAR(255) NULL,
    mfa_pending_secret VARCHAR(255) NULL,
    mfa_enabled_at DATETIME NULL,
    mfa_recovery TEXT NULL,
    mfa_last_step BIGINT NULL,
    relogin_minutes INT NULL,
    mfa_required TINYINT(1) NOT NULL DEFAULT 0,
    created_by VARCHAR(64) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_account_username (username),
    UNIQUE KEY uniq_account_activation (activation_code_hash),
    INDEX idx_account_hospital (hospital_id)
  )`,
  /* The GoldenHour network: the hospitals ambulances are matched to. id is the
     directory id from data/hospitals/india_hospitals.csv. */
  hospitals: `CREATE TABLE IF NOT EXISTS hospitals (
    id INT PRIMARY KEY,
    source_id VARCHAR(40) NULL,
    name VARCHAR(255) NOT NULL,
    state VARCHAR(80) NOT NULL DEFAULT '',
    district VARCHAR(120) NOT NULL DEFAULT '',
    pincode VARCHAR(10) NULL,
    address VARCHAR(500) NULL,
    phone VARCHAR(120) NULL,
    ownership VARCHAR(60) NULL,
    care_type VARCHAR(80) NULL,
    medicine_system VARCHAR(120) NULL,
    specialties VARCHAR(255) NULL,
    beds INT NULL,
    emergency_likely TINYINT(1) NOT NULL DEFAULT 1,
    lat DECIMAL(10,7) NULL,
    lng DECIMAL(10,7) NULL,
    coord_source VARCHAR(10) NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_hospital_state (state),
    INDEX idx_hospital_active (active)
  )`,
  broadcasts: `CREATE TABLE IF NOT EXISTS broadcasts (
    case_code VARCHAR(20) PRIMARY KEY,
    status ENUM('PENDING','ACCEPTED','ARRIVED','REJECTED','EXPIRED','CANCELLED') NOT NULL DEFAULT 'PENDING',
    priority ENUM('RED','AMBER','GREEN') NOT NULL DEFAULT 'AMBER',
    payload JSON NOT NULL,
    accepted_hospital_id INT NULL, accepted_at TIMESTAMP NULL,
    arrived_at TIMESTAMP NULL, expires_at TIMESTAMP NULL,
    legacy_case_id INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_broadcast_status (status),
    INDEX idx_broadcast_created (created_at)
  )`,
  broadcast_targets: `CREATE TABLE IF NOT EXISTS broadcast_targets (
    target_id INT AUTO_INCREMENT PRIMARY KEY,
    case_code VARCHAR(20) NOT NULL, hospital_id INT NOT NULL, hospital_name VARCHAR(200) NOT NULL,
    hospital_contact VARCHAR(40), hospital_lat DECIMAL(10,7), hospital_lng DECIMAL(10,7),
    distance_km DECIMAL(6,1),
    status ENUM('PENDING','ACCEPTED','CANCELLED','DECLINED','EXPIRED','CLOSED') DEFAULT 'PENDING',
    UNIQUE KEY uniq_case_hospital (case_code, hospital_id),
    INDEX idx_target_hospital (hospital_id)
  )`,
  hospital_capacity: `CREATE TABLE IF NOT EXISTS hospital_capacity (
    hospital_id INT PRIMARY KEY,
    resus_bays_available INT NULL,
    ventilators_available INT NULL,
    ct_available TINYINT(1) NULL,
    ot_available TINYINT(1) NULL,
    blood_available TINYINT(1) NULL,
    cathlab_available TINYINT(1) NULL,
    diversion_active TINYINT(1) NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL
  )`,
  /* One row per ambulance on GoldenHour: the vehicle, its one-time sign-in
     code (hash only), the phone it is signed in on and the crew on shift. */
  ambulances: `CREATE TABLE IF NOT EXISTS ambulances (
    ambulance_id INT AUTO_INCREMENT PRIMARY KEY,
    registration VARCHAR(20) NOT NULL,
    unit_name VARCHAR(120) NULL,
    operator VARCHAR(120) NULL,
    vehicle_type VARCHAR(20) NULL,
    base_location VARCHAR(160) NULL,
    phone VARCHAR(40) NULL,
    status ENUM('PENDING','ACTIVE','DISABLED') NOT NULL DEFAULT 'PENDING',
    code_hash CHAR(64) NULL,
    code_expires_at DATETIME NULL,
    token_version INT NOT NULL DEFAULT 0,
    paired_at DATETIME NULL,
    last_seen_at DATETIME NULL,
    device JSON NULL,
    crew JSON NULL,
    crew_updated_at DATETIME NULL,
    created_by VARCHAR(64) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_ambulance_registration (registration),
    UNIQUE KEY uniq_ambulance_code (code_hash)
  )`,
  /* v9.8: what each hospital can do (capability tags, set by an
     administrator) and who to call for each team (set by the desk). */
  hospital_profile: `CREATE TABLE IF NOT EXISTS hospital_profile (
    hospital_id INT PRIMARY KEY,
    profile JSON NOT NULL,
    updated_by VARCHAR(64) NULL,
    updated_at DATETIME NOT NULL
  )`,
  /* v10: hospital-system integrations (integrationService): FHIR / HL7 keys. */
  integration_keys: `CREATE TABLE IF NOT EXISTS integration_keys (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hospital_id INT NOT NULL,
    label VARCHAR(60) NOT NULL,
    key_hash CHAR(64) NOT NULL UNIQUE,
    created_at DATETIME NOT NULL,
    last_used_at DATETIME NULL,
    last_result JSON NULL,
    revoked_at DATETIME NULL,
    KEY idx_integration_hospital (hospital_id)
  )`,
  /* v10: green corridor — traffic-control contacts (corridorService). */
  corridor_contacts: `CREATE TABLE IF NOT EXISTS corridor_contacts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(80) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    area VARCHAR(80) NULL,
    lat DOUBLE NULL,
    lng DOUBLE NULL,
    radius_km DOUBLE NULL,
    created_at DATETIME NOT NULL
  )`,
  /* v10: mass-casualty incidents (incidentService), one JSON document each. */
  incidents: `CREATE TABLE IF NOT EXISTS incidents (
    incident_id VARCHAR(20) NOT NULL PRIMARY KEY,
    status VARCHAR(10) NOT NULL,
    declared_at DATETIME NOT NULL,
    data JSON NOT NULL,
    KEY idx_incidents_declared (declared_at)
  )`,
  /* v10: documents kept with a case (documentService): the signed handover PDF. */
  case_documents: `CREATE TABLE IF NOT EXISTS case_documents (
    case_code VARCHAR(32) NOT NULL,
    kind VARCHAR(20) NOT NULL,
    content MEDIUMBLOB NOT NULL,
    sha256 CHAR(64) NOT NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (case_code, kind)
  )`,
  /* v10: phone and browser alerts for ER desks (pushService). The key pair
     is generated once; each subscription keeps the desk's alert filter. */
  push_config: `CREATE TABLE IF NOT EXISTS push_config (
    k VARCHAR(40) PRIMARY KEY,
    v TEXT NOT NULL
  )`,
  push_subscriptions: `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint VARCHAR(1000) NOT NULL,
    endpoint_hash CHAR(64) AS (SHA2(endpoint, 256)) STORED,
    hospital_id INT NOT NULL,
    username VARCHAR(64) NULL,
    p256dh VARCHAR(200) NOT NULL,
    auth VARCHAR(64) NOT NULL,
    label VARCHAR(60) NULL,
    filter JSON NULL,
    created_at DATETIME NOT NULL,
    last_ok_at DATETIME NULL,
    fails INT NOT NULL DEFAULT 0,
    PRIMARY KEY (endpoint_hash),
    KEY idx_push_hospital (hospital_id)
  )`,
  /* v9: each hospital's logo, set by an administrator (brandingService). */
  hospital_branding: `CREATE TABLE IF NOT EXISTS hospital_branding (
    hospital_id INT PRIMARY KEY,
    logo_type VARCHAR(20) NOT NULL,
    logo MEDIUMBLOB NOT NULL,
    updated_by VARCHAR(64) NULL,
    updated_at DATETIME NOT NULL
  )`,
  /* v9: one row per sign-in, so a login can see and end its sessions. */
  sessions: `CREATE TABLE IF NOT EXISTS sessions (
    session_id CHAR(32) PRIMARY KEY,
    account_id INT NOT NULL,
    token_version INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    last_seen_at DATETIME NOT NULL,
    device VARCHAR(80) NULL,
    ip VARCHAR(64) NULL,
    mfa TINYINT(1) NOT NULL DEFAULT 0,
    revoked_at DATETIME NULL,
    INDEX idx_session_account (account_id, created_at)
  )`,
  /* v10.1: which PCs and browsers may open each hospital's ER desk, and
     which hospitals insist on it (deviceService). */
  desk_devices: `CREATE TABLE IF NOT EXISTS desk_devices (
    device_id CHAR(32) PRIMARY KEY,
    hospital_id INT NOT NULL,
    public_key JSON NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    kind VARCHAR(10) NOT NULL DEFAULT 'browser',
    pc_name VARCHAR(80) NULL,
    label VARCHAR(60) NULL,
    agent VARCHAR(80) NULL,
    ip VARCHAR(64) NULL,
    username VARCHAR(64) NULL,
    requested_at DATETIME NOT NULL,
    decided_at DATETIME NULL,
    decided_by VARCHAR(64) NULL,
    last_seen_at DATETIME NOT NULL,
    INDEX idx_device_hospital (hospital_id, status)
  )`,
  desk_device_policy: `CREATE TABLE IF NOT EXISTS desk_device_policy (
    hospital_id INT PRIMARY KEY,
    required TINYINT(1) NOT NULL DEFAULT 0,
    changed_at DATETIME NOT NULL,
    changed_by VARCHAR(64) NULL
  )`,
  case_events: `CREATE TABLE IF NOT EXISTS case_events (
    event_id BIGINT AUTO_INCREMENT PRIMARY KEY,
    case_code VARCHAR(20) NOT NULL,
    event_type VARCHAR(40) NOT NULL,
    event_data JSON NULL,
    actor VARCHAR(64) NOT NULL,
    performed_at DATETIME(3) NOT NULL,
    INDEX idx_event_case (case_code, performed_at),
    INDEX idx_event_time (performed_at)
  )`,
};

/* Columns added after a table first shipped. [table, column, definition] */
const ADDED_COLUMNS = [
  ['broadcast_targets', 'hospital_contact', 'VARCHAR(40) NULL'],
  ['accounts', 'activation_code_hash', 'CHAR(64) NULL'],
  ['accounts', 'activation_expires_at', 'DATETIME NULL'],
  ['accounts', 'activated_at', 'DATETIME NULL'],
  /* v8.1: the administrator's second factor. */
  ['accounts', 'mfa_secret', 'VARCHAR(255) NULL'],
  ['accounts', 'mfa_pending_secret', 'VARCHAR(255) NULL'],
  ['accounts', 'mfa_enabled_at', 'DATETIME NULL'],
  ['accounts', 'mfa_recovery', 'TEXT NULL'],
  ['accounts', 'mfa_last_step', 'BIGINT NULL'],
  /* v8.1: how long a desk may be left before it asks for the password again. */
  ['accounts', 'relogin_minutes', 'INT NULL'],
  /* v9: an administrator can require a second factor for a hospital login. */
  ['accounts', 'mfa_required', 'TINYINT(1) NOT NULL DEFAULT 0'],
  /* v10.1: allopathic or AYUSH, needed once the whole national list is in the table. */
  ['hospitals', 'medicine_system', 'VARCHAR(120) NULL'],
  ['push_subscriptions', 'device_id', 'CHAR(32) NULL'],
];

/* Columns whose definition changed after they first shipped, widened in place
   (never narrowed, never dropped). [table, column, definition, isCurrent(col)]
   v7: a hospital login can wait for activation — no username or password yet. */
const CHANGED_COLUMNS = [
  ['accounts', 'username', 'VARCHAR(64) NULL', c => c.IS_NULLABLE === 'YES'],
  ['accounts', 'password_hash', 'VARCHAR(100) NULL', c => c.IS_NULLABLE === 'YES'],
  /* What a desk has not reported is NULL, not "0 beds" or "CT available". */
  ['hospital_capacity', 'resus_bays_available', 'INT NULL', c => c.IS_NULLABLE === 'YES'],
  ['hospital_capacity', 'ventilators_available', 'INT NULL', c => c.IS_NULLABLE === 'YES'],
  ['hospital_capacity', 'ct_available', 'TINYINT(1) NULL', c => c.IS_NULLABLE === 'YES'],
  ['hospital_capacity', 'ot_available', 'TINYINT(1) NULL', c => c.IS_NULLABLE === 'YES'],
  ['hospital_capacity', 'blood_available', 'TINYINT(1) NULL', c => c.IS_NULLABLE === 'YES'],
  ['hospital_capacity', 'cathlab_available', 'TINYINT(1) NULL', c => c.IS_NULLABLE === 'YES'],
  ['accounts', 'status', "ENUM('PENDING','ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE'", c => /'PENDING'/.test(c.COLUMN_TYPE)],
];

/* Indexes added after a table first shipped. [table, index, definition] */
const ADDED_INDEXES = [
  ['accounts', 'uniq_account_activation', 'UNIQUE KEY uniq_account_activation (activation_code_hash)'],
];

async function ensureSchema(pool, log) {
  const logger = log || console;
  for (const sql of Object.values(TABLES)) await pool.query(sql);
  for (const [table, column, def] of ADDED_COLUMNS) {
    const [rows] = await pool.query(
      'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [table, column]);
    if (!Number(rows[0].n)) {
      await pool.query('ALTER TABLE `' + table + '` ADD COLUMN `' + column + '` ' + def);
      logger.log('🗃️  added column ' + table + '.' + column);
    }
  }
  for (const [table, column, def, isCurrent] of CHANGED_COLUMNS) {
    const [rows] = await pool.query(
      'SELECT IS_NULLABLE, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [table, column]);
    if (rows.length && !isCurrent(rows[0])) {
      await pool.query('ALTER TABLE `' + table + '` MODIFY COLUMN `' + column + '` ' + def);
      logger.log('🗃️  changed column ' + table + '.' + column);
    }
  }
  for (const [table, name, def] of ADDED_INDEXES) {
    const [rows] = await pool.query(
      'SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
      [table, name]);
    if (!Number(rows[0].n)) {
      await pool.query('ALTER TABLE `' + table + '` ADD ' + def);
      logger.log('🗃️  added index ' + table + '.' + name);
    }
  }
}

function schemaSql() {
  return Object.values(TABLES).map(s => s.replace(/\n {4}/g, '\n  ') + ';').join('\n\n') + '\n';
}

module.exports = { ensureSchema, schemaSql, TABLES };
