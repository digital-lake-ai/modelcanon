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

  describe("vendor-prefix short ID equivalence matrix", () => {
    const MATRIX_CATALOG: ModelRecord[] = [
      makeModel("gpt-6.3-astra", "openai"),
      makeModel("gpt-5.4-mini", "openai"),
      makeModel("text-embedding-3-small", "openai"),
      makeModel("claude-opus-5-5", "claude"),
      makeModel("claude-sonnet-5-5", "claude"),
      makeModel("gemini-4-carbon", "gemini"),
      makeModel("gemini-helium", "gemini"),
      makeModel("gemini-3.8-flash", "gemini"),
      makeModel("gemma-4-31b-it", "gemini"),
      makeModel("lyria-4", "gemini"),
      makeModel("grok-4.7", "xai"),
      makeModel("glm-5.4", "zai"),
      makeModel("kimi-k3.1-pro", "kimi"),
      makeModel("qwen4-max", "qwen"),
      makeModel("qwen3.8-max", "qwen"),
      makeModel("deepseek-v4-pro", "deepseek"),
      makeModel("deepseek-r1", "deepseek"),
    ];

    it.each<[string, string, ProviderId, "exact" | "normalized" | "family_inferred"]>([
      // OpenAI: openai/ -> gpt-
      ["gpt-6.3-astra", "gpt-6.3-astra", "openai", "exact"],
      ["openai/gpt-6.3-astra", "gpt-6.3-astra", "openai", "normalized"],
      ["openai/6.3-astra", "gpt-6.3-astra", "openai", "normalized"],
      ["openai/6.3-astra-high", "gpt-6.3-astra", "openai", "normalized"],
      ["openai/6.3-astra-xhigh (antigravity)", "gpt-6.3-astra", "openai", "normalized"],
      ["openai / 6.3 Astra High (Cursor)", "gpt-6.3-astra", "openai", "normalized"],
      ["openrouter/openai/6.3-astra", "gpt-6.3-astra", "openai", "normalized"],
      ["openai/astra", "gpt-6.3-astra", "openai", "family_inferred"],
      ["openai/5.4-mini", "gpt-5.4-mini", "openai", "normalized"],
      ["openai/text-embedding-3-small (cursor)", "text-embedding-3-small", "openai", "normalized"],

      // Anthropic: anthropic/ -> claude-
      ["claude-opus-5-5", "claude-opus-5-5", "claude", "exact"],
      ["anthropic/claude-opus-5-5", "claude-opus-5-5", "claude", "normalized"],
      ["anthropic/opus-5-5", "claude-opus-5-5", "claude", "normalized"],
      ["anthropic/opus-5.5-high", "claude-opus-5-5", "claude", "normalized"],
      ["anthropic/opus-5.5-max (claude-code)", "claude-opus-5-5", "claude", "normalized"],
      ["anthropic/claude-opus-5.5-high (antigravity)", "claude-opus-5-5", "claude", "normalized"],
      ["anthropic/sonnet-5.5-medium (cursor)", "claude-sonnet-5-5", "claude", "normalized"],
      ["anthropic/opus", "claude-opus-5-5", "claude", "family_inferred"],

      // Google: google/ -> gemini-
      ["gemini-4-carbon", "gemini-4-carbon", "gemini", "exact"],
      ["google/gemini-4-carbon", "gemini-4-carbon", "gemini", "normalized"],
      ["google/4-carbon", "gemini-4-carbon", "gemini", "normalized"],
      ["google/4-carbon-high (antigravity)", "gemini-4-carbon", "gemini", "normalized"],
      ["google/carbon", "gemini-4-carbon", "gemini", "family_inferred"],
      ["gemini-helium", "gemini-helium", "gemini", "exact"],
      ["google/gemini-helium", "gemini-helium", "gemini", "normalized"],
      ["google/4-helium", "gemini-helium", "gemini", "normalized"],
      ["google/4-helium-high (antigravity)", "gemini-helium", "gemini", "normalized"],
      ["google/helium", "gemini-helium", "gemini", "normalized"],
      ["google/3.8-flash-high (antigravity)", "gemini-3.8-flash", "gemini", "normalized"],
      ["google/gemma-4-31b-it (cursor)", "gemma-4-31b-it", "gemini", "normalized"],
      ["google/lyria-4 (cursor)", "lyria-4", "gemini", "normalized"],

      // xAI: xai/, x-ai/ -> grok-
      ["grok-4.7", "grok-4.7", "xai", "exact"],
      ["xai/grok-4.7", "grok-4.7", "xai", "normalized"],
      ["xai/4.7", "grok-4.7", "xai", "normalized"],
      ["xai/4.7-high (cursor)", "grok-4.7", "xai", "normalized"],
      ["x-ai/4.7-medium (antigravity)", "grok-4.7", "xai", "normalized"],

      // Z.ai: zai/, z-ai/, zhipu/ -> glm-
      ["glm-5.4", "glm-5.4", "zai", "exact"],
      ["zai/glm-5.4", "glm-5.4", "zai", "normalized"],
      ["zai/5.4", "glm-5.4", "zai", "normalized"],
      ["z-ai/5.4-high (cursor)", "glm-5.4", "zai", "normalized"],
      ["zhipu/5.4", "glm-5.4", "zai", "normalized"],

      // Moonshot: moonshot/, moonshotai/ -> kimi-
      ["kimi-k3.1-pro", "kimi-k3.1-pro", "kimi", "exact"],
      ["moonshot/kimi-k3.1-pro", "kimi-k3.1-pro", "kimi", "normalized"],
      ["moonshot/k3.1-pro", "kimi-k3.1-pro", "kimi", "normalized"],
      ["moonshot/k3.1-pro-high (cursor)", "kimi-k3.1-pro", "kimi", "normalized"],
      ["moonshotai/k3.1-pro", "kimi-k3.1-pro", "kimi", "normalized"],

      // Alibaba / DashScope: alibaba/, dashscope/ -> qwen-
      ["qwen4-max", "qwen4-max", "qwen", "exact"],
      ["alibaba/qwen4-max", "qwen4-max", "qwen", "normalized"],
      ["alibaba/4-max", "qwen4-max", "qwen", "normalized"],
      ["alibaba/4-max-high (cursor)", "qwen4-max", "qwen", "normalized"],
      ["dashscope/4-max", "qwen4-max", "qwen", "normalized"],
      ["dashscope/3.8-max-low (antigravity)", "qwen3.8-max", "qwen", "normalized"],

      // DeepSeek: deepseek/ -> deepseek-
      ["deepseek-v4-pro", "deepseek-v4-pro", "deepseek", "exact"],
      ["deepseek/v4-pro", "deepseek-v4-pro", "deepseek", "normalized"],
      ["deepseek/v4-pro-high (cursor)", "deepseek-v4-pro", "deepseek", "normalized"],
      ["deepseek/r1", "deepseek-r1", "deepseek", "normalized"],
    ])(
      "resolves %s -> %s (%s, %s)",
      (query, expectedCanonicalId, expectedProvider, expectedStrategy) => {
        expect(resolveModelMatchWithStrategy(query, MATRIX_CATALOG, NOW)).toMatchObject({
          model: { canonical_id: expectedCanonicalId, provider: expectedProvider },
          strategy: expectedStrategy,
          candidates: [],
          ambiguousProvider: null,
        });
      },
    );

    it("preserves ambiguous vendor/generation queries and Qwen -max guard under vendor prefixes", () => {
      expect(
        resolveModelMatchWithStrategy("google/gemini (antigravity)", MATRIX_CATALOG, NOW),
      ).toMatchObject({
        model: null,
        strategy: "ambiguous",
        ambiguousProvider: "gemini",
      });

      expect(resolveModelMatchWithStrategy("anthropic/5.5", MATRIX_CATALOG, NOW)).toEqual({
        model: null,
        strategy: "ambiguous",
        candidates: ["claude-opus-5-5", "claude-sonnet-5-5"],
        ambiguousProvider: "claude",
      });

      expect(resolveModelMatchWithStrategy("alibaba/3.9-max", MATRIX_CATALOG, NOW)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });

      expect(resolveModelMatchWithStrategy("anthropic/max", MATRIX_CATALOG, NOW)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });
    });

    it.each([
      "ollama/qwen2.5-coder:1.5b",
      "ollama/deepseek-r1",
      "ollama/gemini",
      "ollama/llama3.3:latest",
      "ollama/deepseek-r1 (antigravity)",
      "ollama:deepseek-r1",
      "lmstudio/qwen2.5-7b-instruct",
      "lmstudio/gemma-4-31b-it",
      "lmstudio / gemma-4-31b-it (cursor)",
      "vllm/qwen4-max",
      "vllm/deepseek-v4-pro",
      "llamacpp/deepseek-r1",
      "localai/gpt-6.3-astra",
      "openrouter/ollama/deepseek-r1",
      "Orchestrator (ollama/deepseek-r1)",
      "qwen2.5-coder:1.5b",
      "qwen2.5-coder:1.5b (ollama)",
      "nomic-embed-text:latest",
      "deepseek-r1:70b",
      "deepseek-r1:8b-llama-distill-q4_k_m",
      "gemma-4:26b-a4b-it",
      "qwen4-max:q4_k_m",
      "qwen4-max:latest",
      "gpt-6.3-astra:fp16",
      "llama3.3:70b-instruct-q4_K_M",
      "phi4:14b-q8_0",
      "mistral:7b-instruct-iq4_xs",
      "qwen3:4bit",
    ])("guards local runtime and colon-tagged ID %s as none", (localQuery) => {
      expect(resolveModelMatchWithStrategy(localQuery, MATRIX_CATALOG, NOW)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });
    });

    it("guards adversarial local-runtime and colon-tag strings in linear time", () => {
      const adversarialInputs = [
        `ollama/${" ".repeat(50_000)}`,
        `qwen2.5-coder:${"a-".repeat(25_000)}1.5b`,
        `model:${"x_".repeat(25_000)}z`,
        `${":".repeat(50_000)}`,
      ];
      const start = Date.now();
      for (const input of adversarialInputs) {
        expect(resolveModelMatchWithStrategy(input, MATRIX_CATALOG, NOW)).toEqual({
          model: null,
          strategy: "none",
          candidates: [],
          ambiguousProvider: null,
        });
      }
      expect(Date.now() - start).toBeLessThan(200);
    });
  });

  describe("cloud-routed Bedrock and Vertex AI IDs, synthetic guards, and forward compatibility", () => {
    const CLOUD_CATALOG: ModelRecord[] = [
      makeModel("claude-opus-5-6", "claude"),
      makeModel("claude-sonnet-5-6", "claude"),
      makeModel("claude-opus-5-5", "claude"),
      makeModel("claude-sonnet-4-5-20250929", "claude", {
        aliases: ["claude-sonnet-4-5"],
        status: "retired",
      }),
      makeModel("claude-3-7-sonnet-20250219", "claude", { status: "retired" }),
      makeModel("claude-3-5-sonnet-20241022", "claude", { status: "retired" }),
      makeModel("gemini-3.8-flash", "gemini"),
      makeModel("gemini-helium", "gemini"),
      makeModel("deepseek-r1", "deepseek"),
      makeModel("gpt-6.4", "openai"),
      makeModel("gpt-6.2-sol", "openai"),
      makeModel("gpt-6.1-terra", "openai"),
      makeModel("qwen4-max", "qwen"),
    ];

    it.each<[string, string, ProviderId]>([
      // AWS Bedrock cross-region inference profiles, foundation models, and ARNs
      ["us.anthropic.claude-opus-5-6-v1:0", "claude-opus-5-6", "claude"],
      ["global.anthropic.claude-sonnet-5-6-v1:0", "claude-sonnet-5-6", "claude"],
      ["eu.anthropic.claude-sonnet-4-5-20250929-v1:0", "claude-sonnet-4-5-20250929", "claude"],
      ["apac.anthropic.claude-3-7-sonnet-20250219-v1:0", "claude-3-7-sonnet-20250219", "claude"],
      ["anthropic.claude-3-7-sonnet-20250219-v1:0", "claude-3-7-sonnet-20250219", "claude"],
      ["anthropic.claude-3-5-sonnet-20241022-v2:0:200k", "claude-3-5-sonnet-20241022", "claude"],
      ["us-gov.anthropic.claude-3-5-sonnet-20241022-v2:0", "claude-3-5-sonnet-20241022", "claude"],
      [
        "arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-opus-5-6-v1:0",
        "claude-opus-5-6",
        "claude",
      ],
      [
        "arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-3-7-sonnet-20250219-v1:0",
        "claude-3-7-sonnet-20250219",
        "claude",
      ],
      [
        "arn:aws:bedrock:us-east-1:123456789012/inference-profile/global.anthropic.claude-sonnet-5-6-v1:0",
        "claude-sonnet-5-6",
        "claude",
      ],
      [
        "arn:aws-us-gov:bedrock:us-gov-west-1::foundation-model/anthropic.claude-3-5-sonnet-20241022-v2:0",
        "claude-3-5-sonnet-20241022",
        "claude",
      ],
      ["bedrock/us.anthropic.claude-opus-5-6-v1:0", "claude-opus-5-6", "claude"],
      ["us.anthropic.claude-opus-5-6-v1:0 (cursor)", "claude-opus-5-6", "claude"],
      ["us.deepseek.r1-v1:0", "deepseek-r1", "deepseek"],

      // Google Vertex AI publisher paths and @YYYYMMDD / @default suffixes
      ["claude-opus-5-6@20261221", "claude-opus-5-6", "claude"],
      ["claude-opus-5-6@default", "claude-opus-5-6", "claude"],
      ["claude-opus-5.6@20261221", "claude-opus-5-6", "claude"],
      ["claude-sonnet-4-5@20250929", "claude-sonnet-4-5-20250929", "claude"],
      ["vertex_ai/claude-opus-5-6@20261221", "claude-opus-5-6", "claude"],
      ["vertex_ai/claude-opus-5-6", "claude-opus-5-6", "claude"],
      ["vertex/gemini-3.8-flash@default", "gemini-3.8-flash", "gemini"],
      ["anthropic/claude-opus-5-6@20261221", "claude-opus-5-6", "claude"],
      [
        "projects/my-project/locations/us-east5/publishers/anthropic/models/claude-opus-5-6@20261221",
        "claude-opus-5-6",
        "claude",
      ],
      [
        "projects/my-project/locations/global/publishers/anthropic/models/claude-sonnet-5-6@default",
        "claude-sonnet-5-6",
        "claude",
      ],
      ["publishers/google/models/gemini-3.8-flash@default", "gemini-3.8-flash", "gemini"],
      [
        "vertex_ai/projects/p/locations/us-east5/publishers/anthropic/models/claude-opus-5-6@20261221",
        "claude-opus-5-6",
        "claude",
      ],
      ["Orchestrator (us.anthropic.claude-opus-5-6-v1:0)", "claude-opus-5-6", "claude"],
      ["Orchestrator (claude-opus-5-6@20261221)", "claude-opus-5-6", "claude"],
    ])(
      "unwraps cloud-routed ID %s -> %s (%s, normalized)",
      (query, expectedId, expectedProvider) => {
        expect(resolveModelMatchWithStrategy(query, CLOUD_CATALOG, NOW)).toMatchObject({
          model: { canonical_id: expectedId, provider: expectedProvider },
          strategy: "normalized",
          candidates: [],
          ambiguousProvider: null,
        });
      },
    );

    it.each([
      "<synthetic>",
      " <SYNTHETIC> ",
      "<synthetic> (claude-code)",
      "Orchestrator (<synthetic>)",
      "ollama/us.anthropic.claude-opus-5-6-v1:0",
      "ollama/arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-6-v1:0",
      "ollama/claude-opus-5-6@20261221",
      "lmstudio/projects/p/locations/l/publishers/anthropic/models/claude-opus-5-6@20261221",
      "vllm/us.anthropic.claude-sonnet-5-6-v1:0",
      "us.anthropic.claude-opus-5-6-v1:latest",
      "anthropic.claude-opus-5-6:q4_k_m",
      "bedrock/qwen4-max:200k",
      "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-6-v1:latest",
      "arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-6-v1:0:70b",
      "claude-opus-5-6@latest",
      "claude-opus-5-6@20261221:fp16",
      "claude-opus-5-6@2026@1221",
      "projects/p/locations/l/publishers/anthropic/models/claude-opus-5-6@latest",
      "arn:aws:bedrock:us-east-1::foundation-model/ollama/deepseek-r1",
    ])("guards synthetic, malformed cloud, and local-wrapped cloud ID %s as none", (query) => {
      expect(resolveModelMatchWithStrategy(query, CLOUD_CATALOG, NOW)).toEqual({
        model: null,
        strategy: "none",
        candidates: [],
        ambiguousProvider: null,
      });
    });

    it("supports synthetic forward-compat gpt-6.4 queries and short-stem parity", () => {
      expect(resolveModelMatchWithStrategy("gpt-6.4", CLOUD_CATALOG, NOW)).toMatchObject({
        model: { canonical_id: "gpt-6.4", provider: "openai" },
        strategy: "exact",
      });
      expect(resolveModelMatchWithStrategy("openai/gpt-6.4", CLOUD_CATALOG, NOW)).toMatchObject({
        model: { canonical_id: "gpt-6.4", provider: "openai" },
        strategy: "normalized",
      });
      expect(resolveModelMatchWithStrategy("openai/6.4", CLOUD_CATALOG, NOW)).toMatchObject({
        model: { canonical_id: "gpt-6.4", provider: "openai" },
        strategy: "normalized",
      });

      const parityCases: Array<[string, string, ProviderId, "normalized" | "family_inferred"]> = [
        ["openai/sol", "gpt-6.2-sol", "openai", "family_inferred"],
        ["openai/terra", "gpt-6.1-terra", "openai", "family_inferred"],
        ["claude/opus-5.6", "claude-opus-5-6", "claude", "normalized"],
        ["gemini/helium", "gemini-helium", "gemini", "normalized"],
        ["qwen/qwen4-max", "qwen4-max", "qwen", "normalized"],
      ];
      for (const [query, expectedId, expectedProvider, expectedStrategy] of parityCases) {
        expect(resolveModelMatchWithStrategy(query, CLOUD_CATALOG, NOW)).toMatchObject({
          model: { canonical_id: expectedId, provider: expectedProvider },
          strategy: expectedStrategy,
        });
      }
    });

    it("handles 50k-char adversarial Bedrock and Vertex strings in linear time", () => {
      const adversarialInputs = [
        `arn:aws:bedrock:${":".repeat(50_000)}`,
        `arn:aws:bedrock:${"a".repeat(50_000)}:foundation-model/anthropic.claude-opus-5-6-v1:latest`,
        `${"us.".repeat(16_700)}anthropic.claude-opus-5-6-v1:0`,
        `anthropic.claude-opus-5-6-${"v1".repeat(25_000)}:0`,
        `claude-opus-5-6@${"2".repeat(50_000)}`,
        `publishers/${"a/".repeat(25_000)}models/claude-opus-5-6@20261221`,
        `projects/${"p".repeat(50_000)}/locations/us-east5/publishers/anthropic/models/claude-opus-5-6@bad`,
      ];
      const start = Date.now();
      for (const input of adversarialInputs) {
        expect(resolveModelMatchWithStrategy(input, CLOUD_CATALOG, NOW)).toEqual({
          model: null,
          strategy: "none",
          candidates: [],
          ambiguousProvider: null,
        });
      }
      expect(Date.now() - start).toBeLessThan(200);
    });
  });
});
