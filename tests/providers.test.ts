import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveModelMatch, resolveModelMatchWithStrategy } from "../src/domain/normalize.js";
import { parseLiteLlmChangelogRss } from "../src/enrichers/litellm.js";
import { parseClaudeDeprecations } from "../src/providers/claude.js";
import { parseDeepSeekDocs } from "../src/providers/deepseek.js";
import { parseGeminiDeprecations } from "../src/providers/gemini.js";
import { parseKimiDocs } from "../src/providers/kimi.js";
import { parseOpenAiDeprecations, parseOpenAiModels } from "../src/providers/openai.js";
import { parseQwenDocs, QWEN_DEPRECIATION_MD_URL } from "../src/providers/qwen.js";
import { parseXaiDocs } from "../src/providers/xai.js";
import { parseZaiDocs } from "../src/providers/zai.js";
import {
  classifyUpdateText,
  extractDatedChangelogEvents,
  extractEditorialDeprecationDates,
  extractModelIds,
  getProviderAdapters,
  ingestFullCatalog,
  parseFlexibleDate,
  parseHtmlTables,
  stripMarkdownNoise,
} from "../src/registry/providers.js";

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

describe("Provider registry and 5 official adapters", () => {
  it("registers all 8 official ModelCanon provider adapters", () => {
    expect(getProviderAdapters().map((p) => p.id)).toEqual([
      "gemini",
      "claude",
      "openai",
      "deepseek",
      "kimi",
      "xai",
      "zai",
      "qwen",
    ]);
  });

  it("parses Gemini Markdoc deprecation tables", () => {
    const parsedWithEditorial = parseGeminiDeprecations(
      fixture("gemini-deprecations.sample.md"),
      "2026-11-26T08:00:00Z",
      new Date("2026-11-26T08:00:00Z"),
      "## November 2, 2026\n\n* `gemini-2.5-pro` is deprecated; effective December 1, 2026 requests automatically route to `gemini-3.8-flash`.",
    );
    const pro25 = parsedWithEditorial.models.find((m) => m.canonical_id === "gemini-2.5-pro");
    expect(pro25?.status).toBe("deprecated");
    expect(pro25?.shutdown_date).toBe("2026-12-01");
    expect(pro25?.replacement_id).toBe("gemini-3.8-flash");
    const pro25Event = parsedWithEditorial.events.find((e) =>
      e.models_affected.includes("gemini-2.5-pro"),
    );
    expect(pro25Event?.published_at).toBe("2026-11-02");
    expect(pro25Event?.effective_date).toBe("2026-12-01");

    // Without changelog announcement date, future shutdown updates model metadata without stamping todayIso
    const parsedNoChangelog = parseGeminiDeprecations(
      fixture("gemini-deprecations.sample.md"),
      "2026-11-26T08:00:00Z",
      new Date("2026-11-26T08:00:00Z"),
    );
    expect(parsedNoChangelog.models[0]?.status).toBe("deprecated");
    expect(parsedNoChangelog.events).toHaveLength(0);

    const distantGemini = parseGeminiDeprecations(
      "{% table %}\n* Model\n* Shutdown date\n* Recommended replacement\n---\n* `gemini-3.5-flash`\n* 2028-05-14\n* `gemini-4-neon`\n{% /table %}",
      "2026-11-26T08:00:00Z",
      new Date("2026-11-26T08:00:00Z"),
    );
    expect(distantGemini.models[0]?.shutdown_date).toBe("2028-05-14");
    expect(distantGemini.events).toHaveLength(0);
  });

  it("parses Claude deprecation tables and undated alias retirement notes", () => {
    const parsed = parseClaudeDeprecations(
      fixture("claude-deprecations.sample.md"),
      "2026-11-26T08:00:00Z",
    );
    const sonnetUndated = parsed.models.find((m) => m.canonical_id === "claude-sonnet-4-5");
    expect(sonnetUndated?.status).toBe("deprecated");
    expect(sonnetUndated?.shutdown_date).toBe("2026-11-30");
    expect(sonnetUndated?.replacement_id).toBe("claude-sonnet-5-5");
    expect(parsed.events.every((e) => e.published_at <= "2026-11-26")).toBe(true);

    const opus55 = parsed.models.find((m) => m.canonical_id === "claude-opus-5-5");
    expect(opus55?.status).toBe("active");
    expect(opus55?.shutdown_date).toBeNull();
    expect(opus55?.official_url).toBe("https://platform.claude.com/docs/en/models/overview.md");
  });

  it("parses OpenAI deprecation tables, DeepSeek updates HTML, and Kimi docs", () => {
    const openai = parseOpenAiDeprecations(
      fixture("openai-deprecations.sample.md"),
      "2026-11-26T08:00:00Z",
    );
    const gpt41 = openai.models.find((m) => m.canonical_id === "gpt-4.1-2025-04-14");
    expect(gpt41?.shutdown_date).toBe("2027-01-14");
    expect(gpt41?.replacement_id).toBe("gpt-6-luna");
    const gpt45 = openai.models.find((m) => m.canonical_id === "gpt-4.5-preview");
    expect(gpt45).toMatchObject({
      status: "retired",
      shutdown_date: "2025-07-07",
      deprecation_date: "2025-04-14",
      replacement_id: "gpt-4.1",
    });
    const gpt45Event = openai.events.find((e) => e.models_affected.includes("gpt-4.5-preview"));
    expect(gpt45Event?.evidence_quote).toContain("| Shut down |");

    const dsDocs = parseDeepSeekDocs(
      fixture("deepseek-pricing.sample.md"),
      fixture("deepseek-updates.sample.md"),
      "2026-11-26T08:00:00Z",
    );
    const dsFlash = dsDocs.models.find((m) => m.canonical_id === "deepseek-flash");
    const dsPro = dsDocs.models.find((m) => m.canonical_id === "deepseek-v4-pro");
    const dsV4Flash = dsDocs.models.find((m) => m.canonical_id === "deepseek-v4-flash");
    const dsChatMd = dsDocs.models.find((m) => m.canonical_id === "deepseek-chat");
    expect(dsFlash).toMatchObject({
      authority: "explicit",
      status: "active",
      aliases: ["deepseek-v4.1-flash-1017", "deepseek-v4.1-flash"],
    });
    expect(dsPro).toMatchObject({
      authority: "explicit",
      status: "active",
      aliases: ["deepseek-v4-pro-0813"],
    });
    expect(dsV4Flash).toMatchObject({
      authority: "explicit",
      status: "deprecated",
      replacement_id: "deepseek-flash",
      shutdown_date: null,
    });
    expect(dsChatMd).toMatchObject({
      authority: "explicit",
      status: "retired",
      shutdown_date: "2026-07-24",
    });
    // Multi-### section splitting on 2026-10-17 drops model-less Search API note & emits V4.1-Flash event
    expect(dsDocs.events.map((e) => e.title)).toEqual([
      "DeepSeek-V4.1-Flash-1017 Update",
      "Legacy Name Retirement",
    ]);

    const dsPreserved = parseDeepSeekDocs(
      fixture("deepseek-pricing.sample.md"),
      [
        "## Date: 2026-09-15",
        "### Flash Migration Schedule",
        "Legacy endpoint `deepseek-v4-flash` will be deprecated with shutdown scheduled for 2026-12-30.",
      ].join("\n"),
      "2026-11-26T08:00:00Z",
    );
    expect(dsPreserved.models.find((m) => m.canonical_id === "deepseek-v4-flash")).toMatchObject({
      status: "deprecated",
      shutdown_date: "2026-12-30",
      replacement_id: "deepseek-flash",
      official_url: "https://api-docs.deepseek.com/quick_start/pricing.md",
    });

    const dsSyntheticCollision = parseDeepSeekDocs(
      [
        "| MODEL | deepseek-flash(1) |",
        "| --- | --- |",
        "| MODEL VERSION | DeepSeek-V4-Flash-1017 |",
        "",
        "(1) Use `deepseek-flash` as the model name. The legacy names `deepseek-v4-flash` are still accepted.",
      ].join("\n"),
      "",
      "2026-11-26T08:00:00Z",
    );
    expect(
      dsSyntheticCollision.models.find((m) => m.canonical_id === "deepseek-v4-flash"),
    ).toMatchObject({
      status: "deprecated",
      replacement_id: "deepseek-flash",
    });
    expect(
      dsSyntheticCollision.models.find((m) => m.canonical_id === "deepseek-flash")?.aliases,
    ).toEqual(["deepseek-v4-flash-1017"]);

    const kimi = parseKimiDocs(
      "- [Kimi K3.1 Pro](https://platform.kimi.ai/docs/guide/kimi-k3-1-pro-quickstart.md): Kimi K3.1 Pro (`kimi-k3.1-pro`) with 1M context.\n- [Kimi API Docs](https://platform.kimi.ai/docs/guide/kimi-api.md): Guide.",
      "All K3 series models support a 1,048,576-token context window. Legacy `moonshot-v1-8k` (`262,144` tokens). October 31, 2026 notice.",
      "2026-11-26T08:00:00Z",
      [
        "## Multi-modal Model",
        "| Model Name | Description |",
        "| - | - |",
        "| `kimi-k3.1-pro` | Flagship 1M-token model. |",
        "",
        "## Deprecated Models",
        "| Model Name | Description |",
        "| - | - |",
        "| `kimi-k2.7-code` | Deprecation expected in late December 2026 |",
        "| `moonshot-v1-8k` | Deprecated |",
      ].join("\n"),
    );
    expect(kimi.models.some((m) => m.canonical_id === "kimi-k3.1-pro")).toBe(true);
    expect(kimi.models.some((m) => m.canonical_id.endsWith(".md"))).toBe(false);
    const k27 = kimi.models.find((m) => m.canonical_id === "kimi-k2.7-code");
    expect(k27?.status).toBe("deprecated");
    expect(k27?.shutdown_date).toBe("2026-12-31");
    expect(k27?.replacement_id).toBe("kimi-k3.1-pro");
    const moonshot = kimi.models.find((m) => m.canonical_id === "moonshot-v1-8k");
    expect(moonshot?.api_constraints).toEqual([]);
    expect(kimi.events.some((e) => e.id.startsWith("evt_kimi_doc_"))).toBe(false);
    expect(kimi.events.some((e) => e.id === "evt_kimi_dep_kimi-k2.7-code_20261231")).toBe(true);
  });

  it("extracts dated changelog events, classifies accurately, and merges full catalog offline", async () => {
    const chgEvents = extractDatedChangelogEvents(
      [
        "## November 23, 2026",
        "",
        "* A fix is live for an undercount of web searches in the Analytics API.",
        "* Text generated by Claude Opus 4.6 carries a watermark note without model code IDs.",
        "",
        "## November 19, 2026",
        "",
        "* **Gemini 4 Neon generally available (GA)**: Released `gemini-4-neon` with updated $2.00 per million token pricing.",
        "",
        "## November 2, 2026",
        "",
        "* **Gemini 2.5 Pro deprecation**: `gemini-2.5-pro` is deprecated; effective December 1, 2026 requests automatically route to `gemini-3.8-flash`.",
        "* **Gemini 3.8 Flash migration**: New capabilities launched in `gemini-3.8-flash` today.",
      ].join("\n"),
      {
        provider: "gemini",
        sourceUrl: "https://ai.google.dev/gemini-api/docs/changelog.md.txt",
        detectedAt: "2026-11-26T08:00:00Z",
      },
    );
    expect(chgEvents).toHaveLength(3);
    expect(chgEvents[0]).toMatchObject({
      published_at: "2026-11-19",
      category: "new_model",
      models_affected: ["gemini-4-neon"],
    });
    expect(chgEvents[1]).toMatchObject({
      published_at: "2026-11-02",
      category: "deprecation",
      models_affected: ["gemini-2.5-pro"],
    });
    expect(chgEvents[2]).toMatchObject({
      published_at: "2026-11-02",
      category: "new_model",
      models_affected: ["gemini-3.8-flash"],
    });

    const fakeFetch: typeof fetch = async (input) => {
      const parsedUrl = new URL(String(input));
      if (parsedUrl.hostname === "models.dev") {
        return new Response(fixture("models-dev.sample.json"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "raw.githubusercontent.com" &&
        parsedUrl.pathname.endsWith("/model_prices_and_context_window.json")
      ) {
        return new Response(fixture("litellm.sample.json"), { status: 200 });
      }
      if (parsedUrl.hostname === "models.litellm.ai" && parsedUrl.pathname === "/changelog.xml") {
        return new Response(fixture("litellm-rss.sample.xml"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "ai.google.dev" &&
        parsedUrl.pathname.endsWith("/deprecations.md.txt")
      ) {
        return new Response(fixture("gemini-deprecations.sample.md"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "platform.claude.com" &&
        parsedUrl.pathname.endsWith("/model-deprecations.md")
      ) {
        return new Response(fixture("claude-deprecations.sample.md"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "developers.openai.com" &&
        parsedUrl.pathname.endsWith("/deprecations.md")
      ) {
        return new Response(fixture("openai-deprecations.sample.md"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "api-docs.deepseek.com" &&
        parsedUrl.pathname.endsWith("/pricing.md")
      ) {
        return new Response(fixture("deepseek-pricing.sample.md"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "api-docs.deepseek.com" &&
        parsedUrl.pathname.endsWith("/updates.md")
      ) {
        return new Response(fixture("deepseek-updates.sample.md"), { status: 200 });
      }
      if (
        parsedUrl.hostname === "www.alibabacloud.com" &&
        parsedUrl.pathname.endsWith("/newly-released-models.md")
      ) {
        return new Response(
          '<Tabs><Tab title="Singapore">\n### 2026-11-16\n#### qwen4-max-preview\nPreview Qwen 4 release.\n</Tab></Tabs>',
          { status: 200 },
        );
      }
      if (parsedUrl.hostname === "platform.kimi.ai" && parsedUrl.pathname === "/docs/models.md") {
        return new Response(
          "## Multi-modal Model\n| Model Name | Description |\n| - | - |\n| `kimi-k3.1-pro` | 1M context. |\n",
          { status: 200 },
        );
      }
      if (parsedUrl.hostname === "platform.kimi.ai" && parsedUrl.pathname === "/docs/llms.txt") {
        return new Response(
          "- [Kimi K3.1 Pro](https://platform.kimi.ai/docs/guide/kimi-k3-1-pro-quickstart.md): Kimi K3.1 Pro (`kimi-k3.1-pro`) 1M context.",
          { status: 200 },
        );
      }
      return new Response("", { status: 200 });
    };

    const result = await ingestFullCatalog({
      fetchImpl: fakeFetch,
      now: () => new Date("2026-11-26T08:00:00Z"),
    });
    const opus = result.snapshot.models.find((m) => m.canonical_id === "claude-opus-5-5");
    expect(opus?.context_window).toBe(1000000);
    expect(opus?.source_origin).toBe("live_verified");
    expect(result.snapshot.models.some((m) => m.canonical_id === "deepseek-v4.1-flash-1017")).toBe(
      false,
    );
    expect(
      resolveModelMatch(
        "deepseek-v4.1-flash",
        result.snapshot.models,
        new Date("2026-11-26T08:00:00Z"),
      )?.canonical_id,
    ).toBe("deepseek-flash");
    const dsUndatedExact = resolveModelMatchWithStrategy(
      "deepseek-v4.1-flash",
      result.snapshot.models,
      new Date("2026-11-26T08:00:00Z"),
    );
    expect(dsUndatedExact.model?.canonical_id).toBe("deepseek-flash");
    expect(dsUndatedExact.strategy).toBe("exact");
    const dsUndatedNormalized = resolveModelMatchWithStrategy(
      "dashscope/deepseek-v4.1-flash",
      result.snapshot.models,
      new Date("2026-11-26T08:00:00Z"),
    );
    expect(dsUndatedNormalized.model?.canonical_id).toBe("deepseek-flash");
    expect(dsUndatedNormalized.strategy).toBe("normalized");
    expect(
      result.snapshot.models.find((m) => m.canonical_id === "qwen4-max-preview")?.source_origin,
    ).toBe("live_verified");

    // Mention-authority patch must not overwrite existing catalog shutdown_date or official_url
    const kimiFallback = await ingestFullCatalog({
      now: () => new Date("2026-11-26T08:00:00Z"),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "raw.githubusercontent.com") {
          return new Response(
            JSON.stringify({
              "moonshot-v1-8k": {
                litellm_provider: "moonshot",
                deprecation_date: "2026-08-31",
                max_input_tokens: 8192,
              },
            }),
            { status: 200 },
          );
        }
        if (u.hostname === "platform.kimi.ai" && u.pathname === "/docs/llms.txt") {
          return new Response("Legacy moonshot-v1-8k reference.", { status: 200 });
        }
        return new Response("", { status: 404 });
      },
    });
    const moonshot = kimiFallback.snapshot.models.find((m) => m.canonical_id === "moonshot-v1-8k");
    expect(moonshot?.status).toBe("retired");
    expect(moonshot?.shutdown_date).toBe("2026-08-31");
    expect(moonshot?.official_url).toContain("litellm");
    expect(moonshot?.source_origin).toBe("catalog_only");
    expect(kimiFallback.snapshot.events.every((e) => e.published_at <= "2026-11-26")).toBe(true);

    const rssFiltered = parseLiteLlmChangelogRss(
      [
        "<rss><channel>",
        "<item><title>AIHubMix adds gpt-5.4</title><description>gpt-5.4 via AIHubMix</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>GPT-5.4 Pro on GMI Cloud: Supports low reasoning effort disabled</title><description>gpt-5.4-pro</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>GPT-5 Pro on Replicate: Supports low reasoning effort disabled</title><description>gpt-5-pro</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>Kimi K3.1 Pro added on NVIDIA NIM</title><description>kimi-k3.1-pro</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>GPT-5.4 on ChatGPT Subscription: Deprecation source updated</title><description>gpt-5.4</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>Gemini 4 Argon on Vertex AI: Pricing updated</title><description>gemini-4-argon</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>OpenAI GPT-5.4 support</title><description>Missing platform clause gpt-5.4</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>GPT-5 Pro on OpenAI: Supports low reasoning effort disabled</title><description>gpt-5-pro parameter tweak</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>GPT-5.4 added on OpenAI</title><description>Direct openai/gpt-5.4 model added</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>Gemini 2.5 Flash on Google AI Studio: Output cost per image token flex price added</title><description>gemini-2.5-flash pricing</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>Claude Opus 4.5 on Anthropic: Deprecation date added: 2027-01-22</title><description>claude-opus-4-5 deprecated</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>Claude Mythos Preview on Anthropic: Deprecation date removed</title><description>claude-mythos-preview</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "<item><title>Grok Code Fast on xAI: Deprecation date added: 2026-05-15</title><description>grok-code-fast</description><pubDate>Thu, 26 Nov 2026 04:00:00 GMT</pubDate></item>",
        "</channel></rss>",
      ].join(""),
      "2026-11-26T08:00:00Z",
    );
    expect(rssFiltered).toHaveLength(3);
    expect(rssFiltered[0]).toMatchObject({
      provider: "openai",
      category: "new_model",
      confidence: "low",
      models_affected: ["gpt-5.4"],
    });
    expect(rssFiltered[1]).toMatchObject({
      provider: "gemini",
      category: "pricing",
      models_affected: ["gemini-2.5-flash"],
    });
    expect(rssFiltered[2]).toMatchObject({
      provider: "claude",
      category: "deprecation",
      effective_date: "2027-01-22",
      models_affected: ["claude-opus-4-5"],
    });

    expect(
      extractModelIds("Use grok-4.7, glm-5.3, qwen4-max, qwq-plus, or the standalone word qwen.", {
        limit: Number.POSITIVE_INFINITY,
      }),
    ).toEqual(["grok-4.7", "glm-5.3", "qwen4-max", "qwq-plus"]);
    expect(
      extractModelIds("Gateway hosts deepseek-v4-pro alongside qwen3.6-plus and qwq-plus.", {
        allowedPrefixes: /^(?:qwen|qwq)/i,
      }),
    ).toEqual(["qwen3.6-plus", "qwq-plus"]);

    const xaiParsed = parseXaiDocs(
      [
        "| Model | Context | Input / 1M tokens |",
        "| --- | --- | --- |",
        "| grok-4.7 (< 200k prompt tokens) | 500k | $2.00 |",
        "| grok-4.7 (≥ 200k prompt tokens) | 500k | $4.00 |",
        "| Speech to Speech (grok-voice-2.0) — Deprecated | - | $0.08 / min |",
      ].join("\n"),
      [
        "## November",
        "### grok-build-0.1 end of life",
        "`grok-build-0.1` reached end of life on November 19, 2026.",
        "### grok-voice-transcribe-1.0 end of life",
        "All requests are routed to `grok-voice-transcribe-2.0` starting October 2, 2026.",
        "### Month only without year",
        "`grok-4.6` updated on November 3 without explicit year.",
      ].join("\n"),
      "2026-11-27T08:00:00Z",
    );
    const grok47 = xaiParsed.models.find((m) => m.canonical_id === "grok-4.7");
    expect(grok47?.status).toBe("active");
    expect(grok47?.api_constraints).toContain(
      "Long-context tier pricing applies at >= 200k prompt tokens",
    );
    expect(xaiParsed.models.find((m) => m.canonical_id === "grok-voice-2.0")?.status).toBe(
      "deprecated",
    );
    const grokBuild = xaiParsed.models.find((m) => m.canonical_id === "grok-build-0.1");
    expect(grokBuild?.status).toBe("retired");
    expect(grokBuild?.shutdown_date).toBe("2026-11-19");
    expect(
      xaiParsed.models.find((m) => m.canonical_id === "grok-voice-transcribe-1.0")?.replacement_id,
    ).toBe("grok-voice-transcribe-2.0");
    expect(xaiParsed.events).toHaveLength(2);

    const zaiParsed = parseZaiDocs(
      [
        "| Model | Input | Output |",
        "| :- | :- | :- |",
        "| GLM-5.3 | \\$1.4 | \\$4.4 |",
        "> | Model | Input | Output |",
        "> | :- | :- | :- |",
        "> | GLM-4.7-Flash | Free | Free |",
        "> | GLM-Image | \\$0.015 | - |",
      ].join("\n"),
      [
        "**2026-08-26**",
        "GLM-5.3-Flash",
        "* Native visual capabilities for UI coding workflows.",
      ].join("\n"),
      "2026-11-27T08:00:00Z",
    );
    expect(zaiParsed.models.map((m) => m.canonical_id)).toEqual([
      "glm-5.3",
      "glm-4.7-flash",
      "glm-5.3-flash",
    ]);
    expect(zaiParsed.events[0]).toMatchObject({
      provider: "zai",
      category: "new_model",
      published_at: "2026-08-26",
      models_affected: ["glm-5.3-flash"],
    });

    const qwenParsed = parseQwenDocs(
      [
        "# Recommended models İ",
        "<style>.rkb-ask-ai { color: red; }</style>",
        '<CardGroup cols={3}><Card title="qwen4-max">Flagship</Card><Card title="happyoyster-1.0-acting">Roleplay</Card></CardGroup>',
        "<style>.rkb-inline-banner { color: blue; }</style>",
        '<CardGroup cols={3}><Card title="qwen3.8-flash">Fast</Card><Card title="qwen3-rerank">Rerank</Card></CardGroup>',
      ].join("\n"),
      [
        '<Tabs><Tab title="Singapore">',
        "<style>.intl-note { display: none; }</style>",
        "### 2026-11-25",
        "#### decision-model",
        "Business classifier.",
        "### 2026-11-20",
        "#### mindlab/macaron-v1.1-venti-pro",
        "Third-party model.",
        "### 2026-11-16",
        "#### qwen4-max",
        "Flagship Qwen 4 reasoning and coding release.",
        '</Tab><Tab title="US (Virginia)">',
        "### 2026-11-19",
        "#### qwen3.8-us-only",
        "US region only.",
        '</Tab><Tab title="China (Beijing)">',
        "### 2026-11-18",
        "#### qwen3.8-china-only",
        "Beijing region only.",
        "</Tab></Tabs>",
      ].join("\n"),
      [
        "# API compatibility upgrades",
        "<style>.compat-box { padding: 4px; }</style>",
        "## November 2, 2026",
        "<table><tbody><tr><td>Align `max_tokens`</td><td>DashScope API</td><td>Starting with `qwen4-max-preview` / `qwen4-max`, `max_tokens` caps reasoning plus final answer combined.</td></tr></tbody></table>",
      ].join("\n"),
      "2026-11-27T08:00:00Z",
    );
    expect(qwenParsed.models.map((m) => m.canonical_id)).toEqual(["qwen4-max", "qwen3.8-flash"]);
    expect(qwenParsed.events).toHaveLength(2);
    expect(qwenParsed.events[0]).toMatchObject({
      provider: "qwen",
      category: "new_model",
      published_at: "2026-11-16",
      models_affected: ["qwen4-max"],
    });
    expect(qwenParsed.events[1]).toMatchObject({
      provider: "qwen",
      category: "breaking_change",
      severity: "warning",
      published_at: "2026-11-02",
      models_affected: ["qwen4-max-preview", "qwen4-max"],
    });
  });

  it("enforces model ID boundary guards, tiered breaking/deprecation priority, pricing signals, and inherited OpenAI day headings", () => {
    expect(
      extractModelIds(
        "Header experimental-claude-tag-2026-10-21, beta: claude-tag-2026-10-21, anthropic-beta: claude-code-20250219, ft:gpt-4o-mini, openai/gpt-5.4, models/gemini-4-argon, dashscope/qwen4-max, x-ai/grok-4.7, claude-sonnet-4-5-20250929",
        { limit: Number.POSITIVE_INFINITY },
      ),
    ).toEqual(["gpt-5.4", "gemini-4-argon", "qwen4-max", "grok-4.7", "claude-sonnet-4-5-20250929"]);

    const mixedEvents = extractDatedChangelogEvents(
      [
        "## December 1, 2026",
        "",
        "* **Gemini 2.5 Pro deprecation and automatic routing**: `gemini-2.5-pro` is deprecated; effective December 1, 2026 route to `gemini-3.8-flash` and review breaking API changes.",
        "* We’ve removed fast mode for `claude-opus-4-8`.",
        "* We've removed the waitlist for `gpt-6-sol`; it is now generally available.",
        "* `gemini-4-neon` is now available. It does not support audio output.",
        "* GPT-6 Astra (`gpt-6-astra`) does not support custom temperature or top_p values.",
        "* GPT-6 Sol (`gpt-6-sol`): $2 input, $0.20 cached input, and $10 output.",
      ].join("\n"),
      {
        provider: "openai",
        sourceUrl: "https://developers.openai.com/api/docs/changelog.md",
        detectedAt: "2026-12-02T00:00:00Z",
      },
    );
    expect(mixedEvents.map((e) => [e.category, e.severity, e.confidence])).toEqual([
      ["deprecation", "warning", "high"],
      ["breaking_change", "warning", "medium"],
      ["new_model", "info", "medium"],
      ["new_model", "info", "medium"],
      ["breaking_change", "warning", "medium"],
      ["pricing", "info", "medium"],
    ]);

    const openAiEvents = extractDatedChangelogEvents(
      [
        "## November, 2026",
        "",
        "### Nov 24",
        "",
        "Feature · Model: gpt-6.2-astra-healthcare · API: v1/responses",
        "",
        "Released Healthcare model configurations for the Responses API.",
        "",
        "## September, 2026",
        "",
        "### Sep 29",
        "",
        "Update · Model: gpt-6-astra",
        "",
        "Removed parameter `reasoning.none` from `gpt-6-astra` requests.",
      ].join("\n"),
      {
        provider: "openai",
        sourceUrl: "https://developers.openai.com/api/docs/changelog.md",
        detectedAt: "2026-12-02T00:00:00Z",
      },
    );
    expect(openAiEvents).toHaveLength(2);
    expect(openAiEvents[0]).toMatchObject({
      published_at: "2026-11-24",
      category: "new_model",
      models_affected: ["gpt-6.2-astra-healthcare"],
    });
    expect(openAiEvents[1]).toMatchObject({
      published_at: "2026-09-29",
      category: "breaking_change",
      severity: "critical",
      models_affected: ["gpt-6-astra"],
    });
  });

  it("strips active-owned aliases from non-active records per provider without cross-provider stripping (C4 / #35)", async () => {
    const c4Result = await ingestFullCatalog({
      now: () => new Date("2026-11-26T08:00:00Z"),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "models.dev") {
          return new Response(
            JSON.stringify({
              deepseek: {
                models: {
                  "deepseek-flash": {
                    id: "deepseek-flash",
                    canonical_model_id: "deepseek/deepseek-v4.1-flash-1017",
                  },
                  "deepseek-v4-flash": {
                    id: "deepseek-v4-flash",
                    canonical_model_id: "deepseek/deepseek-v4.1-flash-1017",
                  },
                  "deepseek-v4-flash-vision-exp": {
                    id: "deepseek-v4-flash-vision-exp",
                    canonical_model_id: "deepseek/deepseek-v4.1-flash-1017",
                  },
                },
              },
              alibaba: {
                models: {
                  "qwen-legacy-1": {
                    id: "qwen-legacy-1",
                    status: "deprecated",
                    canonical_model_id: "deepseek/deepseek-v4.1-flash-1017",
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        if (
          u.hostname === "raw.githubusercontent.com" &&
          u.pathname.endsWith("/model_prices_and_context_window.json")
        ) {
          return new Response(
            JSON.stringify({
              "deepseek/deepseek-v4-flash": {
                litellm_provider: "deepseek",
                max_input_tokens: 128000,
              },
            }),
            { status: 200 },
          );
        }
        if (u.hostname === "api-docs.deepseek.com" && u.pathname.endsWith("/pricing.md")) {
          return new Response(fixture("deepseek-pricing.sample.md"), { status: 200 });
        }
        return new Response("", { status: 404 });
      },
    });

    const dsFlash = c4Result.snapshot.models.find(
      (m) => m.provider === "deepseek" && m.canonical_id === "deepseek-flash",
    );
    const dsV4Flash = c4Result.snapshot.models.find(
      (m) => m.provider === "deepseek" && m.canonical_id === "deepseek-v4-flash",
    );
    const dsV4FlashVision = c4Result.snapshot.models.find(
      (m) => m.provider === "deepseek" && m.canonical_id === "deepseek-v4-flash-vision-exp",
    );
    const qwenLegacy = c4Result.snapshot.models.find(
      (m) => m.provider === "qwen" && m.canonical_id === "qwen-legacy-1",
    );

    expect(dsFlash?.status).toBe("active");
    expect(dsFlash?.aliases).toContain("deepseek/deepseek-v4.1-flash-1017");

    expect(dsV4Flash?.status).toBe("deprecated");
    expect(dsV4Flash?.aliases).not.toContain("deepseek/deepseek-v4.1-flash-1017");
    expect(dsV4Flash?.aliases).toContain("deepseek/deepseek-v4-flash");

    expect(dsV4FlashVision?.status).toBe("deprecated");
    expect(dsV4FlashVision?.aliases).not.toContain("deepseek/deepseek-v4.1-flash-1017");

    expect(qwenLegacy?.status).toBe("deprecated");
    expect(qwenLegacy?.aliases).toContain("deepseek/deepseek-v4.1-flash-1017");
  });

  it("parses official OpenAI models.md active entries and prevents GPT-6 display-name truncation (R1)", () => {
    const parsedOpenAiModels = parseOpenAiModels(
      [
        "- [GPT-6.3 Astra](/api/docs/models/gpt-6.3-astra.md): Flagship reasoning model",
        "- [GPT-5.2](/api/docs/models/gpt-5.2.md): Previous model",
        "- [gpt-oss-120b](/api/docs/models/gpt-oss-120b.md): Open-weight",
        "- [omni-moderation](/api/docs/models/omni-moderation-latest.md): Moderation",
      ].join("\n"),
      new Set(["gpt-5.2"]),
    );
    expect(parsedOpenAiModels).toEqual([
      {
        canonical_id: "gpt-6.3-astra",
        provider: "openai",
        authority: "explicit",
        display_name: "GPT-6.3 Astra",
        status: "active",
        official_url: "https://developers.openai.com/api/docs/models.md",
      },
    ]);

    const gpt6ChangelogEvents = extractDatedChangelogEvents(
      [
        "## December, 2026",
        "",
        "### Dec 11",
        "",
        "Feature · Model: gpt-6.3-astra · API: v1/responses · API: v1/chat/completions",
        "",
        "[GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) is available in the Responses API and Chat Completions for complex coding. See how to [migrate from GPT-6.2 Astra](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.3-astra#gpt-6.3-astra-migration-quickstart).",
        "",
        "### Dec 11",
        "",
        "Feature · Model: gpt-6.3-astra-healthcare · Model: gpt-6.1-terra-healthcare · Model: gpt-6-luna-healthcare · API: v1/responses",
        "",
        "Eligible customers can now use Healthcare model configurations for GPT-6.3 Astra, GPT-6.1 Terra, and GPT-6 Luna in the Responses API.",
      ].join("\n"),
      {
        provider: "openai",
        sourceUrl: "https://developers.openai.com/api/docs/changelog.md",
        detectedAt: "2026-12-13T08:00:00Z",
      },
    );
    expect(gpt6ChangelogEvents).toHaveLength(2);
    expect(gpt6ChangelogEvents[0]).toMatchObject({
      published_at: "2026-12-11",
      category: "new_model",
      confidence: "medium",
      models_affected: ["gpt-6.3-astra"],
    });
    expect(gpt6ChangelogEvents[1]?.category).toBe("new_model");
    expect(gpt6ChangelogEvents[1]?.models_affected).not.toContain("gpt-6.3");
    expect(gpt6ChangelogEvents[1]?.models_affected).not.toContain("gpt-6.1");
    expect(gpt6ChangelogEvents[1]?.models_affected).not.toContain("gpt-6");
    expect(gpt6ChangelogEvents[1]?.models_affected).toContain("gpt-6.3-astra-healthcare");
  });

  it("ingests Alibaba model-depreciation.md lifecycle tables while preserving non-US regional active models (R2)", () => {
    const depParsed = parseQwenDocs(
      '<CardGroup cols={3}><Card title="qwen3.6-flash">Fast</Card><Card title="qwen-max">Legacy</Card></CardGroup>',
      '<Tabs><Tab title="Singapore">\n### 2026-11-16\n#### qwen4-max-preview\nPreview Qwen 4 release.\n</Tab></Tabs>',
      "",
      "2026-12-13T08:00:00Z",
      [
        "## Planned offline models",
        "| Date | Model ID | Announcement |",
        "| --- | --- | --- |",
        '| <span className="retirement-date">March 1, 2027 (UTC+8)</span> | qwen-max, qwen3.6-flash (US deployment mode in US East (Virginia) only) | [Notice](https://www.alibabacloud.com/en/notice/detail?_p_lc=1&id=2345) |',
        "",
        "## Retired models",
        "| Date | Model ID | Announcement |",
        "| --- | --- | --- |",
        '| <span className="retirement-date">November 25, 2026</span> | qwen4-max-preview (requests using the original model ID are automatically routed to qwen4-max) | [Notice](https://www.alibabacloud.com/en/notice/detail?_p_lc=1&id=2074) |',
        '| <span className="retirement-date">October 10, 2026</span> | qwen-plus-legacy | [Notice](https://www.alibabacloud.com/en/notice/detail?_p_lc=1&id=1841) |',
      ].join("\n"),
    );

    expect(depParsed.models.find((m) => m.canonical_id === "qwen-max")).toMatchObject({
      status: "deprecated",
      shutdown_date: "2027-03-01",
      replacement_id: null,
      official_url: QWEN_DEPRECIATION_MD_URL,
    });
    expect(depParsed.models.find((m) => m.canonical_id === "qwen3.6-flash")).toMatchObject({
      status: "active",
    });
    expect(depParsed.models.find((m) => m.canonical_id === "qwen4-max-preview")).toMatchObject({
      status: "retired",
      shutdown_date: "2026-11-25",
      replacement_id: "qwen4-max",
      official_url: QWEN_DEPRECIATION_MD_URL,
    });
    expect(depParsed.models.find((m) => m.canonical_id === "qwen-plus-legacy")).toMatchObject({
      status: "retired",
      shutdown_date: "2026-10-10",
      createIfMissing: false,
    });
    expect(depParsed.events.some((e) => e.id.includes("_dep_"))).toBe(false);
  });

  it("prevents sibling active or deprecated records from hijacking another active canonical_id via aggregator aliases (T4)", async () => {
    const hijackResult = await ingestFullCatalog({
      now: () => new Date("2026-12-13T08:00:00Z"),
      fetchImpl: async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "models.dev") {
          return new Response(
            JSON.stringify({
              openai: {
                models: {
                  "gpt-5.6": {
                    id: "gpt-5.6",
                    canonical_model_id: "openai/gpt-5.6-sol",
                  },
                  "gpt-5.6-sol": {
                    id: "gpt-5.6-sol",
                    canonical_model_id: "openai/gpt-5.6-sol",
                  },
                  "gpt-daybreak-red-latest": {
                    id: "gpt-daybreak-red-latest",
                    status: "deprecated",
                    canonical_model_id: "openai/gpt-5.6-cyber",
                  },
                  "gpt-5.6-cyber": {
                    id: "gpt-5.6-cyber",
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response("", { status: 404 });
      },
    });

    const gpt56 = hijackResult.snapshot.models.find(
      (m) => m.provider === "openai" && m.canonical_id === "gpt-5.6",
    );
    const gpt56Sol = hijackResult.snapshot.models.find(
      (m) => m.provider === "openai" && m.canonical_id === "gpt-5.6-sol",
    );
    const daybreakRed = hijackResult.snapshot.models.find(
      (m) => m.provider === "openai" && m.canonical_id === "gpt-daybreak-red-latest",
    );

    expect(gpt56?.aliases).not.toContain("openai/gpt-5.6-sol");
    expect(gpt56Sol?.aliases).toContain("openai/gpt-5.6-sol");
    expect(daybreakRed?.aliases).not.toContain("openai/gpt-5.6-cyber");

    const now = new Date("2026-12-13T08:00:00Z");
    expect(
      resolveModelMatchWithStrategy("openai/gpt-5.6-sol", hijackResult.snapshot.models, now),
    ).toMatchObject({
      model: { canonical_id: "gpt-5.6-sol" },
      strategy: "normalized",
    });
    expect(
      resolveModelMatchWithStrategy("openai/gpt-5.6-cyber", hijackResult.snapshot.models, now),
    ).toMatchObject({
      model: { canonical_id: "gpt-5.6-cyber" },
      strategy: "normalized",
    });
  });

  it("falls back to linear HTML tables for Gemini deprecations and handles malformed HTML cleanly", () => {
    const htmlDep = [
      "## Gemini 4 Argon models",
      "<!-- <table><tr><th>Ignored</th></tr><tr><td>fake</td></tr></table> -->",
      "<script>const x = '<table><tr><th>Model</th></tr><tr><td>gemini-fake</td></tr></table>';</script>",
      '<table class="devsite-table">',
      "  <thead>",
      '    <tr><th scope="col">Model</th><th scope="col">Release date</th><th scope="col">Shutdown date</th><th scope="col">Recommended replacement</th></tr>',
      "  </thead>",
      "  <tbody>",
      "    <tr>",
      "      <td><code>gemini-4-argon</code></td>",
      "      <td>March 1, 2026</td>",
      "      <td>December 15, 2026</td>",
      '      <td><a href="https://ai.google.dev/gemini-api/docs/models#gemini-4-carbon"><code>gemini-4-carbon</code></a> (effective December 15, 2026, requests &lt; 200k tokens automatically route to <code>gemini-4-carbon</code>)</td>',
      "    </tr>",
      "  </tbody>",
      "</table>",
    ].join("\n");

    const parsedHtml = parseGeminiDeprecations(
      htmlDep,
      "2026-12-15T08:00:00Z",
      new Date("2026-12-15T08:00:00Z"),
    );
    expect(parsedHtml.models).toEqual([
      {
        canonical_id: "gemini-4-argon",
        provider: "gemini",
        status: "retired",
        deprecation_date: null,
        shutdown_date: "2026-12-15",
        replacement_id: "gemini-4-carbon",
        api_constraints: [
          "gemini-4-carbon (effective December 15, 2026, requests < 200k tokens automatically route to gemini-4-carbon )",
        ],
        official_url: "https://ai.google.dev/gemini-api/docs/deprecations.md.txt",
      },
    ]);
    expect(parsedHtml.events).toHaveLength(1);
    expect(parsedHtml.events[0]).toMatchObject({
      id: "evt_gemini_dep_gemini-4-argon_20261215",
      severity: "critical",
      published_at: "2026-12-15",
      effective_date: "2026-12-15",
    });

    const malformed = `<table><tr><th>Model</th><th>Shutdown date</th></tr><tr><td>< 200k gemini-2.5-pro${"<td".repeat(5000)}`;
    const start = Date.now();
    const malformedTables = parseHtmlTables(malformed);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(malformedTables[0]?.rows[0]?.Model).toContain("< 200k gemini-2.5-pro");
  });

  it("strips Google {#MM-DD-YYYY} changelog heading anchors and ignores hypothetical SDK beta breaking-change caveats", () => {
    expect(parseFlexibleDate("December 18, 2026 {#12-18-2026}")).toBe("2026-12-18");

    const editorialDates = extractEditorialDeprecationDates(
      [
        "## December 15, 2026 {#12-15-2026}",
        "",
        "* **Gemini 4 Argon deprecation**: `gemini-4-argon` is deprecated; requests route to `gemini-4-carbon`.",
      ].join("\n"),
      "2026-12-20",
    );
    expect(editorialDates.get("gemini-4-argon")).toBe("2026-12-15");

    const events = extractDatedChangelogEvents(
      [
        "## December 18, 2026 {#12-18-2026}",
        "",
        "* **Gemini Helium (`gemini-helium`) generally available (GA)**: Released `gemini-helium` succeeding `gemini-4-hydrogen`.",
        "",
        "## December 16, 2026 {#12-16-2026}",
        "",
        "* We've launched the Rust SDK in public beta. Until version 1.0, minor releases can include breaking changes.",
        "* Beta SDK support for `gemini-helium` is available. Minor releases may introduce breaking changes.",
        "* The new SDK and CLI versions also have breaking changes for `claude-sonnet-4-5` requests.",
      ].join("\n"),
      {
        provider: "gemini",
        sourceUrl: "https://ai.google.dev/gemini-api/docs/changelog.md.txt",
        detectedAt: "2026-12-20T08:00:00Z",
      },
    );

    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({
      published_at: "2026-12-18",
      category: "new_model",
      models_affected: ["gemini-helium", "gemini-4-hydrogen"],
    });
    expect(events[1]).toMatchObject({
      published_at: "2026-12-16",
      category: "new_model",
      severity: "info",
      models_affected: ["gemini-helium"],
    });
    expect(events[2]).toMatchObject({
      published_at: "2026-12-16",
      category: "breaking_change",
      severity: "critical",
      models_affected: ["claude-sonnet-4-5"],
    });

    expect(
      classifyUpdateText(
        "We've launched the Rust SDK in public beta. Until version 1.0, minor releases can include breaking changes.",
      ),
    ).toMatchObject({ category: "new_model", severity: "info" });
    expect(
      classifyUpdateText("The new SDK and CLI versions also have breaking changes."),
    ).toMatchObject({ category: "breaking_change", severity: "critical" });

    const multiAnchorEvents = extractDatedChangelogEvents(
      [
        "## December 18, 2026 {#12-18-2026} {% id=dec-18 %}",
        "",
        "* **Gemini Helium (`gemini-helium`) GA**: Released `gemini-helium` today.",
      ].join("\n"),
      {
        provider: "gemini",
        sourceUrl: "https://ai.google.dev/gemini-api/docs/changelog.md.txt",
        detectedAt: "2026-12-20T08:00:00Z",
      },
    );
    expect(multiAnchorEvents).toHaveLength(1);
    expect(multiAnchorEvents[0]?.published_at).toBe("2026-12-18");
  });

  it("parses changelog headings and brace anchors in linear time under adversarial inputs", () => {
    const adversarialDoc = [
      `## ${"a".repeat(50_000)}${" ".repeat(50_000)}`,
      `## ${"{#a} ".repeat(20_000)}`,
      `## ${"{% ".repeat(20_000)}`,
      `### December 18, 2026 ${"{#12-18-2026}".repeat(500)}`,
      "* **Gemini Helium (`gemini-helium`) GA**: Released `gemini-helium` today.",
    ].join("\n");

    const start = Date.now();
    const events = extractDatedChangelogEvents(adversarialDoc, {
      provider: "gemini",
      sourceUrl: "https://ai.google.dev/gemini-api/docs/changelog.md.txt",
      detectedAt: "2026-12-20T08:00:00Z",
    });
    const editorial = extractEditorialDeprecationDates(adversarialDoc, "2026-12-20");
    expect(parseFlexibleDate(`December 18, 2026 ${"{% ".repeat(10_000)}`)).toBeNull();
    expect(stripMarkdownNoise(`text ${"{#".repeat(10_000)}`)).toContain("text");
    expect(Date.now() - start).toBeLessThan(200);
    expect(events).toHaveLength(1);
    expect(events[0]?.published_at).toBe("2026-12-18");
    expect(editorial.size).toBe(0);
  });

  it("parses h4 dated OpenAI changelog headings across h3 year sections without leaking #### prefixes", () => {
    const h4Changelog = [
      "## What's new",
      "### GPT-6.3 Astra",
      "",
      "## Changelog",
      "",
      "### December, 2026",
      "",
      "#### Dec 21",
      "",
      "Feature · Model: gpt-6.2-cyber · API: v1/responses",
      "",
      "Organizations approved for [GPT-6.2 Cyber](https://developers.openai.com/api/docs/models/gpt-6.2-cyber) can use the Responses API.",
      "",
      "#### Dec 18",
      "",
      "Feature · Model: gpt-live-1.2 · API: v1/live/sessions",
      "",
      "GPT-Live-1.2 accepts live video input during a voice conversation.",
      "",
      "### November, 2025",
      "",
      "#### Nov 24",
      "",
      "Update · Model: gpt-4o · `gpt-4o` is deprecated; route to `gpt-6.3-astra`.",
    ].join("\n");

    const h4Events = extractDatedChangelogEvents(h4Changelog, {
      provider: "openai",
      sourceUrl: "https://developers.openai.com/api/docs/changelog.md",
      detectedAt: "2026-12-25T08:00:00Z",
    });
    expect(h4Events).toHaveLength(3);
    expect(h4Events[0]).toMatchObject({
      published_at: "2026-12-21",
      category: "new_model",
      models_affected: ["gpt-6.2-cyber"],
    });
    expect(h4Events[1]).toMatchObject({
      published_at: "2026-12-18",
      category: "new_model",
      models_affected: ["gpt-live-1.2"],
    });
    expect(h4Events[2]).toMatchObject({
      published_at: "2025-11-24",
      category: "deprecation",
      models_affected: ["gpt-4o"],
    });
    for (const evt of h4Events) {
      expect(evt.title.startsWith("#")).toBe(false);
      expect(evt.agent_summary.startsWith("#")).toBe(false);
    }

    expect(stripMarkdownNoise("#### Subheading note for `gpt-6.3-astra`")).toBe(
      "Subheading note for gpt-6.3-astra",
    );

    const h4Editorial = extractEditorialDeprecationDates(h4Changelog, "2026-12-25");
    expect(h4Editorial.get("gpt-4o")).toBe("2025-11-24");
  });

  it("transitions Kimi deprecated rows to retired with critical severity on or after shutdownDate", () => {
    const modelsMd = [
      "## Deprecated Models",
      "| Model Name | Description |",
      "| - | - |",
      "| `kimi-k2.6` | Deprecation expected in late December 2026 |",
      "| `kimi-k2.7-code` | Deprecation expected in late December 2026 |",
      "| `kimi-k2.7-code-highspeed` | Deprecation expected in late December 2026 |",
    ].join("\n");

    const before = parseKimiDocs("", "October 31, 2026 notice.", "2026-12-30T23:59:59Z", modelsMd);
    for (const id of ["kimi-k2.6", "kimi-k2.7-code", "kimi-k2.7-code-highspeed"]) {
      expect(before.models.find((m) => m.canonical_id === id)).toMatchObject({
        status: "deprecated",
        shutdown_date: "2026-12-31",
        replacement_id: "kimi-k3.1-pro",
      });
      expect(before.events.find((e) => e.models_affected.includes(id))).toMatchObject({
        severity: "warning",
      });
    }

    const onEol = parseKimiDocs("", "October 31, 2026 notice.", "2026-12-31T00:00:00Z", modelsMd);
    for (const id of ["kimi-k2.6", "kimi-k2.7-code", "kimi-k2.7-code-highspeed"]) {
      expect(onEol.models.find((m) => m.canonical_id === id)).toMatchObject({
        status: "retired",
        shutdown_date: "2026-12-31",
        replacement_id: "kimi-k3.1-pro",
      });
      expect(onEol.events.find((e) => e.models_affected.includes(id))).toMatchObject({
        severity: "critical",
        title: `${id} retired on 2026-12-31`,
      });
    }
  });
});
