# GoldenHour — Phase 1 audit and redesign plan

Status: **for approval.** Nothing in Phases 3–6 below has been built. Items marked
**[needs approval]** change the database, the architecture or a workflow, and wait for
a yes.

Audited at commit `20f3991` (branch `claude/affectionate-volta-ksm182`, v8.0.0 plus
three unmerged commits listed in §9).

---

## 1. Architecture

| Layer | Technology | Where |
|---|---|---|
| Server | Node 22, Express 4, Socket.IO 4 | `backend/src` |
| Database | MySQL 8.4 on Amazon RDS (production); in-memory store for development and tests | `backend/src/store` (`DB_DRIVER`) |
| ER desk site | Hand-written HTML/CSS/JS, Leaflet 1.9.4, Socket.IO client | `backend/public/hospital` → `/hospital/` |
| Admin site | Same stack, own page and scripts, shares `common.js`, `logo.js`, `config.js`, `desk.css` | `backend/public/admin` → `/admin/` |
| Ambulance app | Vite-built web app wrapped by Capacitor 8 for Android; same code runs in a browser at `/ambulance/` | `app/src` → `app/www` (committed) |
| Hosting | CloudFront → S3 (pages) and Elastic Beanstalk (API, sockets) → RDS; Secrets Manager; idle sleeper | `infra/goldenhour.yaml`, `infra/scripts/deploy.sh` |
| Maps and routing | OpenStreetMap tiles in Leaflet; road routes from public OSRM, fetched by the server | `public/hospital/common.js` (`GH.maps`), `src/services/routingService.js` |

Font: Inter (system fallback). Colour system: warm "golden hour" tokens in `desk.css`
(`--c-*`, `--gh-*`), adopted after you asked to move away from blue and white.

## 2. Roles and permissions

| Role | How it signs in | What it can reach |
|---|---|---|
| `SUPER_ADMIN` (GoldenHour administrator) | `/admin/` — username, password, then authenticator code (required in production) | `/api/v1/admin/*`: every hospital login, the directory, ambulances, live network map, audit log, metrics |
| `HOSPITAL_STAFF` (one login per hospital ER desk) | `/hospital/` — username and password; first time via a one-time activation code | `/api/v1/desk/*` and the `desks` socket room — **only its own hospital**, which comes from the signed token, never from the URL or the page |
| Ambulance (one per vehicle) | One-time sign-in code from the admin; 30-day vehicle token | Creates cases; stamps each case with the vehicle |
| Crew token (one per case) | Returned when the case is created; only its SHA-256 is stored | That one case: position, patient updates, route, cancel, arrival |

There are **no individual staff accounts** inside a hospital: one login = one hospital's
ER desk. No "hospital administrator" role exists.

## 3. Database (MySQL)

| Table | Holds | Used by |
|---|---|---|
| `accounts` | Admin and hospital logins: bcrypt hash, lockout, `token_version` (sign-out-everywhere), activation-code hash, authenticator secret (sealed), recovery-code hashes, re-login time | Sign-in, admin accounts |
| `hospitals` | 100-hospital directory (name, address, phone, coordinates and their source, active) | Matching, desk identity, maps |
| `broadcasts` | One row per case: status, priority, full case payload (JSON), accepted hospital, timestamps | Alerts, desk, app, metrics |
| `broadcast_targets` | Which hospitals each case was offered to, distance, per-hospital status | First-accept-wins, isolation |
| `hospital_capacity` | Resus bays, ventilators, CT/theatre/blood/cath lab, diversion | Desk capacity panel, matching |
| `ambulances` | Vehicles: sign-in code hash, token version, phone report, crew | Ambulance logins, admin |
| `case_events` | Case event log: created, accepted, declined, position, route planned, arrived, expired… | Timeline, analytics, metrics |

Migrations are additive only (`store/migrate.js`: add tables/columns/indexes, never drop).
No logo, no bed count, no staff-member and no sessions table exist.

## 4. Feature inventory

### 4.1 Ambulance → ER alert pipeline (core — protected)

1. Crew fills one screen (incident type, vitals, location) — `app/src/main.js`, `modules/cases.js`, `logic.js`.
2. `POST /api/v1/requests` with the ambulance token (`requestRoutes.js`) → `broadcastService.createBroadcast`:
   triage priority and red flags (`triage.js`), hospital matching by distance and capability
   (`matchService.js`, `hospitalIndex.js`), case code, crew token, rows in `broadcasts` and
   `broadcast_targets`, `BROADCAST_CREATED` event.
3. Server emits **`broadcast:new`** to each offered hospital's room `hospital_<id>`.
4. Desk (`board.js` → `connect`, `refreshQueue`, `paint`) shows the card in **Incoming**, chimes,
   counts down to expiry. Also polls `GET /desk/queue` as a fallback.
5. **Accept** → `POST /desk/accept/:code` → `store.claim` (one atomic conditional UPDATE: the
   first accept wins) → `broadcast:claimed` clears every other desk; the crew gets
   `case:status`. **Decline** → `POST /desk/decline/:code` → `broadcast:declined`.
6. Lifecycle: `PENDING → ACCEPTED → ARRIVED`, or `EXPIRED`/`CANCELLED`; per-hospital `DECLINED`.
   There is no separate "acknowledged" state.

Offline safety in the app: `modules/outbox.js` queues and replays a case (idempotency key)
if the network drops (`idempotency.test.js`).

### 4.2 Live-location pipeline (core — protected)

1. Phone GPS: `modules/position-watch.js` (Capacitor Geolocation or browser), filtered in `geo.js`.
2. Sent by `modules/position-share.js`: socket **`ambulance:position`** first, HTTP
   `POST /requests/:code/position` as fallback, with the crew token.
3. `trackingService.append`: validation (age, ±2 km accuracy, >200 m marked approximate),
   rate limit, duplicates, speed, live/estimated ETA → `broadcastService.recordPosition`.
4. Server emits **`case:position`** to the accepting hospital's room and the case room.
5. Desk: `updateMap`, `statement` (distance, ETA, speed, freshness), `checkNear` (3-minute /
   1 km "arriving" banner and chime), stale and approximate warnings.
6. Hospital end of the map: the desk's own GPS (`PUT /desk/location`, `deskLocationService`),
   else the directory address.
7. Route for the crew: `GET /requests/:code/route` → `routingService` (OSRM), refreshed after
   250 m or 90 s; the app draws it (`main.js` nav card) and hands off to Google Maps.

### 4.3 ER desk (`/hospital/`)

| Module | Implementation | API / data |
|---|---|---|
| Sign-in, activation, password change, leave-timeout | `main.js`, `common.js` | `/auth/login`, `/auth/activate*`, `/auth/change-password`, `/auth/me` |
| Header: hospital name and place, live pill, diversion, sound, account initials, sign out | `board.js` `start` | `/desk/me`, socket |
| Incoming cases (pending cards: priority, red flags, vitals, needs vs capacity, photos, sent-from, countdown, Accept/Decline) | `pendingBody`, `accept`, `decline` | `broadcast:*`, `/desk/queue`, `/desk/accept`, `/desk/decline` |
| En route (active cards: live map, statement, ETA, delay notices, patient updates, Arrived) | `activeBody`, `updateMap`, `statement`, `arrived` | `case:position`, `case:delay`, `patient:updated`, `/desk/track`, `/desk/arrived` |
| Capacity panel (resus bays, ventilators, CT, theatre, blood, cath lab) and diversion | `loadCapacity`, `publishCapacity` | `/desk/capacity`, `capacity:changed` |
| Nearby hospitals | `loadNearby` | `/desk/nearby` |
| Today's numbers (accepted, arrived, median time to accept) | `loadNumbers` | `/desk/analytics` |
| History, timeline, handover sheet (print) | `history`, `timeline`, `handover` | `/desk/history`, `/desk/timeline`, `/desk/handover` |
| Desk GPS | `startDeskLocation`, `sendDeskFix` | `/desk/location` |

### 4.4 Admin console (`/admin/`)

Hospital accounts (create, activation codes in bulk, reset password, disable/enable,
sign-in timeout, reset authenticator), directory (import, switch on/off, coordinates),
catalogue, ambulances (register, sign-in codes, device and crew, disable/enable), live
network map, pilot metrics (new), audit log, KPI strip, Security (authenticator, recovery
codes), idle sign-out.

### 4.5 Ambulance app

Vehicle sign-in, crew on shift, device report, case form with vitals flags, broadcast,
status, delay report, patient updates, live position sharing, navigation card (route, turns,
ETA, Google Maps), arrival, case history, offline outbox, settings.

### 4.6 Security already in place

bcrypt passwords; lockout after 5 failures; rate limits on sign-in and codes; JWT checked
against the account on every request (`token_version` revokes sessions); single-use
activation and ambulance codes stored as hashes; crew tokens stored as hashes; admin TOTP with
sealed secrets, replay protection and hashed recovery codes; production refuses to start
with unsafe settings (`security.enforce`); audit log; strict per-hospital isolation in queries
and socket rooms (`auth.test.js`).

## 5. Risks for a redesign

| Risk | Why it matters | Guard |
|---|---|---|
| Changing element IDs or data attributes in the desk | `board.js` and 23 desk tests find elements by ID | Restyle via CSS and wrappers; keep IDs; run `desk-controls.test.js` |
| Re-creating the Leaflet map on re-render | Loses markers and live updates (a bug fixed before) | Keep `updateMap`/`destroyMap`; move the container, don't rebuild it |
| Socket handlers bound twice | Duplicate chimes and cards | Keep `bindOnce` |
| App `www/` out of date | CI fails ("Committed build output matches source") | Rebuild and commit `app/www` with every app change |
| Production requires ambulance sign-in | A redesign test with an unregistered phone looks like a broken pipeline | Test with a registered ambulance |
| Two sessions keys now (desk, admin) | Changing `SESSION_KEY` signs users out | Leave as is |

**The alert pipeline (§4.1) and live-location pipeline (§4.2) need no change for a redesign.**
Everything proposed below is presentation, plus the additive items marked [needs approval].

## 6. Where your brief and the current system differ

| Brief asks for | Today | Proposal |
|---|---|---|
| Navy and medical-blue palette | Golden sunset theme you chose earlier, after asking to move away from blue and white | **Decision needed** (question 1) |
| Logged-in staff member and role | One shared login per hospital, no staff names | **Decision needed** (question 2) |
| Hospital logo | No logo stored anywhere | **Decision needed** (question 3) |
| Patients awaiting admission, available beds | Not tracked; capacity is resus bays, ventilators, CT, theatre, blood, cath lab | Show only real numbers: Incoming, En route, Critical (RED), Arrived today, Resus bays, Ventilators. Adding "beds" = a new capacity field **[needs approval]** |
| "Acknowledged" alerts | Lifecycle is offered → accepted/declined → arrived | Treat **Accepted** as acknowledged; no new state |
| Email or SMS codes | No email or SMS provider configured | Build the code path behind a provider interface, switched off, and say so in the UI. Turning it on needs Amazon SES (email) or an SMS provider and a verified sender **[needs approval and your accounts]** |
| View and revoke active sessions | Stateless tokens; "sign out everywhere" exists | A `sessions` table to list devices and revoke one **[needs approval: new table]** |
| Forgot password | Administrator resets it | Without email, "Forgot password" opens instructions to ask the administrator. Self-service needs the email provider |
| Remember me | Per-hospital re-login time set by the admin, 0 = dedicated screen | No checkbox: the admin's setting decides, so a user cannot weaken it |
| One GoldenHour login for everyone | Separate admin site (`/admin/`) and ER desk site (`/hospital/`), as you asked last | Keep both; the ER desk login becomes the GoldenHour-branded split screen |

## 7. Design plan (once the palette is chosen)

* **Tokens:** one set in `desk.css` (`--c-*`), so the whole product changes in one place.
  Red only for RED priority and real failures; amber for warnings; green for success.
* **Type:** Inter for UI (already loaded); Manrope or Plus Jakarta Sans for headings if you
  want — self-hosted, no third-party font requests.
* **Login (`/hospital/`):** split screen: left, GoldenHour logo, "Every Second Matters.",
  "Emergency Response & Hospital Coordination", "Your hospital's emergency response
  operations, connected in one place."; right, the form with a show-password toggle, loading
  state, clear errors, "Forgot password", and "Activate your hospital's login".
  After sign-in, the hospital's name (and logo, per question 3) appears — identity still
  comes only from the server.
* **ER desk as a command centre:** header with hospital logo, name, place, live pill, login
  identity; a stat strip of real numbers only; a three-column layout: alerts rail (Incoming
  with strong RED styling, En route, Needs attention, History) | **the live map as the
  centre panel** showing every en-route ambulance, its route line, the case origin and the
  hospital | the selected case's details, capacity and actions. Selecting an alert pans the
  same map to that ambulance. The existing per-card maps stay available on small screens.
* **Motion:** short, purposeful (new alert slides in, arrival pulse), respecting reduced motion.
* **Responsive:** command centre ≥1200 px; stacked cards on tablets and phones.

The central map is the one structural change to the desk: one shared Leaflet map fed by the
same `case:position` events, instead of only one small map per card. **[needs approval]**

## 8. Phases and order

| Phase | Work | Needs approval |
|---|---|---|
| 3 Login | GoldenHour split-screen login on `/hospital/`, show-password, forgot-password help | Palette |
| 4 Hospital branding | Name (exists), logo per question 3, login identity per question 2 | Questions 2–3 |
| 5 ER desk | Command-centre layout, central live map, stat strip from real data, restyled cards and modules | Central map, palette |
| 6 MFA | Optional TOTP + recovery codes for hospital logins; admin can require it per hospital; email/SMS path ready but off; security page; sessions list | Question 4, sessions table |
| 7 Testing | Existing 20 backend + 6 app suites, new tests per feature, browser runs of both sites and the app, isolation checks, phone/tablet/desktop screenshots | — |

## 9. Already done on the working branch (not merged, not deployed)

Built from your earlier requests, before this brief:

1. Admin authenticator (TOTP) with recovery codes; required for administrators in production.
2. Per-hospital sign-in timeout (admin sets it; 0 = dedicated ER screen).
3. Separate admin site at `/admin/` with a minimal sign-in; the ER desk accepts only hospital
   logins and the admin site only administrator logins.
4. Pilot metrics export (admin tab and CSV).

These added five `accounts` columns (additive). All tests pass. Tell me if you want any of
these held back before merging.
