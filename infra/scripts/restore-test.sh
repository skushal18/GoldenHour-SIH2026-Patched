#!/usr/bin/env bash
# ============================================================================
# Restore drill: prove a GoldenHour backup can actually be restored.
#
# Restores the newest goldenhour-daily-* snapshot (or an automated backup if
# there is none) into a temporary instance `goldenhour-restore-test` in the
# same private subnets, waits until it is available, prints what came back,
# then deletes it (no final snapshot). The live database is not touched.
#
# Takes ~15–25 minutes; costs a few cents (a db.t4g.micro for under an hour).
# Run it before a pilot and every few months:
#   AWS_PROFILE=goldenhour bash infra/scripts/restore-test.sh
# ============================================================================
set -euo pipefail
export AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
DB=goldenhour-db
TEST=goldenhour-restore-test

SNAP=$(aws rds describe-db-snapshots --db-instance-identifier "$DB" --snapshot-type manual \
  --query "reverse(sort_by(DBSnapshots[?Status=='available' && starts_with(DBSnapshotIdentifier, 'goldenhour-daily-')], &SnapshotCreateTime))[0].DBSnapshotIdentifier" --output text)
if [ "$SNAP" = "None" ] || [ -z "$SNAP" ]; then
  SNAP=$(aws rds describe-db-snapshots --db-instance-identifier "$DB" --snapshot-type automated \
    --query "reverse(sort_by(DBSnapshots[?Status=='available'], &SnapshotCreateTime))[0].DBSnapshotIdentifier" --output text)
fi
[ "$SNAP" != "None" ] && [ -n "$SNAP" ] || { echo "No available snapshot of $DB to restore."; exit 1; }

read -r SUBNETS SG <<<"$(aws rds describe-db-instances --db-instance-identifier "$DB" \
  --query "DBInstances[0].[DBSubnetGroup.DBSubnetGroupName, VpcSecurityGroups[0].VpcSecurityGroupId]" --output text)"
echo "Restoring $SNAP into $TEST (subnet group $SUBNETS)…"
START=$(date +%s)
aws rds restore-db-instance-from-db-snapshot --db-instance-identifier "$TEST" --db-snapshot-identifier "$SNAP" \
  --db-instance-class db.t4g.micro --db-subnet-group-name "$SUBNETS" --vpc-security-group-ids "$SG" \
  --no-publicly-accessible --no-multi-az --no-deletion-protection --tags Key=Project,Value=GoldenHour Key=Kind,Value=restore-test >/dev/null
cleanup() { echo "Deleting $TEST…"; aws rds delete-db-instance --db-instance-identifier "$TEST" --skip-final-snapshot --delete-automated-backups >/dev/null 2>&1 || true; }
trap cleanup EXIT
aws rds wait db-instance-available --db-instance-identifier "$TEST"
SECS=$(( $(date +%s) - START ))
aws rds describe-db-instances --db-instance-identifier "$TEST" \
  --query "DBInstances[0].{status:DBInstanceStatus,engine:EngineVersion,storage_gb:AllocatedStorage,encrypted:StorageEncrypted,endpoint:Endpoint.Address}" --output table
echo "RESTORE OK: $SNAP restored and available in $((SECS / 60)) min $((SECS % 60)) s. Record this date as your last restore drill."
