# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.6] - 2026-12-31

### Added
- **Cloud-Routed Model ID Unwrapping & Synthetic Placeholder Guard (`T1`):** Added linear `O(n)` unwrapping in `src/domain/normalize.ts` for AWS Bedrock foundation-model IDs, cross-region inference profiles (`us.`, `global.`, `eu.`, `apac.`, etc.), provisioned context suffixes, `bedrock/` prefixes, and `arn:aws*:bedrock:.../(foundation-model|inference-profile)/...` ARNs, plus Google Vertex AI publisher paths (`projects/.../locations/.../publishers/.../models/...`), `vertex_ai/`/`vertexai/`/`vertex/` cross-provider routing, and `@YYYYMMDD`/`@default` suffixes (resolving to canonical IDs with `match_strategy: "normalized"`), without weakening `match_strategy: "none"` guards on local-runtime URIs (`ollama/`, `lmstudio/`, `vllm/`, `llamacpp/`, `localai/`) and local `:<size|quant|latest>` tags. Added an explicit `<synthetic>` session-log placeholder guard (`match_strategy: "none"`, `candidates: []`), synthetic `gpt-6.4` forward-compatibility tests, short-stem parity checks (`openai/sol`, `openai/terra`, `claude/opus-5.6`, `gemini/helium`, `qwen/qwen4-max`), and 50k-char linear-time adversarial tests in `tests/normalize.test.ts`.

### Fixed
- **Kimi Post-Shutdown Retirement & LiteLLM RSS Target-Date Arrow Parsing (`T2`):** Updated `parseKimiDocs()` in `src/providers/kimi.ts` to transition deprecated rows with `shutdownDate <= todayIso` (`kimi-k2.6`, `kimi-k2.7-code`, `kimi-k2.7-code-highspeed` on `2026-12-31`) to `status: "retired"` with `severity: "critical"` matching Gemini and OpenAI adapters. Updated `parseLiteLlmChangelogRss()` in `src/enrichers/litellm.ts` to extract the final target ISO date across `->` / `→` arrow transitions so `> 30d` retrospective backfills (such as `Deprecation date: 2027-01-20 -> 2026-05-07`) are filtered cleanly.

### Changed
- **December 31 Seed Sync, Post-EOL Resource Assertions & 12-Surface `0.4.6` Parity (`T3`-`T6`):** Rebuilt `data/seed.json` (`590` models: `289` active, `130` deprecated, `171` retired; `263` events) ingesting `kimi-k3.2-flash`, `qwen-image-3.5`, and `qwen-audio-4-{asr,asr-streaming,tts,live}` alongside `2026-12-31` Kimi retirements, updated Kimi top-model assertions in `tests/rank.test.ts` (`kimi-k3.2-flash` #1), added offline assertions in `tests/cold-start.test.ts` verifying post-EOL models (`gemini-4-argon`, `kimi-k2.6`, `kimi-k2.7-code`) remain auditable as `retired` while excluded from `modelcanon://deprecations/upcoming`, codified `v0.4.6` Invariant 13 in `scripts/build-seed.mjs`, documented cloud-routed ID normalization in `README.md`, and synchronized all `12` package surfaces and `tests/packaging.test.ts` to `0.4.6` with `src/schema/models.ts` and `src/mcp/tools.ts` frozen.

## [0.4.5] - 2026-12-25

### Added
- **Vendor-Prefix Short ID Resolution & Local-Runtime Guard (`T2`):** Expanded vendor slash prefixes (`openai/`, `anthropic/`, `google/`, `xai/`, `x-ai/`, `zai/`, `z-ai/`, `zhipu/`, `zhipuai/`, `moonshot/`, `moonshotai/`, `alibaba/`, `dashscope/`) to canonical model-family stems in `src/domain/normalize.ts` (`SEGMENT_TO_FAMILY_STEM`) so short queries such as `openai/6.3-astra`, `anthropic/opus-5.5-high`, `google/4-carbon`, `google/4-helium`, `xai/4.7`, `zai/5.4`, `moonshot/k3.1-pro`, and `alibaba/4-max` resolve deterministically, added an explicit linear-time local-runtime URI and colon-tag guard (`ollama/`, `lmstudio/`, `vllm/`, `llamacpp/`, `localai/`, and `:<size|quant|latest>` tags such as `qwen2.5-coder:1.5b` and `nomic-embed-text:latest` returning `match_strategy: "none"` with `candidates: []`), and added a parameterized equivalence test matrix and adversarial linear-time tests in `tests/normalize.test.ts`.

### Fixed
- **OpenAI `h4` Dated Changelog Headings (`T3`):** Widened `DATED_HEADING_PREFIX_REGEX` in `src/registry/providers.ts` from `#{2,3}` to `#{2,4}` with `setsSectionYear` propagation across `h3` month/year sections and heading stripping in `stripMarkdownNoise()` so OpenAI `#### <Mon> <Day>` entries (`gpt-6.2-cyber` on `2026-12-21`) inherit the section year without leaking `#### ` prefixes into titles, and refreshed flagship model examples in `README.md`.

### Changed
- **Dependency Upgrades, December 25 Seed Sync & 12-Surface `0.4.5` Parity (`T1`, `T4`-`T6`):** Upgraded `@modelcontextprotocol/sdk` (`^1.32.3`) and `typescript` (`^7.1.2`), rebuilt `data/seed.json` (`586` models: `285` active, `134` deprecated, `167` retired; `263` events) ingesting `claude-opus-5-6`, `claude-sonnet-5-6`, `gpt-6.3-astra-law`, and `gpt-6.2-cyber` while keeping `gpt-6.3-astra` pinned #1 for OpenAI, updated Claude top-3 ranking assertions (`tests/rank.test.ts`) and Claude 5.6 replacement expectations (`tests/cold-start.test.ts`), codified `v0.4.5` integrity invariants and heading title guards in `scripts/build-seed.mjs`, and synchronized all `12` package surfaces to `0.4.5`.

## [0.4.4] - 2026-12-20

### Added
- **Gemini Element Ranking, Generationless Resolution & Multi-Word Orchestrator Labels (`T2`):** Added `"eap"` to `MODIFIER_TOKENS` and `VARIANT_TOKENS` in `src/domain/rank.ts`, updated `FLAGSHIP_MODEL_REGEX` and `parseModelShape()` to infer generation `4` for generationless Gemini element models while ranking tier-0 element flagships (`carbon`, `neon`, `argon`) ahead of tier-1 builders (`gemini-helium` succeeding `gemini-4-hydrogen`), added generationless element normalization and `gemini-4-helium` -> `gemini-helium` folding in `src/domain/normalize.ts` (`"Gemini Carbon High"`, `"gemini-helium"`, `"gemini/helium"`, `"gemini-4-helium"`), and added multi-word `Orchestrator` unwrapping (`"Orchestrator Gemini Carbon High"`, `"Orchestrator Gemini Neon Medium"`, `"Orchestrator Claude Opus 5.5 Medium"`) while excluding builder codenames (`helium`, `hydrogen`) from bare `Orchestrator` candidates.

### Fixed
- **Google `{#MM-DD-YYYY}` Changelog Heading Anchors & SDK Beta Caveats (`T3`):** Stripped Google `{#MM-DD-YYYY}` Markdown heading anchors in `src/registry/providers.ts` (`DATED_CHANGELOG_HEADING_REGEX`, `parseFlexibleDate()`, and `stripMarkdownNoise()`) so `## December 18, 2026 {#12-18-2026}` (`gemini-helium` GA release) and `## December 15, 2026 {#12-15-2026}` (`gemini-4-argon` deprecation) parse cleanly, and ignored hypothetical `"can include breaking changes"` SDK beta caveats in `classifyUpdateText()` while keeping real breaking-change announcements at `critical` severity.

### Changed
- **DevDependency Upgrades, December 20 Seed Refresh & 12-Surface `0.4.4` Parity (`T1`, `T4`-`T6`):** Upgraded `@biomejs/biome` (`^2.6.11`, `biome.json` schema `2.6.11`) and `@types/node` (`^26.6.12`), rebuilt `data/seed.json` (`583` models: `282` active, `134` deprecated, `167` retired; `263` events), codified `v0.4.4` `gemini-helium` integrity invariants in `scripts/build-seed.mjs` and `tests/cold-start.test.ts`, and synchronized `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.4.4` with zero changes to `src/schema/models.ts` or `src/mcp/tools.ts`.

## [0.4.3] - 2026-12-15

### Added
- **Gemini Linear HTML Table Fallback (`T1`):** Added linear `O(n)` `parseHtmlTables()` in `src/registry/providers.ts` and wired it into `parseGeminiDeprecations()` so `https://ai.google.dev/gemini-api/docs/deprecations.md.txt` continues ingesting `<table>` / `<tr>` / `<th>` / `<td>` deprecation schedules alongside Markdoc `{% table %}` blocks, with HTML5 tag-start guards in `stripHtmlToText()` preserving literal `<` comparisons such as `< 200k`.
- **OpenAI `Past deprecations` Column Support (`T1`):** Extended `parseOpenAiDeprecations()` to parse `"Affected model or feature"` and `"Listed replacement"` headers alongside `"Affected model"` and `"Recommended replacement"`, ingesting retired historical models (`gpt-4.5-preview`, `o1-mini`, `chatgpt-4o-latest`, `gpt-4-32k`, `gpt-3.5-turbo-0613`) with accurate `"Shut down"` evidence quotes while skipping non-model feature rows.

### Changed
- **December 15 Seed Refresh & `0.4.3` Parity Sync (`T2`-`T5`):** Rebuilt `data/seed.json` (`576` models: `277` active, `134` deprecated, `165` retired; `247` events), retiring `gemini-4-argon` on `2026-12-15` (`replacement_id: "gemini-4-carbon"`) and ingesting `DeepSeek-V4.1-Flash-1214` (`deepseek-flash` alias + `evt_deepseek_20261214_deepseek-v4-1-flash-1214-update`), codified `v0.4.3` seed integrity invariants in `scripts/build-seed.mjs`, updated cold-start, normalization, and ranking tests, and synchronized `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.4.3` with zero changes to `src/schema/models.ts`, `src/mcp/tools.ts`, or dependencies.

## [0.4.2] - 2026-12-13

### Added
- **Official OpenAI `models.md` Active Ingestion (`T1`, `R1`):** Added `OPENAI_MODELS_URL` (`https://developers.openai.com/api/docs/models.md`) to `openaiAdapter` via `parseOpenAiModels()`, promoting `gpt-6.3-astra` and active OpenAI models from `catalog_only` to `live_verified` while excluding deprecated/retired, moderation, and open-weight non-API slugs.
- **Alibaba Primary `model-depreciation.md` Lifecycle Ingestion (`T2`, `R2`):** Added `QWEN_DEPRECIATION_MD_URL` (`https://www.alibabacloud.com/help/en/model-studio/model-depreciation.md`) to `qwenAdapter`, parsing `## Planned offline models` and `## Retired models` GFM tables (`qwen-max`, `qwen3.5-plus*`, `qwen-flash*`, and routed `qwen4-max-preview -> qwen4-max`) while excluding US-East-only regional entries (`qwen3.6-flash` stays `active`) and preserving `replacement_id: null` until official replacements are published.

### Fixed
- **GPT-6 Display-Name Truncation & Launch-Note Filtering (`T1`, `R1`):** Folded spaced OpenAI display names (`GPT-6.3 Astra` -> `gpt-6.3-astra`) and dropped bare `gpt-6` / `gpt-6.x` stubs in `extractModelIds()`, recognized `"is available in the"` / `"Feature · Model:"` launch signals, and stripped `"migrate from ..."` comparison clauses from `new_model` `models_affected`.
- **Same-Provider Active Canonical-ID Alias Hijack Prevention (`T4`):** Prevented aggregator aliases (`models.dev` `canonical_model_id`) owned by another `active` `canonical_id` in the same provider from remaining on sibling `active` or `deprecated` records in `ingestFullCatalog()`, fixing `openai/gpt-5.6-sol` deterministically regardless of upstream key order alongside `google/gemini-3.1-pro-preview` and `openai/gpt-5.6-cyber`.
- **Deterministic SWR Refresh Gate (`T3`, `#40`):** Replaced the wall-clock `setTimeout(80)` delay in `tests/ingest.test.ts` with a deterministic deferred `Promise` gate, eliminating `macos-latest` runner timing jitter.

### Changed
- **December 13 Seed Refresh, Flagship Rank Update & 12-Surface `0.4.2` Sync (`T5`):** Rebuilt `data/seed.json` (`545` models: `277` active, `135` deprecated, `133` retired; `208` events), updated `tests/rank.test.ts` (`gpt-6.3-astra` as OpenAI's top flagship), updated `llms.txt` primary source URLs, added `v0.4.2` invariants in `scripts/build-seed.mjs`, and synchronized `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.4.2` with zero changes to `src/schema/models.ts`, `src/mcp/tools.ts`, or runtime dependencies.

## [0.4.1] - 2026-12-11

### Fixed
- **Dotted Claude Display Version Folding & Tier-Less Generation Ambiguity (`T1`, `#38`):** Added linear `foldClaudeVersionDots()` across `normalized` and `strippedEffort` stems (resolving `"Claude Opus 5.5"`, `"Claude Sonnet 5.5"`, `"claude-sonnet-5.5"`, `"Claude Opus 5.5 High"`, `"Claude 3.7 Sonnet"`, and `"Claude Opus 4.1"` as `match_strategy: "normalized"` while preserving literal dotted legacy IDs `"Claude 2.1"` and `"Claude Instant 1.2"`), added pure segment-based `matchesClaudeBareGeneration()` after prefix checks so tier-less generation strings (`"Claude 5.5"`, `"claude/5.5"`, `"Claude 4.8"`, `"Claude 4.5"`, `"Claude 2"`) return `match_strategy: "ambiguous"` with ranked `claude` `candidates`, and added explicit `BILLING_PLAN_LABELS` guards (`"Claude Max"`, `"Claude Pro"`, `"ChatGPT Plus"`, `"ChatGPT Pro"`, `"Gemini Advanced"` -> `match_strategy: "none"`, `candidates: []`).
- **Per-Provider Active Alias Isolation on Non-Active Records (`T2`, `#35`):** Filtered active-owned `canonical_id` and `aliases` out of non-active (`deprecated` / `retired`) records of the same provider in `ingestFullCatalog()`, eliminating `3` leaked aggregator aliases (`"deepseek/deepseek-v4.1-flash-1017"` on deprecated `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp`, plus `"openai/gpt-5.6-sol"` on deprecated `gpt-daybreak-blue-latest`) with zero resolution changes.

### Changed
- **Seed Integrity Invariants & 12-Surface `0.4.1` Sync (`T3`):** Added `v0.4.1` Claude display/ambiguity, billing-plan, and per-provider alias-isolation invariants to `scripts/build-seed.mjs`, rebuilt `data/seed.json` (`524` models: `304` active, `108` deprecated, `112` retired; `208` events), and synchronized `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.4.1` with zero changes to `src/schema/models.ts`, `src/mcp/tools.ts`, or dependencies.

## [0.4.0] - 2026-12-11

### Added
- **Ambiguous Match Classification & Ranked Candidates (`T2`, `G5`):** Added `'ambiguous'` to `MATCH_STRATEGIES` and `candidates: string[]` (`max: 5`) to `audit_model_id` (`AuditModelOutput` and MCP `outputSchema`), returning ranked `canonical_id` suggestions and single-provider attribution for vendor-only queries (`"Claude"`, `"google/gemini (antigravity)"`), bare orchestrator queries (`"Orchestrator"`, `"antigravity orchestrator"`), modifier short aliases (`"gemini/flash"`), multi-provider ID collisions, and segment-boundary prefixes (`"Gemini 3.8 (antigravity)"`), while keeping bare multi-provider harnesses (`"Cursor"`, `"Antigravity"`, `"Claude Code"`) and unknown typos at `match_strategy: "none"` (`candidates: []`) with zero regression across existing resolved catalog IDs.
- **Display-Name & Antigravity Orchestrator Normalization (`T2`, `G2`, `G3`):** Added linear `<= 256`-char display space collapse with family-guarded vendor word stripping (resolving `"Alibaba Qwen 4-Max"`, `"Qwen4-Max High"`, `"DeepSeek V4 Pro"`, `"Moonshot v1 8k"`, and aggregator-prefixed `"Alibaba DeepSeek V4 Pro"` while protecting Qwen `-max` from effort-suffix stripping), and unified `<vendor>/<codename>`, `"Orchestrator (<Codename>)"`, and `"gemini-pro-orchestrator-<codename>"` under `resolveProviderCodename` (`match_strategy: "family_inferred"`, including single-lineage non-active fallback for `"Orchestrator (Argon)"` and `"gemini/argon"`).

### Fixed
- **Undated DeepSeek `MODEL VERSION` Stem Aliases (`T1`, `G1`):** Derived undated `-MMDD` stem aliases in `parseDeepSeekPricingMarkdown()` (`deepseek-v4.1-flash-1017` -> `deepseek-v4.1-flash` on active `deepseek-flash`, resolving `"deepseek-v4.1-flash"` as `exact` and `"dashscope/deepseek-v4.1-flash"` as `normalized`) without modifying public `stripDateSuffix()` or suppressing footnote `(1)` legacy deprecations (`deepseek-v4-flash`, `deepseek-v4-flash-vision-exp`).

### Changed
- **December 11 Seed Refresh, Active Status Verification & 12-Surface `0.4.0` Sync (`T3`, `G4`, `G6`):** Verified and preserved official `active` lifecycle status for `gpt-6.1-terra`, `deepseek-flash`, `kimi-k3`, and `glm-5.3-flash`, rebuilt `data/seed.json` (`524` models: `304` active, `108` deprecated, `112` retired; `208` events), added `v0.4.0` normalization/ambiguity invariants to `scripts/build-seed.mjs`, aligned `biome.json` schema to `2.6.10`, updated `SECURITY.md` (`0.4.x` supported), and synchronized `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.4.0` with zero modifications to `src/schema/models.ts` or runtime dependencies.

## [0.3.2] - 2026-12-04

### Changed
- **December Catalog Maintenance & Seed Refresh (`T3`, `T4`):** Rebuilt `data/seed.json` (`511` models: `292` active, `119` deprecated, `100` retired; `206` events) reflecting Google's `gemini-4-argon` deprecation (`shutdown_date: "2026-12-15"`, `replacement_id: "gemini-4-carbon"`), `gemini-4-live` and `gemini-4-live-translate` launches, `gemini-omni-1.1-flash` retirement, Z.ai `glm-5.4` (`live_verified` on `docs.z.ai/guides/overview/pricing.md` with `1M` context and `131K` max output enriched via `models.dev`), and `11` Qwen legacy alias deprecations; updated `scripts/build-seed.mjs` (`glm-5.4` Z.ai flagship pin and flexible non-active `gemini-4-argon` invariant, with `seed:verify-live` keeping `git status` clean) and aligned `tests/rank.test.ts` (`gemini-4-carbon`, `glm-5.4`).
- **Governance Routing Taxonomy (`T1`):** Removed sunsetting and retired model references (`Gemini 4 Argon`, `o3`, `DeepSeek R1`, `K2.7 Code`, `DeepSeek V3`, `codex-mini`, `GPT-4o-mini`) from `.lognexus/routing.md` comments while keeping historical IDs in `CHANGELOG.md` and synthetic unit tests intact.
- **Release Workflow & 12-Surface Sync (`T2`, `T4`):** Bumped `sigstore/cosign-installer` from `v4.1.3` to `v4.1.4` in `.github/workflows/release.yml` (bundling Cosign `v3.1.5`) and synchronized all `12` package surfaces and `CACHE_PACKAGE_VERSION` to `0.3.2`.

## [0.3.1] - 2026-12-02

### Security
- **Transitive Lockfile Pin (`T1`, `GHSA-ghv9-86vm-4v8m`):** Upgraded `cross-spawn` from `7.0.6` to `7.1.2` in `package-lock.json` (`0` vulnerabilities in both `npm audit` and `npm audit --omit=dev`), hardening the repository, CI workflows, and `Dockerfile` (`npm ci`) builds without modifying `package.json` dependencies or adding `overrides`. Published npm tarballs omit `package-lock.json`, fresh downstream `npx` installs already resolve `^7.0.5` to `7.1.2`, and ModelCanon server runtime code never loads `cross-spawn`.

### Fixed
- **Model ID Boundary Guards (`T2`):** Replaced leading `\b` in `extractModelIds()` with `(?<![a-z0-9._:-])` and excluded dashed ISO `claude-.*-YYYY-MM-DD` and `claude-code-<date>` header tokens, eliminating false-positive beta header extraction (`experimental-claude-tag-2026-10-21`) while preserving slash vendor prefixes.
- **Tiered Changelog Classification (`T2`):** Prioritized deprecation headlines ahead of footer body breaking phrasing, handled `"We've removed fast mode"` and `"no longer support*"` / `"no longer accept*"` at `warning` severity (while keeping GA launch notes in `new_model`), checked `"does not support"` constraints after release signals, recognized `$X input` / `output` rate cards as `pricing`, and removed the false `v1/responses` critical breaking trigger.
- **Inherited Month-Year Subheadings (`T2`):** Propagated active `## <Month>, <Year>` years into `### <Mon> <Day>` subheadings across `extractDatedChangelogEvents()` and `extractEditorialDeprecationDates()`, resolving exact OpenAI publication dates (`2026-11-24`, `2026-10-30`, `2026-09-29`) and adding `[DRIFT]` invariants in `scripts/build-seed.mjs`.

### Changed
- **December Seed Refresh & 12-Surface Version Sync (`T3`):** Updated the retired `claude-sonnet-4-5` example in `README.md`, rebuilt `data/seed.json` (`510` models: `303` active including `+5` Qwen entries, `108` deprecated including `gpt-realtime-2` / `gpt-live-1`, `99` retired across Dec 1 shutdowns; `205` events), and synchronized all `12` package surfaces and `CACHE_PACKAGE_VERSION` to `0.3.1`.

## [0.3.0] - 2026-11-30

### Added
- **Stateless Streamable HTTP MCP Transport (`T3`, `T4`, `#3`):** Added `src/mcp/http.ts` (`startHttpMcpServer` and `startHttpServer` alias) powered by `node:http` and `@modelcontextprotocol/sdk/server/streamableHttp.js` (`enableJsonResponse: true`, `64 KiB` request limit, shared process-wide `CatalogCacheStore` preserving `inFlightRefresh` deduplication and failure cooldown), exposed `POST /mcp` (`405 Allow: POST` on other methods) and offline `GET` / `HEAD /healthz` (`404` elsewhere), wired `--http`, `--host`, `--port`, `MODELCANON_HOST`, `MODELCANON_PORT`, and `MODELCANON_ALLOWED_HOSTS` (with fail-closed non-loopback startup and strict URL-based `Host` / `Origin` checks), while keeping `stdio` as the default transport across CLI, `Dockerfile`, and `server.json`.
- **Weekly Live Seed Verification (`T5`, `#5`):** Refactored `scripts/build-seed.mjs` around shared `buildValidatedSnapshot()`, tagged integrity checks as `[PINNED]` or `[DRIFT]`, added `--verify-live` (zero disk writes, one automatic retry, and GitHub Actions step summaries) alongside `npm run seed:verify-live`, and created `.github/workflows/seed-verify.yml` (`contents: read`, weekly Monday cron `23 6 * * 1`, and `workflow_dispatch`).

### Changed
- **LiteLLM Date-Based Retirement & DeepSeek Metadata Preservation (`T2`, `T6`):** Updated `parseLiteLlmPriceMap()` to classify ISO `deprecation_date <= verifiedAt.slice(0, 10)` directly as `retired` (`54` bundled seed records updated with unchanged MCP tool output) and clear non-ISO `shutdown_date` to `null`; updated DeepSeek `updates.md` dated deprecation upserts to preserve `aliases`, `replacement_id`, `api_constraints`, and existing non-active `official_url`.
- **Governance, Security Docs & 12-Surface Release Sync (`T1`, `T4`, `T7`):** Refreshed LogNexus `1.6.4` multi-model Token Shield rules in a standalone commit, documented unauthenticated loopback HTTP boundaries and `0.3.x` / `0.2.x` support in `SECURITY.md` and `README.md`, rebuilt `data/seed.json`, and synchronized `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.3.0` with zero modifications to `src/mcp/tools.ts`, `src/schema/models.ts`, or `dependencies`.

### Removed
- **Legacy DeepSeek HTML Parser (`T2`, `T6`):** Deleted unreferenced internal `parseDeepSeekUpdatesHtml` (`DEEPSEEK_UPDATES_URL`) from `src/providers/deepseek.ts` along with `tests/fixtures/deepseek-updates.sample.html` and legacy HTML parser tests.

## [0.2.1] - 2026-11-29

### Fixed
- **Qwen Multi-`<style>` Extraction & Cold-Start Latency (`T1`, `H1`, `H2`):** Replaced `lastIndexOf("</style>")` with linear `O(n)` `stripStyleAndScriptBlocks()` directly on raw text across Qwen docs (`recovering qwen4-max`, `qwen3.8-flash`, and `qwen3.7-plus` as `live_verified`), isolated `newly-released-models.md` strictly to the `Singapore` tab before `US (Virginia)` / `China (Beijing)`, added newline-safe streaming prefix truncation (`truncateAtBytes: 96 * 1024`, optional `truncated: true`) to `fetchResource`, and raised `DEFAULT_REVALIDATE_BUDGET_MS` to `3000`.
- **Consistent `exact` vs `normalized` `match_strategy` & `qwen-<digit>` Folding (`T2`, `T6`, `H6`):** Folded hyphenated numeric Qwen inputs (`qwen-4-max`, `qwen/qwen-4-max`, `qwen/4-max` -> `qwen4-max`), added intra-provider active tie-breaking in `selectUniqueProviderMatch`, and clarified resolution hierarchy: all vendor-prefixed inputs (`xai/grok-4.7`, `anthropic/claude-opus-5-5`, `deepseek/deepseek-flash`, `models/gemini-*`) now consistently report `match_strategy: "normalized"`, reserving `"exact"` strictly for unprefixed `canonical_id` and unprefixed literal `aliases`.
- **Event Classification Hygiene & LiteLLM RSS Filtering (`T3`, `H4`):** Fixed `\b(deprecat|retir|...)` word-boundary bugs with `\w*`, prioritized GA/launch signals ahead of body pricing tokens while letting title pricing lead, split changelog sections per top-level bullet, scoped deprecation `models_affected` away from replacement clauses, dropped empty non-LiteLLM `new_model` notes, and excluded LiteLLM `"Deprecation date removed"` and `> 30d` retrospective backfills.
- **Official DeepSeek Markdown Ingestion & Orphan `mention` Guard (`T4`, `H7`):** Migrated `deepseekAdapter` to `api-docs.deepseek.com/quick_start/pricing.md` (column-indexed `MODEL`/`MODEL VERSION` aliases plus footnote `(1)` deprecated redirects for `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` pointing to `deepseek-flash`) and `updates.md` (`###` subheading event splitting), and prevented orphan prose `mention` patches from creating empty `live_verified` records without explicit `createIfMissing`.
- **Gemini & Claude Editorial Deprecation Dates & Active Catalog URLs (`T5`, `H3`, `H5`):** Resolved Gemini and Claude deprecation `published_at` from editorial changelog dates (ignoring replacement clauses and omitting undated future shutdowns from `get_latest_updates` rather than stamping `todayIso`) and preserved direct HTTP-`200` active catalog documentation URLs (`aistudio.google.com/docs/models`, `platform.claude.com/docs/en/models/overview.md`).

### Changed
- **Seed Integrity Guards & Snapshot Refresh (`T6`, `T7`):** Enforced 7 catalog/event/normalization invariants in `scripts/build-seed.mjs`, rebuilt `data/seed.json` (`505` models, `166` deprecated, `209` events), and bumped `CACHE_PACKAGE_VERSION` plus all `12` package surfaces to `0.2.1` with zero changes to `src/mcp/tools.ts`, `src/schema/models.ts`, or `dependencies`.

## [0.2.0] - 2026-11-27

### Added
- **Eight-Provider Coverage (`T5`–`T9`):** Added official Markdown adapters for **xAI Grok** (`xai`, `docs.x.ai/developers/models.md` & `release-notes.md`), **Z.ai GLM** (`zai`, `docs.z.ai/guides/overview/pricing.md` & `release-notes.md`), and **Alibaba Qwen** (`qwen`, `model-studio/models.md`, `newly-released-models.md` International tab, & `api-compatibility-upgrade-notice.md`), alongside `models.dev`, `LiteLLM` (with strict Qwen/Grok/GLM filtering on multi-model gateways like DashScope and Alibaba Cloud Model Studio), first-party RSS allowlist entries, and optional `XAI_API_KEY` native `/v1/models` checks.
- **Short-Alias Resolution & `match_strategy` (`T4`):** Added deterministic single-lineage `<provider>/<token>` inference (e.g., `gemini/argon` -> `gemini-4-argon`, `claude/opus` -> `claude-opus-5-5`, rejecting ambiguous modifier tokens and duplicate cross-provider collisions) and exposed additive `match_strategy` (`"exact" | "normalized" | "family_inferred" | "none"`) on `audit_model_id` plus nullable `effective_date` on `get_latest_updates`.

### Changed
- **Single Source of Truth & Extended Ranker (`T2`, `T3`, `T10`):** Centralized `PROVIDER_IDS` across MCP tools, resources, round-robin queries, and `build-seed.mjs`, upgraded `src/domain/rank.ts` for mid-ID `MMDD` snapshots, attached `qwen`/`qwq` generations, GLM/Qwen tiers, and provenance tie-breaking, and rebuilt `data/seed.json` (`517` models, `214` events).

### Security
- **Supply-Chain Posture Transparency (`T1`):** Documented production vs. dev-only transitive dependency boundaries and verified `0` CVEs/GHSAs in `SECURITY.md` (`#24`) with zero runtime dependency churn.

## [0.1.4] - 2026-11-26

### Fixed
- **Linear First-Party LiteLLM RSS Allowlist & Classification (`T2`, `T3`):** Replaced blacklist-only RSS filtering with a linear `O(n)` first-party platform map (`Google AI Studio`, `Google`, `Gemini`, `Anthropic`, `OpenAI`, `DeepSeek`, `Moonshot`, `Kimi`), discarding reseller/subscription noise (`GMI Cloud`, `Replicate`, `NVIDIA NIM`, `ChatGPT Subscription`, `Vertex AI`) and parameter-tweak items, extracting `effective_date` from deprecation items, and cross-checking `evt_litellm_*` `models_affected` against the merged catalog alongside a regression guard asserting zero outbound `If-None-Match` headers.
- **Biome Diagnostic Hygiene (`T1`):** Added `minIsoDate()` string comparator and resolved all 4 Biome lint warnings across provider adapters without unsafe auto-fixes.

### Changed
- **Generational & Base-Model Ranking (`T4`):** Added `src/domain/rank.ts` (`parseModelShape`, `compareModelsForListing`) to strip trailing date/build suffixes in linear time, prioritize conversational base models ahead of vertical/experimental variants (`-healthcare`, `-law`, `-preview`, `-highspeed`) and dated snapshots, rank higher numeric generations and flagship tiers first (`claude-opus-5-5` > `claude-sonnet-5-5` > `claude-haiku-5-5`), and tie-break ascending (`A -> Z`).
- **Live Seed Integrity & 12-Surface Version Parity (`T5`, `T6`):** Enforced LiteLLM RSS catalog invariants in `scripts/build-seed.mjs`, regenerated `data/seed.json`, and extended `scripts/sync-version.mjs` to synchronize `llms.txt` and `.github/ISSUE_TEMPLATE/bug-report.yml` (preserving zero changes to `src/mcp/tools.ts`).

## [0.1.3] - 2026-11-26

### Fixed
- **Catalog ID Hygiene & Official Kimi Tables (`H1`, `B2`, `B3`):** Filtered `.md`/documentation slugs and non-conversational enricher keys (`ft:*`, `"search"`, `"container"`), added `https://platform.kimi.ai/docs/models.md` GFM table ingestion, removed noisy `llms.txt` pseudo-events, and scoped K3 1M-token constraints strictly to `kimi-k3*` models.
- **Lifecycle Authority & Unified Effective Status (`H2`, `B1`, `B4`, `B5`):** Introduced `"explicit" | "mention"` patch authority so prose mentions never overwrite `catalog_only` deprecation metadata or official URLs, detected DeepSeek discontinuation notices (`deepseek-chat` / `deepseek-reasoner` retired `2026-07-24`), and unified `resolveEffectiveStatus()` across `audit_model_id`, `list_active_models`, and `modelcanon://deprecations/upcoming`.
- **Event Chronology & Third-Party Proxy Filtering (`H3`, `B8`):** Clamped `published_at` dates (`<= today`), preserved future shutdown horizons in `effective_date`, excluded third-party reseller items (`Azure`, `Bedrock`, `Vertex`, `Baseten`, `Together`, `AIHubMix`) from LiteLLM RSS events, and enforced upper UTC bounds on `days` queries.
- **SWR Cache Deduplication & Versioned Envelopes (`H4`, `B6`, `B7`):** Added `inFlightRefresh` deduplication, 5-minute failure cooldown, `cli` vs `server` refresh modes, `.unref()` timer safety, and `CACHE_PACKAGE_VERSION` invalidation on upgrades.

### Changed
- **Agnostic Harness Normalization & Round-Robin Catalog Ranking (`H5`, `H8`):** Supported `gemini/`/`claude/`/`kimi/`/`xai/` prefixes, trailing `(client)` tags, and verified effort suffixes (`-high`/`-medium`/`-low`), prioritized flagship conversational models, and interleaved `provider: "all"` results round-robin.
- **Seed Integrity Guards & Documentation Parity (`B9`, `H9`):** Extended `scripts/build-seed.mjs` (`--check`) to assert catalog and event integrity, aligned Windows `%LOCALAPPDATA%\modelcanon\cache` casing in `README.md`, and extended `scripts/sync-version.mjs` across all 10 version surfaces.

## [0.1.2] - 2026-11-26

### Changed
- **Glama & SLSA Provenance Verification:** Added official Glama MCP Directory (`score.svg` & `card.svg`), Sigstore SLSA OIDC Provenance, Socket Security, and TDQS Grade A badges and audit matrix to `README.md`.
- **GitHub Actions Modernization (`@v7` / `@v4`):** Upgraded `actions/checkout@v7`, `actions/setup-node@v7`, `actions/setup-python@v7`, `github/codeql-action@v4`, and `sigstore/cosign-installer@v4.1.3` across `ci.yml`, `codeql.yml`, and `release.yml`, superseding Dependabot PRs `#6`–`#9` and adding automatic npm CDN propagation retries for `mcp-publisher`.
- **Container OCI Version Metadata:** Added `org.opencontainers.image.version` to `Dockerfile` and triggered Glama `Auto-Release` synchronization at `0.1.2`.

## [0.1.1] - 2026-11-26

### Changed
- **AI-SEO Hero & Multi-Platform Documentation:** Upgraded `README.md` and `llms.txt` with a descriptive AI-SEO header, centered hero block, per-OS MCP client configuration and native cache paths (`Linux`, `macOS`, `Windows`), and ecosystem distribution matrix.
- **Multi-Platform & Provenance Metadata Parity:** Standardized explicit OS classifiers (`Operating System :: MacOS`, `Microsoft :: Windows`, `POSIX :: Linux`), keywords, and lead author/copyright attribution (`HorchataHTML` & `Digital Lake`) across `package.json`, `pyproject.toml`, `server.json`, `Dockerfile`, `LICENSE`, and `NOTICE.md`.
- **Trusted Publisher SLSA Provenance:** First automated GitHub OIDC Trusted Publisher release (`--provenance`) across npm, PyPI, and the Official MCP Registry, extending `scripts/sync-version.mjs` to guard `MCP_SERVER_VERSION` and HTTP `User-Agent` headers.

## [0.1.0] - 2026-11-26

### Added
- Initial pre-release of `@digital-lake/modelcanon` (`modelcanon-mcp` PyPI wrapper).
- Official `@modelcontextprotocol/sdk` `stdio` MCP server exposing `audit_model_id`, `get_latest_updates`, and `list_active_models` with `outputSchema`, `structuredContent`, and read-only `annotations`.
- Deterministic adapters for Google Gemini, Anthropic Claude, OpenAI, DeepSeek, and Moonshot AI (Kimi) backed by `models.dev`, LiteLLM, and optional native `GET /models` checks.
- Cross-platform atomic JSON cache (`darwin`, `linux`, `win32`) with in-memory fallback and live-verified `data/seed.json` snapshot.
- `Dockerfile`, `glama.json`, `server.json`, `smithery.yaml`, 3-OS CI, CodeQL, Dependabot, and OIDC release workflow.
