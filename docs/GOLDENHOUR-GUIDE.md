# GoldenHour — links and quick guide

## Links

| What | Link | Who uses it |
|---|---|---|
| Home page | https://d1k7k7ahunvfhc.cloudfront.net/ | Everyone |
| **Admin console** (sign in) | https://gh.tailb79e89.ts.net/admin/, or the **GoldenHour Admin** program. Opens only with Tailscale connected: [guide](ADMIN-PRIVATE-ACCESS.md) | GoldenHour administrator |
| **ER desk** (sign in) | https://d1k7k7ahunvfhc.cloudfront.net/hospital/ | Hospital emergency teams |
| **Hospital activation** (first time only) | https://d1k7k7ahunvfhc.cloudfront.net/hospital/#activate | A hospital with an activation code |
| **Ambulance app** (in a browser) | https://d1k7k7ahunvfhc.cloudfront.net/ambulance/ | Ambulance crews |
| Ambulance app (Android APK) | GitHub → Actions → **Build GoldenHour APK** → latest run → `goldenhour-apk` | Ambulance crews (sign in with the code from the administrator) |
| Server status | https://d1k7k7ahunvfhc.cloudfront.net/health | Administrator |
| Wake the server | https://d1k7k7ahunvfhc.cloudfront.net/wake | Anyone (see "Sleeping" below) |

The admin console (`/admin/`) and the ER desk (`/hospital/`) are separate sites with their own sign-in: an administrator signs in only on the console, a hospital login only on its ER desk. Traffic police open green-corridor links (`/corridor/?t=…`) without signing in.

## Sign in as administrator (first time)

1. Open the AWS console, region **Asia Pacific (Sydney)**, then **Secrets Manager** → secret **`goldenhour/app`** → **Retrieve secret value**.
2. Note `SUPER_ADMIN_USERNAME` (it is `admin`) and `SUPER_ADMIN_PASSWORD`.
3. Connect Tailscale ([first setup](ADMIN-PRIVATE-ACCESS.md)), open **GoldenHour Admin** or https://gh.tailb79e89.ts.net/admin/, and sign in with them.
4. You are asked to choose a new password straight away (at least 10 characters, not containing the username). Keep it safe — from now on you sign in with it. The secret is not updated and is not used again.
5. Then set up an **authenticator app** (Google or Microsoft Authenticator, 1Password, Authy…): scan the QR code, type the 6-digit code, and **save the 10 recovery codes** somewhere safe away from the phone. From now on every admin sign-in is password + code. Lost the phone? Use a recovery code, or ask another administrator to **Reset authenticator** on your row.

Forgot the administrator password? Ask whoever manages AWS: it can be reset on the server (see `deploy/aws/README.md`).

## The admin console at a glance

The **side bar** holds everything: Hospital accounts, Directory, Ambulances, Live cases, Pilot metrics, Audit log — and at the bottom your own login (authenticator status), **Security** and **Sign out**. Other administrators are listed under **Security**, where a lost authenticator can be reset.

**Hospital accounts** lists the **active** hospitals. **＋ Add hospital login** opens a dialog to add one (for a whole district at once, use the Directory); a new login appears straight away — under *Waiting for activation* until the hospital activates it. Each hospital's **Options** box holds all its settings: sign-in timeout, reset password, new activation code, require or reset the authenticator, logo, disable/enable.

**Directory** is every hospital in the national list, drawn as a mind map: click a state, then a district, then a hospital. *Find a state or district* jumps straight there. Under the map is the same place as a list, with filters (with a login, location to verify, switched off, who runs it, emergencies) and actions for all of them or the ones you tick: create logins, switch on, switch off, download.

**Confirm locations.** Most of the national list has no exact position: those hospitals sit at the centre of their PIN code or district, and are marked **To verify**. Before giving a hospital a login, open it, put the pin on the building (or press *Use the ER desk's own location*) and save. Matching puts hospitals with a known location first.

## Give the hospitals their logins

1. In the admin console: **Hospital accounts** → **Create logins for all hospitals** → confirm.
2. A file `goldenhour-activation-codes-<date>.csv` downloads. It has one row per hospital: name, district, phone, **activation code**, expiry and the activation link. It is shown **once only** — store it privately, delete it when the hospitals have activated.
3. Send each hospital **its own code** and the link https://d1k7k7ahunvfhc.cloudfront.net/hospital/#activate (phone or a private message — the code is a password).
4. Codes work **once** and expire after **7 days**. For a lost or expired code: **Hospital accounts** → find the hospital → **Re-issue code** (the old code stops working).

The list shows each hospital's status: **Pending activation**, **Activation code expired**, **Active**, **Locked** (5 wrong passwords — unlocks after 15 minutes) or **Disabled**.

One hospital at a time: the form on the right (**Create a hospital login**) — choose *Activation code* (the hospital picks its own username and password) or *Temporary password* (you pick the username; they change the password at first sign-in).

## Activate a hospital (for the hospital's ER team)

1. Open https://d1k7k7ahunvfhc.cloudfront.net/hospital/#activate (or the ER desk sign-in page → *Activate your hospital's login with its activation code*).
2. Type the **activation code** (16 letters and digits, like `7K3Q-PX9M-2DHT-W4RB`; capitals and dashes do not matter) → **Continue**. The page shows which hospital the code is for — check it is yours.
3. Choose a **username** (3–64 characters: letters, digits, dot, dash or underscore — e.g. `stjohns.er`) and a **password** (at least 10 characters, not containing the username; a short sentence is easiest). Type the password twice.
4. **Activate and open the ER desk.** You are signed in to your hospital's desk.
5. From now on sign in at https://d1k7k7ahunvfhc.cloudfront.net/hospital/ with exactly that username and password. Leave the desk open on the ER screen; it shows new cases with a sound.

On the desk: **Accept** a case to take the patient (the first hospital to accept gets it), watch the ambulance on the map, mark **Arrived**. A desk only ever sees cases offered to its own hospital.

## Register the ambulances (administrator)

Every ambulance has its own login. A case can only be sent from a signed-in ambulance.

1. Admin console → **Ambulances** → fill in the **registration number** (e.g. `KA01AB1234`), unit name, operator, type, base and vehicle phone → **Register and get a sign-in code**.
2. The **sign-in code** (16 letters and digits) is shown **once**. Give it to the crew of that ambulance. It works once and expires after 7 days.
3. The table then shows, for every ambulance: **Signed in / Waiting for sign-in / Switched off**, **online or offline**, the **phone the app is installed on** (make, model, Android version, app version, battery, network, location permission), the **crew on shift**, and the **case it is on now**.
4. **Sign in a new phone** (or **New sign-in code**) issues a fresh code and signs the old phone out at once — use it when a phone is lost or replaced. **Switch off** stops the ambulance sending cases; switching it on again needs a new code.

## Ambulance crews

1. Install the APK (or open https://d1k7k7ahunvfhc.cloudfront.net/ambulance/ on the phone).
2. The first time: **Sign in this ambulance** → type the code from your administrator. You do this once on the phone that rides in the ambulance.
3. **Settings → Crew on shift**: add who is on board (name, role, phone). Your administrator sees it.
4. **Start new alert** → what happened, patient, vitals → **Broadcast**. Allow location. The case goes to every hospital **with an active GoldenHour login** within the radius (15 km by default). If none is in range, the app lists nearby hospitals to phone.
   Once it is sent, the form is cleared for the next patient and closing the sheet takes you to Home.
5. **When an ER accepts, the app becomes the trip** (like a ride app mid-ride): the live map with the route and the next turn, the ETA, a big **Navigate** button (turn-by-turn in Google Maps), and **Call**, **Edit patient**, **Delay** and **Divert** below it. The other tabs are locked until you reach the hospital. Keep the app open so the hospital can see you coming.
6. **Divert** (the patient got worse, the road is blocked, another specialty is needed…): pick why. The hospital expecting you is told you are not coming, and the case goes to the other GoldenHour hospitals nearby; the first to accept becomes your new destination.
7. **If nobody accepts** (every hospital declined, nobody answered in time, or none was in range), the app at once shows **the nearest government hospital with an emergency department**, nearest by road, inside your radius first (widening only if there is none). Hospitals that already declined are never shown, and neither are single-specialty places that cannot take the patient (a mental-health institute, a cancer centre, an eye hospital; a children's or maternity hospital only for a child or a delivery). **Start directions** opens the same trip screen to it, with Google Maps and Call; **Other hospitals** lists the next nearest.
8. **Reached hospital** closes the case (or ends the drive to a government hospital) and unlocks the app.

## Signing in and out (ER desks and administrators)

- **Two sites:** ER desks sign in at `/hospital/`, administrators at `/admin/`. Each refuses the other kind of login.
- Leave GoldenHour for **longer than the sign-in timeout** (close the tab or the browser) and the next visit asks for the password again. The default is **5 minutes**; the administrator can change it per hospital (**Sign-in timeout** on its row), including **Never** for a dedicated ER screen in a staffed area. A desk screen that stays open stays signed in.
- The **admin console** also signs out after **30 minutes** without activity.
- **Security** (top right on the desk and the console): turn on the authenticator app, make new recovery codes, see where the login is signed in and sign out any other browser. If the administrator **requires** the authenticator for a hospital, that desk sets it up at its next sign-in and cannot turn it off.
- **Forgot the password?** The administrator resets it (the hospital gets a temporary one and chooses a new one at sign-in). There is no email reset yet.

## Hospital logos (administrator)

**Hospital accounts** → **Logo** on the hospital's row → choose a PNG, JPEG or WebP (square works best; it is shrunk to 256 px) → **Save logo**. The ER desk shows it next to the hospital's name at its next sign-in or page load; until then it shows the hospital's initials.

## Pilot metrics (administrator)

**Pilot metrics** tab: pick the dates (and a hospital if you want), read the summary — cases, acceptance rate, time to accept, warning before arrival, ETA accuracy, live-GPS coverage — and **Download CSV** for one de-identified row per case (no names, notes, photos or locations).

## Sleeping (saves money)

After **2 hours with no use**, GoldenHour puts its server to sleep and stops the database and the video-call relay. Pages still open; the first sign-in, desk or ambulance request wakes it, and it is back in **about 8–10 minutes** (the page says it is starting up and reconnects by itself). A case sent from the ambulance app while it sleeps waits in the app and is sent once the server is up. An open ER desk keeps it awake. To wake it ahead of a demo, open https://d1k7k7ahunvfhc.cloudfront.net/wake and wait 10 minutes.

## Android APK: debug and signed release

The app needs **Android 8.0 or later**. Every push that changes the app builds the APK in GitHub Actions (**Actions → Build GoldenHour APK**, artifact `goldenhour-apk`). Once the release key is in the repository's Actions secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`), the same run also produces a **signed release APK** (artifact `goldenhour-release-apk`, version 9.0.*run*), checked with `apksigner`. A release APK cannot be installed over a debug one (different signature): uninstall the debug app first. Keep the release key safe — a lost key means a new app identity.

## Phone security (ambulance crews)

Give each ambulance phone a **screen lock** (PIN, pattern or fingerprint) in Android Settings → Security. The app shows *Screen lock: On/Off* under **This phone**, warns when it is off, and the administrator sees *No screen lock on this phone* on the Ambulances tab. A lost phone: the administrator presses **Switch off** (or issues a new code) and that phone is signed out at once.

## Transferring a case (ER desk)

If your hospital accepted a case but **cannot take the patient after all** (no bed, equipment down, specialist unavailable, overcrowded), press **Transfer…** on the en-route card:

1. Choose **why** (and add a short note — required for “Other”). The next hospital sees it.
2. Choose **where**: **every nearby hospital on GoldenHour** (the first to accept takes the patient; hospitals on diversion are skipped), or **one hospital** — search for your other branch or a neighbour; the list shows distance from the ambulance and each hospital's free resus beds and ventilators.
3. Confirm. The case leaves your desk at once; the ambulance crew is told who stepped back and why, and their navigation stops until the new hospital accepts — then they get the new destination.

Only the hospital that accepted can transfer, and only before arrival. Every transfer is in the case timeline and the audit log.

## The ER desk screen

The hospital's name and logo are the page heading. Your login, **Security** and **Sign out** are in the round account button at the top right. The side panel has two tabs — **Capacity** (resus beds, ventilators, services) and **Today**.

The top bar shows the **date and time**. **Today** lists every patient accepted and arrived since midnight, with the time of each, and resets each day.

### Working a case on the desk

- **Screen and handover on the card.** If the crew ran a stroke (FAST-ED), heart or trauma screen it shows at the top of the card, with what the patient needs (for example *thrombectomy* or *cath lab*). The crew's **ATMIST handover** (age, time, mechanism, injuries, signs, treatment) is on the card too, and photos tagged **ECG** are flagged and shown first.
- **Progress** shows where the case is: Sent → Accepted → On the way → Arrived → Handed over.
- **Bay**: choose the resus bay or room. The crew sees it on their trip screen.
- **Team**: alert the stroke, STEMI, trauma, paediatric, obstetric or resus team. Their contacts are set once in the account menu → **Teams**. The crew sees which teams are ready.
- **Get ready**: tick the equipment as it is ready (resus bay, monitor, ventilator, blood, CT…). The crew sees each tick.
- **Crew messages**: a chat thread per case with quick replies (*Bay ready*, *Go to resus*, *Call us*…). A badge shows unread messages.
- **Patient got worse**: if the crew edits the patient to a higher priority or a new critical sign, the card turns red with what changed and the desk chimes.
- **Arriving in 2 minutes**: a banner counts down the last two minutes before arrival, with one chime.
- **Offload clock**: after arrival the card stays and counts the time until you press **Patient handed over**. The standard is 30 minutes; it turns amber, then red past it.
- **Alert filter and quiet hours** (account menu → **Filter**): choose which case types alert this screen (for example only trauma on the trauma desk) and hours when alerts are silent. Cases still appear; only sounds and pop-ups follow the filter.

## Ambulance app: new tools for the crew

- **Keeps tracking in the background** (Android app): during a trip the hospital keeps seeing the ambulance when you switch to Google Maps or lock the phone. Android shows a "GoldenHour is sharing your location" notification while it does; it stops when you reach the hospital. Allow location (**While using the app** is enough: the notification keeps the trip "in use") and allow notifications. If the hospital accepts, sends a message, assigns a bay or transfers the case while the app is in the background, a phone notification tells you.
- **Live beds ticker** (top of Home): hospitals within 20 km and their free resus beds and ventilators, as the ER desks update them; red when full or on diversion.
- **Stroke, heart and trauma screens** in the alert form. A stroke score of 4 or more (FAST-ED) sends the case only to hospitals that can do thrombectomy, onset within 4.5 hours only to hospitals that can give clot-busting treatment; STEMI or a restarted heart goes to cath-lab hospitals; major trauma to trauma centres; burns over 20% to burns units. If none of those is in range, the case goes to all nearby hospitals and says so.
- **ATMIST handover**: when it happened, mechanism, injuries and treatment given, sent with the case. The **Handover** button on the trip screen shows the full card to read out at the bay.
- **Photo tags**: tag each photo (ECG, wound, scene, medication, other). ECGs go first.
- **Voice input**: the microphone buttons fill notes and vitals by speaking (*"BP 120 over 80, pulse 96, SpO2 94"*).
- **Display** (Settings): **Sunlight** (high contrast for daylight), **Night** (dark) and **Large buttons**. **Language**: six languages (see *Languages* below).
- **On the trip**: the ER's bay, teams and get-ready ticks; **Messages** with the ER; the **crew checklist** (patient secured, monitor on, oxygen, IV access, family told…); **Tell family** opens an SMS to the relative's number with where the patient is going.
- **Arriving**: within 300 m of the hospital a full-screen card shows the bay and the handover.
- **Offline map**: the APK keeps the map tiles it has shown, so the map still draws with no signal (up to about 2,500 tiles). The web version needs a connection.

## Windows programs and approved PCs

Installing GoldenHour ER Desk and GoldenHour Admin, approving PCs and removing a lost one: [WINDOWS-PROGRAMS.md](WINDOWS-PROGRAMS.md).

## Admin console: network tools

- **Network capacity**: a map and table of every hospital — open, full, on diversion or not updated — with free beds, ventilators and when they last updated. **Data to fix** lists hospitals with an approximate location, no phone, stale or missing capacity, no capabilities, or a login not activated in 7 days, and ambulances not seen for a day.
- **Benchmarks**: per hospital, acceptance rate, time to accept, warning before arrival and **offload time against the 30-minute standard**, for any date range. **Weekly report** opens a printable report (Print → Save as PDF) to send to the district health officer.
- **Capability tags** (Hospital accounts → Options → Matching): thrombolysis, thrombectomy, cath lab, trauma centre, neurosurgery, burns, paediatric, obstetric. The field screens use these to pick hospitals.
- **Today** on the Live tab: arrivals across the network since midnight, with time and hospital.

## Phone alerts (ER desk)

Get new cases, **patient got worse**, **arriving in 2 minutes** and crew messages as notifications on a phone or computer, even with GoldenHour closed:

1. Sign in to the ER desk on that phone or computer.
2. Account menu → **Phone alerts** → name the device (for example *Resus nurse phone*) → **Turn on alerts here** → allow notifications.
3. **Send a test alert** to check it arrives.

Each device follows that screen's **Alerts on this screen** filter (case types and quiet hours); **RED always alerts**. The list shows every device with alerts on for your hospital; **Remove** stops one (for example a lost phone). Signing out of a screen turns its alerts off.

- **Android and computers:** Chrome, Edge or Firefox; Safari on a Mac.
- **iPhone / iPad (iOS 16.4 or later):** open the desk in Safari → **Share → Add to Home Screen**, open GoldenHour from the Home Screen, sign in, then turn alerts on.

**Team calls:** in **Phone alerts**, tick the teams this device should hear about (for example *Stroke* on the neurologist's phone). When the desk calls a team, only devices that ticked it get the alert.

## On-duty specialists (ER desk)

Account menu → **Teams & contacts**: one contact per line, `name, role, phone, shift`. The shift is optional, for example `Mon-Fri 08:00-20:00` or `Sat,Sun 20:00-08:00` (overnight shifts are fine; no shift means *every day*). When the desk calls a team, the contacts **on duty now** (India time) are listed first with a call button; the others show as *off shift*.

## Outcome and signed handover

After the patient has arrived:

- **Signed handover.** The crew taps **Sign handover** on the phone (their name is filled in from the crew on shift) and signs with a finger. The ER taps **Sign handover** on the case card and signs. Once both have signed, GoldenHour makes a **handover PDF** (card, ATMIST, what the ER prepared, both signatures, a SHA-256 fingerprint) and keeps it with the case. The ER desk, the crew (**Handover PDF**) and the administrator (**Pilot metrics → Handover PDF**) can open it; no other hospital can. Each side signs once.
- **Outcome.** On the desk, **Record outcome** on the arrived case (or in *Today*): admitted to a ward, ICU, theatre, cath lab, transferred, discharged, died or left; whether the crew's stroke/heart screen was right; and the final diagnosis group. It can be changed for **7 days** after arrival. The crew sees it on the case (**ER outcome**) and in **Cases**.
- **Administrator.** **Benchmarks** and the weekly report show, per hospital, the share of arrivals with an outcome recorded and with a signed handover. **Pilot metrics** shows the outcome under each case.

## Mass-casualty incidents (administrator / control room)

When many patients come from one place at once (a bus crash, a fire, a building collapse):

1. Admin console → **Incidents** → **Declare an incident**: name it, pick what happened, click the map where it is, set the area and (if known) how many patients to expect.
2. Every ER desk within 30 km gets a red **Mass-casualty incident** banner (patients so far, RED, waiting, coming to you, arrived) and their phones are alerted whatever their filters.
3. Crews near the scene see the incident on the **New alert** form: **This patient is from this incident** stays ticked for the next patient; choose the **field triage** each time — *Immediate*, *Delayed* or *Minor*. Immediate makes the case RED; the triage never lowers what the vitals say. Desks see an **MCI** tag on the case.
4. The **Board** counts patients by colour and by hospital and suggests where the **next immediate patient** should go: the nearest of the hospitals with the most resus bays left after the patients already on their way (none on diversion). It refreshes every 15 seconds.
5. **Close incident** when it is over: banners stop; the board is kept.

## Fleet status (administrator)

**Fleet status** lists every registered ambulance — **on a case** (which case, which hospital, ETA, incident), **available** (app open in the last 10 minutes), **offline**, **not signed in** or **disabled** — with the crew on shift, phone battery (below 20 % is flagged) and cases today. The map shows where each was last: a vehicle on a case by the case's live GPS, others by where the phone last checked in.

## Surge forecast

**Surge forecast** (admin) shows patients to expect for each of the next 24 hours, India time: the average for that hour of the week over the last 8 weeks (recent weeks count more), with the range 9 days in 10 fall in. When today is running hot (40 % or more above a usual day so far) the next 6 hours are lifted by the same factor. Per hospital it compares the RED patients likely in the next 6 hours with the free resus bays and flags **likely stretched**. ER desks see their own **Next 6 hours** line under **Today**. It needs a few weeks of cases before it says anything firm, and says so until then.

## Accountability report (administrator)

**Accountability** (admin), for any dates: per hospital, the alerts it was offered and what it did — accepted, declined, **no answer** (let lapse), or taken by another hospital first — its answer rate, median time to answer, cases it handed on, and **which desk logins** accepted or declined. Below: every case no hospital took (RED first) with what each hospital offered did, and each ambulance's cases, delays and diverts. **Timeline** opens any of those cases step by step. **Print** gives a clean copy.

## Languages

GoldenHour speaks **English, ಕನ್ನಡ (Kannada), हिन्दी (Hindi), தமிழ் (Tamil), తెలుగు (Telugu) and मराठी (Marathi)** — the ambulance app, the ER desk and the admin console alike. In the app: **Settings → Appearance → Language**. On the desk and admin console: the **Language** button (account menu, or under the sign-in form) opens the list. The choice is remembered on that device. Case codes, names, numbers and medical abbreviations (BP, ECG, STEMI, GCS…) stay as they are. Translations are in `i18n-<code>.js` next to each page; the wording in every language other than English should be reviewed by a native speaker before wide rollout — corrections are welcome.

## Bluetooth patient monitor (ambulance app)

On **New alert → Vitals**, **Monitor** connects a Bluetooth patient monitor that uses the standard Bluetooth health profiles — heart rate, pulse oximeter (SpO₂), blood pressure, thermometer. Pick it in the list; the vitals fill as it measures (implausible readings, like a loose probe, are ignored). Once a hospital has accepted, changed readings go to the ER as a patient update at most once a minute (heart rate ±5, SpO₂ ±2, BP ±10), so the desk sees the same numbers and a patient getting worse raises the usual alert. **Disconnect** ends it. Many cheap fingertip oximeters use a private protocol instead; the app says so, and the vitals are typed in as before. Android asks for **Nearby devices** permission the first time.

## Green corridor

When traffic is the problem, ask the traffic police to clear the road:

- **Crew:** on the trip screen, **Green corridor**. GoldenHour makes a private live map of the ambulance — where it is, its road route and the hospital, with the ETA, and **no patient details** — and opens a ready text message to the traffic-control contacts for that area. Press **Send**; or **Share the link…** / **Copy link** for anyone else.
- **ER desk:** on an accepted case, **Green corridor → Get link** gives the same link and the contacts. The card shows when a corridor was asked for.
- **Administrator:** **Fleet status → Green corridor — traffic-control contacts**: add each city's traffic-police control room with a phone that receives texts and, optionally, the area it covers (centre and radius; no area = everywhere).

The link shows the ambulance until it arrives (then "arrived", for 15 minutes) and expires after 6 hours. Nothing is sent without the crew pressing Send.

## Video calls between the ER and the crew

Once a hospital has accepted, either side can start a video call:

- **ER desk:** on the case, **Video call → Call crew**. A small call window opens at the bottom right with the crew's camera (they point the phone's rear camera at the patient), **Mute** and **Hang up**. When the crew calls, the window rings with **Answer** / **Decline**; once one screen at the hospital answers, the others stop ringing.
- **Crew:** on the trip screen, **Video call ER**. When the ER calls, the phone rings full-screen (and notifies if GoldenHour is in the background): **Answer**, then **Mute**, **Flip camera** and **Hang up**.

Calls go phone to desk directly where the networks allow it, and otherwise through **GoldenHour's own relay on AWS** (a TURN server in the same Region — no third-party calling service). Relay passwords last an hour and work only for that purpose. Nothing is recorded; the case timeline notes when a call started and how long it lasted. The browser asks for the camera and microphone the first time; on Android, GoldenHour asks for **Camera** and **Microphone**.

## Automatic bed counts (FHIR / HL7)

A hospital's own information system can keep its capacity strip current:

1. Admin console → **Network capacity → Automatic bed counts**: pick the hospital, name the system, **Issue key**. Copy the key — it is shown once (revoke and issue a new one if it is lost).
2. Point the hospital system at GoldenHour with `Authorization: Bearer <key>`:
   - **FHIR R4** — `POST /api/v1/integrations/fhir` (`application/fhir+json`): a `Bundle` of bed `Location`s (emergency / resuscitation beds — type `ER` or `ETU`, or "emergency" / "resus" in the name; `operationalStatus` `U` = free), or a `MeasureReport` with groups coded `resus-beds-available`, `ventilators-available`, `ct-available`, `ot-available`, `cathlab-available`, `blood-available`, `diversion` (system `https://goldenhour.health/fhir/capacity`), or SANER `numVent` / `numVentUse`. The answer is an `OperationOutcome`.
   - **HL7 v2** — `POST /api/v1/integrations/hl7` (text): `ADT^A20` bed-status updates (`NPU` bed location and status). GoldenHour keeps each bed's last status and counts free beds in emergency units (point of care ER, ED, EMERGENCY, RESUS, CASUALTY). The answer is an HL7 `ACK` (`AA`, or `AE` with the reason).
3. The desk's capacity strip then says **From your hospital system (HL7 / FHIR)**. A nurse can still change it; the next message from the system replaces it. The admin list shows each system's last message and whether it was accepted.
