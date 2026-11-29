#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEED_PATH = resolve(ROOT_DIR, "data", "seed.json");

function assertSnapshotIntegrity(snapshot, requiredProviders, listActiveModels, auditModelId) {
  const todayIso = snapshot.generated_at.slice(0, 10);
  const qwenModelsUrl = "https://www.alibabacloud.com/help/en/model-studio/models.md";

  for (const provider of requiredProviders) {
    const count = snapshot.models.filter((m) => m.provider === provider).length;
    if (count < 3) {
      throw new Error(`Seed integrity failed: provider '${provider}' has only ${count} model(s).`);
    }
  }

  const seenCanonicalProviders = new Map();
  for (const model of snapshot.models) {
    const id = model.canonical_id;
    const lowerId = id.toLowerCase();
    const prevProvider = seenCanonicalProviders.get(lowerId);
    if (prevProvider && prevProvider !== model.provider) {
      throw new Error(
        `Seed integrity failed: canonical_id '${id}' appears under both '${prevProvider}' and '${model.provider}'.`,
      );
    }
    seenCanonicalProviders.set(lowerId, model.provider);

    if (model.provider === "xai" && !/^grok-/i.test(id)) {
      throw new Error(`Seed integrity failed: non-Grok ID '${id}' leaked under provider 'xai'.`);
    }
    if (model.provider === "zai" && !/^glm-/i.test(id)) {
      throw new Error(`Seed integrity failed: non-GLM ID '${id}' leaked under provider 'zai'.`);
    }
    if (model.provider === "qwen" && !/^(?:qwen|qwq)/i.test(id)) {
      throw new Error(`Seed integrity failed: non-Qwen ID '${id}' leaked under provider 'qwen'.`);
    }

    if (
      /\.(?:md|mdx|txt|html?|json|xml|ya?ml)$/i.test(id) ||
      id.includes(":") ||
      !/[-0-9]/.test(id)
    ) {
      throw new Error(`Seed integrity failed: invalid canonical_id '${id}'.`);
    }
    if (
      model.status === "active" &&
      model.shutdown_date !== null &&
      model.shutdown_date <= todayIso
    ) {
      throw new Error(
        `Seed integrity failed: '${id}' has status='active' with past shutdown_date '${model.shutdown_date}'.`,
      );
    }
  }

  const catalogKeys = new Set(
    snapshot.models.map((m) => `${m.provider}:${m.canonical_id.toLowerCase()}`),
  );

  for (const evt of snapshot.events) {
    if (evt.published_at > todayIso) {
      throw new Error(
        `Seed integrity failed: event '${evt.id}' has future published_at '${evt.published_at}' (> ${todayIso}).`,
      );
    }
    if (evt.id.startsWith("evt_litellm_")) {
      if (
        /\b(GMI Cloud|Replicate|NVIDIA NIM|ChatGPT Subscription|Vertex AI|Azure|Bedrock)\b/i.test(
          evt.title,
        )
      ) {
        throw new Error(
          `Seed integrity failed: third-party reseller event leaked into seed: '${evt.title}'.`,
        );
      }
      if (evt.models_affected.length === 0) {
        throw new Error(
          `Seed integrity failed: LiteLLM event '${evt.id}' has empty models_affected.`,
        );
      }
      for (const affected of evt.models_affected) {
        if (!catalogKeys.has(`${evt.provider}:${affected.toLowerCase()}`)) {
          throw new Error(
            `Seed integrity failed: LiteLLM event '${evt.id}' references non-catalog ID '${affected}'.`,
          );
        }
      }
    }
  }

  const opus55 = snapshot.models.find((m) => m.canonical_id === "claude-opus-5-5");
  if (opus55?.context_window !== 1_000_000) {
    throw new Error(
      `Seed integrity failed: expected claude-opus-5-5 context_window=1000000, got ${opus55?.context_window ?? "missing"}.`,
    );
  }

  const kimiK31 = snapshot.models.find((m) => m.canonical_id === "kimi-k3.1-pro");
  if (kimiK31?.status !== "active") {
    throw new Error(
      `Seed integrity failed: expected kimi-k3.1-pro status='active', got '${kimiK31?.status ?? "missing"}'.`,
    );
  }

  const deepseekChat = snapshot.models.find((m) => m.canonical_id === "deepseek-chat");
  if (deepseekChat && deepseekChat.status === "active" && deepseekChat.shutdown_date !== null) {
    throw new Error("Seed integrity failed: deepseek-chat cannot be active with a shutdown_date.");
  }

  const deprecatedCount = snapshot.models.filter((m) => m.status === "deprecated").length;
  if (deprecatedCount === 0) {
    throw new Error("Seed integrity failed: expected at least 1 deprecated model entry.");
  }

  const snapNow = new Date(snapshot.generated_at);
  for (const [provider, expectedTop] of [
    ["xai", "grok-4.7"],
    ["zai", "glm-5.3"],
    ["qwen", "qwen4-max"],
  ]) {
    const topId = listActiveModels(snapshot, { provider, limit: 1 }, snapNow).models[0]
      ?.canonical_id;
    if (topId !== expectedTop) {
      throw new Error(
        `Seed integrity failed: expected top '${provider}' model '${expectedTop}', got '${topId ?? "missing"}'.`,
      );
    }
  }

  // Invariant 1 (Qwen): official models.md coverage + bounded new_model events
  const qwenPrimaryModels = snapshot.models.filter(
    (m) => m.provider === "qwen" && m.official_url === qwenModelsUrl,
  );
  if (qwenPrimaryModels.length < 15) {
    throw new Error(
      `Seed integrity failed: expected >= 15 Qwen models with models.md URL, got ${qwenPrimaryModels.length}.`,
    );
  }
  const qwenPrimaryIds = new Set(qwenPrimaryModels.map((m) => m.canonical_id));
  for (const requiredQwenId of ["qwen4-max", "qwen3.8-flash", "qwen3.7-plus"]) {
    if (!qwenPrimaryIds.has(requiredQwenId)) {
      throw new Error(
        `Seed integrity failed: missing required Qwen models.md entry '${requiredQwenId}'.`,
      );
    }
  }
  const qwenNewEvents = snapshot.events.filter(
    (evt) => evt.id.startsWith("evt_qwen_") && evt.category === "new_model",
  );
  if (qwenNewEvents.length < 1 || qwenNewEvents.length > 15) {
    throw new Error(
      `Seed integrity failed: expected 1..15 evt_qwen_* new_model events, got ${qwenNewEvents.length}.`,
    );
  }

  // Invariants 2, 3, and 4 (Deprecation chronology, classification hygiene, LiteLLM RSS guards)
  for (const evt of snapshot.events) {
    if (evt.id.includes("_dep_")) {
      if (evt.published_at === todayIso && evt.effective_date && evt.effective_date > todayIso) {
        throw new Error(
          `Seed integrity failed: deprecation event '${evt.id}' stamped todayIso (${todayIso}) for future effective_date '${evt.effective_date}'.`,
        );
      }
      if (evt.effective_date && evt.published_at > evt.effective_date) {
        throw new Error(
          `Seed integrity failed: deprecation event '${evt.id}' has published_at '${evt.published_at}' > effective_date '${evt.effective_date}'.`,
        );
      }
    }

    if (
      evt.category === "new_model" &&
      evt.models_affected.length === 0 &&
      !evt.id.startsWith("evt_litellm_")
    ) {
      throw new Error(
        `Seed integrity failed: non-LiteLLM new_model event '${evt.id}' has empty models_affected.`,
      );
    }

    if (
      (evt.category === "new_model" || evt.category === "pricing") &&
      /\b(?:deprecat|retir|sunset|discontinu)\w*|\bshut\s?down\b/i.test(evt.title)
    ) {
      throw new Error(
        `Seed integrity failed: event '${evt.id}' (${evt.category}) contains deprecation verb in title: '${evt.title}'.`,
      );
    }

    if (evt.category === "pricing" && /\bgenerally available\b|\(ga\)/i.test(evt.title)) {
      throw new Error(
        `Seed integrity failed: pricing event '${evt.id}' has GA launch title: '${evt.title}'.`,
      );
    }

    if (evt.id.startsWith("evt_litellm_")) {
      if (/\b(?:deprecation\s+date\s+removed|removed\s+deprecation\s+date)\b/i.test(evt.title)) {
        throw new Error(
          `Seed integrity failed: LiteLLM removal notice leaked into seed: '${evt.title}'.`,
        );
      }
      if (evt.effective_date) {
        const pubMs = Date.parse(`${evt.published_at}T00:00:00Z`);
        const effMs = Date.parse(`${evt.effective_date}T00:00:00Z`);
        if (Number.isFinite(pubMs) && Number.isFinite(effMs) && pubMs - effMs > 30 * 86_400_000) {
          throw new Error(
            `Seed integrity failed: LiteLLM backfill event '${evt.id}' is > 30d retrospective.`,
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
      throw new Error(
        `Seed integrity failed: active model '${model.provider}:${model.canonical_id}' still points to deprecation URL '${model.official_url}'.`,
      );
    }
  }

  // Invariant 6 (Deterministic normalization & match_strategy hierarchy)
  const normChecks = [
    ["qwen-4-max", "qwen4-max", "normalized"],
    ["xai/grok-4.7", "grok-4.7", "normalized"],
    ["grok-4.7", "grok-4.7", "exact"],
  ];
  for (const [query, expectedCanon, expectedStrategy] of normChecks) {
    const res = auditModelId(snapshot, query, snapNow);
    if (res.canonical_id !== expectedCanon || res.match_strategy !== expectedStrategy) {
      throw new Error(
        `Seed integrity failed: auditModelId('${query}') expected (${expectedCanon}, ${expectedStrategy}), got (${res.canonical_id}, ${res.match_strategy}).`,
      );
    }
  }

  // Invariant 7 (DeepSeek official pricing.md specs & legacy redirect record)
  const badActiveDeepSeek = snapshot.models.find(
    (m) =>
      m.provider === "deepseek" && m.status === "active" && m.official_url.includes("/updates"),
  );
  if (badActiveDeepSeek) {
    throw new Error(
      `Seed integrity failed: active DeepSeek model '${badActiveDeepSeek.canonical_id}' still uses /updates URL.`,
    );
  }
  const dsTopTwo = listActiveModels(
    snapshot,
    { provider: "deepseek", limit: 2 },
    snapNow,
  ).models.map((m) => m.canonical_id);
  if (dsTopTwo[0] !== "deepseek-v4-pro" || dsTopTwo[1] !== "deepseek-flash") {
    throw new Error(
      `Seed integrity failed: expected top 2 DeepSeek models [deepseek-v4-pro, deepseek-flash], got ${JSON.stringify(dsTopTwo)}.`,
    );
  }
  for (const requiredDsId of ["deepseek-v4-pro", "deepseek-flash"]) {
    const rec = snapshot.models.find(
      (m) => m.provider === "deepseek" && m.canonical_id === requiredDsId,
    );
    if (rec?.status !== "active" || !rec.context_window || !rec.pricing_per_1m) {
      throw new Error(
        `Seed integrity failed: '${requiredDsId}' must be active with non-null context_window and pricing_per_1m.`,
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
    throw new Error(
      `Seed integrity failed: deepseek-v4-flash must be non-active with replacement_id='deepseek-flash'.`,
    );
  }

  return deprecatedCount;
}

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes("--check");
  const { CatalogSnapshotSchema, PROVIDER_IDS, auditModelId, ingestFullCatalog, listActiveModels } =
    await import("../dist/index.js");

  if (checkOnly) {
    const raw = readFileSync(SEED_PATH, "utf8");
    const snapshot = CatalogSnapshotSchema.parse(JSON.parse(raw));
    const deprecatedCount = assertSnapshotIntegrity(
      snapshot,
      PROVIDER_IDS,
      listActiveModels,
      auditModelId,
    );

    process.stdout.write(
      `[OK] Seed verified: ${snapshot.models.length} models (${deprecatedCount} deprecated), ${snapshot.events.length} events.\n`,
    );
    return;
  }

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

  assertSnapshotIntegrity(validated, PROVIDER_IDS, listActiveModels, auditModelId);

  mkdirSync(dirname(SEED_PATH), { recursive: true });
  writeFileSync(SEED_PATH, JSON.stringify(validated), "utf8");
  process.stdout.write(
    `[OK] Generated data/seed.json (${validated.models.length} models, ${validated.events.length} events).\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
