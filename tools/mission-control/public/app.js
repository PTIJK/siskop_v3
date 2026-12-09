const byId = (id) => document.getElementById(id);
const number = (value) =>
  Number.isFinite(value) ? value.toLocaleString() : "Unknown";
const time = (value) => new Date(value).toLocaleString();
const nameOf = (row) => row.name || row.role || "Chat " + row.id.slice(0, 8);
const element = (tag, value) => {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
};
let state = { threads: [] };
let selected;
let teamSnapshot;
const characters = new Map();
let officeAgent;
const deskSpot = (index) => [12 + (index % 5) * 19, index < 5 ? 29 : 53];

function renderOffice(team) {
  const agents = team?.agents || [];
  const blocked = agents.filter(({ status }) =>
    ["Blocked", "Failed", "Interrupted"].includes(status),
  );
  const attention = blocked.length
    ? "Needs attention: " + blocked.map(({ name }) => name).join(", ")
    : "";
  if (byId("attention").textContent !== attention)
    byId("attention").textContent = attention;

  for (const [id, { avatar, station }] of characters) {
    if (agents.some((agent) => agent.id === id)) continue;
    avatar.remove();
    station.remove();
    characters.delete(id);
  }
  officeAgent =
    agents.find((agent) => agent.id === officeAgent)?.id ||
    blocked[0]?.id ||
    agents.find((agent) => agent.status === "Running")?.id ||
    agents[0]?.id;

  function inspect() {
    const agent = agents.find((row) => row.id === officeAgent);
    byId("office-inspector").hidden = !agent;
    if (!agent) return;
    byId("office-agent").textContent = agent.name + " · " + agent.status;
    byId("office-task").textContent = agent.task;
    const handoff = byId("office-handoff");
    handoff.hidden = !agent.available;
    if (agent.available)
      handoff.href = "/handoff/" + team.run.id + "/" + agent.file;
    for (const [id, { avatar }] of characters)
      avatar.setAttribute("aria-pressed", String(id === officeAgent));
  }

  let lounge = 0;
  let help = 0;
  for (const [index, agent] of agents.entries()) {
    const [deskX, deskY] = deskSpot(index);
    if (!characters.has(agent.id)) {
      const station = element("span", "");
      station.className = "station";
      station.style.left = deskX + "%";
      station.style.top = deskY + "%";
      const avatar = element("button", "");
      avatar.type = "button";
      avatar.className = "office-avatar";
      avatar.style.setProperty(
        "--uniform",
        ["#167366", "#a0533e", "#525588", "#876628", "#34618a"][index % 5],
      );
      const person = element("span", "");
      person.className = "office-person";
      person.setAttribute("aria-hidden", "true");
      avatar.append(person, element("span", agent.name));
      byId("stations").append(station);
      byId("characters").append(avatar);
      characters.set(agent.id, { avatar, station });
    }
    const { avatar, station } = characters.get(agent.id);
    const working = agent.status === "Running";
    const needsHelp = blocked.includes(agent);
    const [x, y] = working
      ? [deskX, deskY + 5]
      : needsHelp
        ? [70 + (help % 3) * 11, 73 + Math.floor(help++ / 3) * 7]
        : [7 + (lounge % 5) * 12, 74 + Math.floor(lounge++ / 5) * 15];
    station.dataset.active = String(working);
    avatar.dataset.status = agent.status;
    avatar.style.left = x + "%";
    avatar.style.top = y + "%";
    avatar.title = agent.name + " · " + agent.status;
    avatar.setAttribute("aria-label", avatar.title);
    avatar.onclick = () => {
      officeAgent = agent.id;
      inspect();
    };
  }
  inspect();
}
function renderTeam() {
  const snapshot = JSON.stringify([state.team, state.teamError]);
  if (snapshot === teamSnapshot) return;
  teamSnapshot = snapshot;
  const team = state.team;
  byId("brief").textContent =
    state.teamError ||
    (team?.run
      ? "Feature " + team.run.id + " · " + team.run.brief
      : 'No active feature. Start one with npm run harness -- init "feature brief".');
  const agents = team?.agents || [];
  const working = agents.filter((agent) => agent.status === "Running");
  const summary = state.teamError
    ? "Team status unavailable"
    : working.length
      ? "Working now: " + working.map((agent) => agent.name).join(", ")
      : "No agents working";
  if (byId("working").textContent !== summary)
    byId("working").textContent = summary;
  renderOffice(team);
  byId("assignments").replaceChildren(
    ...agents.map((agent) => {
      const row = element("tr", "");
      const owner = element("th", agent.name);
      owner.scope = "row";
      row.dataset.status = agent.status;
      owner.append(element("small", agent.status));
      const deps = agent.needs
        .map((id) => agents.find((a) => a.id === id).name)
        .join(", ");
      const artifact = element("td", "");
      if (agent.available) {
        const link = element("a", agent.file);
        link.href = "/handoff/" + team.run.id + "/" + agent.file;
        link.target = "_blank";
        link.rel = "noopener";
        artifact.append(link);
      } else artifact.textContent = agent.file;
      row.append(
        owner,
        element("td", agent.task),
        element("td", deps || "None"),
        artifact,
      );
      return row;
    }),
  );
}
function render() {
  renderTeam();
  const rows = state.threads;
  byId("project").textContent =
    state.error || state.project + " / Local Codex sessions";
  byId("count").textContent = number(state.error ? null : rows.length);
  byId("running").textContent = number(
    state.error ? null : rows.filter((row) => row.status === "Running").length,
  );
  byId("total").textContent = number(
    state.error || rows.some((row) => row.tokens == null)
      ? null
      : rows.reduce((n, row) => n + row.tokens, 0),
  );
  const visible = rows.filter(
    (row) =>
      byId("filter").value === "All" || row.status === byId("filter").value,
  );
  const current = visible.find((row) => row.id === selected) || visible[0];
  selected = current?.id;
  const focus = document.activeElement.dataset.chat;
  const buttons = visible.map((row) => {
    const button = element("button", "");
    button.dataset.chat = row.id;
    button.setAttribute("aria-pressed", String(row === current));
    button.append(element("strong", nameOf(row)), element("span", row.status));
    button.onclick = () => {
      selected = row.id;
      render();
    };
    return button;
  });
  byId("fleet").replaceChildren(...buttons);
  buttons
    .find((button) => button.dataset.chat === focus)
    ?.focus({ preventScroll: true });
  const detail = byId("detail");
  detail.replaceChildren(
    element("h2", current ? nameOf(current) : "Session details"),
  );
  if (!current) {
    byId("fleet").append(
      element(
        "p",
        state.error ? "Session data unavailable." : "No matching chats.",
      ),
    );
    return;
  }
  const parent = rows.find((row) => row.id === current.parent);
  const fields = [
    ["Last observed state", current.status],
    ["Last indexed", time(current.updated * 1000)],
    ["Branch", current.branch],
    ["Role", current.role],
    ["Parent chat", parent && nameOf(parent)],
    ["Indexed tokens", number(current.tokens)],
    [
      "Last turn duration",
      current.duration == null
        ? null
        : number(Math.round(current.duration / 1000)) + " s",
    ],
  ];
  for (const [key, label] of Object.entries({
    input_tokens: "Input",
    cached_input_tokens: "Cached input",
    output_tokens: "Output",
    reasoning_output_tokens: "Reasoning output",
  })) {
    if (current.usage)
      fields.push([label + " tokens", number(current.usage[key])]);
  }
  const list = element("dl", "");
  for (const [key, value] of fields) {
    list.append(element("dt", key), element("dd", value ?? "Unknown"));
  }
  detail.append(list);
  for (const [title, items, empty] of [
    [
      "Observed file changes",
      current.files,
      "No successful patch paths observed.",
    ],
    [
      "Recent turn events",
      current.events
        ?.slice()
        .reverse()
        .map((event) => time(event.time) + " · " + event.label),
      "No turn events in the observed log window.",
    ],
  ]) {
    detail.append(element("h3", title));
    if (items?.length) {
      const entries = element("ul", "");
      entries.append(...items.map((item) => element("li", item)));
      detail.append(entries);
    } else detail.append(element("p", empty));
  }
}
byId("filter").onchange = render;
const stream = new EventSource("/events");
stream.onmessage = (event) => {
  state = JSON.parse(event.data);
  byId("connection").textContent = state.error
    ? "Source unavailable"
    : "Live connection";
  render();
};
stream.onerror = () => {
  byId("connection").textContent = "Disconnected · retrying";
};
