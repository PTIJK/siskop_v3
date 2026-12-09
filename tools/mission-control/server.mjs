import http from "node:http";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collector } from "./collector.mjs";

import { board, openHarness, team } from "./harness/store.mjs";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const collect = collector(
  root,
  realpathSync(process.env.CODEX_HOME || join(homedir(), ".codex")),
);
const clients = new Set();
const port = Number(process.env.PORT || 4400);
const assets = new Map(
  [
    ["/", ["index.html", "text/html"]],
    ["/app.js", ["app.js", "text/javascript"]],
    ["/style.css", ["style.css", "text/css"]],
  ].map(([url, [name, type]]) => [
    url,
    [readFileSync(new URL("./public/" + name, import.meta.url)), type],
  ]),
);
let snapshot;
function refresh() {
  let state;
  try {
    state = { project: basename(root), threads: collect() };
  } catch {
    state = {
      project: basename(root),
      threads: [],
      error:
        "Codex session index unavailable. Check CODEX_HOME and the installed Desktop schema.",
    };
  }
  let harness;
  try {
    harness = openHarness(root, true);
    state.team = board(harness);
  } catch {
    state.teamError = "The local engineering run could not be read.";
  } finally {
    harness?.close();
  }
  const next = JSON.stringify(state);
  if (next === snapshot) return;
  snapshot = next;
  for (const client of clients) {
    if (client.writableNeedDrain) client.destroy();
    else client.write("data: " + snapshot + "\n\n");
  }
}
const server = http.createServer((req, res) => {
  const allowed = ["127.0.0.1", "localhost"].map((host) => host + ":" + port);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  );
  if (
    req.method !== "GET" ||
    !allowed.includes(req.headers.host) ||
    (req.headers.origin && req.headers.origin !== "http://" + req.headers.host)
  ) {
    res.writeHead(403).end();
    return;
  }
  if (req.url === "/events") {
    if (!clients.size) refresh();
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: " + snapshot + "\n\n");
    clients.add(res);
    res.on("close", () => clients.delete(res));
    return;
  }
  const report = /^\/handoff\/([1-9]\d*)\/([A-Z]+\.md)$/.exec(req.url);
  if (report) {
    const role = team.find((agent) => agent.file === report[2]);
    let db;
    try {
      db = openHarness(root, true);
      const row =
        role &&
        db
          ?.prepare("SELECT markdown FROM jobs WHERE run=? AND agent=?")
          .get(report[1], role.id);
      if (!row?.markdown) return res.writeHead(404).end();
      return res
        .writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
        .end(row.markdown);
    } catch {
      return res.writeHead(503).end();
    } finally {
      db?.close();
    }
  }
  const asset = assets.get(req.url);
  if (!asset) return res.writeHead(404).end();
  res
    .writeHead(200, { "Content-Type": asset[1] + "; charset=utf-8" })
    .end(asset[0]);
});
setInterval(() => {
  if (clients.size) refresh();
}, 3000).unref();
server.listen(port, "127.0.0.1", () =>
  console.log("Mission Control at http://localhost:" + port),
);
