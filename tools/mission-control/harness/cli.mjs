import { chatRequest } from "./chat.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  board,
  claim,
  implementation,
  openHarness,
  transaction,
} from "./store.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const db = openHarness(root);
function runAgent(id, automaticRun) {
  const dir = mkdtempSync(join(tmpdir(), "siskop-agent-"));
  try {
    const { run, agent, handoffs, notes } = claim(db, id, automaticRun);
    const finish = db.prepare(
      "UPDATE jobs SET status=?,markdown=?,owner=NULL WHERE run=? AND agent=?",
    );
    try {
      const output = join(dir, "result.json");
      const prompt = [
        "You are the " +
          agent.name +
          " agent for SISKOP. Follow repository instructions. Work only within this feature. Leave unrelated working changes alone. Keep production access and deployment manual.",
        "Feature brief: " + run.brief,
        ...notes,
        "Assignment: " + agent.task,
        "Return the content of " +
          agent.file +
          " in markdown. Include evidence and outstanding issues. Report blocked for unmet gates or missing prerequisites. Explain when a component needs no changes. Exclude credentials and personal data.",
        ...handoffs.map(
          (doc, i) => "Upstream handoff from " + agent.needs[i] + ":\n" + doc,
        ),
      ].join("\n\n");
      const result = spawnSync(
        "codex",
        [
          "exec",
          "-C",
          root,
          "-s",
          implementation.includes(id) ? "workspace-write" : "read-only",
          "--output-schema",
          fileURLToPath(new URL("result.json", import.meta.url)),
          "-o",
          output,
          "-",
        ],
        { input: prompt, stdio: ["pipe", "inherit", "inherit"] },
      );
      if (result.error) throw result.error;
      if (result.status !== 0)
        throw Error("Codex stopped before producing a handoff.");
      const report = JSON.parse(readFileSync(output, "utf8"));
      if (
        !["completed", "blocked"].includes(report.status) ||
        typeof report.markdown !== "string" ||
        !report.markdown.trim()
      )
        throw Error("Incomplete agent handoff.");
      finish.run(
        report.status === "completed" ? "Completed" : "Blocked",
        report.markdown,
        run.id,
        id,
      );
      console.log(agent.file + " saved · " + report.status);
      if (report.status === "blocked") process.exitCode = 2;
    } catch (error) {
      finish.run("Failed", null, run.id, id);
      throw error;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function initialize(brief, context) {
  return transaction(db, () => {
    if (board(db).agents.some((a) => a.status === "Running"))
      throw Error("Wait for running agents before starting another feature.");
    const id = Number(
      db.prepare("INSERT INTO runs(brief) VALUES(?)").run(brief)
        .lastInsertRowid,
    );
    if (context)
      db.prepare("INSERT INTO run_notes VALUES(?,?)").run(id, context);
    return id;
  });
}

function runAutomatically(runId) {
  if (!runId)
    throw Error(
      'Supply a feature brief: npm run harness -- auto "feature brief"',
    );
  while (true) {
    const { run, agents } = board(db);
    if (run.id !== runId)
      throw Error("Another feature was initialized. Automatic run stopped.");
    const attention = agents.find((a) =>
      ["Blocked", "Interrupted", "Failed", "Running"].includes(a.status),
    );
    if (attention) {
      console.error(
        attention.name +
          " is " +
          attention.status +
          ". Check Mission Control before continuing.",
      );
      process.exitCode = 2;
      return;
    }
    const next = agents.find((a) => a.status === "Ready");
    if (!next) {
      if (agents.some((a) => a.status !== "Completed"))
        throw Error("No agent is ready. Check prerequisites.");
      console.log("Feature " + run.id + " complete.");
      return;
    }
    console.log("Running " + next.name + " for feature " + run.id);
    runAgent(next.id, runId);
  }
}
try {
  const [command, ...args] = process.argv.slice(2);
  const fromChat =
    args[0] === "--chat" && ["init", "auto", "clarify"].includes(command);
  const input = (fromChat ? args.slice(1) : args).join(" ").trim();
  if (fromChat && !input) throw Error("Supply a chat name or ID after --chat.");
  const chat = fromChat ? await chatRequest(root, input) : null;
  const brief = chat?.label || input;
  if (command === "init" && brief) {
    initialize(brief, chat?.text);
    console.log("Feature initialized. Run npm run harness -- auto");
  } else if (command === "auto") {
    runAutomatically(brief ? initialize(brief, chat?.text) : board(db).run?.id);
  } else if (command === "clarify" && brief) {
    transaction(db, () => {
      const { run, agents } = board(db);
      const blocked = agents.filter((a) => a.status === "Blocked");
      if (blocked.length !== 1 || agents.some((a) => a.status === "Running"))
        throw Error(
          "Clarification requires one blocked agent and no running agents.",
        );
      const agent = blocked[0];
      const question = db
        .prepare("SELECT markdown FROM jobs WHERE run=? AND agent=?")
        .get(run.id, agent.id).markdown;
      db.prepare("INSERT INTO run_notes VALUES(?,?)").run(
        run.id,
        "Earlier blocked handoff from " +
          agent.name +
          ":\n" +
          question +
          "\n\nRequester clarification (updates the original brief):\n" +
          (chat?.text || input),
      );
      db.prepare("UPDATE jobs SET status='Ready' WHERE run=? AND agent=?").run(
        run.id,
        agent.id,
      );
      console.log(
        "Clarification saved for " +
          agent.name +
          ". Run npm run harness -- auto to continue.",
      );
    });
  } else if (command === "run" && args.length === 1) runAgent(args[0]);
  else if (command === "status")
    console.table(
      board(db).agents.map(({ id, status, pending, file }) => ({
        id,
        status,
        pending: pending.join(", "),
        file,
      })),
    );
  else
    throw Error(
      'Usage: npm run harness -- init "feature brief" | auto [feature brief] | clarify <answer> | status | run <agent>',
    );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
