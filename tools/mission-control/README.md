# SISKOP Mission Control

From the repository root, run `npm run mission-control` with Node 24. Open http://localhost:4400. Stop the server with Ctrl+C. Set `PORT` to change the port or `CODEX_HOME` to select another local Codex installation.

The server reads the 100 most recently updated chats whose indexed working directory exactly matches this checkout. It opens Desktop’s existing `state_5.sqlite` read-only and polls every three seconds while a browser is connected. A Desktop schema change can require updating the collector. Session history comes from the existing index. The companion keeps its own summaries in memory.

On first observation it reads up to the latest 1 MiB per session log, then follows appended complete records. A gap larger than 1 MiB resets that window. The status describes the last observed turn event. An abruptly stopped process can still show Running. Unknown means the window lacks a recognized event. Indexed tokens are cumulative per chat. Cached input and reasoning output are subsets of input and output. Parent chat identifies recorded spawning relationships within the displayed set.

Successful patch events can report filenames. Shell edits and other unreported writes are invisible. Raw prompts, message bodies, tool output and patch contents are excluded from the event stream. The loopback endpoint serves local processes and browsers on this Mac.

This first version provides session monitoring. Cost estimates, quality gates, pending approvals, and browsing arbitrary workspace documents are outside this version.

Run the collector regression test with `node --test tools/mission-control/collector.test.mjs`.

## Engineering team

The team board lists the ten roles, their assignments, upstream agents and Markdown handoffs. Start a feature and run the whole team from the repository root with `npm run harness -- auto "Your feature brief"`. The command runs in the foreground, starts one ready agent at a time, and stops on a blocker or failure. Mission Control updates while it runs. After addressing the issue, retry the affected agent with `npm run harness -- run <agent>`, then continue with `npm run harness -- auto`. With no brief, auto uses the current run and skips completed work.

For manual handoffs:

```sh
npm run harness -- init "Describe the feature and its acceptance criteria"
npm run harness -- status
npm run harness -- run orchestrator
npm run harness -- run product
```

Each run command starts the installed, signed-in Codex CLI with the feature brief and completed prerequisite reports. Review the handoffs and run the next ready role by its ID from the status command. Backend, frontend and infra can edit this checkout and run one at a time. Other roles use the CLI read-only sandbox. A blocked report is readable and holds downstream work. Retry blocked, failed or interrupted roles with the same command after resolving the cause. Review partial repository edits before retrying. A completed report is the agent’s assessment.

The dashboard opens saved Markdown from the local run database. A new init starts a fresh board and retains earlier reports at their run-specific links. Definitions live in `harness/team.json`. Run state and deliverables live in the git-ignored `.local/mission-control/runs.sqlite`. Chat telemetry is independent of the team board.

### Named chats and clarification

Use `init --chat "<chat name or ID>"` to prepare a feature from a chat, or `auto --chat "<chat name or ID>"` to start it immediately. These are arguments to `npm run harness --`. An explicit chat import reads the latest text request plus excerpts of up to six preceding user messages and assistant answers in the selected checkout. The team receives a snapshot. The local run database retains it as agent context. The team board displays the chat label.

When an agent asks a question, use `npm run harness -- clarify "your answer"` or `npm run harness -- clarify --chat "<chat name or ID>"`. This saves the question and answer on the current run and marks the blocked agent ready. Continue with `npm run harness -- auto` from the intended work environment.
