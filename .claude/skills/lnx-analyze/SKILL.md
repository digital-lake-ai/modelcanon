---
name: lnx-analyze
description: "Flow 3 — Cross-check an external report or audit against real code and wait for human ok confirmation."
---

# Flow 3 — External Report Analysis (`analyze`)

Operate as Orchestrator Thread (`Orchestrator (Carbon)` `Ctrl+6`) on `Current checkout`:
1. Cross-check every finding in the referenced report against the real repository code.
2. Present a summary table (`<= 8` lines) separating confirmed findings from false positives.
3. Stop and wait for human confirmation (`ok`) before running `git branch`, `node .lognexus/bridge/cli.cjs scope init --planned-by "<canonical-id>"`, `node .lognexus/bridge/cli.cjs task set T1 ...`, and `--queue` for `T2..Tn`.
