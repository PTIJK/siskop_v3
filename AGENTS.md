## SISKOP engineering harness

When asked to run the engineering team on a named Codex chat, use `npm run harness -- auto --chat "<chat name or ID>"` from the repository root. For a written task brief, use `npm run harness -- auto "<brief>"`. Preserve the requested environment and checkout. If the source request requires another environment, use the appropriate environment before starting implementation.

When the user answers a blocked agent’s question, add their answer to the existing run with `npm run harness -- clarify "<answer>"`, then continue with `npm run harness -- auto`. A named chat can supply the answer with `clarify --chat "<name or ID>"`. Treat status questions as status checks. Use `npm run harness -- status`.
