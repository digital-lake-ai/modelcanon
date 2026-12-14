---
name: lnx-ejecuta
description: "Constructor — Ejecuta o corrige la subtarea activa en New worktree, pasa npm test, commitea y abre o actualiza PR."
---

# Ejecucion y Correccion bajo Contrato (`ejecuta` / `corrige`)

Opera como Hilo Constructor (`Hydrogen` `Ctrl+4` o `Flash 3.8` `Ctrl+8`) en `New worktree`:
1. Descubre el scope activo con `node .lognexus/bridge/cli.cjs scope list --json`, inspecciona el contrato con `node .lognexus/bridge/cli.cjs scope show --scope <scopeKey> --json` y `node .lognexus/bridge/cli.cjs task list --scope <scopeKey> --json` (sin leer `.git/lognexus` en crudo), ejecuta `git checkout <branch>` y verifica `node .lognexus/bridge/cli.cjs status`. Si ejecutas `corrige` o hay multiples scopes activos, pasa `--scope <scopeKey>` y consulta `node .lognexus/bridge/cli.cjs review show --scope <scopeKey> --markdown` (o `.handoff/REVIEW.<scopeKey>.md`).
2. Edita exclusivamente archivos dentro de `allowedFiles` (jamas toques `SYSTEM_PROTECTED_PATTERNS`).
3. Verifica `npm run version:check && npm run lint && npm run build && npm run seed:check && npm test` y `npx tsc --noEmit`, y commitea con `node .lognexus/bridge/cli.cjs commit -m "<tipo>(#<id>/T<n>): <resumen>" --author "<id-canonica>" --stage-allowed --finish-task` (hereda `Planned-by` de `task`/`scope` si no pasas `--planned-by`).
4. Publica `node .lognexus/bridge/cli.cjs handoff --focus '...'`, valida `node .lognexus/bridge/cli.cjs audit --base main`, empuja rama + `refs/notes/lognexus` y abre/actualiza la PR (`gh pr create`). Jamas ejecutes `review prepare`, `review sign` ni `seal`.
