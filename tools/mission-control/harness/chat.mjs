import { DatabaseSync } from "node:sqlite";
import { createReadStream, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { createInterface } from "node:readline";

export async function chatRequest(root, selector) {
  const home = realpathSync(
    process.env.CODEX_HOME || join(homedir(), ".codex"),
  );
  const db = new DatabaseSync(join(home, "state_5.sqlite"), { readOnly: true });
  let matches;
  try {
    matches = db
      .prepare(
        "SELECT id,name,rollout_path FROM threads WHERE cwd=? AND (id=? OR name=? COLLATE NOCASE)",
      )
      .all(realpathSync(root), selector, selector);
  } finally {
    db.close();
  }
  if (!matches.length)
    throw Error("No chat with that name or ID in this checkout.");
  if (matches.length > 1)
    throw Error(
      "Several chats match. Use a chat ID: " +
        matches.map((r) => r.id).join(", "),
    );
  const row = matches[0];
  const path = realpathSync(row.rollout_path);
  if (
    !path.endsWith(".jsonl") ||
    !["sessions", "archived_sessions"].some((dir) =>
      path.startsWith(join(home, dir) + sep),
    )
  )
    throw Error("Invalid chat log location.");
  const history = [];
  let latest;
  const input = createReadStream(path, { encoding: "utf8" });
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      const event = record?.payload;
      if (record?.type !== "event_msg" || event?.type !== "item_completed")
        continue;
      const item = event.item;
      const user = item?.type === "UserMessage";
      if (
        !user &&
        !(item?.type === "AgentMessage" && item.phase === "final_answer")
      )
        continue;
      const parts = Array.isArray(item.content) ? item.content : [];
      const text = parts
        .filter(
          (p) =>
            ["text", "Text"].includes(p?.type) && typeof p.text === "string",
        )
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (user)
        latest =
          text && text.length <= 16000
            ? { request: text, background: history.join("\n\n") }
            : null;
      if (text)
        history.push(
          (user ? "User: " : "Assistant: ") +
            (text.length <= 4000
              ? text
              : text.slice(0, 2000) +
                "\n[excerpt omitted]\n" +
                text.slice(-2000)),
        );
      if (history.length > 6) history.shift();
    }
  } finally {
    input.destroy();
  }
  if (!latest)
    throw Error(
      "Latest request is unavailable as a supported text brief. Supply a written clarification.",
    );
  return {
    label: "Codex chat · " + (row.name || row.id),
    text:
      "Earlier conversation for context:\n" +
      latest.background +
      "\n\nLatest user request:\n" +
      latest.request,
  };
}
