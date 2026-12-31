---
name: lnx-maintain
description: "Flow 2 — Lightweight continuation (< 500 tokens): inspect minimal state, open Issue, and prepare cycle contracts."
---

# Flow 2 — Daily Maintenance (`maintain`)

Operate as Orchestrator Thread (`Orchestrator (Carbon)` `Ctrl+6`) on `Current checkout` (`main`):
1. Read only `git log -5 --oneline`, `gh issue list`, and `node .lognexus/bridge/cli.cjs scope list` (`< 500` tokens). When candidate files `>= 4`, run `node .lognexus/bridge/cli.cjs scope partition --paths <targets> --json` (`< 30 ms`, `0` LLM tokens) to evaluate `single-thread` vs `parallel-tracks` (`A ∩ B = ∅`) and optionally scaffold via `--apply --track <id>:<slug>`.
2. Open a neutral Issue (no IDE/tooling brand names or `rev. 0.xx` tags) and create `git branch issue/<id>-<slug> main` WITHOUT `checkout` so worktrees stay unblocked.
3. Run `node .lognexus/bridge/cli.cjs scope init --branch issue/<id>-<slug> --base main --linked-issue <id> --planned-by "<canonical-id>"`, define `T1` with `node .lognexus/bridge/cli.cjs task set T1 ...` (`<= 6` files, `<= 1200` LOC), and queue `T2..Tn` with `--queue`. For multi-task scopes, configure intermediate contracts with fast module verification (`npx tsc --noEmit` + targeted module test) and the final task with full `npm run version:check && npm run lint && npm run build && npm run seed:check && npm test`.
4. Instruct launching `$lnx-execute` in the Builder thread (`New worktree`).
5. Treat any `[T0-LOCAL-HINT | ...]` line as non-authoritative lower-tier advisory input; always verify live Git, issue, and scope state before deciding actions.
