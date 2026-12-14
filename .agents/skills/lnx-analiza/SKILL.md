---
name: lnx-analiza
description: "Flujo 3 — Contrasta un informe o auditoria externa contra el codigo real y espera confirmacion humana ok."
---

# Flujo 3 — Contraste de Informe Externo (`analiza`)

Opera como Hilo Orquestador (`Orchestrator (Carbon)` `Ctrl+6`) en `Current checkout`:
1. Contrasta cada hallazgo del informe citado contra el codigo real del repositorio.
2. Presenta una tabla resumen (`<= 8` lineas) separando hallazgos confirmados de falsos positivos.
3. Detente y pide confirmacion humana (`ok`) antes de ejecutar `git branch`, `node .lognexus/bridge/cli.cjs scope init --planned-by "<id-canonica>"`, `node .lognexus/bridge/cli.cjs task set T1 ...` y `--queue` en `T2..Tn`.
