import { DatabaseSync } from "node:sqlite";
import {
  openSync,
  closeSync,
  fstatSync,
  readSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

const windowSize = 1024 * 1024;
const states = {
  task_started: "Running",
  task_complete: "Completed",
  turn_aborted: "Interrupted",
};
const usageKeys = [
  "input_tokens",
  "cached_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];

export function consume(data, record, root) {
  if (record?.type !== "event_msg") return;
  const event = record.payload;
  if (!event || !Number.isFinite(Date.parse(record.timestamp))) return;
  if (Object.hasOwn(states, event.type)) {
    data.status = states[event.type];
    data.duration = Number.isFinite(event.duration_ms)
      ? event.duration_ms
      : null;
    data.started = Number.isFinite(event.started_at)
      ? event.started_at * 1000
      : null;
    if (event.type === "task_started")
      data.started ??= Date.parse(record.timestamp);
    data.events = [
      ...data.events.slice(-11),
      { time: record.timestamp, label: data.status },
    ];
  }
  if (event.type === "token_count" && event.info?.total_token_usage) {
    data.usage = Object.fromEntries(
      usageKeys.map((key) => {
        const n = event.info.total_token_usage[key];
        return [key, Number.isSafeInteger(n) && n >= 0 ? n : null];
      }),
    );
  }
  if (event.type === "patch_apply_end" && event.success === true) {
    for (const path of Object.keys(event.changes ?? {})) {
      const file = relative(root, resolve(root, path));
      if (
        file &&
        !file.startsWith(".." + sep) &&
        file !== ".." &&
        !isAbsolute(file)
      ) {
        data.files = [...new Set([...data.files, file])].slice(-80);
      }
    }
  }
}

function tail(file, previous, root) {
  const fd = openSync(file, "r");
  try {
    const { size, ino, mtimeMs } = fstatSync(fd);
    if (
      previous?.ino === ino &&
      previous.size === size &&
      previous.mtimeMs === mtimeMs
    )
      return previous;
    const resume =
      previous?.ino === ino &&
      size > previous.size &&
      size - previous.offset <= windowSize;
    const start = resume ? previous.offset : Math.max(0, size - windowSize);
    const data = resume
      ? previous.data
      : {
          status: "Unknown",
          events: [],
          usage: null,
          files: [],
          duration: null,
          started: null,
        };
    const bytes = Buffer.alloc(size - start);
    const count = readSync(fd, bytes, 0, bytes.length, start);
    const end = bytes.subarray(0, count).lastIndexOf(10) + 1;
    const lines = bytes.subarray(0, end).toString().split("\n");
    if (!resume && start) lines.shift();
    for (const line of lines) {
      if (!line) continue;
      try {
        consume(data, JSON.parse(line), root);
      } catch {
        /* Ignore malformed rollout records. */
      }
    }
    return { size, ino, mtimeMs, offset: start + end, data };
  } finally {
    closeSync(fd);
  }
}

export function collector(root, home) {
  const cache = new Map();
  return () => {
    const db = new DatabaseSync(join(home, "state_5.sqlite"), {
      readOnly: true,
    });
    try {
      const rows = db
        .prepare(
          `SELECT t.id, t.name, t.git_branch AS branch, t.agent_role AS role,
        t.updated_at AS updated, t.tokens_used AS tokens, t.rollout_path AS file, e.parent_thread_id AS parent
        FROM threads t LEFT JOIN thread_spawn_edges e ON e.child_thread_id = t.id
        WHERE t.cwd = ? ORDER BY t.updated_at DESC, t.id LIMIT 100`,
        )
        .all(root);
      const ids = new Set(rows.map((row) => row.id));
      for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
      return rows.map(({ file, parent, ...row }) => {
        let data;
        try {
          const path = realpathSync(file);
          if (
            ["sessions", "archived_sessions"].some((dir) =>
              path.startsWith(join(home, dir) + sep),
            ) &&
            path.endsWith(".jsonl")
          ) {
            const state = tail(path, cache.get(row.id), root);
            cache.set(row.id, state);
            data = state.data;
          }
        } catch {
          /* An archived or pruned rollout can still have an index entry. */
        }
        return {
          ...row,
          parent: ids.has(parent) ? parent : null,
          status: "Unknown",
          ...data,
        };
      });
    } finally {
      db.close();
    }
  };
}
