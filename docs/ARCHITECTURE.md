# Architecture

How the two repositories were merged, what was added, and where the seams are.

> **v7 status — read this first.** Every hospital now signs in (`DESK_AUTH=jwt` is the default and production refuses anything else); a desk's hospital comes from its login, never from its IP. The IP / `?hospital=` identity and the "two laptops" described below survive only as an opt-in LAN rehearsal mode (`DESK_AUTH=ip`). Hospitals live in the MySQL `hospitals` table (`backend/src/services/directoryService.js`); accounts use one-time activation codes; the stack runs on AWS (S3 + CloudFront, Elastic Beanstalk, RDS). The live map (desk location as the hospital end, crew GPS over socket or `POST /requests/:code/position`, live ETA statement, admin network map) is described in `README.md` → *Live map*. Where this file disagrees with `README.md`, the README is right.

> **v10 status.** Phases 1–5 added background tracking, phone alerts, outcomes and a signed handover PDF, on-duty rosters, mass-casualty incidents, fleet status, a surge forecast, an accountability report, Bluetooth vitals, six languages, the green corridor, video calls through GoldenHour's own TURN relay, and FHIR / HL7 bed counts. They are summarised in [*v10: services added in phases 1–5*](#v10-services-added-in-phases-15) below; the endpoint and event lists are in `README.md`.

---

## Where the pieces came from

| origin | what it contributed |
|---|---|
| `skushal18/GoldenHour-APP` | the ambulance app (`app/`) — plain HTML/CSS/JS wrapped by Capacitor, plus its 170-check test suite and the APK workflow |
| `Lakshitha08-lks/goldenhour-backend` | the backend (`backend/`) — Express, MySQL schema, auth/case/hospital controllers, Socket.IO scaffolding |
| new in this repo | the hospital desk board, the broadcast subsystem, the hardcoded two-laptop identity layer, the in-memory fallback store, the end-to-end race test, the Coral & Cyan restyle |

Nothing from either original repository was deleted. The authenticated
`/api/v1/auth`, `/api/v1/cases` and `/api/v1/hospitals` routes still exist and
behave exactly as they did.

---

## The request lifecycle

```
   AMBULANCE APP                    SERVER                     TWO LAPTOPS
   ─────────────                    ──────                     ───────────
   Broadcast Request
        │  POST /api/v1/requests
        ├──────────────────────────►  computePriority(vitals)
        │                             resolveTargets(origin, radius)
        │                                  HACKATHON_MODE → both laptops
        │                                  otherwise      → Haversine + radius
        │                             store.insertBroadcast()
        │                                  1 broadcast + 1 target row each
        │  201 {id, hospitals_notified}
        ◄──────────────────────────┤
        │                             io.to('hospital_1').emit('broadcast:new')
        │                             io.to('hospital_2').emit('broadcast:new')
        │                             ──────────────────────────────►  card appears
        │                                                              on BOTH boards
        │  socket 'case:follow'
        ├──────────────────────────►
        │                                                    Accept pressed on ONE
        │                             ◄──────────────────────────────
        │                             POST /api/v1/desk/accept/:code
        │                             store.claim()  ← atomic, one winner
        │                             io.to(each hospital).emit('broadcast:claimed')
        │                             ──────────────────────────────►  winner locks in,
        │                                                              loser's card leaves
        │  socket 'case:status'
        ◄──────────────────────────┤
   ✓ Accepted by …
```

Polling runs underneath the whole picture: the app polls
`GET /requests/:caseCode` and each board polls `GET /desk/queue`. If Socket.IO
never connects, the demo still works — it just moves at poll speed instead of
instantly.

---

## Identity by IP

`config/hospitals.config.js` is the only place the two laptops are named.

```js
resolveHospital(ip, override)
  1. override (?hospital=1)  — if ALLOW_MANUAL_HOSPITAL_OVERRIDE
  2. exact match on the normalised IP
  3. FALLBACK_HOSPITAL_ID, flagged as a guess
```

`normaliseIp` handles the three shapes Node actually hands you:
`::ffff:192.168.1.101` (IPv4-mapped IPv6), `::1` (loopback), and a
comma-separated `x-forwarded-for` list.

Two places consume it:

* `middleware/hospitalIdentity.js` — for HTTP requests to `/api/v1/desk/*`
* `sockets/socketHandler.js` — for the socket handshake, which is what puts a
  laptop into its `hospital_<id>` room

The board always shows which of the three branches decided, because "the demo
silently thinks both laptops are hospital 1" is the failure mode worth being
loud about.

---

## First-accept-wins

This is the only piece of concurrency in the system, so it is worth being
precise about.

**MySQL** (`store/mysqlStore.js`):

```sql
BEGIN;
SELECT * FROM broadcast_targets
 WHERE case_code = ? AND hospital_id = ? FOR UPDATE;

UPDATE broadcasts
   SET status = 'ACCEPTED', accepted_hospital_id = ?, accepted_at = NOW()
 WHERE case_code = ? AND status = 'PENDING';       -- ← the race is decided here

-- affectedRows = 0 → someone else won, roll the answer back to the caller
UPDATE broadcast_targets
   SET status = CASE WHEN hospital_id = ? THEN 'ACCEPTED' ELSE 'CANCELLED' END
 WHERE case_code = ?;
COMMIT;
```

The `WHERE status = 'PENDING'` clause is the lock. Whichever transaction
reaches it second sees zero affected rows and is told `ALREADY_ACCEPTED`, with
the winner's name attached so the losing board can say something useful.

**In-memory** (`store/memoryStore.js`): the same check-and-set, written
synchronously. Node does not interleave it, so the guarantee holds without a
mutex. The e2e test fires both accepts with `Promise.all` and asserts exactly
one 200 and one 409 — under both drivers.

---

## The store abstraction

`store/index.js` picks a driver at boot:

| `DB_DRIVER` | behaviour |
|---|---|
| `auto` (default) | try MySQL; on failure warn loudly and use memory |
| `mysql` | require MySQL, exit if unreachable |
| `memory` | never touch MySQL (`npm run demo`, `--memory`) |

Both drivers implement the same nine methods, so nothing above the store knows
which one is running.

The MySQL driver additionally mirrors each broadcast into the original
relational tables (`cases`, `case_clinical_data`, `critical_flags`,
`activity_events`) so the rest of the pre-existing API keeps returning real
data. That mirror is **best-effort**: it runs in its own transaction, and a
failure is logged and swallowed. A schema drift in a legacy table must never
take down a live broadcast.

### New tables

```sql
broadcasts          case_code PK, status, priority, payload JSON,
                    accepted_hospital_id, accepted_at, expires_at, legacy_case_id
broadcast_targets   case_code + hospital_id UNIQUE, hospital snapshot,
                    distance_km, status
```

The full case is stored as JSON rather than shredded across ten tables. The ER
board wants the whole snapshot at once, and the relational mirror already
exists for the reporting side.

---

## Front-ends

Both are plain HTML/CSS/JS, no build step, no bundler, no framework.

**Ambulance app** (`app/www/`) — unchanged in structure. Three things were
added:

* `config.js`, so the server URL is one line in one file instead of a constant
  buried in `app.js`
* server auto-detection: served from the backend it finds it, opened from
  `file://` with nothing configured it drops into demo mode
* a Socket.IO channel that pushes the acceptance instead of waiting for the
  next poll — with the poll left in place as the fallback

**ER desk board** (`backend/public/hospital/`) — new. Identifies itself from
`/desk/me`, joins its room over the socket, renders a card per incoming case,
and removes the card on `broadcast:claimed`. It re-renders the whole board on
every change; at pilot volumes that is simpler and less fragile than
diffing, and the leaving card is animated out before the re-render.

---

## Getting a position at all

The ambulance app needs coordinates or no hospital can be matched. Three
sources, in descending order of trust, and the payload always says which one
it was:

| `origin.source` | where it came from | `accuracy_m` |
|---|---|---|
| `gps` | the device measured it | the real figure |
| `last-known` | the device measured it earlier this shift (≤6 h, from `localStorage`) | the figure from then |
| `manual` | a preset tap or typed coordinates | `null` — nothing was measured |

This exists because of one specific trap. Chrome grants geolocation only on
secure origins, and `http://192.168.1.100:5000` is not one — `localhost` gets
an exemption that a private IP does not. So the app opened in a phone browser
from the laptop's LAN address has GPS refused outright:

```
http://127.0.0.1:5301   isSecureContext: true   → "Location locked"
http://192.0.2.2:5301   isSecureContext: false  → "Only secure origins are allowed"
```

The APK is unaffected — Capacitor's WebView is a secure context and the native
Geolocation plugin does not go through the browser API — and so is any HTTPS
tunnel. But the browser route is the one people reach for five minutes before
a demo, and a form that silently will not send is the worst possible failure
there. So the app explains the cause, offers the three fallbacks, and lets the
broadcast go.

`accuracy_m` is never invented for a hand-set position, and the ER board
renders a **"Position set by hand"** chip on the card, because a distance
computed from a typed point should not be read the same way as a measured one.

`app/tests/location.test.js` covers all of it, including that a fix older than
six hours is *not* offered — a day-old position would put the ambulance in the
wrong city.

---

## Two security postures

`DESK_AUTH` picks which (default `jwt`), and the startup banner says which is live.

| | `ip` (LAN rehearsal only) | `jwt` (default; required in production) |
|---|---|---|
| Who is this board? | its IP, matched against `config/hospitals.config.js` | `hospital_id` inside a signed token |
| `?hospital=2` | changes identity (that is the point) | ignored |
| HTTP | open | `authenticateToken` + role `HOSPITAL_STAFF`/`ADMIN` |
| Socket | joins its room on connect | no valid token → `hospital:rejected` and disconnected |
| Correct for | a closed demo LAN | anything reachable from elsewhere |

The socket half matters as much as the HTTP half. A board that could not read
`/desk/queue` but could still join `hospital_2` over Socket.IO would receive
every incoming case anyway — the same patient data, through a side door. So
`resolveDeskIdentity` refuses the socket outright in jwt mode, and the legacy
`join_hospital` event (a free pass into any room, written for the LAN-trust
world) is disabled there too.

Identity resolution is shared: `services/directoryService.js` answers "who is
hospital #N?" from the config during the demo and from the `hospitals` table
afterwards, so nothing downstream has to know which world it is in.

---

## Design system

> The current tokens are in `shared/design/tokens.css` and are checked for contrast by `shared/design/contrast.check.js` on every `npm test`; the table below is the original palette.

Four colours, from the brief:

| token | hex | job |
|---|---|---|
| cyan | `#25CED1` | brand, selection, focus, "this desk", "we claimed it" |
| coral | `#FF8A5B` | one job only: the button that acts — Broadcast Request, Accept patient |
| neutral | `#F4F4F4` | the page under everything |
| white | `#FFFFFF` | cards and controls |

Vital-sign red, amber and green are deliberately *not* coral. A warning that
looks like a button is a bad warning, so `--critical` is a deeper, more
saturated red (`#D92D3F`) than the coral accent, and `--caution` is amber
(`#B07A12`) rather than orange.

Both front-ends define the same tokens and both carry a dark-mode block driven
by `prefers-color-scheme`, so a laptop or phone on a night theme keeps the same
"cyan means chosen, coral means act" logic.

---

## v10: services added in phases 1–5

Each feature is one service in `backend/src/services/`, with the same shape as
the older ones: an in-memory default (so `npm run demo` and the tests need no
database) and `attachPersistence(pool)` called from `server.js` when MySQL is
up. Tables are created or upgraded at boot by `store/migrate.js`.

| service | job | state |
|---|---|---|
| `pushService` | Web Push to ER phones and computers; per-device filter (case types, quiet hours, teams); RED always alerts | `push_config` (VAPID key pair, made once), `push_subscriptions` |
| `profileService` | the desk's teams and contacts, with shifts (`Mon-Fri 08:00-20:00`, overnight allowed), on duty now in India time | `hospital_profile` |
| `documentService` | the signed handover PDF, made once both signatures are in, with its SHA-256 | `case_documents` |
| `incidentService` | mass-casualty incidents: declare / update / close, `near(lat,lng)` for crews, `tagFor` on a new case, the board (by colour, by hospital, next immediate patient) | `incidents` (one JSON document each) |
| `fleetService` | every ambulance: on a case (prefers the ACCEPTED one) / available (`AMBULANCE_ONLINE_MINUTES`) / offline / not signed in / disabled | reads `ambulances` and live cases |
| `forecastService` | hour-of-week averages over 8 weeks (×0.85 per week back), a Poisson 90 % band, a hot-day factor (≥ 1.4 lifts the next 6 hours), per-hospital RED vs free resus bays | computed on request from `case_events` |
| `accountabilityService` | per hospital: offered, accepted, declined, no answer, taken by another, median answer time, which desk logins; unanswered cases; per-ambulance delays and diverts; a step-by-step timeline per case | computed from `case_events` |
| `corridorService` | traffic-control contacts (with an optional area), the green-corridor link (random token, SHA-256 kept on the case, up to three per case, 6-hour life), the public view | `corridor_contacts`; tokens in the case record |
| `turnService` | TURN REST credentials for a call: username `expiry:tag`, credential `HMAC-SHA1(TURN_SECRET)`, valid 1 hour | none |
| `integrationService` | FHIR R4 (`Location` beds or `MeasureReport` groups → `OperationOutcome`) and HL7 v2 `ADT^A20` (bed status → `ACK`) into `capacityService.upsert(…, {source})` | `integration_keys` (hashes); per-bed HL7 state in memory |

### Mass-casualty in the broadcast path

`POST /requests` asks `incidentService.tagFor()` whether the case names an
open incident near its origin. If so the case carries `incident` and the crew's
`mci_triage`; `IMMEDIATE` raises the effective priority to RED, and nothing
lowers it below what the vitals give. Desk counts, the board and push filters
all use that effective priority. Desks within 30 km receive `incident:update`
and their phones are alerted regardless of filters.

### Video calls

```
phone ──call:signal──▶ Socket.IO ──call:signal──▶ desks of the accepting hospital
  │   (offer / answer / ice / hangup, checked against the case on every message, audited)
  └──── media: direct (host/srflx) or via TURN ──── coturn on EC2, same Region
```

Both ends fetch ICE servers (`GET /requests/:code/ice`, `GET /desk/ice`) right
before a call. The relay is `coturn` 4.19 in Docker on a `t4g.micro` with an
Elastic IP (`infra/goldenhour.yaml`: `TurnInstance`, `TurnAddress`,
`TurnSecurityGroup`); it shares `TURN_SECRET` with the app through Secrets
Manager, listens on 3478 UDP/TCP, relays on 49160–49250, and denies peers in
private and link-local ranges. The sleeper and waker stop and start it with
the app. `rtc-call.js` is one file used by both the desk and the app
(`app/scripts/sync-rtc.mjs` copies it). The case timeline records
`VIDEO_CALL_STARTED` with who answered and how long it lasted.

### Bluetooth vitals

`app/src/modules/ble-vitals.js` parses the standard GATT characteristics —
Heart Rate `0x2A37`, PLX spot-check / continuous `0x2A5E` / `0x2A5F`, Blood
Pressure `0x2A35`, Temperature `0x2A1C` — including IEEE-11073 SFLOAT / FLOAT,
drops implausible values, and after acceptance sends a `patient:update` at
most once a minute when a reading moves past a threshold (HR ±5, SpO₂ ±2,
BP ±10).

### Languages

`i18n.js` on each surface holds English and the switcher; each other language
is `i18n-<code>.js` (`kn`, `hi`, `ta`, `te`, `mr`) registering
`GH_LANGS[code] = { dict, patterns }`, loaded only when chosen. The admin site
gets the same files from `infra/scripts/build.sh`.

---

## Test coverage

| suite | what it protects |
|---|---|
| `app/tests/test.js` (92) | payload rules — a blank vital is `null` and never `0`, `stroke_assessment` only on STROKE cases, `priority` never sent, vital band boundaries |
| `app/tests/functional.test.js` (80) | the real page in jsdom — dropdown, chips, photos, submit, polling, the accepted/failed overlays, tap-target sizes, dark theme, no web fonts, labelled controls |
| `app/tests/location.test.js` (21) | GPS refused → the panel appears with the right shortcuts, one tap unblocks the broadcast, typed coordinates are validated, a stale fix is not offered, and `origin.source` reaches the payload honestly |
| `backend/tests/broadcast.e2e.test.js` (40) | the real server — both laptops alerted, the simultaneous-accept race, the 409 with the winner's name, the ambulance status flip, decline, cancel, expiry, a hand-set position reaching the board flagged, and junk coordinates refused (including `null`, which `Number()` would have turned into a valid 0°,0°) |
| `app/tests/config.test.js` (12) | server resolution in all four contexts — the APK must fall back to demo rather than guessing its own `https://localhost` origin — plus the APK plumbing: vendored Socket.IO client, cleartext traffic in the manifest, `config.js` loaded before `app.js` |
| `backend/tests/auth.test.js`, `activation.test.js`, `security.test.js` | `DESK_AUTH=jwt` — anonymous, forged, expired and wrong-role tokens all refused; identity taken from the token so `?hospital=2` cannot forge it; the race still resolves to one winner; and an unauthenticated desk *socket* is disconnected rather than quietly streaming patient data over a channel HTTP would have blocked |
| `backend/tests/push.test.js`, `handover.test.js` | Web Push: only real push services, per-device filters, quiet hours, RED override, dead devices removed; the on-duty roster; outcome and signing only after arrival, by the accepting hospital, one PDF after both signatures, who may open it, the five-minute crew link |
| `backend/tests/phase3.test.js` | incidents (tagging, triage raising but never lowering priority, the board), fleet status, the forecast maths, the accountability report |
| `backend/tests/phase4.test.js` | green corridor: only after acceptance, contacts by area, no patient data on the public view, ends at arrival, other hospitals refused; Hindi, Tamil, Telugu and Marathi complete and served |
| `backend/tests/phase5.test.js` | integration keys (shown once, revoked keys refused), FHIR bundles and MeasureReports, HL7 `ADT^A20` per bed, relay credentials only for the case's crew and accepting desk, `call:signal` access checks |
| `app/tests/background.test.mjs`, `ble.test.mjs`, `rtc.test.mjs` | background-tracking lifecycle and foreground fallback; GATT parsing (SFLOAT / FLOAT, each profile, implausible readings, monitors without a standard profile); ring / answer / decline / busy, answered elsewhere, receive-only, mute and camera switch |
| `backend/tests/ui.check.js` | a Playwright walk-through of the actual two-board demo. Not part of `npm test` — it needs `npm i -D playwright` — but it is what proves the browser story end to end |
