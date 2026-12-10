import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collector } from "./collector.mjs";

test("reads only workspace metadata and resumes incomplete events once", (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "mission-control-")));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, "sessions"));
  const file = join(home, "sessions", "test.jsonl");
  const db = new DatabaseSync(join(home, "state_5.sqlite"));
  db.exec(
    "CREATE TABLE threads(id,name,git_branch,agent_role,updated_at,tokens_used,rollout_path,cwd); CREATE TABLE thread_spawn_edges(child_thread_id,parent_thread_id)",
  );
  const insert = db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?,?)");
  insert.run("1", "Build", "main", null, 0, 42, file, "/project");
  insert.run("2", "Private chat", "main", null, 0, 0, file, "/other");
  db.close();
  const record = (payload) =>
    JSON.stringify({
      timestamp: "2026-12-04T00:00:00Z",
      type: "event_msg",
      payload,
    });
  writeFileSync(
    file,
    record({ type: "task_started" }) +
      "\n" +
      record({
        type: "task_complete",
        last_agent_message: "private output",
        duration_ms: 65,
      }),
  );
  const read = collector("/project", home);
  assert.deepEqual(
    read().map((row) => row.status),
    ["Running"],
  );
  appendFileSync(
    file,
    "\n" +
      record({
        type: "patch_apply_end",
        success: true,
        changes: { "docs/QA.md": {}, "../private": {} },
      }) +
      "\n",
  );
  const [row] = read();
  assert.equal(row.duration, 65);
  assert.equal(row.status, "Completed");
  assert.deepEqual(row.files, ["docs/QA.md"]);
  assert.equal(read()[0].events.length, 2);
  assert.ok(!JSON.stringify(row).includes("private"));
});
