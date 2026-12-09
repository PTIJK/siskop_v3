import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export const team = JSON.parse(
  readFileSync(new URL("team.json", import.meta.url)),
);
export const implementation = ["backend", "frontend", "infra"];
export function openHarness(root, readOnly = false) {
  const dir = join(root, ".local", "mission-control");
  const path = join(dir, "runs.sqlite");
  if (readOnly && !existsSync(path)) return null;
  if (!readOnly) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path, { readOnly });
  db.exec("PRAGMA busy_timeout=3000");
  if (!readOnly)
    db.exec(`CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, brief TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS run_notes(run INTEGER, note TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs(run INTEGER, agent TEXT, status TEXT, owner INTEGER, markdown TEXT, PRIMARY KEY(run,agent));`);
  return db;
}
export function board(db) {
  const run = db?.prepare("SELECT * FROM runs ORDER BY id DESC LIMIT 1").get();
  const jobs = run
    ? db
        .prepare(
          "SELECT agent,status,owner,length(markdown)>0 AS available FROM jobs WHERE run=?",
        )
        .all(run.id)
    : [];
  const agents = team.map((role) => {
    const pending = role.needs.filter(
      (id) => !jobs.some((j) => j.agent === id && j.status === "Completed"),
    );
    const job = jobs.find((j) => j.agent === role.id);
    let status = job?.status;
    if (status === "Running") {
      try {
        process.kill(job.owner, 0);
      } catch (error) {
        if (error.code === "ESRCH") status = "Interrupted";
      }
    }
    return {
      ...role,
      pending,
      status:
        status || (!run ? "Unassigned" : pending.length ? "Waiting" : "Ready"),
      available: Boolean(job?.available),
    };
  });
  return { run: run || null, agents };
}
export function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = action();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function claim(db, id, automaticRun) {
  return transaction(db, () => {
    const { run, agents } = board(db);
    if (!run) throw Error("Start a feature with the init command first.");
    if (
      automaticRun !== undefined &&
      (run.id !== automaticRun ||
        agents.some((a) =>
          ["Failed", "Blocked", "Running", "Interrupted"].includes(a.status),
        ))
    )
      throw Error("The run changed or needs attention. Check harness status.");
    const agent = agents.find((role) => role.id === id);
    if (!agent)
      throw Error("Unknown agent. Choose " + team.map((r) => r.id).join(", "));
    if (
      !["Ready", "Blocked", "Interrupted", "Failed"].includes(agent.status) ||
      agent.pending.length
    )
      throw Error(
        agent.name +
          " is " +
          agent.status +
          (agent.pending.length
            ? ". Waiting for " + agent.pending.join(", ")
            : ""),
      );
    if (
      implementation.includes(id) &&
      agents.some(
        (a) => implementation.includes(a.id) && a.status === "Running",
      )
    )
      throw Error(
        "Another implementation agent is editing this checkout. Retry after it finishes.",
      );
    const handoffs = agent.needs.map(
      (dep) =>
        db
          .prepare("SELECT markdown FROM jobs WHERE run=? AND agent=?")
          .get(run.id, dep).markdown,
    );
    const notes = db
      .prepare("SELECT note FROM run_notes WHERE run=? ORDER BY rowid")
      .all(run.id)
      .map((row) => row.note);
    db.prepare(
      "INSERT OR REPLACE INTO jobs(run,agent,status,owner) VALUES(?,?,'Running',?)",
    ).run(run.id, id, process.pid);
    return { run, agent, handoffs, notes };
  });
}
