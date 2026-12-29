# Model-Tier Routing Configuration (LogNexus)

# Modes: confirm (pause and prompt) | warn (banner only) | off (silent)
routing: confirm
billing_mode: subscription

# Orchestration: auto (native swarm/subagent) | swarm | subagent | off
orchestration: auto

# Review Gate: auto | cross-vendor | intra-fleet | advisory | off
review_gate: auto
implementer: auto
reviewer: auto

# Operational Tier Taxonomy (ModelCanon v0.4.5 — Argon retired, EOL 2026-12-15)
# tier-1 (Reasoning / Arch / Review Gate): Gemini 4 Carbon, Gemini 4 Neon, Claude Opus 5.5, Claude Opus 5.6, Claude Fable 5.2, OpenAI GPT-6.3 Astra, OpenAI GPT-6.4, DeepSeek V4-Pro / R1, Kimi K3.1 Pro, GLM-5.4, Grok 4.7, Qwen4-Max
# tier-2 (Implementation / Large Context): Gemini 4 Hydrogen, Gemini Helium, Gemini 3.8 Flash High, Claude Sonnet 5.5, Claude Sonnet 5.6, OpenAI GPT-6.2 Sol / Codex, Kimi K3, Qwen3.7-Plus, Qwen4-35B-A3B
# tier-3 (Scoped Execution / Read-only Probes): Gemini 3.8 Flash, Claude Haiku 5.5, DeepSeek Flash, GLM-5.3 Flash, Qwen3.8 Flash
