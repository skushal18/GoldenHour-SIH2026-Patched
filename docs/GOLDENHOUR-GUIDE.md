# GoldenHour — links and quick guide

## Links

| What | Link | Who uses it |
|---|---|---|
| Home page | https://d1k7k7ahunvfhc.cloudfront.net/ | Everyone |
| **Admin console** (sign in) | https://d1k7k7ahunvfhc.cloudfront.net/admin/ | GoldenHour administrator |
| **ER desk** (sign in) | https://d1k7k7ahunvfhc.cloudfront.net/hospital/ | Hospital emergency teams |
| **Hospital activation** (first time only) | https://d1k7k7ahunvfhc.cloudfront.net/hospital/#activate | A hospital with an activation code |
| **Ambulance app** (in a browser) | https://d1k7k7ahunvfhc.cloudfront.net/ambulance/ | Ambulance crews |
| Ambulance app (Android APK) | GitHub → Actions → **Build GoldenHour APK** → latest run → `goldenhour-apk` | Ambulance crews (sign in with the code from the administrator) |
| Server status | https://d1k7k7ahunvfhc.cloudfront.net/health | Administrator |
| Wake the server | https://d1k7k7ahunvfhc.cloudfront.net/wake | Anyone (see "Sleeping" below) |

The admin console and the ER desk share one sign-in page: the account decides which opens. An administrator lands on the console; a hospital login lands on its own ER desk.

## Sign in as administrator (first time)

1. Open the AWS console, region **Asia Pacific (Sydney)**, then **Secrets Manager** → secret **`goldenhour/app`** → **Retrieve secret value**.
2. Note `SUPER_ADMIN_USERNAME` (it is `admin`) and `SUPER_ADMIN_PASSWORD`.
3. Open https://d1k7k7ahunvfhc.cloudfront.net/admin/ and sign in with them.
4. You are asked to choose a new password straight away (at least 10 characters, not containing the username). Keep it safe — from now on you sign in with it. The secret is not updated and is not used again.
5. Then set up an **authenticator app** (Google or Microsoft Authenticator, 1Password, Authy…): scan the QR code, type the 6-digit code, and **save the 10 recovery codes** somewhere safe away from the phone. From now on every admin sign-in is password + code. Lost the phone? Use a recovery code, or ask another administrator to **Reset authenticator** on your row.

Forgot the administrator password? Ask whoever manages AWS: it can be reset on the server (see `deploy/aws/README.md`).

## The admin console at a glance

The **side bar** holds everything: Hospital accounts, Directory, Ambulances, Live cases, Pilot metrics, Audit log — and at the bottom your own login (authenticator status), **Security** and **Sign out**. Other administrators are listed under **Security**, where a lost authenticator can be reset.

**Hospital accounts** lists the **active** hospitals. **＋ Add hospital login** opens a dialog to add one (or every directory hospital at once); a new login appears straight away — under *Waiting for activation* until the hospital activates it. Each hospital's **Options** box holds all its settings: sign-in timeout, reset password, new activation code, require or reset the authenticator, logo, disable/enable.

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

After **2 hours with no use**, GoldenHour puts its server to sleep and stops the database. Pages still open; the first sign-in, desk or ambulance request wakes it, and it is back in **about 8–10 minutes** (the page says it is starting up and reconnects by itself). A case sent from the ambulance app while it sleeps waits in the app and is sent once the server is up. An open ER desk keeps it awake. To wake it ahead of a demo, open https://d1k7k7ahunvfhc.cloudfront.net/wake and wait 10 minutes.

## Android APK: debug and signed release

Every push that changes the app builds the APK in GitHub Actions (**Actions → Build GoldenHour APK**, artifact `goldenhour-apk`). Once the release key is in the repository's Actions secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`), the same run also produces a **signed release APK** (artifact `goldenhour-release-apk`, version 9.0.*run*), checked with `apksigner`. A release APK cannot be installed over a debug one (different signature): uninstall the debug app first. Keep the release key safe — a lost key means a new app identity.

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
