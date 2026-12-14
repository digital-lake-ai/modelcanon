---
name: lnx-execute
description: "Builder — Execute or fix the active subtask in New worktree, pass npm test, commit, and open or update PR."
---

# Contract Execution & Fixes (`execute` / `fix`)

Operate as Builder Thread (`Hydrogen` `Ctrl+4` or `Flash 3.8` `Ctrl+8`) in `New worktree`:
1. Discover the active scope via `node .lognexus/bridge/cli.cjs scope list --json`, inspect the contract via `node .lognexus/bridge/cli.cjs scope show --scope <scopeKey> --json` and `node .lognexus/bridge/cli.cjs task list --scope <scopeKey> --json` (never read raw `.git/lognexus`), run `git checkout <branch>`, and verify `node .lognexus/bridge/cli.cjs status`. When running `fix` or with multiple active scopes, pass `--scope <scopeKey>` and inspect `node .lognexus/bridge/cli.cjs review show --scope <scopeKey> --markdown` (or `.handoff/REVIEW.<scopeKey>.md`).
2. Edit only files inside `allowedFiles` (never touch `SYSTEM_PROTECTED_PATTERNS`). Keep commit subjects and PR titles neutral (never include IDE/tooling brand names or `rev. 0.xx` tags).
3. Run the contract's verification command (for multi-task scopes, prefer `npx tsc --noEmit` + targeted module test on intermediate subtasks and full `npm run version:check && npm run lint && npm run build && npm run seed:check && npm test` on the final subtask), then commit in 100% English without IDE/tooling brand names or `rev. 0.xx` tags via `node .lognexus/bridge/cli.cjs commit -m "<type>(#<id>/T<n>): <summary>" --author "<canonical-id>" --role builder --stage-allowed --finish-task` (inherits `Planned-by` from `task`/`scope`).
4. Publish `node .lognexus/bridge/cli.cjs handoff --focus '...'`, run `node .lognexus/bridge/cli.cjs audit --base main`, push the branch + `refs/notes/lognexus`, and open/update a neutral-titled PR (`gh pr create`). Never run `review prepare`, `review sign`, or `seal`.
