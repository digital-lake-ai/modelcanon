import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { listActiveModels } from "../src/domain/query.js";
import { compareModelsForListing, MODIFIER_TOKENS, parseModelShape } from "../src/domain/rank.js";
import type { CatalogSnapshot, ModelRecord, ProviderId } from "../src/schema/models.js";

function makeModel(canonicalId: string, provider: ProviderId): ModelRecord {
  return {
    canonical_id: canonicalId,
    aliases: [],
    provider,
    status: "active",
    deprecation_date: null,
    shutdown_date: null,
    replacement_id: null,
    context_window: 128000,
    max_output_tokens: 16384,
    supports_temperature: true,
    supports_reasoning: true,
    supports_tool_call: true,
    pricing_per_1m: null,
    api_constraints: [],
    official_url: "https://example.com/models",
    source_origin: "bundled_seed",
    last_verified_at: "2026-11-26T08:00:00Z",
  };
}

describe("Generational and base-model listing ranker", () => {
  it("strips date/build suffixes cleanly and extracts generation tuples in linear time", () => {
    expect(MODIFIER_TOKENS.has("pro")).toBe(true);
    expect(parseModelShape("gpt-4.1-2025-04-14")).toMatchObject({
      generation: [4, 1],
      isSnapshot: true,
      variantRank: 2,
    });
    expect(parseModelShape("claude-opus-5-5")).toMatchObject({
      generation: [5, 5],
      tierRank: 0,
      variantRank: 0,
      isSnapshot: false,
    });
    expect(parseModelShape("claude-opus-4-7-20260416")).toMatchObject({
      generation: [4, 7],
      tierRank: 0,
      variantRank: 2,
      isSnapshot: true,
    });
    expect(parseModelShape("deepseek-v4.1-flash-1017")).toMatchObject({
      generation: [4, 1],
      tierRank: 2,
      variantRank: 2,
      isSnapshot: true,
    });
    expect(parseModelShape("deepseek-v4.1-flash-1214")).toMatchObject({
      generation: [4, 1],
      tierRank: 2,
      variantRank: 2,
      isSnapshot: true,
    });
    expect(parseModelShape("imagen-3.0-fast-generate-001")).toMatchObject({
      generation: [3, 0],
      isSnapshot: true,
      isAuxiliary: true,
    });
    expect(parseModelShape("gemini-live-2.5-flash-preview-native-audio-09-2025")).toMatchObject({
      generation: [2, 5],
      isSnapshot: true,
      variantRank: 2,
      isAuxiliary: true,
    });
    expect(parseModelShape("grok-4.20-0309-reasoning")).toMatchObject({
      generation: [4, 20],
      isSnapshot: true,
      variantRank: 2,
    });
    expect(parseModelShape("qwen4-max")).toMatchObject({
      lineageSegments: ["qwen", "max"],
      generation: [4],
      tierRank: 0,
      variantRank: 0,
    });
    expect(parseModelShape("qwen3.6-plus")).toMatchObject({
      lineageSegments: ["qwen", "plus"],
      generation: [3, 6],
      tierRank: 1,
      variantRank: 0,
    });
    expect(parseModelShape("glm-5v-turbo")).toMatchObject({
      generation: [5],
      tierRank: 2,
      variantRank: 0,
    });
  });

  it("orders cross-line generations and penalizes vertical, preview, and snapshot variants", () => {
    const ids = [
      makeModel("o3", "openai"),
      makeModel("gpt-6.2-sol-healthcare", "openai"),
      makeModel("o4-mini", "openai"),
      makeModel("gpt-6.2-astra-law", "openai"),
      makeModel("gpt-6.2-astra", "openai"),
      makeModel("gpt-6.2-sol", "openai"),
    ];
    const sorted = ids
      .map((model) => ({ model, effectiveStatus: "active" as const }))
      .sort(compareModelsForListing)
      .map((entry) => entry.model.canonical_id);
    expect(sorted).toEqual([
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "o4-mini",
      "o3",
      "gpt-6.2-astra-law",
      "gpt-6.2-sol-healthcare",
    ]);

    const deepseekSorted = [
      makeModel("deepseek-r1", "deepseek"),
      makeModel("deepseek-v4.1-flash-1017", "deepseek"),
      makeModel("deepseek-coder", "deepseek"),
      makeModel("deepseek-v4.1-flash", "deepseek"),
    ]
      .map((model) => ({ model, effectiveStatus: "active" as const }))
      .sort(compareModelsForListing)
      .map((entry) => entry.model.canonical_id);
    expect(deepseekSorted).toEqual([
      "deepseek-v4.1-flash",
      "deepseek-r1",
      "deepseek-v4.1-flash-1017",
      "deepseek-coder",
    ]);
  });

  it("ranks flagship base models first across all 8 providers in data/seed.json", () => {
    const seedPath = resolve(import.meta.dirname, "../data/seed.json");
    const seed = JSON.parse(readFileSync(seedPath, "utf8")) as CatalogSnapshot;
    const now = new Date("2026-12-15T00:00:00Z");

    const openaiTop = listActiveModels(seed, { provider: "openai", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(openaiTop[0]).toBe("gpt-6.3-astra");

    const claudeTop = listActiveModels(seed, { provider: "claude", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(claudeTop.slice(0, 3)).toEqual([
      "claude-opus-5-6",
      "claude-sonnet-5-6",
      "claude-opus-5-5",
    ]);

    const deepseekTop = listActiveModels(seed, { provider: "deepseek", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(deepseekTop.slice(0, 2)).toEqual(["deepseek-v4-pro", "deepseek-flash"]);

    const kimiTop = listActiveModels(seed, { provider: "kimi", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(kimiTop).toEqual([
      "kimi-k3.2-flash",
      "kimi-k3.1-pro",
      "kimi-k3",
      "kimi-k3.1-pro-highspeed",
    ]);

    const geminiTop = listActiveModels(seed, { provider: "gemini", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(geminiTop[0]).toBe("gemini-4-carbon");

    const xaiTop = listActiveModels(seed, { provider: "xai", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(xaiTop[0]).toBe("grok-4.7");

    const zaiTop = listActiveModels(seed, { provider: "zai", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(zaiTop[0]).toBe("glm-5.4");

    const qwenTop = listActiveModels(seed, { provider: "qwen", limit: 5 }, now).models.map(
      (m) => m.canonical_id,
    );
    expect(qwenTop[0]).toBe("qwen4-max");
  });

  it("ranks qwen, glm, and xai flagship base models ahead of variants, snapshots, and litellm-only entries", () => {
    const grok47 = makeModel("grok-4.7", "gemini");
    grok47.official_url = "https://docs.x.ai/developers/models.md";
    const grok420Litellm = makeModel("grok-4.20", "gemini");
    grok420Litellm.official_url =
      "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
    const grok420Snap = makeModel("grok-4.20-0309-reasoning", "gemini");
    grok420Snap.official_url = "https://docs.x.ai/developers/models.md";

    const grokSorted = [grok420Litellm, grok420Snap, grok47]
      .map((model) => ({ model, effectiveStatus: "active" as const }))
      .sort(compareModelsForListing)
      .map((e) => e.model.canonical_id);
    expect(grokSorted).toEqual(["grok-4.7", "grok-4.20-0309-reasoning", "grok-4.20"]);

    const qwenSorted = ["qwen-max", "qwen3.6-plus", "qwen4-max"]
      .map((id) => ({ model: makeModel(id, "gemini"), effectiveStatus: "active" as const }))
      .sort(compareModelsForListing)
      .map((e) => e.model.canonical_id);
    expect(qwenSorted).toEqual(["qwen4-max", "qwen3.6-plus", "qwen-max"]);

    const glmSorted = ["glm-5.3-flashx-legal", "glm-5.3-flashx", "glm-5.3-flash", "glm-5.3"]
      .map((id) => ({ model: makeModel(id, "gemini"), effectiveStatus: "active" as const }))
      .sort(compareModelsForListing)
      .map((e) => e.model.canonical_id);
    expect(glmSorted).toEqual([
      "glm-5.3",
      "glm-5.3-flash",
      "glm-5.3-flashx",
      "glm-5.3-flashx-legal",
    ]);
  });

  it("treats eap as a modifier/variant and ranks tier-0 Gemini element flagships ahead of tier-1 builders", () => {
    expect(MODIFIER_TOKENS.has("eap")).toBe(true);
    expect(parseModelShape("gemini-helium")).toMatchObject({
      lineageSegments: ["gemini", "helium"],
      generation: [4],
      tierRank: 1,
      variantRank: 0,
      isSnapshot: false,
      isAuxiliary: false,
    });
    expect(parseModelShape("gemini-helium-eap")).toMatchObject({
      generation: [4],
      tierRank: 1,
      variantRank: 1,
    });
    expect(parseModelShape("gemini-4-carbon").tierRank).toBe(0);
    expect(parseModelShape("gemini-4-neon").tierRank).toBe(0);
    expect(parseModelShape("gemini-4-argon").tierRank).toBe(0);
    expect(parseModelShape("gemini-4-hydrogen").tierRank).toBe(1);

    const geminiSorted = [
      "gemini-3.1-pro-preview",
      "gemini-helium-eap",
      "gemini-3.8-flash",
      "gemini-4-hydrogen",
      "gemini-helium",
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-argon",
    ]
      .map((id) => ({ model: makeModel(id, "gemini"), effectiveStatus: "active" as const }))
      .sort(compareModelsForListing)
      .map((e) => e.model.canonical_id);
    expect(geminiSorted).toEqual([
      "gemini-4-argon",
      "gemini-4-carbon",
      "gemini-4-neon",
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-helium-eap",
      "gemini-3.1-pro-preview",
    ]);
  });
});
