---
name: lnx-guia
description: "Detecta el estado real del repositorio y recomienda que flujo (1-4), modelo y comando lanzar en T3 Code."
---

# Guia Interactiva — LogNexus for T3 Code

Cuando el usuario invoque `$lnx-guia` (o `/lnx-guia`), ejecuta en solo lectura:

```powershell
node .lognexus/bridge/cli.cjs guide
```

Presenta en maximo 6 lineas la etapa detectada, el hilo recomendado (`Ctrl+4..9` y `Current checkout` vs `New worktree`) y la pildora `$lnx-*` lista para ejecutar.
