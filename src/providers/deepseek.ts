import { fetchResource } from "../http/fetcher.js";
import {
  classifyUpdateText,
  DEPRECATION_SIGNAL_REGEX,
  extractModelIds,
  minIsoDate,
  type ProviderAdapter,
  type ProviderIngestionResult,
  type ProviderModelPatch,
  parseFlexibleDate,
  stripHtmlToText,
  stripMarkdownNoise,
  stripReplacementClauses,
} from "../registry/providers.js";
import type { UpdateEvent } from "../schema/models.js";
import type { HttpCacheMetadata } from "../store/cache.js";

export const DEEPSEEK_PRICING_MD_URL = "https://api-docs.deepseek.com/quick_start/pricing.md";
export const DEEPSEEK_UPDATES_MD_URL = "https://api-docs.deepseek.com/updates.md";
export const DEEPSEEK_UPDATES_URL = "https://api-docs.deepseek.com/updates";

function parseDeepSeekPricingMarkdown(pricingMd: string): ProviderModelPatch[] {
  const activeCols: Array<{ colIdx: number; id: string; aliases: Set<string> }> = [];
  let inModelTable = false;

  for (const rawLine of pricingMd.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("|")) {
      if (inModelTable && trimmed !== "") {
        inModelTable = false;
      }
      continue;
    }
    if (/^\|[\s:|-]+\|?$/.test(trimmed)) {
      continue;
    }

    const cells = trimmed
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
    const rowLabel = (cells[0] ?? "").toUpperCase();

    if (rowLabel === "MODEL") {
      inModelTable = true;
      for (let colIdx = 1; colIdx < cells.length; colIdx += 1) {
        const modelId = extractModelIds(cells[colIdx] ?? "", {
          limit: 1,
          allowedPrefixes: /^deepseek-/i,
        })[0];
        if (modelId && !activeCols.some((c) => c.id === modelId)) {
          activeCols.push({ colIdx, id: modelId, aliases: new Set<string>() });
        }
      }
      continue;
    }

    if (inModelTable && rowLabel === "MODEL VERSION") {
      for (const col of activeCols) {
        const versionId = extractModelIds(cells[col.colIdx] ?? "", {
          limit: 1,
          allowedPrefixes: /^deepseek-/i,
        })[0];
        if (versionId && versionId !== col.id) {
          col.aliases.add(versionId);
        }
      }
    }
  }

  const patches: ProviderModelPatch[] = [];
  const activeAndAliasIds = new Set<string>();
  for (const col of activeCols) {
    activeAndAliasIds.add(col.id);
    for (const alias of col.aliases) {
      activeAndAliasIds.add(alias);
    }
    patches.push({
      canonical_id: col.id,
      provider: "deepseek",
      authority: "explicit",
      aliases: [...col.aliases],
      status: "active",
      official_url: DEEPSEEK_PRICING_MD_URL,
    });
  }

  // Footnote (1): legacy names still accepted via automatic routing
  for (const rawLine of pricingMd.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!/legacy\s+names?\b/i.test(trimmed) || !/\bare\s+still\s+accepted\b/i.test(trimmed)) {
      continue;
    }
    const useMatch = /\buse\s+`?(deepseek-[a-z0-9._-]+)`?\s+as\s+the\s+model\s+name/i.exec(trimmed);
    const replacementId = useMatch?.[1]?.toLowerCase() ?? "deepseek-flash";
    const legacyMatch = /\blegacy\s+names?\b(.+?)\bare\s+still\s+accepted\b/i.exec(trimmed);
    const legacyIds = extractModelIds(legacyMatch?.[1] ?? "", {
      limit: Number.POSITIVE_INFINITY,
      allowedPrefixes: /^deepseek-/i,
    });
    const cleanNote = stripMarkdownNoise(trimmed).replace(/^\(\d+\)\s*/, "");

    for (const legacyId of legacyIds) {
      if (activeAndAliasIds.has(legacyId)) continue;
      patches.push({
        canonical_id: legacyId,
        provider: "deepseek",
        authority: "explicit",
        status: "deprecated",
        deprecation_date: null,
        shutdown_date: null,
        replacement_id: replacementId,
        api_constraints: [cleanNote.slice(0, 220)],
        official_url: DEEPSEEK_PRICING_MD_URL,
      });
    }
  }

  return patches;
}

export function parseDeepSeekDocs(
  pricingMd: string,
  updatesMd: string,
  detectedAt: string,
): { models: ProviderModelPatch[]; events: UpdateEvent[] } {
  const modelMap = new Map<string, ProviderModelPatch>();
  for (const patch of parseDeepSeekPricingMarkdown(pricingMd)) {
    modelMap.set(patch.canonical_id, patch);
  }

  const events: UpdateEvent[] = [];
  const todayIso = detectedAt.slice(0, 10);
  let currentDate: string | null = null;
  let currentTitle: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (!currentDate || events.length >= 15) return;
    const rawBody = buffer.join(" ").replace(/\s+/g, " ").trim();
    const cleanedBody = stripMarkdownNoise(rawBody);
    const cleanTitle = stripMarkdownNoise(currentTitle ?? "");
    const combinedRaw = `${currentTitle ?? ""} ${rawBody}`.trim();
    const combinedClean = `${cleanTitle} ${cleanedBody}`.replace(/\s+/g, " ").trim();
    if (combinedClean.length < 20) return;

    const title = cleanTitle || combinedClean.slice(0, 90);
    const { category, severity, confidence } = classifyUpdateText(combinedClean, title);

    for (const sentence of rawBody.split(/(?<=[.!?])\s+/)) {
      if (!DEPRECATION_SIGNAL_REGEX.test(sentence)) continue;
      const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(sentence);
      if (!isoMatch) continue;
      const shutdownIso = isoMatch[1];
      const isRetired = shutdownIso <= todayIso;
      for (const id of extractModelIds(stripReplacementClauses(sentence), {
        limit: Number.POSITIVE_INFINITY,
        allowedPrefixes: /^deepseek-/i,
      })) {
        const existing = modelMap.get(id);
        if (existing?.status !== "active") {
          modelMap.set(id, {
            canonical_id: id,
            provider: "deepseek",
            authority: "explicit",
            status: isRetired ? "retired" : "deprecated",
            deprecation_date: null,
            shutdown_date: shutdownIso,
            replacement_id: null,
            official_url: DEEPSEEK_UPDATES_MD_URL,
          });
        }
      }
    }

    const models = extractModelIds(combinedRaw, {
      limit: Number.POSITIVE_INFINITY,
      allowedPrefixes: /^deepseek-/i,
    });
    if (category === "new_model" && models.length === 0) {
      return;
    }

    const periodIdx = cleanedBody.search(/[.!?](\s|$)/);
    const first = periodIdx > 0 ? cleanedBody.slice(0, periodIdx + 1) : cleanedBody || cleanTitle;
    const summary = first.length <= 220 ? first : `${first.slice(0, 217)}...`;
    const slugTail = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 44);
    const publishedAt = minIsoDate(currentDate, todayIso);

    events.push({
      id: `evt_deepseek_${publishedAt.replace(/-/g, "")}_${slugTail}`,
      slug: `deepseek-${publishedAt}-${slugTail}`,
      provider: "deepseek",
      category,
      severity,
      confidence,
      models_affected: models,
      title: title.slice(0, 90),
      agent_summary: summary,
      evidence_quote: summary.slice(0, 200),
      source_url: DEEPSEEK_UPDATES_MD_URL,
      published_at: publishedAt,
      detected_at: detectedAt,
    });
  };

  for (const rawLine of updatesMd.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const dateMatch = /^##\s*Date:\s*(\d{4}-\d{2}-\d{2})$/i.exec(trimmed);
    if (dateMatch) {
      flush();
      currentDate = parseFlexibleDate(dateMatch[1]);
      currentTitle = null;
      buffer = [];
      continue;
    }
    if (!currentDate) continue;

    const subMatch = /^###\s+(.+)$/.exec(trimmed);
    if (subMatch) {
      flush();
      currentTitle = subMatch[1].trim();
      buffer = [];
      continue;
    }
    if (trimmed && !/^---+$|^\*\*\*+$/.test(trimmed)) {
      buffer.push(trimmed);
    }
  }
  flush();

  return { models: [...modelMap.values()], events };
}

export function parseDeepSeekUpdatesHtml(
  html: string,
  detectedAt: string,
): { models: ProviderModelPatch[]; events: UpdateEvent[] } {
  const plain = stripHtmlToText(html, true);

  const lines = plain
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const events: UpdateEvent[] = [];
  const modelMap = new Map<string, ProviderModelPatch>();

  let currentDate: string | null = null;
  let currentTitle: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    if (!currentDate || buffer.length === 0 || events.length >= 15) return;
    const text = buffer.join(" ").replace(/\s+/g, " ").trim();
    if (text.length < 20) return;

    const title = currentTitle ?? text.slice(0, 85);
    const { category, severity } = classifyUpdateText(`${title} ${text}`);
    const detectedIso = detectedAt.slice(0, 10);

    for (const sentence of text.split(/(?<=[.!?])\s+/)) {
      if (!/\b(discontinu\w*|deprecat\w*|retir\w*|shut\s*down)\b/i.test(sentence)) continue;
      const isoMatch = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(sentence);
      if (!isoMatch) continue;
      const shutdownIso = isoMatch[1];
      const isRetired = shutdownIso <= detectedIso;
      for (const id of extractModelIds(sentence, { limit: Number.POSITIVE_INFINITY })) {
        const existing = modelMap.get(id);
        if (existing?.authority !== "explicit") {
          modelMap.set(id, {
            canonical_id: id,
            provider: "deepseek",
            authority: "explicit",
            status: isRetired ? "retired" : "deprecated",
            deprecation_date: null,
            shutdown_date: shutdownIso,
            replacement_id: null,
            official_url: DEEPSEEK_UPDATES_URL,
          });
        }
      }
    }

    const models = extractModelIds(`${title} ${text}`, { limit: Number.POSITIVE_INFINITY });
    for (const id of models) {
      if (!modelMap.has(id)) {
        modelMap.set(id, {
          canonical_id: id,
          provider: "deepseek",
          authority: "mention",
          status: "active",
          official_url: DEEPSEEK_UPDATES_URL,
        });
      }
    }

    const periodIdx = text.search(/[.!?](\s|$)/);
    const first = periodIdx > 0 ? text.slice(0, periodIdx + 1) : text;
    const summary = first.length <= 220 ? first : `${first.slice(0, 217)}...`;
    const slugTail = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 44);

    events.push({
      id: `evt_deepseek_${currentDate.replace(/-/g, "")}_${slugTail}`,
      slug: `deepseek-${currentDate}-${slugTail}`,
      provider: "deepseek",
      category,
      severity,
      confidence: "medium",
      models_affected: models,
      title,
      agent_summary: summary,
      evidence_quote: summary.slice(0, 200),
      source_url: DEEPSEEK_UPDATES_URL,
      published_at: minIsoDate(currentDate, detectedIso),
      detected_at: detectedAt,
    });
  };

  for (const line of lines) {
    const dateMatch = /^Date:\s*(\d{4}-\d{2}-\d{2})$/i.exec(line);
    if (dateMatch) {
      flush();
      currentDate = parseFlexibleDate(dateMatch[1]);
      currentTitle = null;
      buffer = [];
      continue;
    }
    if (!currentDate) continue;

    if (!currentTitle && line.length > 8 && line.length < 120) {
      currentTitle = line;
      continue;
    }
    buffer.push(line);
  }
  flush();

  return { models: [...modelMap.values()], events };
}

export const deepseekAdapter: ProviderAdapter = {
  id: "deepseek",
  displayName: "DeepSeek",
  primaryUrls: [DEEPSEEK_PRICING_MD_URL, DEEPSEEK_UPDATES_MD_URL],
  async ingest(options): Promise<ProviderIngestionResult> {
    const now = options?.now ? options.now() : new Date();
    const detectedAt = now.toISOString();
    const sources: Record<string, HttpCacheMetadata> = {};

    const [pricingRes, updatesRes] = await Promise.allSettled([
      fetchResource(DEEPSEEK_PRICING_MD_URL, {
        accept: "text/markdown, text/plain",
        maxBytes: 2 * 1024 * 1024,
        fetchImpl: options?.fetchImpl,
      }),
      fetchResource(DEEPSEEK_UPDATES_MD_URL, {
        accept: "text/markdown, text/plain",
        maxBytes: 2 * 1024 * 1024,
        fetchImpl: options?.fetchImpl,
      }),
    ]);

    const pricingMd =
      pricingRes.status === "fulfilled" && pricingRes.value.body ? pricingRes.value.body : "";
    const updatesMd =
      updatesRes.status === "fulfilled" && updatesRes.value.body ? updatesRes.value.body : "";

    if (pricingRes.status === "fulfilled" && pricingRes.value.body) {
      sources[DEEPSEEK_PRICING_MD_URL] = {
        etag: pricingRes.value.etag,
        lastModified: pricingRes.value.lastModified,
        sha256: pricingRes.value.sha256,
      };
    }
    if (updatesRes.status === "fulfilled" && updatesRes.value.body) {
      sources[DEEPSEEK_UPDATES_MD_URL] = {
        etag: updatesRes.value.etag,
        lastModified: updatesRes.value.lastModified,
        sha256: updatesRes.value.sha256,
      };
    }

    if (!pricingMd && !updatesMd) {
      return { provider: "deepseek", models: [], events: [], sources };
    }

    const parsed = parseDeepSeekDocs(pricingMd, updatesMd, detectedAt);
    return { provider: "deepseek", models: parsed.models, events: parsed.events, sources };
  },
};
