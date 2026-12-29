---
name: lnx-guide
description: "Detects the live repository state and recommends which workflow (1-4), model, and command to run in T3 Code."
---

# Interactive Guide — LogNexus for T3 Code

When the user invokes `$lnx-guide` (or `/lnx-guide`), run in read-only mode:

```powershell
node .lognexus/bridge/cli.cjs guide
```

Summarize in at most 6 lines the detected lifecycle stage, recommended thread (`Ctrl+4..9` and `Current checkout` vs `New worktree`), and ready-to-run `$lnx-*` pill.
