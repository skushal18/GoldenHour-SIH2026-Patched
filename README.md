<p align="center">
  <img src="docs/brand/goldenhour-logo.png" alt="GoldenHour logo: an ambulance in front of a golden sun whose face is a clock" width="132">
</p>

<h1 align="center">GoldenHour</h1>
<p align="center"><i>Every Second Matters.</i></p>
<p align="center"><b>Emergency response &amp; hospital coordination — pre-arrival coordination between ambulance crews and hospital emergency departments.</b><br>
One alert from the ambulance reaches every nearby ER at once. The first to accept takes the patient — and both follow the ambulance, live, until it reaches the door.</p>

<p align="center">
  <a href="https://d1k7k7ahunvfhc.cloudfront.net">Live</a> ·
  <a href="https://d1k7k7ahunvfhc.cloudfront.net/hospital/">ER desk</a> ·
  <a href="docs/ADMIN-PRIVATE-ACCESS.md">Admin (through Tailscale)</a> ·
  <a href="https://d1k7k7ahunvfhc.cloudfront.net/ambulance/">Ambulance app (web)</a> ·
  <a href="docs/GOLDENHOUR-GUIDE.md">User guide</a> ·
  <a href="deploy/aws/README.md">Operations</a>
</p>

---

## Why

The *golden hour* is the first hour after a serious injury or a sudden illness such as a stroke or a heart attack — the window in which treatment changes outcomes most. In India an ambulance crew usually phones hospitals one at a time to find one that can take a critical patient, and the hospital that says yes learns almost nothing until the doors open.

GoldenHour turns that into one message:

1. The **ambulance app** sends the case once — what happened, vitals, photos, position.
2. Every **ER desk** on GoldenHour within range sees it instantly, with a map, the patient's triage priority, what the patient will need, and whether the hospital has it.
3. The **first ER to accept** takes the patient. Every other desk is cleared.
4. The crew gets **turn-by-turn directions** to that hospital; the ER watches the ambulance on a **live map** with a live ETA and an *arriving in 3 minutes — get ready* alert.
5. On arrival crew and ER **sign the handover** on screen; GoldenHour keeps a **signed handover PDF**, and the ER records the **outcome**.

Around that core: mass-casualty incidents, a green-corridor link for traffic police, video calls between ER and crew, Bluetooth patient monitors, automatic bed counts from hospital systems (FHIR / HL7), phone alerts, a surge forecast and an accountability report — in six languages.

GoldenHour is decision support, not a certified clinical product: priority is computed from the vitals, never a diagnosis.

## The three parts

### Ambulance app — Android (Capacitor) and web
- **Own login per ambulance.** The administrator registers each vehicle and issues a one-time sign-in code; the crew enters it once on the phone that rides in that ambulance. Every case carries the vehicle.
- **One-screen alert.** Case type, age group, sex, vitals (flagged against clinical bands as you type), consciousness, FAST stroke check, photos (compressed on the phone), radius and a crew note. No hospital to choose: that is the point.
- **Works on a bad signal.** An offline outbox keeps a case until the network is back; a repeat send is recognised and never creates a second case.
- **Navigation after acceptance.** Live map with the road route, the next turn, all directions, distance by road, ETA and arrival time; *Navigate* hands the trip to Google Maps for voice guidance; *Call* rings the ER.
- **Live position for the ER.** GPS goes over a WebSocket, with an HTTP fallback when the socket is down; rough fixes are sent and marked approximate rather than dropped.
- **Crew on shift** and **this phone** (model, Android version, app version, battery, network, **screen lock**) in Settings. A phone with no screen lock is flagged to the crew and the administrator — a check that adds no step before an alert (in-app fingerprint login was considered and rejected: it slows the alert, fails with gloves, and cannot tell crew members apart on a shared phone).
- **Road routes from Amazon Location Service** in GoldenHour's own AWS Region (commercial licence, no key in the app), with OSRM as the fallback.
- **Keeps tracking in the background** (Android): the ER still sees the ambulance with the phone locked or in Google Maps; a notification shows while it shares, and accept / message / bay / transfer events notify the crew.
- **Clinical screens:** stroke (FAST-ED), heart (STEMI / ROSC) and trauma screens steer the case to hospitals that can treat it (thrombectomy, cath lab, trauma centre, burns); **ATMIST** handover, photo tags (ECG first), voice input for notes and vitals.
- **Bluetooth patient monitor:** standard heart-rate, pulse-oximeter, blood-pressure and thermometer profiles fill the vitals; changes reach the ER as patient updates.
- **On the trip:** the ER's bay, teams and get-ready ticks, messages with the ER, crew checklist, *Tell family* SMS, a full-screen arriving card, **live beds ticker** for hospitals within 20 km, and an offline map cache.
- **Mass-casualty field triage** (*Immediate / Delayed / Minor*) when a case is from a declared incident.
- **Green corridor:** a private live-map link (no patient details) texted to the traffic-control room for the area.
- **Video call** with the ER (rear camera on the patient), through GoldenHour's own relay on AWS.
- **Signed handover:** the crew signs with a finger; the handover PDF and the ER's outcome appear on the case.
- **Six languages** (English, ಕನ್ನಡ, हिन्दी, தமிழ், తెలుగు, मराठी) and Sunlight / Night / Large-button display modes.

### ER desk — every hospital signs in to its own board (`/hospital/`)
- **GoldenHour sign-in** (*Every Second Matters.*): show-password, honest "forgot password" help, activation for new hospitals. After sign-in the header shows **the hospital's own logo and name** — identity comes from the server, never from the page.
- **Command centre:** a strip of real numbers (incoming, en route, critical, arrived today, resus bays, ventilators), alert cards on the left, **one live map** in the centre, capacity on the right.
- **Incoming cases** with priority (RED cards stand out), vitals, red flags, what the patient will need against what the hospital has, crew photos and where the case was sent from. Accept or decline; a sound for each new case.
- **The live map** shows each ambulance **once this hospital accepts its case**: trail, starting point, this hospital. Click a card to centre the map on it, or a marker to find its card.
- **Transfer:** if the accepting hospital cannot take the patient after all, it hands the case to its other branch, a neighbour, or every nearby hospital — with a reason; the crew is told at once and gets the new destination when it is accepted.
- **En route** cards with a sentence that updates every second — *"1.9 km away · about 4 min (live GPS) · 37 km/h · updated 10 s ago"* — stale/stopped warnings, crew delay reports, and an **arriving** banner and chime.
- **Security:** optional authenticator app (or required by the administrator), recovery codes, and the list of sessions where this login is signed in — end any of them.
- **The desk's own screen location** is the hospital end of the map and the ETA (directory address as the fallback, with the reason shown).
- **Capacity** (resus bays, ventilators, CT, theatre, blood, cath lab, diversion) shared with crews and other desks — typed in, or kept current by the **hospital's own system** over FHIR R4 / HL7 v2; nearby hospitals; a timeline per case.
- **Working a case:** bay, team call (stroke, STEMI, trauma, paediatric, obstetric, resus) with **on-duty specialists** first, get-ready checklist, crew messages, *patient got worse* alert, *arriving in 2 minutes* countdown, offload clock against the 30-minute standard.
- **Outcome and signed handover:** both sides sign; GoldenHour makes a handover PDF (with a SHA-256 fingerprint); the desk records the outcome for 7 days after arrival.
- **Phone alerts** (Web Push) on any phone or computer, with per-screen case filters, quiet hours and team subscriptions; RED always alerts.
- **Mass-casualty banner**, **Next 6 hours** surge line, **green corridor** link and **video call** with the crew.
- **Windows program:** *GoldenHour ER Desk* with its own setup file; **approved PCs only**, switched on per hospital, in the program and the browser ([guide](docs/WINDOWS-PROGRAMS.md)).

### Admin console — its own site (`/admin/`)
- **Opens only through Tailscale:** the public address refuses the admin pages, every admin request and administrator sign-in. [Guide, with the backup way in](docs/ADMIN-PRIVATE-ACCESS.md).
- **Its own minimal sign-in**, for administrators only, with an **authenticator code** (required in production) and recovery codes. Hospital logins are refused here, and administrator logins on the ER desk.
- **Network at a glance:** hospitals, live logins, ambulances signed in, ambulances en route, cases waiting.
- **Hospital accounts:** activation codes for every hospital at once (CSV downloaded once), re-issue, reset, disable; per hospital: **logo**, **sign-in timeout** (5 min … 12 h, or never for a dedicated ER screen), **require authenticator**, reset a lost authenticator.
- **Pilot metrics:** per case and in summary — time to accept, warning before arrival, ETA accuracy (road route and crew), GPS coverage, outcomes; de-identified, downloadable as CSV.
- **Ambulances:** register a vehicle and get its code; see **which phone the app is installed on** (model, OS, app version, battery, network, location permission), **the crew on shift**, online/offline and the case it is on; issue a new code (signs the old phone out), switch off/on.
- **Live cases** on a **network map**, and the **audit log**.
- **Directory:** all 29,844 hospitals of the national list as a **mind map** — India → state → district → hospitals — with search, filters, bulk switch on/off, logins for a whole district (up to 500 at a time), a spreadsheet download, and an edit form with a map pin to **confirm a hospital's real location** (23,599 are estimates or shared points until someone checks them).
- Under the map, the hospitals are **cards**: where each one is, how it is (place, login, ready) and an options box; a card opens a panel with its map and what is still missing. Adding one first checks whether it is already there.
- **Devices:** which PCs may open each hospital's ER desk — approve, refuse, rename, remove (signs it out at once), last seen.
- **Windows program:** *GoldenHour Admin*, with its own setup file.
- **Network capacity** map and **Data to fix**; **Benchmarks** and a printable **weekly report**; **capability tags** used by the clinical screens.
- **Mass-casualty incidents:** declare, alert every desk within 30 km, a board by colour and hospital with where the next immediate patient should go.
- **Fleet status:** every ambulance on a case / available / offline, with crew, battery and position; the **traffic-control contacts** for green corridors.
- **Surge forecast** (next 24 hours, per hospital *likely stretched*) and an **accountability report** (who was offered what, and answered how) with a step-by-step case **timeline**.
- **Automatic bed counts:** issue and revoke a key per hospital system.

## How it works

```text
 Ambulance app (Android / web)                 ER desks (one per hospital)
   │ sign in with a one-time code                ▲  new case, live position,
   │ POST /requests  ── case + vehicle ──┐       │  arriving alert (Socket.IO)
   │ GPS: socket · HTTP fallback         ▼       │  + Web Push to phones
   │                       ┌───────────────────────────────┐
   │ GET /requests/:c/route│ Express + Socket.IO (Node 24) │──▶ Amazon Location
   └──────────────────────▶│ triage · matching · tracking  │    (OSRM fallback)
                           │ incidents · forecast · corridor│
 Hospital system ─────────▶│ accounts · audit · capacity   │──▶ Web Push services
 FHIR R4 / HL7 v2 (key)    └───────────────┬───────────────┘
                                           ▼
                           MySQL 8.4 (RDS) — hospitals, accounts, ambulances,
                           cases, capacity, case events, incidents, keys

 Video call: phone ◀── WebRTC (signalling over Socket.IO) ──▶ ER desk
             └──────── TURN relay (coturn on EC2, same Region) ───┘
 Green corridor: traffic police open /corridor/?t=… (live map, no patient data)
```

* **Matching:** a case goes to every hospital *with an active login* within the crew's radius (15 km default), ranked by distance, capacity and the patient's needs; a positive stroke, heart or trauma screen narrows it to hospitals tagged for that care (all nearby if none is in range). Nobody in range → the crew gets the nearest directory hospitals with phone numbers, those whose location is known first.
* **Mass-casualty:** a case tagged with an incident gets the crew's field triage; *Immediate* raises it to RED, and triage never lowers what the vitals say.
* **First accept wins:** decided by a single conditional `UPDATE … WHERE status='PENDING'` — two desks pressing *Accept* together get exactly one winner and one "already taken by …".
* **ETA:** a city-speed estimate until three precise GPS fixes give a measured speed, then live; the crew's road route comes from OSRM.

## Security and privacy

| | |
|---|---|
| Hospitals | Each hospital chooses its own username and password with a one-time activation code. Passwords are bcrypt; 5 wrong attempts lock for 15 minutes; disabling or resetting voids every token at once. |
| Two-step sign-in | Authenticator app (TOTP, RFC 6238): required for administrators in production, optional for hospital logins or required per hospital by the administrator. Secrets sealed with AES-256-GCM; codes cannot be replayed; 10 single-use recovery codes stored as hashes; wrong codes lock the login. Email/SMS codes are not set up (no provider configured). |
| Sessions | Every sign-in is a session the login can see and end (Security panel). Leaving GoldenHour for longer than the hospital's sign-in timeout (default 5 minutes) asks for the password again; a dedicated ER screen can be set to stay signed in; the admin console signs out after 30 idle minutes. |
| Two sites | ER desk (`/hospital/`) and admin console (`/admin/`) each sign in only their own kind of login and keep separate sessions. |
| ER desk PCs | With *Approved PCs only* on for a hospital, a sign-in also needs a PC the administrator approved. Each PC has its own ECDSA P-256 key (sealed by Windows in the program, not readable by pages in a browser); every request carries a signature valid 5 minutes, so a copied token is useless elsewhere. Removing a PC ends its session at once; everything is audited. |
| Ambulances | One-time codes stored as SHA-256; a new code or a switch-off signs the old phone out on its next request; production refuses an unsigned case. |
| Cases | Sequential case codes are not secrets: every crew action needs the case's random crew token (stored as a hash). |
| Production gate | With `NODE_ENV=production` the server refuses to start on a weak JWT secret, open CORS, the in-memory store or demo mode. |
| Data | Patient details stay with the accepting hospital; the network map and the admin see positions and case codes, not patients. GPS trails are dropped when a case closes. |
| Handover PDF | Made once both sides have signed, with a SHA-256 fingerprint; only the accepting hospital, that case's crew and the administrator can open it (a crew download link is a ticket for that one PDF, valid 5 minutes). |
| Green corridor | A random link token stored as a hash; the page shows the ambulance, route, hospital and ETA but no patient details, and expires after 6 hours. Nothing is texted unless the crew presses Send. |
| Video calls | Only the case's crew and the accepting hospital can signal each other (checked on every message, audited). The relay is GoldenHour's own (coturn in the same Region) with HMAC credentials valid 1 hour; it refuses to relay to private or link-local addresses. Nothing is recorded. |
| Hospital systems | FHIR / HL7 keys are issued per hospital, shown once, stored as hashes and revocable; a key can only change its own hospital's capacity. |
| Phone alerts | Web Push with a server key pair kept in the database; a device follows its screen's filter and is removed when that screen signs out. |

## Run it locally

```bash
npm run setup            # backend + app dependencies
npm run demo             # in-memory server on http://localhost:5000
```

The demo prints sign-ins for an administrator and two Bengaluru ER desks (`DEMO_PASSWORD` fixes them). Open `/admin` → **Ambulances** → register a vehicle, then open `/ambulance` and sign in with its code. `/hospital` is the ER desk. Opened this way the app talks to your local server; the address in `app/www/config.js` is only for the Android app.

```bash
npm test                 # design contrast · app (12 suites) · backend (37 suites)
```

Set `TEST_MYSQL_URL=mysql://user:pass@host/<db named *test*>` to run the MySQL suite too (CI runs MySQL 8.4).

**Android APK:** GitHub → Actions → **Build GoldenHour APK** (also runs on pushes to `Patch-2` that touch `app/`). The APK talks to the server in `app/www/config.js`.

## Deploy (AWS, ap-southeast-2)

Three tiers in one CloudFormation template — [`infra/goldenhour.yaml`](infra/goldenhour.yaml):

| Tier | What |
|---|---|
| Presentation | S3 (private) + CloudFront with Origin Access Control; `/api/*`, `/socket.io/*` and `/health` go to the app tier uncached, WebSockets included |
| Application | Elastic Beanstalk, Node.js 24 on Amazon Linux 2023, health on `/health`, logs in CloudWatch |
| Data | RDS for MySQL 8.4 in private subnets, encrypted, reachable only from the app |
| Video relay | coturn (TURN) in Docker on an EC2 `t4g.micro` with an Elastic IP; ports 3478 UDP/TCP and relay ports 49160–49250 |
| Secrets | Secrets Manager (DB password, JWT secret, first administrator, TURN secret), read at boot by the instance role |
| Cost | Sleeps after 2 idle hours (app instance, relay and database stopped), wakes on the next visit in ~8–10 min; monthly budget alarm |

```bash
infra/scripts/deploy.sh          # build, new Beanstalk version, S3 sync, CloudFront invalidation
```

Run it with the AWS CLI signed in to the project (`aws login` / SSO). Resource IDs, the sleep/wake runbook and first sign-in: [`deploy/aws/README.md`](deploy/aws/README.md).

## Configuration (selected)

| Variable | Default | |
|---|---|---|
| `CREW_AUTH` | `required` in production | a case needs a signed-in ambulance |
| `AMBULANCE_TOKEN_TTL` | `30d` | how long a phone stays signed in |
| `ROUTING_PROVIDER` | `amazon` on AWS, `osrm` elsewhere | road routes: Amazon Location Service (server's AWS role) or OSRM; Amazon falls back to OSRM |
| `ROUTING_URL` | public OSRM | the OSRM server (development / fallback) |
| `DESK_MAX_ACCURACY_M` / `DESK_MAX_DRIFT_KM` | 1000 / 50 | when a desk's own location is not trusted |
| `TRACK_MAX_ACCURACY_M` | 2000 | rougher crew fixes are refused |
| `ACCEPT_WINDOW_SECONDS` | 180 | how long a case waits for an ER |
| `HACKATHON_MODE` | `false` in production | `true` alerts every hospital regardless of distance (demos) |
| `ADMIN_MFA` | `required` in production | administrators: `required` / `optional` / `off` |
| `HOSPITAL_MFA` | `optional` | hospital logins: `optional` / `required` (all) / `off`; the admin can also require it per login |
| `MFA_KEY` | `JWT_SECRET` | key that seals authenticator secrets — changing it means re-enrolling |
| `DESK_RELOGIN_MINUTES` | 5 | default sign-in timeout for ER desks (per-hospital override in the console) |
| `ADMIN_IDLE_MINUTES` / `ADMIN_RELOGIN_MINUTES` | 30 / 5 | admin console idle sign-out and re-login timeout |
| `TURN_HOST` / `TURN_PORT` / `TURN_SECRET` | unset / 3478 / unset | video-call relay; without them calls go direct only (works on the same network, often not across mobile carriers). On AWS the host comes from the stack and the secret from Secrets Manager |
| `VAPID_SUBJECT` | first `https://` origin in `CORS_ORIGIN` | contact sent with Web Push (the key pair is generated once and kept in the database) |
| `AMBULANCE_ONLINE_MINUTES` | 10 | "available" in Fleet status = app seen this recently |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | `false` | MySQL 8 RSA key retrieval without TLS — trusted local databases only |

Front-end settings (map tiles, timeouts, arriving thresholds) are in [`backend/public/hospital/config.js`](backend/public/hospital/config.js). Everything else: [`backend/.env.example`](backend/.env.example).

## API (all under `/api/v1`)

* **Ambulance:** `POST /auth/ambulance/pair` · `GET /ambulance/me` · `POST /ambulance/heartbeat` · `PUT /ambulance/crew` · `POST /ambulance/sign-out` · `GET /ambulance/incidents` · `GET /ambulance/nearby-capacity` · `GET /case-types`
* **Case (crew):** `POST /requests` · `GET /requests/:code` · `POST …/position` · `GET …/route` · `POST …/cancel` · `POST …/arrived` · `GET …/divert-reasons` · `POST …/divert` · `POST …/message` · `POST …/checklist` · `POST …/sign` · `POST …/handover-pdf/link` · `GET …/handover-pdf` · `POST …/corridor` · `GET …/ice` · `GET …/fallback` (all under `/requests/:code`, need `X-Crew-Token`)
* **Public:** `GET /corridor/:token` (green-corridor map data, no patient details)
* **Sign-in:** `POST /auth/login` (`site: desk|admin`) · `POST /auth/mfa/verify` · `GET /auth/me` · `POST /auth/change-password` · `POST /auth/logout` · `POST /auth/activate/lookup` · `POST /auth/activate` · `GET /auth/device/challenge` · `POST /auth/device/wait` (approved PCs; ER desk requests carry `X-Goldenhour-Device`)
* **Security:** `GET /auth/mfa` · `POST /auth/mfa/setup` · `POST /auth/mfa/confirm` · `POST /auth/mfa/recovery` · `POST /auth/mfa/disable` · `GET /auth/sessions` · `POST /auth/sessions/:sid/revoke` · `POST /auth/sessions/revoke-others` · `GET /branding/:hospitalId/logo`
* **Devices** (administrator): `GET /admin/devices` · `POST /admin/devices/:id/approve|refuse|remove` · `PUT /admin/devices/:id` (name) · `PUT /admin/devices/switch/:hospital`
* **ER desk** (`/desk/…`): `me` · `PUT location` · `queue` · `history` · `accept|decline|arrived/:code` · `transfer-options/:code` · `POST transfer/:code` · `GET|PUT capacity` · `nearby` · `track/:code` · `message/:code` · `PUT bay/:code` · `prep/:code` · `team/:code` · `outcome/:code` · `sign/:code` · `handover-pdf/:code` · `handed-over/:code` · `handover/:code` · `timeline/:code` · `profile` · `PUT teams` · `push` (`GET|POST`, `PUT push/filter`, `POST push/test`, `DELETE push/:device`, `POST push/remove`) · `incidents` · `forecast` · `POST corridor/:code` · `ice` · `analytics`
* **Admin** (`/admin/…`): `accounts…` (incl. `PUT …/relogin`, `PUT …/mfa-required`, `POST …/reset-mfa`) · `PUT|DELETE hospitals/:id/logo` · `capabilities` · `PUT hospitals/:id/capabilities` · `metrics` · `metrics.csv` · `cases/:code/handover-pdf` · `cases/:code/timeline` · `benchmarks` · `report` · `capacity-map` · `arrivals` · `data-quality` · `incidents` (`POST`, `PUT :id`, `POST :id/close`, `GET :id/board`) · `fleet` · `accountability` · `forecast` · `corridor-contacts` (`GET|POST`, `DELETE :id`) · `integrations` (`GET|POST`, `DELETE :id`) · `ambulances…` · `directory` (`GET|POST`, `GET|PUT :id`, `GET directory/tree`, `GET directory.csv`, `POST directory/bulk`) · `catalogue…` · `live` · `audit`
* **Hospital systems** (`Authorization: Bearer <integration key>`): `POST /integrations/fhir` (FHIR R4 `Bundle` of `Location`s or `MeasureReport` → `OperationOutcome`) · `POST /integrations/hl7` (HL7 v2 `ADT^A20` → `ACK`)

Realtime (Socket.IO), to desks: `broadcast:new|snapshot|claimed|declined|cancelled|expired`, `case:status`, `case:position`, `case:delay`, `case:arrived`, `case:transferred`, `case:deteriorated`, `case:extras`, `case:corridor`, `patient:updated`, `capacity:changed`, `team:activated`, `incident:update`, `hospital:identity`, `hospital:rejected`; crew events `case:follow`, `case:unfollow`, `ambulance:position`, `ambulance:delayed`, `ambulance:arrived`, `patient:update` (each with its crew token); both sides `call:signal` (WebRTC offer / answer / ICE / hang-up for video calls).

## Repository

```text
app/            ambulance app — src/ (Vite) → www/ (committed, served and bundled into the APK), android/
backend/        Express + Socket.IO server; public/: ER desk (hospital), admin, green-corridor page (corridor), landing page; tests
desktop/        GoldenHour ER Desk and GoldenHour Admin for Windows (Electron): the same screens, bundled, with setup files
data/hospitals/ the all-India hospital directory and the 100-hospital starter set (data.gov.in, GODL-India)
infra/          CloudFormation (app, database, CDN, video relay), Beanstalk platform hooks, build/deploy/power scripts
docs/           user guide, architecture, API contract, screenshots
shared/         design tokens and the contrast checker
```

## Limits — read before relying on it

* **Not clinically validated.** Triage colours are decision support.
* **Maps:** OpenStreetMap's public tiles suit a pilot; for real traffic use a tile provider you contract. Road routes on AWS come from Amazon Location Service; the public OSRM demo router is only the fallback.
* **Locations:** 40 of the 100 network hospitals have only a pincode or district location — the desk's own location fixes that on the map, but verify a hospital before onboarding it.
* **One app server:** GPS trails, desk locations, route caches, handover-PDF tickets and the HL7 per-bed state live in memory; a restart forgets them (desks and phones report again within seconds; an HL7 feed rebuilds as beds change). Scaling out needs Redis or the database for those.
* **Background tracking** is Android-only; the web app shares GPS while it is open.
* **Bluetooth monitors:** only devices using the standard Bluetooth health profiles; many cheap fingertip oximeters use a private protocol.
* **Translations** (Kannada, Hindi, Tamil, Telugu, Marathi) need a native speaker's review before wide rollout.
* **Surge forecast** needs a few weeks of cases before it says anything firm.
* **Video relay** has a small fixed port range (49160–49250) sized for a pilot — a few dozen calls at once.

## Sources

Golden hour concept (R. Adams Cowley, University of Maryland Shock Trauma) · [National Hospital Directory, Government of India](https://www.data.gov.in/resource/national-hospital-directory-geo-code-and-additional-parameters-updated-till-last-month) (GODL-India) · [OpenStreetMap](https://www.openstreetmap.org/copyright) and its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) · [OSRM HTTP API](https://project-osrm.org/docs/v5.24.0/api/) · [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) · [Leaflet](https://leafletjs.com/) · [Capacitor](https://capacitorjs.com/) · [Socket.IO](https://socket.io/) · [AWS Elastic Beanstalk](https://docs.aws.amazon.com/elasticbeanstalk/) · [Inter](https://rsms.me/inter/) (OFL).

## Team

Built by four college students: **Mihir Mishra** (team lead), **Kushal S**, **Kousthub R Aithal** and **Lakshitha M**.

---

MIT licence.
