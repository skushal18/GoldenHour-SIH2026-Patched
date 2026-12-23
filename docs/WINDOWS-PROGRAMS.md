# GoldenHour on Windows: ER Desk and Admin

Two normal Windows programs, each with its own setup file:

| Setup file | Program | For |
|---|---|---|
| `GoldenHour-ER-Desk-Setup.exe` | GoldenHour ER Desk | the emergency department's PCs |
| `GoldenHour-Admin-Setup.exe` | GoldenHour Admin | the GoldenHour administrators. Needs Tailscale: [guide](ADMIN-PRIVATE-ACCESS.md) |

The screens are inside the program. Only the data (cases, positions, capacity, logins) comes from GoldenHour on AWS, so without internet the program still opens and says it is offline.

## Install

1. Open the setup file. Windows may say **"Windows protected your PC"**, because the files are not signed with a paid certificate: choose **More info**, then **Run anyway**.
2. Choose who it is for (only you, or everyone on this PC) and the folder.
3. Choose the desktop shortcut, the Start menu entry and **start when Windows starts**.
4. Open it and sign in.

Uninstall from **Settings > Apps**. To update, run the new setup file; it replaces the old version and keeps the settings and the PC's approval. The programs do not update themselves.

For many PCs, an IT team can run it without questions:

```bat
GoldenHour-ER-Desk-Setup.exe /S /STARTUP /D=C:\Program Files\GoldenHour ER Desk
```

`/S` asks nothing, `/NODESKTOP` and `/NOSTARTMENU` leave out the shortcuts, `/STARTUP` or `/NOSTARTUP` decide starting with Windows, `/D=` (last, without quotes) sets the folder.

## What the programs add to the browser version

- The ER Desk keeps running beside the clock when its window is closed, so alerts still arrive; a waiting case flashes the taskbar and can bring the window to the front.
- It uses Windows notifications and Windows' own location service.
- It has its own identity for [approved PCs](#approved-pcs-only-er-desks).

## Approved PCs only (ER desks)

Each PC has its own key. The server only accepts signatures made with it, so the right username and password on an unknown PC open nothing once a hospital is switched on.

**Switch a hospital on (administrator)**

1. Admin > **Devices**. While a hospital's switch is off, every PC that signs in is listed but none is stopped.
2. Approve its PCs, and give them names such as *Triage desk* with ⋮ > **Rename**.
3. Turn the hospital's **Approved PCs only** switch on. If a PC used in the last 14 days would stop working, Admin lists it first and offers to approve it.

**A new PC.** Its first sign-in shows *Waiting for approval*. It appears at the top of **Devices** (and as a number in the menu) with the hospital, PC name and time. After **Approve**, the ER desk opens on that PC by itself.

**A lost, sold or moved PC.** **Devices** > ⋮ > **Remove**. It is signed out at once and cannot sign in again until it is approved again.

Every approval, refusal, removal, blocked try and switch is in the audit log.

**How safe it is**

- *The Windows program* keeps its key in a file sealed by Windows for that Windows user on that PC. Copied to another PC, the file does not open.
- *A browser* keeps a key that pages can use but not read. Clearing the browsing data, a private window or another browser needs a new approval. Copying the whole Windows user profile to another PC is harder to rule out than with the program, so use the program on PCs that matter.
- A copied sign-in token is not enough: each request also carries a signature that is valid for five minutes.
- Malware running on an approved PC as the same user can use the ER desk, as it could with any program. Keep Windows updated and lock the screen.

Ambulance phones, the police green corridor link and the family links do not use PC approval.

## A lost ambulance phone

Admin > **Ambulances** > the vehicle: **New code** signs the old phone out on its next request, and the new phone uses the new code. **Switch off** does the same without a new code.

## Build them

`.github/workflows/build-windows.yml` builds both on Windows, then installs, opens, updates and removes them as a test. Locally: `cd desktop && npm ci && npm test && node scripts/build.js desk` (the setup file itself needs Windows).
