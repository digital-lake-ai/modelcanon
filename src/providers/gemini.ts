import { fetchResource } from "../http/fetcher.js";
import {
  extractDatedChangelogEvents,
  extractEditorialDeprecationDates,
  extractModelIds,
  type ProviderAdapter,
  type ProviderIngestionResult,
  type ProviderModelPatch,
  parseFlexibleDate,
  parseHtmlTables,
  parseMarkdocTables,
  stripMarkdownNoise,
} from "../registry/providers.js";
import type { UpdateEvent } from "../schema/models.js";
import type { HttpCacheMetadata } from "../store/cache.js";

export const GEMINI_MODELS_URL = "https://aistudio.google.com/docs/models";
export const GEMINI_DEPRECATIONS_URL = "https://ai.google.dev/gemini-api/docs/deprecations.md.txt";
export const GEMINI_CHANGELOG_URL = "https://ai.google.dev/gemini-api/docs/changelog.md.txt";
export const GEMINI_LLMS_URL = "https://ai.google.dev/gemini-api/docs/llms.txt";

export function parseGeminiDeprecations(
  markdown: string,
  detectedAt: string,
  now: Date = new Date(detectedAt),
  changelogMarkdown: string = "",
): { models: ProviderModelPatch[]; events: UpdateEvent[] } {
  const models: ProviderModelPatch[] = [];
  const events: UpdateEvent[] = [];
  const markdocTables = parseMarkdocTables(markdown);
  const tables = [...markdocTables, ...parseHtmlTables(markdown)];
  const todayIso = detectedAt.slice(0, 10);
  const editorialDates = changelogMarkdown
    ? extractEditorialDeprecationDates(changelogMarkdown, todayIso)
    : new Map<string, string>();

  for (const table of tables) {
    for (const row of table.rows) {
      const modelCell = row.Model ?? row["Model ID"] ?? row["Model name"] ?? "";
      const shutdownCell = row["Shutdown date"] ?? row["Shutdown Date"] ?? "";
      const replacementCell =
        row["Recommended replacement"] ?? row["Recommended Replacement"] ?? "";
      const modelIds = extractModelIds(modelCell);
      if (modelIds.length === 0) continue;

      const shutdownIso = parseFlexibleDate(shutdownCell);
      const isRetired =
        shutdownIso !== null && Date.parse(`${shutdownIso}T00:00:00Z`) <= now.getTime();
      const status = isRetired ? "retired" : shutdownIso ? "deprecated" : "active";
      const replacementIds = extractModelIds(replacementCell);
      const replacementId = replacementIds[0] ?? null;

      const constraints: string[] = [];
      if (/automatically route/i.test(replacementCell)) {
        constraints.push(stripMarkdownNoise(replacementCell));
      }

      for (const id of modelIds) {
        models.push({
          canonical_id: id,
          provider: "gemini",
          status,
          deprecation_date: null,
          shutdown_date: shutdownIso,
          replacement_id: replacementId,
          api_constraints: constraints,
          official_url: status === "active" ? GEMINI_MODELS_URL : GEMINI_DEPRECATIONS_URL,
        });
      }

      if (shutdownIso) {
        const shutdownMs = Date.parse(`${shutdownIso}T00:00:00Z`);
        const withinHorizon =
          shutdownIso <= todayIso || shutdownMs - now.getTime() <= 180 * 86_400_000;
        if (withinHorizon) {
          const editorialDate =
            modelIds
              .map((id) => editorialDates.get(id))
              .filter((d): d is string => typeof d === "string" && d <= shutdownIso)
              .sort()
              .pop() ?? null;
          const publishedAt = editorialDate ?? (shutdownIso <= todayIso ? shutdownIso : null);
          if (!publishedAt) {
            continue;
          }

          const cleanReplacement = stripMarkdownNoise(replacementCell);
          events.push({
            id: `evt_gemini_dep_${modelIds[0]}_${shutdownIso.replace(/-/g, "")}`,
            slug: `gemini-${modelIds[0]}-shutdown-${shutdownIso}`,
            provider: "gemini",
            category: "deprecation",
            severity: isRetired ? "critical" : "warning",
            confidence: "high",
            models_affected: modelIds,
            title: `${modelIds[0]} scheduled for shutdown on ${shutdownIso}`,
            agent_summary: `${modelIds[0]} shutdown date is ${shutdownIso}; replacement: ${replacementId ?? (cleanReplacement || "see docs")}.`,
            evidence_quote:
              `${modelIds[0]} | Shutdown: ${shutdownIso} | Replacement: ${cleanReplacement}`.slice(
                0,
                200,
              ),
            source_url: GEMINI_DEPRECATIONS_URL,
            published_at: publishedAt,
            effective_date: shutdownIso,
            detected_at: detectedAt,
          });
        }
      }
    }
  }

  return { models, events };
}

export const geminiAdapter: ProviderAdapter = {
  id: "gemini",
  displayName: "Google Gemini",
  primaryUrls: [GEMINI_MODELS_URL, GEMINI_DEPRECATIONS_URL, GEMINI_CHANGELOG_URL, GEMINI_LLMS_URL],
  async ingest(options): Promise<ProviderIngestionResult> {
    const now = options?.now ? options.now() : new Date();
    const detectedAt = now.toISOString();
    const sources: Record<string, HttpCacheMetadata> = {};

    const [depRes, chgRes] = await Promise.allSettled([
      fetchResource(GEMINI_DEPRECATIONS_URL, {
        accept: "text/markdown, text/plain",
        maxBytes: 2 * 1024 * 1024,
        fetchImpl: options?.fetchImpl,
      }),
      fetchResource(GEMINI_CHANGELOG_URL, {
        accept: "text/markdown, text/plain",
        maxBytes: 2 * 1024 * 1024,
        fetchImpl: options?.fetchImpl,
      }),
    ]);

    const models: ProviderModelPatch[] = [];
    const events: UpdateEvent[] = [];
    const depBody = depRes.status === "fulfilled" && depRes.value.body ? depRes.value.body : "";
    const chgBody = chgRes.status === "fulfilled" && chgRes.value.body ? chgRes.value.body : "";

    if (depRes.status === "fulfilled" && depBody) {
      sources[GEMINI_DEPRECATIONS_URL] = {
        etag: depRes.value.etag,
        lastModified: depRes.value.lastModified,
        sha256: depRes.value.sha256,
      };
      const parsed = parseGeminiDeprecations(depBody, detectedAt, now, chgBody);
      models.push(...parsed.models);
      events.push(...parsed.events);
    }

    if (chgRes.status === "fulfilled" && chgBody) {
      sources[GEMINI_CHANGELOG_URL] = {
        etag: chgRes.value.etag,
        lastModified: chgRes.value.lastModified,
        sha256: chgRes.value.sha256,
      };
      events.push(
        ...extractDatedChangelogEvents(chgBody, {
          provider: "gemini",
          sourceUrl: GEMINI_CHANGELOG_URL,
          detectedAt,
          limit: 15,
        }),
      );
    }

    return { provider: "gemini", models, events, sources };
  },
};
