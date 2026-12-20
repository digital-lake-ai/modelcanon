import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveModelMatch, resolveModelMatchWithStrategy } from "../src/domain/normalize.js";
import type { CatalogSnapshot, ModelRecord, ProviderId } from "../src/schema/models.js";

function makeModel(
  canonicalId: string,
  provider: ProviderId,
  overrides: Partial<ModelRecord> = {},
): ModelRecord {
  return {
    canonical_id: canonicalId,
    aliases: [],
    provider,
    status: "active",
    deprecation_date: null,
    shutdown_date: null,
    replacement_id: null,
    context_window: 1000000,
    max_output_tokens: 65536,
    supports_temperature: true,
    supports_reasoning: true,
    supports_tool_call: true,
    pricing_per_1m: null,
    api_constraints: [],
    official_url: "https://example.com/models",
    source_origin: "live_verified",
    last_verified_at: "2026-11-27T08:00:00Z",
    ...overrides,
  };
}

describe("Agnostic model ID normalization, short-alias inference, and uniqueness", () => {
  const NOW = new Date("2026-11-27T08:00:00Z");
  const CATALOG: ModelRecord[] = [
    makeModel("gemini-4-argon", "gemini"),
    makeModel("gemini-4-neon", "gemini"),
    makeModel("gemini-3.8-flash", "gemini"),
    makeModel("gemini-3-flash-preview", "gemini"),
    makeModel("claude-opus-5-5", "claude"),
    makeModel("claude-opus-4-8", "claude"),
    makeModel("claude-sonnet-4-5-20250929", "claude", {
      aliases: ["claude-sonnet-4-5"],
      status: "deprecated",
    }),
    makeModel("gpt-6.2-astra", "openai"),
    makeModel("gpt-6-astra", "openai"),
    makeModel("gpt-5.4-mini", "openai"),
    makeModel("deepseek-flash", "deepseek"),
    makeModel("grok-4.7", "xai"),
    makeModel("glm-5.3", "zai"),
    makeModel("qwen4-max", "qwen"),
    makeModel("qwen-max", "qwen"),
  ];

  it("classifies exact, normalized, family_inferred, and none matches deterministically", () => {
    expect(resolveModelMatchWithStrategy("claude-opus-5-5", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "claude-opus-5-5" },
      strategy: "exact",
    });

    expect(
      resolveModelMatchWithStrategy("google/gemini-3.8-flash-high (antigravity)", CATALOG, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-3.8-flash" },
      strategy: "normalized",
    });

    expect(resolveModelMatchWithStrategy("gemini/argon", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-argon" },
      strategy: "family_inferred",
    });

    expect(resolveModelMatchWithStrategy("claude/opus (antigravity)", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "claude-opus-5-5" },
      strategy: "family_inferred",
    });

    expect(resolveModelMatchWithStrategy("openai/astra", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "gpt-6.2-astra" },
      strategy: "family_inferred",
    });

    expect(resolveModelMatchWithStrategy("deepseek/flash", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "deepseek-flash" },
      strategy: "normalized",
    });
  });

  it("rejects generic modifier tokens and ambiguous multi-lineage tokens with ranked candidates", () => {
    expect(resolveModelMatchWithStrategy("gemini/pro", CATALOG, NOW)).toEqual({
      model: null,
      strategy: "none",
      candidates: [],
      ambiguousProvider: null,
    });

    expect(resolveModelMatchWithStrategy("gemini/flash", CATALOG, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["gemini-3.8-flash", "gemini-3-flash-preview"],
      ambiguousProvider: "gemini",
    });

    expect(resolveModelMatchWithStrategy("openai/mini", CATALOG, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["gpt-5.4-mini"],
      ambiguousProvider: "openai",
    });

    expect(resolveModelMatchWithStrategy("gemini/preview", CATALOG, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["gemini-3-flash-preview"],
      ambiguousProvider: "gemini",
    });

    const multiLineageCatalog = [
      makeModel("gemini-4-solar", "gemini"),
      makeModel("gemma-4-solar", "gemini"),
    ];
    expect(resolveModelMatchWithStrategy("gemini/solar", multiLineageCatalog, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["gemini-4-solar", "gemma-4-solar"],
      ambiguousProvider: "gemini",
    });
  });

  it("refuses unprefixed matches across distinct providers when duplicate canonical IDs exist", () => {
    const duplicateCatalog = [
      makeModel("shared-model-1", "openai"),
      makeModel("shared-model-1", "kimi"),
    ];
    expect(resolveModelMatchWithStrategy("shared-model-1", duplicateCatalog, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["shared-model-1"],
      ambiguousProvider: null,
    });
    expect(
      resolveModelMatchWithStrategy("openai/shared-model-1", duplicateCatalog, NOW),
    ).toMatchObject({
      model: { provider: "openai", canonical_id: "shared-model-1" },
      strategy: "normalized",
      candidates: [],
      ambiguousProvider: null,
    });
  });

  it("normalizes xai, zai, and qwen vendor prefixes, family segments, and qwen hyphen-digits", () => {
    expect(resolveModelMatchWithStrategy("claude-sonnet-4-5", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "claude-sonnet-4-5-20250929", provider: "claude" },
      strategy: "exact",
    });
    const prefixedAndSharedCatalog: ModelRecord[] = [
      makeModel("grok-4.7", "xai", { aliases: ["xai/grok-4.7"] }),
      makeModel("deepseek-v4-flash", "deepseek", {
        status: "deprecated",
        aliases: ["deepseek/deepseek-v4.1-flash-1017"],
      }),
      makeModel("deepseek-flash", "deepseek", {
        status: "active",
        aliases: ["deepseek/deepseek-v4.1-flash-1017"],
      }),
    ];
    expect(
      resolveModelMatchWithStrategy("xai/grok-4.7", prefixedAndSharedCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "grok-4.7", provider: "xai" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy(
        "deepseek/deepseek-v4.1-flash-1017",
        prefixedAndSharedCatalog,
        NOW,
      ),
    ).toMatchObject({
      model: { canonical_id: "deepseek-flash", provider: "deepseek", status: "active" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("grok-4.7", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "grok-4.7", provider: "xai" },
      strategy: "exact",
    });
    expect(resolveModelMatchWithStrategy("xai/grok-4.7", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "grok-4.7", provider: "xai" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("x-ai/grok-4.7-high (antigravity)", CATALOG, NOW),
    ).toMatchObject({
      model: { canonical_id: "grok-4.7", provider: "xai" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("grok/4.7", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "grok-4.7", provider: "xai" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("zai/glm-5.3", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "glm-5.3", provider: "zai" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("glm/5.3", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "glm-5.3", provider: "zai" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("dashscope/qwen4-max", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "qwen4-max", provider: "qwen" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("qwen-4-max", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "qwen4-max", provider: "qwen" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("qwen/qwen-4-max", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "qwen4-max", provider: "qwen" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("qwen/4-max", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "qwen4-max", provider: "qwen" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("qwen-max", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "qwen-max", provider: "qwen" },
      strategy: "exact",
    });
    expect(resolveModelMatchWithStrategy("qwen/max", CATALOG, NOW)).toMatchObject({
      model: { canonical_id: "qwen-max", provider: "qwen" },
      strategy: "normalized",
    });
  });

  it("supports G1/G2 display normalization, Qwen -max guard, and >256-char guard", () => {
    const displayCatalog: ModelRecord[] = [
      ...CATALOG,
      makeModel("deepseek-v4-pro", "deepseek"),
      makeModel("moonshot-v1-8k", "kimi"),
      makeModel("qwen3.9", "qwen"),
      makeModel("qwen3.9-plus", "qwen"),
    ];

    expect(resolveModelMatchWithStrategy("gpt-3.5-turbo-0613", displayCatalog, NOW)).toEqual({
      model: null,
      strategy: "none",
      candidates: [],
      ambiguousProvider: null,
    });

    expect(resolveModelMatchWithStrategy("Alibaba Qwen 4-Max", displayCatalog, NOW)).toMatchObject({
      model: { canonical_id: "qwen4-max", provider: "qwen" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("Qwen4-Max High", displayCatalog, NOW)).toMatchObject({
      model: { canonical_id: "qwen4-max", provider: "qwen" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("DeepSeek V4 Pro", displayCatalog, NOW)).toMatchObject({
      model: { canonical_id: "deepseek-v4-pro", provider: "deepseek" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("Moonshot v1 8k", displayCatalog, NOW)).toMatchObject({
      model: { canonical_id: "moonshot-v1-8k", provider: "kimi" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("Alibaba DeepSeek V4 Pro", displayCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "deepseek-v4-pro", provider: "deepseek" },
      strategy: "normalized",
    });

    // Qwen -max guard: must not strip -max from qwen3.9-max to match qwen3.9 or qwen3.9-plus
    expect(resolveModelMatchWithStrategy("qwen3.9-max", displayCatalog, NOW)).toEqual({
      model: null,
      strategy: "none",
      candidates: [],
      ambiguousProvider: null,
    });

    // >256-char guard skips display space collapse
    const overlongDisplay = `DeepSeek V4 Pro ${" ".repeat(250)}`;
    expect(overlongDisplay.length).toBeGreaterThan(256);
    expect(resolveModelMatchWithStrategy(overlongDisplay, displayCatalog, NOW)).toEqual({
      model: null,
      strategy: "none",
      candidates: [],
      ambiguousProvider: null,
    });
  });

  it("supports G3 orchestrator aliases including non-active single-lineage fallback", () => {
    const orchCatalog: ModelRecord[] = [
      makeModel("gemini-4-neon", "gemini"),
      makeModel("gemini-4-carbon", "gemini"),
      makeModel("gemini-4-argon", "gemini", { status: "deprecated" }),
    ];

    expect(resolveModelMatchWithStrategy("Orchestrator (Neon)", orchCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-neon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(resolveModelMatchWithStrategy("Orchestrator (Carbon)", orchCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-carbon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(
      resolveModelMatchWithStrategy("gemini-pro-orchestrator-neon", orchCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-4-neon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(resolveModelMatchWithStrategy("Orchestrator (Argon)", orchCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-argon", provider: "gemini", status: "deprecated" },
      strategy: "family_inferred",
    });
    expect(resolveModelMatchWithStrategy("gemini/argon", orchCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-argon", provider: "gemini", status: "deprecated" },
      strategy: "family_inferred",
    });

    const multiLineageNonActive = [
      makeModel("gemini-4-solar", "gemini", { status: "deprecated" }),
      makeModel("gemma-4-solar", "gemini", { status: "retired" }),
    ];
    expect(
      resolveModelMatchWithStrategy("Orchestrator (Solar)", multiLineageNonActive, NOW),
    ).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["gemini-4-solar", "gemma-4-solar"],
      ambiguousProvider: "gemini",
    });
  });

  it("emits G5 ambiguous suggestions for vendor/prefix/orchestrator queries and none for bare harnesses or typos", () => {
    const g5Catalog: ModelRecord[] = [
      ...CATALOG,
      makeModel("gemini-4-carbon", "gemini"),
      makeModel("gemini-helium", "gemini"),
      makeModel("gemini-4-hydrogen", "gemini"),
      makeModel("gemini-3.8-flash-tts", "gemini"),
    ];

    const googleGemini = resolveModelMatchWithStrategy(
      "google/gemini (antigravity)",
      g5Catalog,
      NOW,
    );
    expect(googleGemini.strategy).toBe("ambiguous");
    expect(googleGemini.ambiguousProvider).toBe("gemini");
    expect(googleGemini.candidates.length).toBeGreaterThan(0);
    expect(googleGemini.candidates.length).toBeLessThanOrEqual(5);

    expect(resolveModelMatchWithStrategy("Claude", g5Catalog, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["claude-opus-5-5", "claude-opus-4-8"],
      ambiguousProvider: "claude",
    });

    expect(resolveModelMatchWithStrategy("Gemini 3.8 (antigravity)", g5Catalog, NOW)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["gemini-3.8-flash", "gemini-3.8-flash-tts"],
      ambiguousProvider: "gemini",
    });

    for (const bareOrch of [
      "antigravity orchestrator",
      "Orchestrator",
      "Orchestrator (antigravity)",
    ]) {
      const res = resolveModelMatchWithStrategy(bareOrch, g5Catalog, NOW);
      expect(res.strategy).toBe("ambiguous");
      expect(res.ambiguousProvider).toBe("gemini");
      expect(res.candidates).toEqual(["gemini-4-argon", "gemini-4-carbon", "gemini-4-neon"]);
    }

    for (const bareHarness of ["Cursor", "Antigravity", "Claude Code", "nonexistent-typo-xyz"]) {
      expect(resolveModelMatchWithStrategy(bareHarness, g5Catalog, NOW)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });
    }
  });

  it("preserves resolveModelMatch signature and resolves all bundled data/seed.json IDs and aliases", () => {
    expect(resolveModelMatch("claude-opus-5-5", CATALOG, NOW)?.canonical_id).toBe(
      "claude-opus-5-5",
    );
    expect(resolveModelMatch("gemini/flash", CATALOG, NOW)).toBeNull();

    const seed = JSON.parse(
      readFileSync(new URL("../data/seed.json", import.meta.url), "utf8"),
    ) as CatalogSnapshot;
    const seedNow = new Date(seed.generated_at);

    for (const model of seed.models) {
      const canonRes = resolveModelMatchWithStrategy(model.canonical_id, seed.models, seedNow);
      expect(["exact", "normalized"]).toContain(canonRes.strategy);
      expect(canonRes.model).not.toBeNull();

      for (const alias of model.aliases) {
        const aliasRes = resolveModelMatchWithStrategy(alias, seed.models, seedNow);
        expect(["exact", "normalized"]).toContain(aliasRes.strategy);
        expect(aliasRes.model).not.toBeNull();
      }
    }
  });

  it("folds dotted Claude display versions while preserving legacy dotted IDs (C1)", () => {
    const seed = JSON.parse(
      readFileSync(new URL("../data/seed.json", import.meta.url), "utf8"),
    ) as CatalogSnapshot;
    const seedNow = new Date(seed.generated_at);

    const c1Cases: Array<[string, string]> = [
      ["Claude Opus 5.5", "claude-opus-5-5"],
      ["Claude Sonnet 5.5", "claude-sonnet-5-5"],
      ["claude-sonnet-5.5", "claude-sonnet-5-5"],
      ["Claude Opus 5.5 High", "claude-opus-5-5"],
      ["Claude 3.7 Sonnet", "claude-3-7-sonnet-20250219"],
      ["Claude Opus 4.1", "claude-opus-4-1-20250805"],
      ["Claude 3.5 Haiku", "claude-3-5-haiku-20241022"],
      ["Claude 2.1", "claude-2.1"],
      ["Claude Instant 1.2", "claude-instant-1.2"],
    ];

    for (const [query, expectedCanonical] of c1Cases) {
      expect(resolveModelMatchWithStrategy(query, seed.models, seedNow)).toMatchObject({
        model: { canonical_id: expectedCanonical, provider: "claude" },
        strategy: "normalized",
      });
    }

    // Ensure C1 does not alter existing claude-3-5-sonnet resolution
    expect(
      resolveModelMatchWithStrategy("claude-3-5-sonnet", seed.models, seedNow).model,
    ).not.toBeNull();
  });

  it("emits ambiguous candidates for tier-less Claude generations without overriding prefixStems (C2)", () => {
    const seed = JSON.parse(
      readFileSync(new URL("../data/seed.json", import.meta.url), "utf8"),
    ) as CatalogSnapshot;
    const seedNow = new Date(seed.generated_at);

    for (const query of ["Claude 5.5", "claude/5.5"]) {
      expect(resolveModelMatchWithStrategy(query, seed.models, seedNow)).toEqual({
        model: null,
        strategy: "ambiguous",
        candidates: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
        ambiguousProvider: "claude",
      });
    }

    expect(resolveModelMatchWithStrategy("Claude 4.8", seed.models, seedNow)).toEqual({
      model: null,
      strategy: "ambiguous",
      candidates: ["claude-opus-4-8"],
      ambiguousProvider: "claude",
    });

    // Active-first candidate filtering prioritizes active claude-haiku-4-5* over deprecated/retired 4-5 siblings
    const claude45 = resolveModelMatchWithStrategy("Claude 4.5", seed.models, seedNow);
    expect(claude45.strategy).toBe("ambiguous");
    expect(claude45.ambiguousProvider).toBe("claude");
    expect(claude45.candidates).toEqual(["claude-haiku-4-5", "claude-haiku-4-5-20251001"]);

    const claude2 = resolveModelMatchWithStrategy("Claude 2", seed.models, seedNow);
    expect(claude2.strategy).toBe("ambiguous");
    expect(claude2.ambiguousProvider).toBe("claude");
    expect(claude2.candidates).toEqual(expect.arrayContaining(["claude-2.1", "claude-2.0"]));

    // Claude 3 still routes through the existing prefixStems block unchanged
    const claude3 = resolveModelMatchWithStrategy("Claude 3", seed.models, seedNow);
    expect(claude3.strategy).toBe("ambiguous");
    expect(claude3.ambiguousProvider).toBe("claude");
    expect(claude3.candidates.some((id) => id.startsWith("claude-3-"))).toBe(true);
  });

  it("rejects consumer billing plan labels while keeping real -max/-pro models exact (C3)", () => {
    const seed = JSON.parse(
      readFileSync(new URL("../data/seed.json", import.meta.url), "utf8"),
    ) as CatalogSnapshot;
    const seedNow = new Date(seed.generated_at);

    for (const planLabel of [
      "Claude Max",
      "claude-max",
      "Claude Pro",
      "claude-pro",
      "ChatGPT Plus",
      "chatgpt-plus",
      "ChatGPT Pro",
      "chatgpt-pro",
      "Gemini Advanced",
      "gemini-advanced",
    ]) {
      expect(resolveModelMatchWithStrategy(planLabel, seed.models, seedNow)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });
    }

    for (const realModelId of [
      "qwen-max",
      "qwen4-max",
      "gpt-5.4-pro",
      "gemini-2.5-pro",
      "deepseek-v4-pro",
      "deepseek-v4.1-flash-1214",
      "gpt-4.5-preview",
      "kimi-k3.1-pro",
    ]) {
      expect(resolveModelMatchWithStrategy(realModelId, seed.models, seedNow)).toMatchObject({
        model: {
          canonical_id: realModelId === "deepseek-v4.1-flash-1214" ? "deepseek-flash" : realModelId,
        },
        strategy: "exact",
      });
    }
    expect(
      resolveModelMatchWithStrategy("deepseek/deepseek-v4.1-flash-1214", seed.models, seedNow),
    ).toMatchObject({
      model: { canonical_id: "deepseek-flash", provider: "deepseek", status: "active" },
      strategy: "normalized",
    });
  });

  it("resolves generationless Gemini element names, folds gemini-4-helium, and unwraps multi-word orchestrator labels", () => {
    const geminiElemCatalog: ModelRecord[] = [
      ...CATALOG,
      makeModel("gemini-4-carbon", "gemini"),
      makeModel("gemini-helium", "gemini"),
      makeModel("gemini-4-hydrogen", "gemini"),
    ];

    expect(
      resolveModelMatchWithStrategy("Gemini Carbon High", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-4-carbon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(resolveModelMatchWithStrategy("gemini-carbon", geminiElemCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-carbon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(resolveModelMatchWithStrategy("gemini/carbon", geminiElemCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-carbon", provider: "gemini" },
      strategy: "family_inferred",
    });

    expect(resolveModelMatchWithStrategy("gemini-helium", geminiElemCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "exact",
    });
    expect(resolveModelMatchWithStrategy("gemini/helium", geminiElemCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("Gemini Helium High", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("gemini-4-helium", geminiElemCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("Gemini 4 Helium High", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("google/gemini-4-helium", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "normalized",
    });
    expect(resolveModelMatchWithStrategy("gemini/hydrogen", geminiElemCatalog, NOW)).toMatchObject({
      model: { canonical_id: "gemini-4-hydrogen", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(resolveModelMatchWithStrategy("gemini/eap", geminiElemCatalog, NOW)).toEqual({
      model: null,
      strategy: "none",
      candidates: [],
      ambiguousProvider: null,
    });

    expect(
      resolveModelMatchWithStrategy("Orchestrator Gemini Carbon High", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-4-carbon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(
      resolveModelMatchWithStrategy("Orchestrator Gemini Neon Medium", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-4-neon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(
      resolveModelMatchWithStrategy("Orchestrator Claude Opus 5.5 Medium", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "claude-opus-5-5", provider: "claude" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("Orchestrator Gemini Helium", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-helium", provider: "gemini" },
      strategy: "normalized",
    });

    const bareOrch = resolveModelMatchWithStrategy("Orchestrator", geminiElemCatalog, NOW);
    expect(bareOrch.strategy).toBe("ambiguous");
    expect(bareOrch.ambiguousProvider).toBe("gemini");
    expect(bareOrch.candidates).toEqual(["gemini-4-argon", "gemini-4-carbon", "gemini-4-neon"]);

    expect(
      resolveModelMatchWithStrategy("Orchestrator: Gemini Carbon High", geminiElemCatalog, NOW),
    ).toMatchObject({
      model: { canonical_id: "gemini-4-carbon", provider: "gemini" },
      strategy: "family_inferred",
    });
    expect(
      resolveModelMatchWithStrategy(
        "Orchestrator (Claude Opus 5.5 Medium)",
        geminiElemCatalog,
        NOW,
      ),
    ).toMatchObject({
      model: { canonical_id: "claude-opus-5-5", provider: "claude" },
      strategy: "normalized",
    });
  });

  it("handles adversarial orchestrator paren and whitespace strings in linear time", () => {
    const adversarialInputs = [
      `orchestrator(${" ".repeat(50_000)}`,
      `orchestrator(${" ".repeat(50_000)}x`,
      `orchestrator ${" ".repeat(50_000)}\n`,
      `orchestrator ${" ".repeat(50_000)}\nx`,
      "orchestrator (neon",
    ];
    const start = Date.now();
    for (const input of adversarialInputs) {
      expect(resolveModelMatchWithStrategy(input, CATALOG, NOW)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });
    }
    expect(Date.now() - start).toBeLessThan(200);
  });
});
