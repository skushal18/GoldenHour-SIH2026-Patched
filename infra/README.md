# infra/ — GoldenHour on AWS as code

| File | What |
|---|---|
| `goldenhour.yaml` | The whole stack (CloudFormation): network, RDS, secrets, Beanstalk, S3 + CloudFront, the video-call relay (TURN on EC2), monitoring, budget, optional GitHub OIDC deploy role |
| `eb/` | Copied into the Beanstalk bundle: `Procfile` (`node backend/src/start.js`) and `.platform/nginx/` (WebSocket upgrade, 13 MB bodies) |
| `scripts/build.sh` | Builds `dist/backend.zip` (Beanstalk bundle) and `dist/web/` (front-ends for S3) |
| `scripts/deploy.sh` | Deploys the checkout with the AWS CLI (same steps as `.github/workflows/deploy-aws.yml`) |
| `scripts/power.sh` | `stop` / `start` / `status` — sleep or wake by hand (app instance, database and video relay) |
| `scripts/pack-web.js` | Packs `dist/web` into one JSON file, for sessions that can upload one file but not run `aws s3 sync` |

The resources, IDs, costs and how to operate them are in [`deploy/aws/README.md`](../deploy/aws/README.md).

## Rebuild everything

Region **ap-southeast-2** for every command (`export AWS_REGION=ap-southeast-2`). Account `109933871250`.

```bash
# 1. The stack (~20 min: RDS ~10, Beanstalk ~3, CloudFront ~5)
aws cloudformation deploy --stack-name goldenhour --template-file infra/goldenhour.yaml \
  --s3-bucket goldenhour-artifacts-<acct> --s3-prefix cfn \
  --capabilities CAPABILITY_NAMED_IAM --tags Project=GoldenHour
#    The template (~60 KB) is over CloudFormation's 51,200-byte inline limit, so it goes through
#    S3 (on a brand-new account, create that bucket first). For an update, a change set is
#    safer: upload the template, create-change-set --template-url … with UsePreviousValue=true
#    for every parameter you are not changing, review it, then execute it.

# 2. The application (backend to Beanstalk, front-ends to S3, CloudFront invalidation)
infra/scripts/deploy.sh
```

That is all. On first boot the server creates its tables, loads the 100 network hospitals into the empty `hospitals` table (`HospitalSeedOnBoot=true`) and creates the administrator from the `goldenhour/app` secret. Then follow *First sign-in* in `deploy/aws/README.md`.

Parameters worth knowing (defaults in brackets):

| Parameter | |
|---|---|
| `InstanceType` [`t4g.micro`] | or `t4g.small` |
| `DbEngineVersion` [`8.4`] | MySQL 8.4 LTS — do not use 8.0 (Extended Support charges) |
| `DbBackupRetentionDays` [`1`] | the Free plan allows 1; set 7 on the Paid plan |
| `HospitalSeedOnBoot` [`true`] | add the hospitals of `data/hospitals/india_hospitals.csv` that are missing |
| `IdleStopMinutes` [`120`] | sleep (instance 0, RDS and the relay stopped) after this long without a request; `/wake` or any page visit starts it again |
| `TurnInstanceType` [`t4g.micro`] | the video-call relay; must be a free-tier type on the Free plan |
| `GitHubOidc` [`none`] | `create` (also creates the OIDC provider) or `existing` (in use: the provider was made by hand); lets GitHub deploy `Patch-2` |
| `AdminPrivate` [`off`] | `on`: administration only through Tailscale; see `docs/ADMIN-PRIVATE-ACCESS.md` |
| `TurnImageId` | the relay's system image, fixed so other updates never rebuild the relay |
| `AlertEmail`, `MonthlyBudgetUsd` [`20`] | alarms and budget |

Notes

- A new CloudFront domain means a new APK: put it in `app/www/config.js` (`SERVER_BASE`), push, run **Build GoldenHour APK**.
- The RDS instance has deletion protection and `DeletionPolicy: Snapshot`; deleting the stack leaves a final snapshot. The stack has termination protection on.
- The Beanstalk CNAME is `goldenhour-<account>.ap-southeast-2.elasticbeanstalk.com`; CloudFront reaches it over HTTP on port 80, which only CloudFront's origin-facing addresses may use.

## Monitoring and backups (v9)

All alarms email `AlertEmail` through the `goldenhour-alerts` topic.

| Alarm | Fires when |
|---|---|
| `goldenhour-health-failing` | `/health` failed twice in a row (10 minutes) |
| `goldenhour-health-slow` | `/health` took longer than 8 s twice in a row |
| `goldenhour-db-cpu-high` | database CPU above 80 % for 15 minutes |
| `goldenhour-db-memory-low` | database free memory below 80 MB for 15 minutes |
| `goldenhour-db-storage-low` | database free storage below 2 GiB |
| `goldenhour-sleeper-failing` / `goldenhour-waker-failing` | the idle sleeper or the waker failed |
| `goldenhour-snapshot-failing` | the daily snapshot failed |

**Backups.** The Free plan allows 1 day of automated backups (`DbBackupRetentionDays`; set 7 after upgrading to the Paid plan). On top of that, `goldenhour-daily-snapshot` takes a manual snapshot at most once a day while the database runs and keeps the newest 7 (`goldenhour-daily-*`). While the database sleeps its data cannot change, so the newest snapshot stays current. Deleting the stack snapshots the database first (`DeletionPolicy: Snapshot`), and deletion protection is on.

**Restore drill.** `AWS_PROFILE=goldenhour bash infra/scripts/restore-test.sh` restores the newest snapshot into a temporary instance, checks it comes up, and deletes it (15–25 minutes, a few cents). Run it before a pilot and every few months.

## Video-call relay (TURN)

`TurnInstance` runs coturn (Docker image `coturn/coturn:4.19.2`) on a Graviton `t4g.micro` (`TurnInstanceType`; a free-plan project can only launch free-tier types) with an Elastic IP (`TurnAddress`, also in the stack outputs). It listens on UDP/TCP 3478 and relays on UDP 49160–49250. It authenticates with `TURN_SECRET` from the `goldenhour/app` secret (filled by the seeder): the API hands each caller a one-hour HMAC credential (`/api/v1/desk/ice`, `/api/v1/requests/:code/ice`). It never relays to private, loopback, link-local or multicast addresses. The idle sleeper stops it with the rest of the stack and the waker starts it again; `power.sh status` shows it.

Running cost while awake: roughly the instance (t4g.micro), the public IPv4 address, an 8 GB gp3 volume and data transfer out for relayed calls; while asleep, only the address and the volume.
