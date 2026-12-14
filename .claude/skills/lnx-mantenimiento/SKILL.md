---
name: lnx-mantenimiento
description: "Flujo 2 — Continuacion ligera (< 500 tokens): revisa estado minimo, abre Issue y prepara contratos del ciclo."
---

# Flujo 2 — Mantenimiento Diario (`mantenimiento`)

Opera como Hilo Orquestador (`Orchestrator (Carbon)` `Ctrl+6`) en `Current checkout` (`main`):
1. Lee solo `git log -5 --oneline`, `gh issue list` y `node .lognexus/bridge/cli.cjs scope list` (`< 500` tokens).
2. Abre Issue, crea `git branch issue/<id>-<slug> main` SIN `checkout` para no bloquear worktrees.
3. Ejecuta `node .lognexus/bridge/cli.cjs scope init --branch issue/<id>-<slug> --base main --linked-issue <id> --planned-by "<id-canonica>"`, define `T1` con `node .lognexus/bridge/cli.cjs task set T1 ...` (`<= 6` archivos, `<= 1200` LOC) y encola `T2..Tn` con `--queue`.
4. Indica lanzar `$lnx-ejecuta` en el Hilo Constructor (`New worktree`).
