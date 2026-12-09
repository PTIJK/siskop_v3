import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import {
  realpathSync,
  mkdtempSync,
  rmSync,
  cpSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { board, openHarness } from "./store.mjs";

test("runs the roster with prerequisite handoffs, blocked retries and isolated feature state", (t) => {
  const root = realpathSync(
    mkdtempSync(join(tmpdir(), "siskop-harness-test-")),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "tools", "mission-control", "harness");
  cpSync(new URL(".", import.meta.url), dir, { recursive: true });
  const bin = join(root, "bin");
  mkdirSync(bin);
  const home = join(root, "codex-home");
  const log = join(home, "sessions", "test.jsonl");
  mkdirSync(join(home, "sessions"), { recursive: true });
  const index = new DatabaseSync(join(home, "state_5.sqlite"));
  index.exec("CREATE TABLE threads(id,name,rollout_path,cwd)");
  index
    .prepare("INSERT INTO threads VALUES(?,?,?,?)")
    .run("one", "Named chat", log, root);
  index.close();
  const messages = [
    ["UserMessage", "Original scope"],
    ["AgentMessage", "REVIEW_DETAILS"],
    ["UserMessage", "Fix the findings"],
  ];
  writeFileSync(
    log,
    messages
      .map(([type, text]) =>
        JSON.stringify({
          type: "event_msg",
          payload: {
            type: "item_completed",
            item: {
              type,
              phase: "final_answer",
              content: [{ type: "text", text }],
            },
          },
        }),
      )
      .join("\n"),
  );
  writeFileSync(
    join(bin, "codex"),
    `#!/usr/bin/env node
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
if (prompt.includes('Requester clarification') && (!prompt.includes('REVIEW_DETAILS') || !prompt.includes('Fix the findings'))) process.exit(1);
if (prompt.includes('You are the Product agent') && !prompt.includes('UPSTREAM_EVIDENCE')) process.exit(1);
fs.writeFileSync(process.argv[process.argv.indexOf('-o')+1],JSON.stringify({status:process.env.OUTCOME,markdown:'UPSTREAM_EVIDENCE'}));
`,
    { mode: 0o700 },
  );
  function invoke(args, outcome = "completed") {
    return spawnSync(process.execPath, [join(dir, "cli.mjs"), ...args], {
      env: {
        ...process.env,
        PATH: bin + ":" + process.env.PATH,
        OUTCOME: outcome,
        CODEX_HOME: home,
      },
      encoding: "utf8",
    });
  }
  assert.equal(invoke(["init", "Test feature"]).status, 0);
  const db = openHarness(root, true);
  t.after(() => db.close());
  assert.match(invoke(["run", "product"]).stderr, /Waiting for orchestrator/);
  assert.equal(invoke(["run", "orchestrator"], "blocked").status, 2);
  assert.equal(board(db).agents[0].available, true);
  assert.equal(invoke(["auto"]).status, 2);
  assert.equal(board(db).agents[1].status, "Waiting");
  assert.match(invoke(["run", "product"]).stderr, /Waiting for orchestrator/);
  for (const agent of board(db).agents) {
    const result = invoke(["run", agent.id]);
    assert.equal(result.status, 0, result.stderr);
  }
  assert.ok(
    board(db).agents.every((a) => a.available && a.status === "Completed"),
  );
  assert.equal(invoke(["init", "Another feature"]).status, 0);
  assert.equal(board(db).agents[0].status, "Ready");
  assert.equal(invoke(["auto"], "blocked").status, 2);
  assert.equal(invoke(["clarify", "--chat", "Missing chat"]).status, 1);
  assert.equal(invoke(["clarify", "--chat", "Named chat"]).status, 0);
  assert.equal(board(db).agents[0].status, "Ready");
  assert.equal(board(db).run.brief, "Another feature");
  assert.equal(invoke(["auto"]).status, 0);
  assert.ok(board(db).agents.every((a) => a.status === "Completed"));
  assert.equal(invoke(["auto", "New automatic feature"]).status, 0);
  assert.equal(board(db).run.brief, "New automatic feature");
  assert.ok(board(db).agents.every((a) => a.status === "Completed"));
  assert.equal(
    db.prepare("select count(*) as n from jobs where run=1").get().n,
    10,
  );
});
