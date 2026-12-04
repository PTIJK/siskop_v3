#!/usr/bin/env bash
# Run from the repository root as an unprivileged Cloud user with PostgreSQL 17 installed.
set -euo pipefail
bin=${SISKOP_TEST_POSTGRES_BIN:?Set the PostgreSQL 17 bin directory}
base=aaecb3af2bf00e978d6ac5822340f6817d4fb731
dir=$(mktemp -d)
running=false
cleanup() {
  if "$running"; then "$bin/pg_ctl" -D "$dir/db" -m fast -w stop >/dev/null; fi
  rm -rf "$dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
port=$(node --input-type=module -e 'import {freePort} from "./scripts/cloud-qa.mjs"; console.log(await freePort())')
export PGHOST=127.0.0.1 PGPORT="$port" PGUSER=postgres PGPASSFILE="$dir/pgpass" PGSSLMODE=disable
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGDATABASE PGPASSWORD PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING
export DATABASE_URL="postgresql://postgres@127.0.0.1:$port/nexcoop_upgrade_test"
export DOTENV_CONFIG_PATH="$dir/empty.env"
touch "$DOTENV_CONFIG_PATH" "$PGPASSFILE"
chmod 600 "$PGPASSFILE"
"$bin/initdb" -D "$dir/db" -U postgres --auth=trust --no-locale --encoding=UTF8 > /dev/null
"$bin/pg_ctl" -D "$dir/db" -l "$dir/postgres.log" -w start -o "-h 127.0.0.1 -p $port -c unix_socket_directories=" > /dev/null
running=true
"$bin/createdb" nexcoop_upgrade_test
git archive "$base" apps/backend/prisma | tar -x -C "$dir"
pnpm --filter @siskop/backend exec prisma migrate deploy --schema "$dir/apps/backend/prisma/schema.prisma" > "$dir/migrations.log" 2>&1 || { cat "$dir/migrations.log"; exit 1; }
sql() { "$bin/psql" -X -qAt -v ON_ERROR_STOP=1 -d "${QA_DATABASE:-nexcoop_upgrade_test}" "$@"; }
sql <<'SQL'
BEGIN;
INSERT INTO "Tenant" (id,name,slug,address,"registrationNo",type,"journalSeq") VALUES ('cmvpy390900018h9b1zq0c87x','Koperasi QA','numbering-restore','QA','QA-RESTORE','KONVENSIONAL',1);
INSERT INTO "CooperativeUnit" (id,"tenantId",type,name,"updatedAt") VALUES ('unit','cmvpy390900018h9b1zq0c87x','KSP','Unit QA',now());
INSERT INTO "Role" (id,"tenantId",name,permissions) VALUES ('role','cmvpy390900018h9b1zq0c87x','QA','{}');
INSERT INTO "User" (id,"tenantId","roleId",email,name,"updatedAt") VALUES ('user','cmvpy390900018h9b1zq0c87x','role','staff@example.test','Staf QA',now());
INSERT INTO "Member" (id,"tenantId","memberId","accountNumber","fullName",address,"birthPlace",occupation,"isActive","identityUnverified",nik,"birthDate","updatedAt") VALUES
  ('m1','cmvpy390900018h9b1zq0c87x','RESTORE-M1','0010000001','Aktif','QA','QA','QA',true,false,'3578000000000001','1990-01-01',now()),
  ('m2','cmvpy390900018h9b1zq0c87x','RESTORE-M2','ACC-RESTORE','Nonaktif','QA','QA','QA',false,false,'3578000000000002','1990-01-02',now()),
  ('m3','cmvpy390900018h9b1zq0c87x','TMP-RESTORE','9000000001','Provisional','QA','QA','QA',true,true,NULL,NULL,now());
INSERT INTO "UnitMembership" (id,"memberId","unitId") VALUES ('um1','m1','unit'),('um2','m2','unit'),('um3','m3','unit');
INSERT INTO "SavingConfig" (id,"tenantId",name,type,"rateType",rate,"periodUnit") VALUES ('sc','cmvpy390900018h9b1zq0c87x','QA','SUKARELA','BUNGA',0,'MONTHLY');
INSERT INTO "Saving" (id,"tenantId","unitId","memberId","savingConfigId",balance,"updatedAt") VALUES ('s1','cmvpy390900018h9b1zq0c87x','unit','m1','sc',100025.35,now());
INSERT INTO "SavingTransaction" (id,"savingId","tenantId",type,amount,"createdBy") VALUES ('st1','s1','cmvpy390900018h9b1zq0c87x','DEPOSIT',100025.35,'user');
INSERT INTO "LoanConfig" (id,"tenantId",name,type,"rateType",rate,"maxTermMonths") VALUES ('lc','cmvpy390900018h9b1zq0c87x','QA','KONVENSIONAL','BUNGA',5,12);
INSERT INTO "Loan" (id,"tenantId","unitId","memberId","loanConfigId","principalAmount","totalAmount","termMonths","monthlyPayment","remainingAmount","updatedAt")
  VALUES ('l1','cmvpy390900018h9b1zq0c87x','unit','m2','lc',200000.50,210000.55,2,105000.28,105000.27,now());
INSERT INTO "LoanPayment" (id,"loanId","tenantId",amount,"paidAt","createdBy") VALUES ('lp1','l1','cmvpy390900018h9b1zq0c87x',105000.28,now(),'user');
INSERT INTO "Account" (id,"tenantId",code,name,category,"normalBalance","updatedAt") VALUES
  ('cash','cmvpy390900018h9b1zq0c87x','1-1000','Kas','ASET','DEBIT',now()),('saving','cmvpy390900018h9b1zq0c87x','2-1000','Simpanan','KEWAJIBAN','KREDIT',now());
INSERT INTO "JournalEntry" (id,"tenantId","unitId","entryDate","sourceType","sourceId","description","entryNo")
  VALUES ('j1','cmvpy390900018h9b1zq0c87x','unit',now(),'SAVING_TRANSACTION','st1','Setoran QA',1);
INSERT INTO "JournalLine" (id,"journalEntryId","tenantId","accountId",debit,credit) VALUES
  ('jl1','j1','cmvpy390900018h9b1zq0c87x','cash',100025.35,0),('jl2','j1','cmvpy390900018h9b1zq0c87x','saving',0,100025.35);
COMMIT;
SQL
snapshot() {
  sql <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT md5(jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(m) - 'accountNumber' - 'canonicalAccountNumber' - 'updatedAt' ORDER BY id) FROM "Member" m WHERE id IN ('m1','m2','m3')),
  (SELECT jsonb_agg(to_jsonb(u) ORDER BY id) FROM "UnitMembership" u WHERE "memberId" IN ('m1','m2','m3')),
  (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM "Saving" s WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM "SavingTransaction" s WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM "Loan" l WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM "LoanPayment" p WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM "JournalEntry" j WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM "JournalLine" j WHERE "tenantId"='cmvpy390900018h9b1zq0c87x')
)::text);
SELECT concat_ws('|',
  (SELECT sum(balance) FROM "Saving" WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT sum(amount) FROM "SavingTransaction" WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT sum("remainingAmount") FROM "Loan" WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT sum(amount) FROM "LoanPayment" WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT sum(debit) FROM "JournalLine" WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'),
  (SELECT sum(credit) FROM "JournalLine" WHERE "tenantId"='cmvpy390900018h9b1zq0c87x'));
COMMIT;
SQL
}
before=$(snapshot)
echo "Before expansion: $before"
expansion=apps/backend/prisma/migrations/20261204020000_member_numbering/migration.sql
sql -c 'CREATE ROLE siskop_migration NOLOGIN'
sql -c 'CREATE ROLE siskop_runtime LOGIN; GRANT SELECT ON "Member" TO siskop_runtime'
if sql -c 'SET SESSION AUTHORIZATION siskop_migration' -f "$expansion" > "$dir/guard.log" 2>&1; then
  echo "Expansion bypassed the maintenance guard"; exit 1
fi
grep -q NUMBERING_MAINTENANCE_REQUIRED "$dir/guard.log"

# Assert the real expansion fails while an existing reader still holds Member.
export QA_READER_READY="$dir/reader-ready" QA_READER_RELEASE="$dir/reader-release"
mkfifo "$QA_READER_RELEASE"
"$bin/psql" -Xq -d nexcoop_upgrade_test -U siskop_runtime -v ON_ERROR_STOP=1 > "$dir/reader.log" <<'SQL' &
BEGIN;
SELECT count(*) FROM "Member";
\! touch "$QA_READER_READY"; timeout 15 cat "$QA_READER_RELEASE"
ROLLBACK;
SQL
reader=$!
for ((attempt=0; attempt<100; attempt++)); do
  [[ -e "$QA_READER_READY" ]] && break
  sleep 0.1
done
test -e "$QA_READER_READY"
if sql -c 'SET SESSION AUTHORIZATION siskop_migration' -c "SET siskop.numbering_maintenance = 'on'" \
    -f "$expansion" > "$dir/guard.log" 2>&1; then
  echo "Expansion allowed a connected runtime despite maintenance"; exit 1
fi
grep -q NUMBERING_MAINTENANCE_REQUIRED "$dir/guard.log"
if timeout 4 "$bin/psql" -Xq -d nexcoop_upgrade_test -v ON_ERROR_STOP=1 -v VERBOSITY=verbose \
    -f "$expansion" > "$dir/contention.log" 2>&1; then
  echo "Expansion unexpectedly acquired the Member lock"; exit 1
fi
grep -q 55P03 "$dir/contention.log"
test "$(PGOPTIONS='-c statement_timeout=300' sql -c 'SELECT count(*) FROM "Tenant"')" = 1
test "$(sql -c "SELECT to_regclass('public.\"MemberAccountAlias\"') IS NULL AND NOT EXISTS
  (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND
    ((table_name='Tenant' AND column_name='numberingAllocatorEnabled') OR
     (table_name='Member' AND column_name='canonicalAccountNumber')))")" = t
echo release > "$QA_READER_RELEASE"
wait "$reader"
echo "Maintenance guard denied missing opt-in and a connected runtime. Busy Member failed with 55P03; Tenant reads and base schema remained intact."
pnpm --filter @siskop/backend exec prisma migrate deploy > "$dir/migrations.log" 2>&1 || { cat "$dir/migrations.log"; exit 1; }
test "$before" = "$(snapshot)"
pnpm --filter @siskop/backend exec prisma migrate diff --from-url "$DATABASE_URL" \
  --to-schema-datamodel prisma/schema.prisma --exit-code
cli() { pnpm --filter @siskop/backend exec tsx scripts/account-numbering.ts "$@" cmvpy390900018h9b1zq0c87x; }
# Most operations take a positional code after the tenant.
report=$(cli report)
test "$(jq -r .total <<< "$report")" = 3
test "$(cli enroll)" = '"001"'
report=$(cli report)
hash=$(jq -r .planHash <<< "$report")
run=$(pnpm --filter @siskop/backend exec tsx scripts/account-numbering.ts start cmvpy390900018h9b1zq0c87x "$hash" rehearsal | jq -r .)
# Force one committed checkpoint by invoking the same operation with a batch size of one.
batch() {
  QA_RUN_ID="$run" pnpm --filter @siskop/backend exec tsx -e 'import {backfillNumberingBatch} from "./src/lib/account-numbering-operations.ts"; import {db} from "./src/lib/db.ts"; backfillNumberingBatch("cmvpy390900018h9b1zq0c87x", process.env.QA_RUN_ID!, 1).then(console.log).finally(() => db.$disconnect());'
}
test "$(batch)" = 1
test "$(sql -c 'SELECT count(*) FROM "NumberingRunItem"')" = 1
# Wait for PostgreSQL to confirm the resumed process is blocked on the tenant lock.
export QA_WRITER_READY="$dir/writer-ready" QA_RELEASE_FIFO="$dir/release"
mkfifo "$QA_RELEASE_FIFO"
sql <<'SQL' &
BEGIN;
SELECT id FROM "Tenant" WHERE id='cmvpy390900018h9b1zq0c87x' FOR UPDATE;
\! touch "$QA_WRITER_READY"; timeout 30 cat "$QA_RELEASE_FIFO"
INSERT INTO "Member" (id,"tenantId","memberId","fullName",address,"birthPlace",occupation,nik,"birthDate","updatedAt")
  VALUES ('m4','cmvpy390900018h9b1zq0c87x','RESTORE-M4','Concurrent','QA','QA','QA','3578000000000004','1990-01-04',now());
COMMIT;
SQL
writer=$!
for ((attempt=0; attempt<100; attempt++)); do
  [[ -e "$QA_WRITER_READY" ]] && break
  sleep 0.1
done
test -e "$QA_WRITER_READY"
batch > "$dir/resume.out" &
resume=$!
blocked=false
for ((attempt=0; attempt<150; attempt++)); do
  if [[ $(sql -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'") -gt 0 ]]; then
    blocked=true
    break
  fi
  sleep 0.1
done
echo release > "$QA_RELEASE_FIFO"
wait "$writer"
wait "$resume"
"$blocked"
cat "$dir/resume.out"
test "$(tail -n 1 "$dir/resume.out")" = 1
echo "Backfill resume observed waiting on the concurrent writer lock."
test "$(batch)" = 1
test "$(batch)" = 0
test "$(batch)" = 0
test "$(sql -c 'SELECT state||processed FROM "NumberingRun"')" = DONE3
test "$(sql -c 'SELECT count(DISTINCT "canonicalAccountNumber") FROM "Member"')" = 4
test "$before" = "$(snapshot)"
cutover=$(cli cutover)
test "$before" = "$(snapshot)"
echo "After cutover: $(snapshot)"
rollback=$(cli rollback)
test "$before" = "$(snapshot)"
echo "After rollback: $(snapshot)"
test "$(jq -r .financialFingerprint <<< "$cutover")" = "$(jq -r .financialFingerprint <<< "$rollback")"
test "$(sql -c "SELECT \"accountNumber\" FROM \"Member\" WHERE id='m1'")" = 0010000001
"$bin/pg_dump" -Fc -d nexcoop_upgrade_test -f "$dir/backup.dump"
"$bin/createdb" nexcoop_restore_test
"$bin/pg_restore" --exit-on-error --no-owner -d nexcoop_restore_test "$dir/backup.dump"
test "$before" = "$(QA_DATABASE=nexcoop_restore_test snapshot)"
mappings='SELECT id,"memberId","accountNumber","canonicalAccountNumber" FROM "Member" ORDER BY id'
test "$(sql -c "$mappings")" = "$(QA_DATABASE=nexcoop_restore_test sql -c "$mappings")"
echo "After restore: $(QA_DATABASE=nexcoop_restore_test snapshot)"
sql -c "$mappings"
