#!/usr/bin/env node
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEED_PATH = resolve(ROOT_DIR, "data", "seed.json");

function invariantError(kind, detail) {
  return new Error(`[${kind}] Seed integrity failed: ${detail}`);
}

function assertSnapshotIntegrity(snapshot, requiredProviders, listActiveModels, auditModelId) {
  const todayIso = snapshot.generated_at.slice(0, 10);
  const qwenModelsUrl = "https://www.alibabacloud.com/help/en/model-studio/models.md";

  for (const provider of requiredProviders) {
    const count = snapshot.models.filter((m) => m.provider === provider).length;
    if (count < 3) {
      throw invariantError("DRIFT", `provider '${provider}' has only ${count} model(s).`);
    }
  }

  const seenCanonicalProviders = new Map();
  for (const model of snapshot.models) {
    const id = model.canonical_id;
    const lowerId = id.toLowerCase();
    const prevProvider = seenCanonicalProviders.get(lowerId);
    if (prevProvider && prevProvider !== model.provider) {
      throw invariantError(
        "DRIFT",
        `canonical_id '${id}' appears under both '${prevProvider}' and '${model.provider}'.`,
      );
    }
    seenCanonicalProviders.set(lowerId, model.provider);

    if (model.provider === "xai" && !/^grok-/i.test(id)) {
      throw invariantError("DRIFT", `non-Grok ID '${id}' leaked under provider 'xai'.`);
    }
    if (model.provider === "zai" && !/^glm-/i.test(id)) {
      throw invariantError("DRIFT", `non-GLM ID '${id}' leaked under provider 'zai'.`);
    }
    if (model.provider === "qwen" && !/^(?:qwen|qwq)/i.test(id)) {
      throw invariantError("DRIFT", `non-Qwen ID '${id}' leaked under provider 'qwen'.`);
    }

    if (
      /\.(?:md|mdx|txt|html?|json|xml|ya?ml)$/i.test(id) ||
      id.includes(":") ||
      !/[-0-9]/.test(id)
    ) {
      throw invariantError("DRIFT", `invalid canonical_id '${id}'.`);
    }
    if (
      model.status === "active" &&
      model.shutdown_date !== null &&
      model.shutdown_date <= todayIso
    ) {
      throw invariantError(
        "DRIFT",
        `'${id}' has status='active' with past shutdown_date '${model.shutdown_date}'.`,
      );
    }
  }

  const catalogKeys = new Set(
    snapshot.models.map((m) => `${m.provider}:${m.canonical_id.toLowerCase()}`),
  );

  for (const evt of snapshot.events) {
    if (evt.published_at > todayIso) {
      throw invariantError(
        "DRIFT",
        `event '${evt.id}' has future published_at '${evt.published_at}' (> ${todayIso}).`,
      );
    }
    if (evt.id.startsWith("evt_litellm_")) {
      if (
        /\b(GMI Cloud|Replicate|NVIDIA NIM|ChatGPT Subscription|Vertex AI|Azure|Bedrock)\b/i.test(
          evt.title,
        )
      ) {
        throw invariantError(
          "DRIFT",
          `third-party reseller event leaked into seed: '${evt.title}'.`,
        );
      }
      if (evt.models_affected.length === 0) {
        throw invariantError("DRIFT", `LiteLLM event '${evt.id}' has empty models_affected.`);
      }
      for (const affected of evt.models_affected) {
        if (!catalogKeys.has(`${evt.provider}:${affected.toLowerCase()}`)) {
          throw invariantError(
            "DRIFT",
            `LiteLLM event '${evt.id}' references non-catalog ID '${affected}'.`,
          );
        }
      }
    }
  }

  const opus55 = snapshot.models.find((m) => m.canonical_id === "claude-opus-5-5");
  if (opus55?.context_window !== 1_000_000) {
    throw invariantError(
      "PINNED",
      `expected claude-opus-5-5 context_window=1000000, got ${opus55?.context_window ?? "missing"}.`,
    );
  }

  const kimiK31 = snapshot.models.find((m) => m.canonical_id === "kimi-k3.1-pro");
  if (kimiK31?.status !== "active") {
    throw invariantError(
      "PINNED",
      `expected kimi-k3.1-pro status='active', got '${kimiK31?.status ?? "missing"}'.`,
    );
  }

  const deepseekChat = snapshot.models.find((m) => m.canonical_id === "deepseek-chat");
  if (deepseekChat && deepseekChat.status === "active" && deepseekChat.shutdown_date !== null) {
    throw invariantError("PINNED", "deepseek-chat cannot be active with a shutdown_date.");
  }

  const geminiArgon = snapshot.models.find(
    (m) => m.provider === "gemini" && m.canonical_id === "gemini-4-argon",
  );
  if (
    geminiArgon?.status !== "retired" ||
    geminiArgon.replacement_id !== "gemini-4-carbon" ||
    geminiArgon.shutdown_date !== "2026-12-15"
  ) {
    throw invariantError(
      "PINNED",
      `gemini-4-argon must be retired on 2026-12-15 with replacement_id='gemini-4-carbon', got ${JSON.stringify(geminiArgon ? { status: geminiArgon.status, shutdown_date: geminiArgon.shutdown_date, replacement_id: geminiArgon.replacement_id } : null)}.`,
    );
  }

  const deprecatedCount = snapshot.models.filter((m) => m.status === "deprecated").length;
  const retiredCount = snapshot.models.filter((m) => m.status === "retired").length;
  const activeCount = snapshot.models.filter((m) => m.status === "active").length;
  if (deprecatedCount === 0) {
    throw invariantError("DRIFT", "expected at least 1 deprecated model entry.");
  }

  const snapNow = new Date(snapshot.generated_at);
  for (const [provider, expectedTop] of [
    ["openai", "gpt-6.3-astra"],
    ["xai", "grok-4.7"],
    ["zai", "glm-5.4"],
    ["qwen", "qwen4-max"],
  ]) {
    const topId = listActiveModels(snapshot, { provider, limit: 1 }, snapNow).models[0]
      ?.canonical_id;
    if (topId !== expectedTop) {
      throw invariantError(
        "PINNED",
        `expected top '${provider}' model '${expectedTop}', got '${topId ?? "missing"}'.`,
      );
    }
  }

  // Invariant 1 (Qwen): official models.md coverage + bounded new_model events
  const qwenPrimaryModels = snapshot.models.filter(
    (m) => m.provider === "qwen" && m.official_url === qwenModelsUrl,
  );
  if (qwenPrimaryModels.length < 15) {
    throw invariantError(
      "DRIFT",
      `expected >= 15 Qwen models with models.md URL, got ${qwenPrimaryModels.length}.`,
    );
  }
  const qwenPrimaryIds = new Set(qwenPrimaryModels.map((m) => m.canonical_id));
  for (const requiredQwenId of ["qwen4-max", "qwen3.8-flash", "qwen3.7-plus"]) {
    if (!qwenPrimaryIds.has(requiredQwenId)) {
      throw invariantError("PINNED", `missing required Qwen models.md entry '${requiredQwenId}'.`);
    }
  }
  const qwenNewEvents = snapshot.events.filter(
    (evt) => evt.id.startsWith("evt_qwen_") && evt.category === "new_model",
  );
  if (qwenNewEvents.length < 1 || qwenNewEvents.length > 15) {
    throw invariantError(
      "DRIFT",
      `expected 1..15 evt_qwen_* new_model events, got ${qwenNewEvents.length}.`,
    );
  }

  // Invariants 2, 3, and 4 (Deprecation chronology, classification hygiene, LiteLLM RSS guards)
  for (const evt of snapshot.events) {
    if (evt.id.includes("_dep_")) {
      if (evt.published_at === todayIso && evt.effective_date && evt.effective_date > todayIso) {
        throw invariantError(
          "DRIFT",
          `deprecation event '${evt.id}' stamped todayIso (${todayIso}) for future effective_date '${evt.effective_date}'.`,
        );
      }
      if (evt.effective_date && evt.published_at > evt.effective_date) {
        throw invariantError(
          "DRIFT",
          `deprecation event '${evt.id}' has published_at '${evt.published_at}' > effective_date '${evt.effective_date}'.`,
        );
      }
    }

    if (
      evt.category === "new_model" &&
      evt.models_affected.length === 0 &&
      !evt.id.startsWith("evt_litellm_")
    ) {
      throw invariantError(
        "DRIFT",
        `non-LiteLLM new_model event '${evt.id}' has empty models_affected.`,
      );
    }

    if (
      (evt.category === "new_model" || evt.category === "pricing") &&
      /\b(?:deprecat|retir|sunset|discontinu)\w*|\bshut\s?down\b/i.test(evt.title)
    ) {
      throw invariantError(
        "DRIFT",
        `event '${evt.id}' (${evt.category}) contains deprecation verb in title: '${evt.title}'.`,
      );
    }

    if (/^#{1,6}\s+/.test(evt.title)) {
      throw invariantError(
        "DRIFT",
        `unparsed markdown subheading leaked into event title: '${evt.title}'.`,
      );
    }

    if (
      evt.category === "new_model" &&
      /\b(?:we['\u2019]ve\s+removed|removed\s+(?:parameter|support|endpoint|feature|(?:fast|beta)\s+mode)|no\s+longer\s+(?:accept|support)\w*)\b/i.test(
        evt.title,
      ) &&
      !/\b(?:generally available|now available|releas\w*|launch\w*|introduc\w*)\b|\(ga\)/i.test(
        `${evt.title} ${evt.agent_summary}`,
      )
    ) {
      throw invariantError("DRIFT", `removal notice misclassified as new_model: '${evt.title}'.`);
    }

    if (evt.category === "pricing" && /\bgenerally available\b|\(ga\)/i.test(evt.title)) {
      throw invariantError(
        "DRIFT",
        `pricing event '${evt.id}' has GA launch title: '${evt.title}'.`,
      );
    }

    if (evt.id.startsWith("evt_litellm_")) {
      if (/\b(?:deprecation\s+date\s+removed|removed\s+deprecation\s+date)\b/i.test(evt.title)) {
        throw invariantError("DRIFT", `LiteLLM removal notice leaked into seed: '${evt.title}'.`);
      }
      if (evt.effective_date) {
        const pubMs = Date.parse(`${evt.published_at}T00:00:00Z`);
        const effMs = Date.parse(`${evt.effective_date}T00:00:00Z`);
        if (Number.isFinite(pubMs) && Number.isFinite(effMs) && pubMs - effMs > 30 * 86_400_000) {
          throw invariantError(
            "DRIFT",
            `LiteLLM backfill event '${evt.id}' is > 30d retrospective.`,
          );
        }
      }
    }
  }

  // Invariant 5 (Active official_url hygiene for Gemini & Claude)
  for (const model of snapshot.models) {
    if (
      (model.provider === "gemini" || model.provider === "claude") &&
      model.status === "active" &&
      model.shutdown_date === null &&
      /deprecat/i.test(model.official_url)
    ) {
      throw invariantError(
        "DRIFT",
        `active model '${model.provider}:${model.canonical_id}' still points to deprecation URL '${model.official_url}'.`,
      );
    }
  }

  // Invariant 6 (Deterministic normalization & match_strategy hierarchy)
  const normChecks = [
    ["qwen-4-max", "qwen4-max", "normalized"],
    ["xai/grok-4.7", "grok-4.7", "normalized"],
    ["grok-4.7", "grok-4.7", "exact"],
    ["deepseek-v4.1-flash", "deepseek-flash", "exact"],
    ["dashscope/deepseek-v4.1-flash", "deepseek-flash", "normalized"],
    ["Alibaba Qwen 4-Max", "qwen4-max", "normalized"],
    ["Orchestrator (Neon)", "gemini-4-neon", "family_inferred"],
    ["Orchestrator (Argon)", "gemini-4-argon", "family_inferred"],
    ["Claude Sonnet 5.5", "claude-sonnet-5-5", "normalized"],
    ["Claude Opus 5.5 High", "claude-opus-5-5", "normalized"],
    ["Claude 3.7 Sonnet", "claude-3-7-sonnet-20250219", "normalized"],
    ["Claude 2.1", "claude-2.1", "normalized"],
    ["openai/gpt-5.6-sol", "gpt-5.6-sol", "normalized"],
    ["openai/gpt-5.6-cyber", "gpt-5.6-cyber", "normalized"],
    ["google/gemini-3.1-pro-preview", "gemini-3.1-pro-preview", "normalized"],
  ];
  for (const [query, expectedCanon, expectedStrategy] of normChecks) {
    const res = auditModelId(snapshot, query, snapNow);
    if (res.canonical_id !== expectedCanon || res.match_strategy !== expectedStrategy) {
      throw invariantError(
        "PINNED",
        `auditModelId('${query}') expected (${expectedCanon}, ${expectedStrategy}), got (${res.canonical_id}, ${res.match_strategy}).`,
      );
    }
  }
  const ambigRes = auditModelId(snapshot, "google/gemini (antigravity)", snapNow);
  if (
    ambigRes.canonical_id !== null ||
    ambigRes.match_strategy !== "ambiguous" ||
    ambigRes.provider !== "gemini" ||
    ambigRes.candidates.length < 1 ||
    ambigRes.candidates.length > 5
  ) {
    throw invariantError(
      "PINNED",
      `auditModelId('google/gemini (antigravity)') expected ambiguous gemini result with 1..5 candidates, got ${JSON.stringify({ canonical_id: ambigRes.canonical_id, match_strategy: ambigRes.match_strategy, provider: ambigRes.provider, candidates: ambigRes.candidates })}.`,
    );
  }
  for (const query of ["Claude 5.5", "claude/5.5"]) {
    const claudeBareGenRes = auditModelId(snapshot, query, snapNow);
    if (
      claudeBareGenRes.canonical_id !== null ||
      claudeBareGenRes.match_strategy !== "ambiguous" ||
      claudeBareGenRes.provider !== "claude" ||
      !claudeBareGenRes.candidates.includes("claude-opus-5-5") ||
      !claudeBareGenRes.candidates.includes("claude-sonnet-5-5")
    ) {
      throw invariantError(
        "PINNED",
        `auditModelId('${query}') expected ambiguous claude result including claude-opus-5-5 and claude-sonnet-5-5, got ${JSON.stringify({ canonical_id: claudeBareGenRes.canonical_id, match_strategy: claudeBareGenRes.match_strategy, provider: claudeBareGenRes.provider, candidates: claudeBareGenRes.candidates })}.`,
      );
    }
  }
  const noneRes = auditModelId(snapshot, "Cursor", snapNow);
  if (
    noneRes.canonical_id !== null ||
    noneRes.match_strategy !== "none" ||
    noneRes.provider !== null ||
    noneRes.candidates.length !== 0
  ) {
    throw invariantError(
      "PINNED",
      `auditModelId('Cursor') expected none result with empty candidates, got ${JSON.stringify({ canonical_id: noneRes.canonical_id, match_strategy: noneRes.match_strategy, provider: noneRes.provider, candidates: noneRes.candidates })}.`,
    );
  }
  for (const plan of ["Claude Max", "ChatGPT Plus"]) {
    const planRes = auditModelId(snapshot, plan, snapNow);
    if (
      planRes.canonical_id !== null ||
      planRes.match_strategy !== "none" ||
      planRes.provider !== null ||
      planRes.candidates.length !== 0
    ) {
      throw invariantError(
        "PINNED",
        `auditModelId('${plan}') expected none billing-plan exclusion with empty candidates, got ${JSON.stringify({ canonical_id: planRes.canonical_id, match_strategy: planRes.match_strategy, provider: planRes.provider, candidates: planRes.candidates })}.`,
      );
    }
  }

  // Invariant 7 (DeepSeek official pricing.md specs & legacy redirect record)
  const badActiveDeepSeek = snapshot.models.find(
    (m) =>
      m.provider === "deepseek" && m.status === "active" && m.official_url.includes("/updates"),
  );
  if (badActiveDeepSeek) {
    throw invariantError(
      "DRIFT",
      `active DeepSeek model '${badActiveDeepSeek.canonical_id}' still uses /updates URL.`,
    );
  }
  const dsTopTwo = listActiveModels(
    snapshot,
    { provider: "deepseek", limit: 2 },
    snapNow,
  ).models.map((m) => m.canonical_id);
  if (dsTopTwo[0] !== "deepseek-v4-pro" || dsTopTwo[1] !== "deepseek-flash") {
    throw invariantError(
      "PINNED",
      `expected top 2 DeepSeek models [deepseek-v4-pro, deepseek-flash], got ${JSON.stringify(dsTopTwo)}.`,
    );
  }
  for (const requiredDsId of ["deepseek-v4-pro", "deepseek-flash"]) {
    const rec = snapshot.models.find(
      (m) => m.provider === "deepseek" && m.canonical_id === requiredDsId,
    );
    if (rec?.status !== "active" || !rec.context_window || !rec.pricing_per_1m) {
      throw invariantError(
        "PINNED",
        `'${requiredDsId}' must be active with non-null context_window and pricing_per_1m.`,
      );
    }
  }
  const dsLegacyFlash = snapshot.models.find(
    (m) => m.provider === "deepseek" && m.canonical_id === "deepseek-v4-flash",
  );
  if (
    !dsLegacyFlash ||
    dsLegacyFlash.status === "active" ||
    dsLegacyFlash.replacement_id !== "deepseek-flash"
  ) {
    throw invariantError(
      "PINNED",
      `deepseek-v4-flash must be non-active with replacement_id='deepseek-flash'.`,
    );
  }

  // Invariant 8 (Per-provider active-alias isolation on non-active records)
  const activeOwnedByProvider = new Map();
  for (const model of snapshot.models) {
    if (model.status !== "active") continue;
    let owned = activeOwnedByProvider.get(model.provider);
    if (!owned) {
      owned = new Set();
      activeOwnedByProvider.set(model.provider, owned);
    }
    owned.add(model.canonical_id.toLowerCase());
    for (const alias of model.aliases) {
      owned.add(alias.toLowerCase());
    }
  }
  for (const model of snapshot.models) {
    if (model.status === "active" || model.aliases.length === 0) continue;
    const owned = activeOwnedByProvider.get(model.provider);
    if (!owned) continue;
    for (const alias of model.aliases) {
      if (owned.has(alias.toLowerCase())) {
        throw invariantError(
          "DRIFT",
          `non-active model '${model.provider}:${model.canonical_id}' (${model.status}) retains active-owned alias '${alias}'.`,
        );
      }
    }
  }
  for (const dsLegacyId of ["deepseek-v4-flash", "deepseek-v4-flash-vision-exp"]) {
    const rec = snapshot.models.find(
      (m) => m.provider === "deepseek" && m.canonical_id === dsLegacyId,
    );
    if (rec?.aliases.includes("deepseek/deepseek-v4.1-flash-1017")) {
      throw invariantError(
        "DRIFT",
        `DeepSeek legacy model '${dsLegacyId}' must not retain 'deepseek/deepseek-v4.1-flash-1017'.`,
      );
    }
  }
  const daybreakBlue = snapshot.models.find(
    (m) => m.provider === "openai" && m.canonical_id === "gpt-daybreak-blue-latest",
  );
  if (daybreakBlue?.aliases.includes("openai/gpt-5.6-sol")) {
    throw invariantError(
      "DRIFT",
      `OpenAI model 'gpt-daybreak-blue-latest' must not retain 'openai/gpt-5.6-sol'.`,
    );
  }

  // Invariant 9 (OpenAI live models.md active parity, GPT-6 stub guard, and Qwen primary depreciation parity)
  const gpt63Astra = snapshot.models.find(
    (m) => m.provider === "openai" && m.canonical_id === "gpt-6.3-astra",
  );
  if (
    gpt63Astra?.status !== "active" ||
    !gpt63Astra.official_url.includes("developers.openai.com/api/docs/models.md")
  ) {
    throw invariantError(
      "PINNED",
      `openai:gpt-6.3-astra must be active with official_url pointing to developers.openai.com/api/docs/models.md, got ${JSON.stringify(gpt63Astra ? { status: gpt63Astra.status, official_url: gpt63Astra.official_url } : null)}.`,
    );
  }
  for (const evt of snapshot.events) {
    const badBareGpt6 = evt.models_affected.find((id) => /^gpt-6(?:\.\d+)?$/i.test(id));
    if (badBareGpt6) {
      throw invariantError(
        "DRIFT",
        `event '${evt.id}' contains truncated bare GPT-6 stub '${badBareGpt6}' in models_affected.`,
      );
    }
  }
  const qwen36Flash = snapshot.models.find(
    (m) => m.provider === "qwen" && m.canonical_id === "qwen3.6-flash",
  );
  if (qwen36Flash?.status !== "active") {
    throw invariantError(
      "PINNED",
      `qwen3.6-flash must remain active (US-East-only retirement excluded), got '${qwen36Flash?.status ?? "missing"}'.`,
    );
  }
  for (const qwenDepId of ["qwen-max", "qwen3.5-plus"]) {
    const rec = snapshot.models.find((m) => m.provider === "qwen" && m.canonical_id === qwenDepId);
    if (rec?.status !== "deprecated" || !rec.official_url.includes("model-depreciation.md")) {
      throw invariantError(
        "PINNED",
        `qwen:${qwenDepId} must be deprecated with official_url pointing to model-depreciation.md, got ${JSON.stringify(rec ? { status: rec.status, official_url: rec.official_url } : null)}.`,
      );
    }
  }
  const qwen4Preview = snapshot.models.find(
    (m) => m.provider === "qwen" && m.canonical_id === "qwen4-max-preview",
  );
  if (qwen4Preview?.status !== "retired" || qwen4Preview.replacement_id !== "qwen4-max") {
    throw invariantError(
      "PINNED",
      `qwen4-max-preview must be retired with replacement_id='qwen4-max', got ${JSON.stringify(qwen4Preview ? { status: qwen4Preview.status, replacement_id: qwen4Preview.replacement_id } : null)}.`,
    );
  }

  // Invariant 10 (v0.4.3 Gemini HTML retirement, OpenAI Past deprecations, and DeepSeek-V4.1-Flash-1214 parity)
  const argonEvt = snapshot.events.find((e) => e.id === "evt_gemini_dep_gemini-4-argon_20261215");
  if (argonEvt?.severity !== "critical") {
    throw invariantError(
      "PINNED",
      "missing critical retirement event evt_gemini_dep_gemini-4-argon_20261215.",
    );
  }
  const gpt45Preview = snapshot.models.find(
    (m) => m.provider === "openai" && m.canonical_id === "gpt-4.5-preview",
  );
  if (
    gpt45Preview?.status !== "retired" ||
    gpt45Preview.replacement_id !== "gpt-4.1" ||
    gpt45Preview.shutdown_date !== "2025-07-14"
  ) {
    throw invariantError(
      "PINNED",
      `openai:gpt-4.5-preview must be retired (2025-07-14, replacement gpt-4.1) from OpenAI Past deprecations, got ${JSON.stringify(gpt45Preview ? { status: gpt45Preview.status, shutdown_date: gpt45Preview.shutdown_date, replacement_id: gpt45Preview.replacement_id } : null)}.`,
    );
  }
  const dsFlashRec = snapshot.models.find(
    (m) => m.provider === "deepseek" && m.canonical_id === "deepseek-flash",
  );
  if (!dsFlashRec?.aliases.includes("deepseek-v4.1-flash-1214")) {
    throw invariantError("PINNED", "deepseek-flash must include 'deepseek-v4.1-flash-1214' alias.");
  }
  if (
    !snapshot.events.some((e) => e.id === "evt_deepseek_20261214_deepseek-v4-1-flash-1214-update")
  ) {
    throw invariantError(
      "PINNED",
      "missing DeepSeek update event evt_deepseek_20261214_deepseek-v4-1-flash-1214-update.",
    );
  }
  for (const [query, expectedCanon, expectedStrategy] of [
    ["deepseek-v4.1-flash-1214", "deepseek-flash", "exact"],
    ["deepseek/deepseek-v4.1-flash-1214", "deepseek-flash", "normalized"],
    ["gpt-4.5-preview", "gpt-4.5-preview", "exact"],
  ]) {
    const res = auditModelId(snapshot, query, snapNow);
    if (res.canonical_id !== expectedCanon || res.match_strategy !== expectedStrategy) {
      throw invariantError(
        "PINNED",
        `auditModelId('${query}') expected (${expectedCanon}, ${expectedStrategy}), got (${res.canonical_id}, ${res.match_strategy}).`,
      );
    }
  }

  // Invariant 11 (v0.4.4 gemini-helium ranking, generationless resolution, orchestrator unwrapping, and changelog parity)
  const geminiHelium = snapshot.models.find(
    (m) => m.provider === "gemini" && m.canonical_id === "gemini-helium",
  );
  if (
    geminiHelium?.status !== "active" ||
    geminiHelium.context_window !== 1_048_576 ||
    /deprecat/i.test(geminiHelium.official_url)
  ) {
    throw invariantError(
      "PINNED",
      `gemini:gemini-helium must be active with 1048576 context_window and non-deprecation official_url, got ${JSON.stringify(geminiHelium ? { status: geminiHelium.status, context_window: geminiHelium.context_window, official_url: geminiHelium.official_url } : null)}.`,
    );
  }
  const geminiTopFour = listActiveModels(
    snapshot,
    { provider: "gemini", limit: 4 },
    snapNow,
  ).models.map((m) => m.canonical_id);
  const expectedGeminiTopFour = [
    "gemini-4-carbon",
    "gemini-4-neon",
    "gemini-helium",
    "gemini-4-hydrogen",
  ];
  if (JSON.stringify(geminiTopFour) !== JSON.stringify(expectedGeminiTopFour)) {
    throw invariantError(
      "PINNED",
      `expected top 4 Gemini models ${JSON.stringify(expectedGeminiTopFour)}, got ${JSON.stringify(geminiTopFour)}.`,
    );
  }
  const heliumReleaseEvt = snapshot.events.find(
    (e) =>
      e.provider === "gemini" &&
      e.category === "new_model" &&
      e.published_at === "2026-12-18" &&
      e.models_affected.includes("gemini-helium"),
  );
  if (!heliumReleaseEvt) {
    throw invariantError(
      "PINNED",
      "missing 2026-12-18 Gemini new_model event for gemini-helium (anchor stripping parity).",
    );
  }
  const falseCaveatEvt = snapshot.events.find(
    (e) =>
      e.category === "breaking_change" &&
      /\bcan include breaking changes\b/i.test(`${e.title} ${e.agent_summary} ${e.evidence_quote}`),
  );
  if (falseCaveatEvt) {
    throw invariantError(
      "DRIFT",
      `hypothetical SDK beta breaking-change caveat leaked as breaking_change event: '${falseCaveatEvt.id}'.`,
    );
  }
  for (const [query, expectedCanon, expectedStrategy] of [
    ["gemini-helium", "gemini-helium", "exact"],
    ["gemini/helium", "gemini-helium", "normalized"],
    ["gemini-4-helium", "gemini-helium", "normalized"],
    ["Gemini Carbon High", "gemini-4-carbon", "family_inferred"],
    ["Orchestrator Gemini Carbon High", "gemini-4-carbon", "family_inferred"],
    ["Orchestrator Gemini Neon Medium", "gemini-4-neon", "family_inferred"],
    ["Orchestrator Claude Opus 5.5 Medium", "claude-opus-5-5", "normalized"],
  ]) {
    const res = auditModelId(snapshot, query, snapNow);
    if (res.canonical_id !== expectedCanon || res.match_strategy !== expectedStrategy) {
      throw invariantError(
        "PINNED",
        `auditModelId('${query}') expected (${expectedCanon}, ${expectedStrategy}), got (${res.canonical_id}, ${res.match_strategy}).`,
      );
    }
  }
  const bareOrchRes = auditModelId(snapshot, "Orchestrator", snapNow);
  if (
    bareOrchRes.canonical_id !== null ||
    bareOrchRes.match_strategy !== "ambiguous" ||
    bareOrchRes.provider !== "gemini" ||
    JSON.stringify(bareOrchRes.candidates) !== JSON.stringify(["gemini-4-carbon", "gemini-4-neon"])
  ) {
    throw invariantError(
      "PINNED",
      `auditModelId('Orchestrator') expected ambiguous ['gemini-4-carbon','gemini-4-neon'], got ${JSON.stringify({ canonical_id: bareOrchRes.canonical_id, match_strategy: bareOrchRes.match_strategy, provider: bareOrchRes.provider, candidates: bareOrchRes.candidates })}.`,
    );
  }

  // Invariant 12 (v0.4.5 Claude 5.6 / OpenAI Dec 21 h4 changelog / vendor-prefix & local-runtime parity)
  for (const requiredClaudeId of ["claude-opus-5-6", "claude-sonnet-5-6"]) {
    const rec = snapshot.models.find(
      (m) => m.provider === "claude" && m.canonical_id === requiredClaudeId,
    );
    if (
      rec?.status !== "active" ||
      rec.context_window !== 1_000_000 ||
      /deprecat/i.test(rec.official_url)
    ) {
      throw invariantError(
        "PINNED",
        `claude:${requiredClaudeId} must be active with 1000000 context_window and non-deprecation official_url, got ${JSON.stringify(rec ? { status: rec.status, context_window: rec.context_window, official_url: rec.official_url } : null)}.`,
      );
    }
  }
  const claudeTopThree = listActiveModels(
    snapshot,
    { provider: "claude", limit: 3 },
    snapNow,
  ).models.map((m) => m.canonical_id);
  const expectedClaudeTopThree = ["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5"];
  if (JSON.stringify(claudeTopThree) !== JSON.stringify(expectedClaudeTopThree)) {
    throw invariantError(
      "PINNED",
      `expected top 3 Claude models ${JSON.stringify(expectedClaudeTopThree)}, got ${JSON.stringify(claudeTopThree)}.`,
    );
  }
  for (const requiredOpenAiId of ["gpt-6.3-astra-law", "gpt-6.2-cyber"]) {
    const rec = snapshot.models.find(
      (m) => m.provider === "openai" && m.canonical_id === requiredOpenAiId,
    );
    if (rec?.status !== "active") {
      throw invariantError(
        "PINNED",
        `openai:${requiredOpenAiId} must be active, got '${rec?.status ?? "missing"}'.`,
      );
    }
  }
  const openAiH4CyberEvt = snapshot.events.find(
    (e) =>
      e.provider === "openai" &&
      e.published_at === "2026-12-21" &&
      e.models_affected.includes("gpt-6.2-cyber"),
  );
  if (!openAiH4CyberEvt || /^#{1,6}\s+/.test(openAiH4CyberEvt.title)) {
    throw invariantError(
      "PINNED",
      "missing clean 2026-12-21 OpenAI h4 changelog event for gpt-6.2-cyber.",
    );
  }
  for (const [query, expectedCanon, expectedStrategy] of [
    ["openai/6.3-astra", "gpt-6.3-astra", "normalized"],
    ["anthropic/opus-5.6-high", "claude-opus-5-6", "normalized"],
    ["anthropic/opus-5.5-high", "claude-opus-5-5", "normalized"],
    ["google/4-carbon", "gemini-4-carbon", "normalized"],
    ["google/4-helium", "gemini-helium", "normalized"],
    ["xai/4.7", "grok-4.7", "normalized"],
    ["zai/5.4", "glm-5.4", "normalized"],
    ["moonshot/k3.1-pro", "kimi-k3.1-pro", "normalized"],
    ["alibaba/4-max", "qwen4-max", "normalized"],
    ["dashscope/4-max", "qwen4-max", "normalized"],
  ]) {
    const res = auditModelId(snapshot, query, snapNow);
    if (res.canonical_id !== expectedCanon || res.match_strategy !== expectedStrategy) {
      throw invariantError(
        "PINNED",
        `auditModelId('${query}') expected (${expectedCanon}, ${expectedStrategy}), got (${res.canonical_id}, ${res.match_strategy}).`,
      );
    }
  }
  for (const localQuery of [
    "ollama/qwen2.5-coder:1.5b",
    "ollama/deepseek-r1",
    "lmstudio/gemma-4-31b-it",
    "qwen2.5-coder:1.5b",
    "nomic-embed-text:latest",
  ]) {
    const localRes = auditModelId(snapshot, localQuery, snapNow);
    if (
      localRes.canonical_id !== null ||
      localRes.match_strategy !== "none" ||
      localRes.provider !== null ||
      localRes.candidates.length !== 0
    ) {
      throw invariantError(
        "PINNED",
        `auditModelId('${localQuery}') expected local-runtime none exclusion with empty candidates, got ${JSON.stringify({ canonical_id: localRes.canonical_id, match_strategy: localRes.match_strategy, provider: localRes.provider, candidates: localRes.candidates })}.`,
      );
    }
  }

  // Invariant 13 (v0.4.6 cloud-routed IDs, <synthetic> guard, Kimi EOL retirements, and Dec 31 seed parity)
  const kimiTopOne = listActiveModels(snapshot, { provider: "kimi", limit: 1 }, snapNow).models[0]
    ?.canonical_id;
  if (kimiTopOne !== "kimi-k3.2-flash") {
    throw invariantError(
      "PINNED",
      `expected top 'kimi' model 'kimi-k3.2-flash', got '${kimiTopOne ?? "missing"}'.`,
    );
  }
  for (const activeDec31Id of [
    ["kimi", "kimi-k3.2-flash"],
    ["qwen", "qwen-image-3.5"],
    ["qwen", "qwen-audio-4-asr"],
    ["qwen", "qwen-audio-4-asr-streaming"],
    ["qwen", "qwen-audio-4-tts"],
    ["qwen", "qwen-audio-4-live"],
  ]) {
    const [prov, id] = activeDec31Id;
    const rec = snapshot.models.find((m) => m.provider === prov && m.canonical_id === id);
    if (rec?.status !== "active") {
      throw invariantError(
        "PINNED",
        `${prov}:${id} must be active in Dec 31 seed, got '${rec?.status ?? "missing"}'.`,
      );
    }
  }
  for (const kimiEolId of ["kimi-k2.6", "kimi-k2.7-code", "kimi-k2.7-code-highspeed"]) {
    const rec = snapshot.models.find((m) => m.provider === "kimi" && m.canonical_id === kimiEolId);
    if (
      rec?.status !== "retired" ||
      rec.shutdown_date !== "2026-12-31" ||
      rec.replacement_id !== "kimi-k3.1-pro"
    ) {
      throw invariantError(
        "PINNED",
        `kimi:${kimiEolId} must be retired on 2026-12-31 with replacement_id='kimi-k3.1-pro', got ${JSON.stringify(rec ? { status: rec.status, shutdown_date: rec.shutdown_date, replacement_id: rec.replacement_id } : null)}.`,
      );
    }
    const evt = snapshot.events.find((e) => e.id === `evt_kimi_dep_${kimiEolId}_20261231`);
    if (evt?.severity !== "critical") {
      throw invariantError(
        "PINNED",
        `missing critical retirement event evt_kimi_dep_${kimiEolId}_20261231.`,
      );
    }
  }
  for (const [query, expectedCanon, expectedStrategy] of [
    ["us.anthropic.claude-opus-5-6-v1:0", "claude-opus-5-6", "normalized"],
    ["global.anthropic.claude-sonnet-5-6-v1:0", "claude-sonnet-5-6", "normalized"],
    ["anthropic.claude-3-7-sonnet-20250219-v1:0", "claude-3-7-sonnet-20250219", "normalized"],
    [
      "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-5-6-v1:0",
      "claude-opus-5-6",
      "normalized",
    ],
    ["claude-opus-5-6@20261221", "claude-opus-5-6", "normalized"],
    ["claude-sonnet-4-5@20250929", "claude-sonnet-4-5-20250929", "normalized"],
    [
      "projects/p/locations/us-east5/publishers/anthropic/models/claude-opus-5-6@20261221",
      "claude-opus-5-6",
      "normalized",
    ],
    ["openai/sol", "gpt-6.2-sol", "family_inferred"],
    ["openai/terra", "gpt-6.1-terra", "family_inferred"],
    ["claude/opus-5.6", "claude-opus-5-6", "normalized"],
    ["gemini/helium", "gemini-helium", "normalized"],
    ["qwen/qwen4-max", "qwen4-max", "normalized"],
  ]) {
    const res = auditModelId(snapshot, query, snapNow);
    if (res.canonical_id !== expectedCanon || res.match_strategy !== expectedStrategy) {
      throw invariantError(
        "PINNED",
        `auditModelId('${query}') expected (${expectedCanon}, ${expectedStrategy}), got (${res.canonical_id}, ${res.match_strategy}).`,
      );
    }
  }
  const syntheticRes = auditModelId(snapshot, "<synthetic>", snapNow);
  if (
    syntheticRes.canonical_id !== null ||
    syntheticRes.match_strategy !== "none" ||
    syntheticRes.provider !== null ||
    syntheticRes.candidates.length !== 0
  ) {
    throw invariantError(
      "PINNED",
      `auditModelId('<synthetic>') expected none exclusion with empty candidates, got ${JSON.stringify({ canonical_id: syntheticRes.canonical_id, match_strategy: syntheticRes.match_strategy, provider: syntheticRes.provider, candidates: syntheticRes.candidates })}.`,
    );
  }

  return {
    totalModels: snapshot.models.length,
    activeCount,
    deprecatedCount,
    retiredCount,
    totalEvents: snapshot.events.length,
  };
}

async function buildValidatedSnapshot({
  CatalogSnapshotSchema,
  PROVIDER_IDS,
  auditModelId,
  ingestFullCatalog,
  listActiveModels,
  retries = 0,
}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const { snapshot } = await ingestFullCatalog();
      const bundledModels = snapshot.models.map((m) => ({
        ...m,
        source_origin: "bundled_seed",
      }));

      const validated = CatalogSnapshotSchema.parse({
        ...snapshot,
        stale: false,
        models: bundledModels,
      });

      const counts = assertSnapshotIntegrity(
        validated,
        PROVIDER_IDS,
        listActiveModels,
        auditModelId,
      );
      return { validated, counts };
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  throw lastError;
}

function appendGithubSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${markdown}\n`, "utf8");
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes("--check");
  const verifyLive = args.includes("--verify-live");

  if (checkOnly && verifyLive) {
    throw new Error("--check and --verify-live cannot be used together.");
  }

  const { CatalogSnapshotSchema, PROVIDER_IDS, auditModelId, ingestFullCatalog, listActiveModels } =
    await import("../dist/index.js");

  if (checkOnly) {
    const raw = readFileSync(SEED_PATH, "utf8");
    const snapshot = CatalogSnapshotSchema.parse(JSON.parse(raw));
    const counts = assertSnapshotIntegrity(snapshot, PROVIDER_IDS, listActiveModels, auditModelId);

    process.stdout.write(
      `[OK] Seed verified: ${counts.totalModels} models (${counts.deprecatedCount} deprecated, ${counts.retiredCount} retired), ${counts.totalEvents} events.\n`,
    );
    return;
  }

  if (verifyLive) {
    try {
      const { counts } = await buildValidatedSnapshot({
        CatalogSnapshotSchema,
        PROVIDER_IDS,
        auditModelId,
        ingestFullCatalog,
        listActiveModels,
        retries: 1,
      });
      const line = `[PASS] Live seed verified: ${counts.totalModels} models (${counts.activeCount} active, ${counts.deprecatedCount} deprecated, ${counts.retiredCount} retired), ${counts.totalEvents} events.`;
      process.stdout.write(`${line}\n`);
      appendGithubSummary(
        [
          "## ModelCanon Live Seed Verification",
          "",
          "| Status | Total Models | Active | Deprecated | Retired | Events |",
          "| :--- | ---: | ---: | ---: | ---: | ---: |",
          `| PASS | ${counts.totalModels} | ${counts.activeCount} | ${counts.deprecatedCount} | ${counts.retiredCount} | ${counts.totalEvents} |`,
        ].join("\n"),
      );
      return;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      appendGithubSummary(
        `## ModelCanon Live Seed Verification\n\n- **Status:** FAIL\n- **Reason:** \`${msg}\``,
      );
      throw error;
    }
  }

  const { validated, counts } = await buildValidatedSnapshot({
    CatalogSnapshotSchema,
    PROVIDER_IDS,
    auditModelId,
    ingestFullCatalog,
    listActiveModels,
  });

  mkdirSync(dirname(SEED_PATH), { recursive: true });
  writeFileSync(SEED_PATH, JSON.stringify(validated), "utf8");
  process.stdout.write(
    `[OK] Generated data/seed.json (${counts.totalModels} models, ${counts.deprecatedCount} deprecated, ${counts.retiredCount} retired, ${counts.totalEvents} events).\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
