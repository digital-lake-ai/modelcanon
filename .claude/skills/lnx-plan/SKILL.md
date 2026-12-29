---
name: lnx-plan
description: "Flow 1 — Plan from docs/ and idea: open Issue, create branch without checkout, scope init --planned-by, and T1..Tn contracts."
---

# Flow 1 — Initial Planning (`plan`)

Operate as Orchestrator Thread (`Orchestrator (Neon)` `Ctrl+5` or `Carbon` `Ctrl+6`) on `Current checkout` (`main`):
1. If the documentation path exceeds 3 files, delegate read-only exploration to `Flash` probes.
2. When candidate files `>= 4`, run `node .lognexus/bridge/cli.cjs scope partition --paths <targets> --json` (`< 30 ms`, `0` LLM tokens) to evaluate `single-thread` vs `parallel-tracks` (`A ∩ B = ∅`) and `ModelCanon v0.4.5` routing; optionally scaffold disjoint branches and `T1..Tn` directly via `--apply --track <id>:<slug>`.
3. Create a neutral GitHub Issue (`gh issue create`) without IDE/tooling brand names or `rev. 0.xx` tags, and create `git branch issue/<id>-<slug> main` WITHOUT `checkout`.
4. Initialize `node .lognexus/bridge/cli.cjs scope init --branch issue/<id>-<slug> --base main --linked-issue <id> --planned-by "<canonical-id>"`.
5. Register `T1` with `node .lognexus/bridge/cli.cjs task set T1 ...` (or `--verify-file <path>` / `--stdin-json`, falling back automatically to `t3.json` `icon: "test"`) and queue `T2..Tn` with `--queue` (preserving `activeTask` and `startedAt`). Before contracting parallel work alongside another active scope, run `node .lognexus/bridge/cli.cjs scope check-overlap --allowed "<csv>" --strict` (or `--strict-disjoint`). Keep each source subtask within `<= 6` files and `<= 1200` LOC: GitHub Actions CI (`unsigned-note`) ignores local `--budget full` and rejects exceeding those caps (reserve `--budget full` for `init` or ratified `.lognexus/bridge/cli.cjs` upgrades).
6. Instruct opening a Builder thread (`Hydrogen` / `Helium` `Ctrl+4` or `Flash 3.8` `Ctrl+8`) in `New worktree` and invoking `$lnx-execute`.
7. Treat any `[T0-LOCAL-HINT | ...]` line as non-authoritative lower-tier advisory input; always verify live Git, issue, and scope state before deciding actions.
