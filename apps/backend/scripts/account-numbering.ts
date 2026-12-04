import { db } from "../src/lib/db.js";
import {
  backfillNumberingBatch, enrollNumbering, numberingReport, setNumberingDisplay, startNumberingRun
} from "../src/lib/account-numbering-operations.js";

const [action, tenantId, arg, actor] = process.argv.slice(2);

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !/^\/[a-z0-9_]+_(?:qa|test)$/.test(url.pathname)) {
    throw new Error("This CLI requires a disposable loopback _qa or _test database.");
  }
  if (!tenantId || !action) throw new Error("Usage: account-numbering <report|enroll|start|batch|cutover|rollback> <tenant-id> [plan-hash|run-id] [actor]");
  if (action === "report") return db.$transaction(tx => numberingReport(tx, tenantId), { isolationLevel: "RepeatableRead" });
  if (action === "enroll") return db.$transaction(tx => enrollNumbering(tx, tenantId));
  if (action === "start" && arg && actor) return startNumberingRun(tenantId, arg, actor);
  if (action === "batch" && arg) return backfillNumberingBatch(tenantId, arg);
  if (action === "cutover" || action === "rollback") return setNumberingDisplay(tenantId, action === "cutover");
  throw new Error("Invalid action or arguments");
}

main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error(error instanceof Error ? error.message : "Numbering failed");
  process.exitCode = 1;
}).finally(() => db.$disconnect());
