# Documentation

**Admin through Tailscale** (setup, adding or removing a PC, the backup way in): [ADMIN-PRIVATE-ACCESS.md](ADMIN-PRIVATE-ACCESS.md)

## Current

| file | what it covers |
|---|---|
| [`../README.md`](../README.md) | what GoldenHour does, security, configuration, the full API and realtime event list, limits |
| [`GOLDENHOUR-GUIDE.md`](GOLDENHOUR-GUIDE.md) | links and the user guide for administrators, ER desks and crews — every feature, step by step |
| [`WINDOWS-PROGRAMS.md`](WINDOWS-PROGRAMS.md) | the two Windows programs (install, silent install, update), approved PCs, a lost PC or phone |
| [`../deploy/aws/README.md`](../deploy/aws/README.md) | the live AWS deployment: resource IDs, sleep/wake, video relay, costs, operating runbook |
| [`../infra/README.md`](../infra/README.md) | the CloudFormation template and the build / deploy / power scripts |
| [`../QUICKSTART.md`](../QUICKSTART.md) | the demo-day runbook: two laptops, one Wi-Fi, ten minutes |
| [`../DEPLOYMENT.md`](../DEPLOYMENT.md) | local MySQL setup, and deploying to a real server |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | the broadcast lifecycle, first-accept-wins, tracking, persistence, and the v10 services (incidents, forecast, corridor, video calls, FHIR / HL7) |
| [`ambulance-app-api-contract.md`](ambulance-app-api-contract.md) | the exact payload the ambulance app sends, the rules the backend must honour, and the crew endpoints used during a trip |
| [`screenshots/`](screenshots/) | captures of the running system |

## Historical

These came from the two original repositories and are kept as project history.
**They describe layouts and instructions that no longer apply** — a `.env` in
the repository root, an `API_BASE` constant on line 15 of `www/app.js`, a
backend-only folder structure, a three-laptop demo with no hospital board.
Where they disagree with the files above, the files above are right.

| file | superseded by |
|---|---|
| `GoldenHour_Deployment_Documentation.pdf` | `../DEPLOYMENT.md` |
| `GoldenHour_Environment_Config.pdf` | `../backend/.env.example` |
| `GoldenHour_API_Documentation.pdf` | `ambulance-app-api-contract.md` + the API table in `../README.md` |
| `GoldenHour_Database_Documentation.pdf` | `../backend/database/schema.sql` (core tables) and `../backend/src/store/migrate.js` (every table, created or upgraded at boot) |
| `GoldenHour_API_Screenshots.pdf` | `screenshots/` |
| `AUDIT-AND-REDESIGN-PLAN.md`, `REBUILD-NOTES.md` | built; see the files above |
| `GoldenHour-Master-Doc-v3.md` | the original product brief for the ambulance app — still useful for intent, not for structure |
