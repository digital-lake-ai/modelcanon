---
name: lnx-planifica
description: "Flujo 1 — Planifica desde docs/ e idea: abre Issue, crea rama sin checkout, scope init --planned-by y contratos T1..Tn."
---

# Flujo 1 — Planificacion Inicial (`planifica`)

Opera como Hilo Orquestador (`Orchestrator (Neon)` `Ctrl+5` o `Carbon` `Ctrl+6`) en `Current checkout` (`main`):
1. Si la ruta de documentos supera 3 archivos, delega lectura de solo lectura en sondas `Flash`.
2. Crea el Issue en GitHub (`gh issue create`) y crea la rama `git branch issue/<id>-<slug> main` SIN hacer `checkout`.
3. Inicializa `node .lognexus/bridge/cli.cjs scope init --branch issue/<id>-<slug> --base main --linked-issue <id> --planned-by "<id-canonica>"`.
4. Registra `T1` con `node .lognexus/bridge/cli.cjs task set T1 ...` (o `--verify-file <ruta>` / `--stdin-json`, con fallback automatico al script `icon: "test"` de `t3.json`) y encola `T2..Tn` con `--queue` (para no pisar `activeTask` ni `startedAt`). Antes de contratar en paralelo con otro scope activo, verifica `node .lognexus/bridge/cli.cjs scope check-overlap --allowed "<csv>" --strict` (o `--strict-disjoint`). Mantén cada subtarea con código fuente en `<= 6` archivos y `<= 1200` LOC: GitHub Actions CI (`unsigned-note`) ignora `--budget full` local y rechaza exceder esos límites (reserva `--budget full` para `init` o upgrades ratificados de `.lognexus/bridge/cli.cjs`).
5. Indica abrir un hilo Constructor (`Hydrogen` `Ctrl+4` o `Flash 3.8` `Ctrl+8`) en `New worktree` y lanzar `$lnx-ejecuta`.
