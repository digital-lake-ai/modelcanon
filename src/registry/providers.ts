import { stripVendorPrefix } from "../domain/normalize.js";
import { fetchLiteLlmEnrichment } from "../enrichers/litellm.js";
import { fetchModelsDevCatalog } from "../enrichers/models-dev.js";
import { fetchNativeProviderModels } from "../enrichers/native-models.js";
import { claudeAdapter } from "../providers/claude.js";
import { deepseekAdapter } from "../providers/deepseek.js";
import { geminiAdapter } from "../providers/gemini.js";
import { kimiAdapter } from "../providers/kimi.js";
import { openaiAdapter } from "../providers/openai.js";
import { qwenAdapter } from "../providers/qwen.js";
import { xaiAdapter } from "../providers/xai.js";
import { zaiAdapter } from "../providers/zai.js";
import type {
  CatalogSnapshot,
  ConfidenceLevel,
  EventCategory,
  EventSeverity,
  ModelRecord,
  ModelStatus,
  ProviderId,
  UpdateEvent,
} from "../schema/models.js";
import type { HttpCacheMetadata } from "../store/cache.js";

export interface ProviderModelPatch {
  canonical_id: string;
  provider: ProviderId;
  authority?: "explicit" | "mention";
  createIfMissing?: boolean;
  aliases?: string[];
  display_name?: string;
  status?: ModelStatus;
  deprecation_date?: string | null;
  shutdown_date?: string | null;
  replacement_id?: string | null;
  api_constraints?: string[];
  official_url: string;
}

export interface ProviderIngestionResult {
  provider: ProviderId;
  models: ProviderModelPatch[];
  events: UpdateEvent[];
  sources: Record<string, HttpCacheMetadata>;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly primaryUrls: readonly string[];
  ingest(options?: {
    fetchImpl?: typeof fetch;
    now?: () => Date;
    previousSources?: Record<string, HttpCacheMetadata>;
  }): Promise<ProviderIngestionResult>;
}

export function getProviderAdapters(): readonly ProviderAdapter[] {
  return [
    geminiAdapter,
    claudeAdapter,
    openaiAdapter,
    deepseekAdapter,
    kimiAdapter,
    xaiAdapter,
    zaiAdapter,
    qwenAdapter,
  ];
}

export function getProviderAdapter(id: ProviderId): ProviderAdapter {
  const found = getProviderAdapters().find((adapter) => adapter.id === id);
  if (!found) {
    throw new Error(`Unknown provider adapter: ${id}`);
  }
  return found;
}

export interface ParsedTable {
  headers: string[];
  rows: Array<Record<string, string>>;
}

export function parseGfmTables(markdown: string): ParsedTable[] {
  const lines = markdown.split(/\r?\n/);
  const tables: ParsedTable[] = [];
  let i = 0;

  while (i + 1 < lines.length) {
    const headerLine = lines[i].trim();
    const sepLine = lines[i + 1].trim();
    if (headerLine.startsWith("|") && /^\|[\s:|-]+\|?$/.test(sepLine)) {
      const headers = splitGfmRow(headerLine);
      const rows: Array<Record<string, string>> = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = splitGfmRow(lines[i].trim());
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => {
          row[h] = cells[idx] ?? "";
        });
        rows.push(row);
        i += 1;
      }
      tables.push({ headers, rows });
      continue;
    }
    i += 1;
  }
  return tables;
}

export function parseMarkdocTables(markdown: string): ParsedTable[] {
  const tables: ParsedTable[] = [];
  const blocks = markdown.matchAll(/\{%\s*table\s*%\}([\s\S]*?)\{%\s*\/table\s*%\}/gi);

  for (const block of blocks) {
    const sections = block[1]
      .split(/\r?\n[ \t]*---[ \t]*\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sections.length < 2) continue;

    const headers = extractMarkdocRowCells(sections[0]);
    if (headers.length === 0) continue;

    const rows: Array<Record<string, string>> = [];
    for (const rowBlock of sections.slice(1)) {
      const cells = extractMarkdocRowCells(rowBlock);
      if (cells.length === 0) continue;
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => {
        row[h] = cells[idx] ?? "";
      });
      rows.push(row);
    }
    tables.push({ headers, rows });
  }

  return tables;
}

/**
 * Linear-time HTML `<table>` extractor for provider docs that emit HTML tables instead of Markdown.
 */
export function parseHtmlTables(html: string): ParsedTable[] {
  const tables: ParsedTable[] = [];
  let pos = 0;
  let tableDepth = 0;
  let headers: string[] = [];
  let rows: Array<Record<string, string>> = [];
  let inRow = false;
  let rowCells: string[] = [];
  let cellTag: "th" | "td" | null = null;
  let cellStart = -1;

  const closeCell = (endIdx: number) => {
    if (cellTag !== null && cellStart >= 0) {
      const rawCell = html.slice(cellStart, endIdx);
      const cellText = stripHtmlToText(rawCell, false).replace(/\s+/g, " ").trim();
      rowCells.push(cellText);
      cellTag = null;
      cellStart = -1;
    }
  };

  const closeRow = () => {
    if (!inRow) return;
    if (headers.length === 0) {
      if (rowCells.some((c) => c.length > 0)) {
        headers = rowCells;
      }
    } else if (rowCells.length > 0) {
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => {
        row[h] = rowCells[idx] ?? "";
      });
      rows.push(row);
    }
    inRow = false;
    rowCells = [];
  };

  const closeTable = () => {
    closeRow();
    if (headers.length > 0 && rows.length > 0) {
      tables.push({ headers, rows });
    }
    tableDepth = 0;
    headers = [];
    rows = [];
  };

  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) break;

    if (html.startsWith("<!--", lt)) {
      const commentEnd = html.indexOf("-->", lt + 4);
      if (commentEnd === -1) break;
      pos = commentEnd + 3;
      continue;
    }

    const nextCh = html[lt + 1];
    if (!nextCh || !/[a-zA-Z/?!]/.test(nextCh)) {
      pos = lt + 1;
      continue;
    }

    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;

    const rawTag = html.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!rawTag || rawTag.startsWith("!") || rawTag.startsWith("?")) {
      continue;
    }

    const isClose = rawTag.startsWith("/");
    const selfClosing = !isClose && rawTag.endsWith("/");
    const tagBody = isClose ? rawTag.slice(1).trimStart() : rawTag;
    const tagName = tagBody.split(/[\s/]/, 1)[0]?.toLowerCase() ?? "";

    if (!isClose && !selfClosing && (tagName === "script" || tagName === "style")) {
      const closeRe = tagName === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      closeRe.lastIndex = pos;
      const closeMatch = closeRe.exec(html);
      if (!closeMatch) break;
      pos = closeRe.lastIndex;
      continue;
    }

    if (tableDepth === 0) {
      if (!isClose && !selfClosing && tagName === "table") {
        tableDepth = 1;
        headers = [];
        rows = [];
        inRow = false;
        rowCells = [];
        cellTag = null;
        cellStart = -1;
      }
      continue;
    }

    if (tableDepth > 1) {
      if (!isClose && !selfClosing && tagName === "table") {
        tableDepth += 1;
      } else if (isClose && tagName === "table") {
        tableDepth -= 1;
      }
      continue;
    }

    if (!isClose && !selfClosing && tagName === "table") {
      tableDepth = 2;
    } else if (isClose && tagName === "table") {
      closeCell(lt);
      closeTable();
    } else if (!isClose && tagName === "tr") {
      closeCell(lt);
      closeRow();
      inRow = true;
      rowCells = [];
    } else if (isClose && tagName === "tr") {
      closeCell(lt);
      closeRow();
    } else if (!isClose && (tagName === "th" || tagName === "td")) {
      if (!inRow) {
        inRow = true;
        rowCells = [];
      }
      closeCell(lt);
      if (selfClosing) {
        rowCells.push("");
      } else {
        cellTag = tagName;
        cellStart = pos;
      }
    } else if (isClose && (tagName === "th" || tagName === "td")) {
      if (cellTag !== null) {
        closeCell(lt);
      }
    }
  }

  if (tableDepth === 1) {
    closeCell(html.length);
    closeTable();
  }

  return tables;
}

export const DEPRECATION_SIGNAL_REGEX =
  /\b(?:deprecat|retir|sunset|discontinu)\w*|\bshut\s?down\b|\bautomatically route\b/i;

export function stripReplacementClauses(text: string): string {
  return text.replace(
    /\b(?:use|migrate\s+to|replaced\s+by|switch\s+to|update\s+your\s+model(?:\s+string)?\s+to|automatically\s+route(?:s|d|\s+api\s+requests)?\s+to|rout(?:e|ing|ed)\s+(?:api\s+requests\s+)?to)\b[^.!;\n]{0,240}/gi,
    " ",
  );
}

export function splitTopLevelBulletItems(rawBlock: string): string[] {
  const lines = rawBlock.split(/\r?\n/);
  if (!lines.some((line) => /^[-*]\s+/.test(line))) {
    return [rawBlock];
  }

  const items: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (/^[-*]\s+/.test(line)) {
      if (current.some((l) => l.trim().length > 0)) {
        items.push(current.join("\n"));
      }
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.some((l) => l.trim().length > 0)) {
    items.push(current.join("\n"));
  }
  return items;
}

const DATED_HEADING_PREFIX_REGEX = /^(#{2,4})\s+/;

function stripTrailingHeadingAnchors(raw: string): string {
  let text = raw.trimEnd();
  while (text.endsWith("}")) {
    const openIdx = text.lastIndexOf("{");
    if (openIdx === -1) break;
    const tag = text.slice(openIdx);
    const isIdTag = tag.startsWith("{%") && tag.endsWith("%}") && /\bid=/.test(tag.slice(2, -2));
    const isAnchorTag = tag.startsWith("{#") && !/\s/.test(tag);
    if (!isIdTag && !isAnchorTag) break;
    text = text.slice(0, openIdx).trimEnd();
  }
  return text;
}

function stripBraceTagBlocks(
  text: string,
  open: string,
  close: string,
  replacement: string,
): string {
  let pos = 0;
  const out: string[] = [];
  while (pos < text.length) {
    const start = text.indexOf(open, pos);
    if (start === -1) {
      out.push(text.slice(pos));
      break;
    }
    const end = text.indexOf(close, start + open.length);
    if (end === -1) {
      out.push(text.slice(pos));
      break;
    }
    out.push(text.slice(pos, start), replacement);
    pos = end + close.length;
  }
  return out.join("");
}

function parseDatedHeadingLine(
  line: string,
  sectionYear: string | null,
): { date: string; setsSectionYear: boolean } | null {
  const trimmed = line.trim();
  const prefixMatch = DATED_HEADING_PREFIX_REGEX.exec(trimmed);
  if (!prefixMatch) return null;
  const isMajorHeading = prefixMatch[1] === "##";
  const headingText = stripTrailingHeadingAnchors(trimmed.slice(prefixMatch[0].length));
  const hasExplicitYear = /\b20\d{2}\b/.test(headingText);
  const date = isMajorHeading
    ? parseFlexibleDate(headingText)
    : parseFlexibleDate(headingText, sectionYear ?? undefined);
  return date ? { date, setsSectionYear: isMajorHeading || hasExplicitYear } : null;
}

export function extractEditorialDeprecationDates(
  changelogMarkdown: string,
  todayIso: string,
): Map<string, string> {
  const byModel = new Map<string, string>();
  let currentDate: string | null = null;
  let sectionYear: string | null = null;
  let buffer: string[] = [];

  const scanSection = () => {
    if (!currentDate || currentDate > todayIso || buffer.length === 0) return;
    for (const item of splitTopLevelBulletItems(buffer.join("\n"))) {
      const normalizedItem = item.replace(/\s+/g, " ").trim();
      if (!DEPRECATION_SIGNAL_REGEX.test(normalizedItem)) continue;
      for (const sentence of normalizedItem.split(/(?<=[.!?])\s+/)) {
        if (!DEPRECATION_SIGNAL_REGEX.test(sentence)) continue;
        for (const id of extractModelIds(stripReplacementClauses(sentence), {
          limit: Number.POSITIVE_INFINITY,
        })) {
          const prev = byModel.get(id);
          if (!prev || currentDate > prev) {
            byModel.set(id, currentDate);
          }
        }
      }
    }
  };

  for (const line of changelogMarkdown.split(/\r?\n/)) {
    const parsedHeading = parseDatedHeadingLine(line, sectionYear);
    if (parsedHeading) {
      scanSection();
      currentDate = parsedHeading.date;
      if (parsedHeading.setsSectionYear || !sectionYear) {
        sectionYear = parsedHeading.date.slice(0, 4);
      }
      buffer = [];
      continue;
    }
    if (currentDate) {
      buffer.push(line);
    }
  }
  scanSection();
  return byModel;
}

export function extractDatedChangelogEvents(
  markdown: string,
  opts: {
    provider: ProviderId;
    sourceUrl: string;
    detectedAt: string;
    limit?: number;
    forceCategory?: EventCategory;
    allowedPrefixes?: RegExp;
  },
): UpdateEvent[] {
  const limit = opts.limit ?? 20;
  const lines = markdown.split(/\r?\n/);
  const events: UpdateEvent[] = [];
  const todayIso = opts.detectedAt.slice(0, 10);
  let currentDate: string | null = null;
  let sectionYear: string | null = null;
  let buffer: string[] = [];

  const emitItem = (rawItem: string) => {
    if (!currentDate || events.length >= limit) return;
    const rawNormalized = rawItem.replace(/\s+/g, " ").trim();
    const cleaned = stripMarkdownNoise(rawNormalized);
    if (cleaned.length < 20) return;

    const title = firstSentence(cleaned, 90);
    const classified = classifyUpdateText(cleaned, title);
    const category = opts.forceCategory ?? classified.category;
    const severity = opts.forceCategory === "breaking_change" ? "warning" : classified.severity;
    const confidence = opts.forceCategory ? "high" : classified.confidence;

    let models = extractModelIds(rawNormalized, { allowedPrefixes: opts.allowedPrefixes });
    if (category === "new_model" && !opts.forceCategory) {
      const withoutMigrateFrom = rawNormalized.replace(
        /\bmigrate\s+from\s+(?:\[[^\]]*\]\([^)]+\)|gpt-[a-z0-9._-]+(?:\s+(?:astra|sol|terra|luna|cyber|rosalind|pro|mini|nano))?)/gi,
        " ",
      );
      const launchModels = extractModelIds(withoutMigrateFrom, {
        allowedPrefixes: opts.allowedPrefixes,
      });
      if (launchModels.length > 0) {
        models = launchModels;
      }
    }
    if (category === "deprecation" && !opts.forceCategory) {
      const depSentences = rawNormalized
        .split(/(?<=[.!?])\s+/)
        .filter((s) => DEPRECATION_SIGNAL_REGEX.test(s));
      if (depSentences.length > 0) {
        const strippedIds = [
          ...new Set(
            depSentences.flatMap((s) =>
              extractModelIds(stripReplacementClauses(s), {
                allowedPrefixes: opts.allowedPrefixes,
                limit: Number.POSITIVE_INFINITY,
              }),
            ),
          ),
        ];
        if (strippedIds.length > 0) {
          models = strippedIds.slice(0, 8);
        } else {
          const fallbackDepIds = [
            ...new Set(
              depSentences.flatMap((s) =>
                extractModelIds(s, {
                  allowedPrefixes: opts.allowedPrefixes,
                  limit: Number.POSITIVE_INFINITY,
                }),
              ),
            ),
          ];
          if (fallbackDepIds.length > 0) {
            models = fallbackDepIds.slice(0, 8);
          }
        }
      }
    }

    if (!opts.forceCategory && category === "new_model" && models.length === 0) {
      return;
    }

    const summary = firstSentence(cleaned, 220);
    const quote = firstSentence(cleaned, 200);
    const slugTail = summary
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 44);

    events.push({
      id: `evt_${opts.provider}_${currentDate.replace(/-/g, "")}_${slugTail}`,
      slug: `${opts.provider}-${currentDate}-${slugTail}`,
      provider: opts.provider,
      category,
      severity,
      confidence,
      models_affected: models,
      title,
      agent_summary: summary,
      evidence_quote: quote,
      source_url: opts.sourceUrl,
      published_at: minIsoDate(currentDate, todayIso),
      detected_at: opts.detectedAt,
    });
  };

  const flushSection = () => {
    if (!currentDate || buffer.length === 0 || events.length >= limit) return;
    for (const item of splitTopLevelBulletItems(buffer.join("\n"))) {
      if (events.length >= limit) break;
      emitItem(item);
    }
  };

  for (const line of lines) {
    const parsedHeading = parseDatedHeadingLine(line, sectionYear);
    if (parsedHeading) {
      flushSection();
      currentDate = parsedHeading.date;
      if (parsedHeading.setsSectionYear || !sectionYear) {
        sectionYear = parsedHeading.date.slice(0, 4);
      }
      buffer = [];
      continue;
    }
    if (currentDate) {
      buffer.push(line);
    }
  }
  flushSection();

  return events;
}

export function minIsoDate(a: string, b: string): string {
  return a <= b ? a : b;
}

const MONTH_DAY_HEADING_REGEX =
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}$/i;

export function parseFlexibleDate(raw: string, fallbackYear?: string): string | null {
  const withoutTags = stripBraceTagBlocks(raw.replace(/\*\*/g, ""), "{%", "%}", "");
  const cleaned = withoutTags
    .replace(/\{#[^}{\s]+\}/g, "")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || /^(n\/a|tba|to be announced|not sooner than)/i.test(cleaned)) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    return cleaned;
  }
  let candidate = cleaned;
  if (!/\b20\d{2}\b/.test(cleaned)) {
    if (
      !fallbackYear ||
      !/^20\d{2}$/.test(fallbackYear) ||
      !MONTH_DAY_HEADING_REGEX.test(cleaned)
    ) {
      return null;
    }
    candidate = `${cleaned} ${fallbackYear}`;
  }
  const timestamp = Date.parse(`${candidate} UTC`);
  if (!Number.isFinite(timestamp)) {
    return null;
  }
  return new Date(timestamp).toISOString().slice(0, 10);
}

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

const BLOCK_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "li",
  "div",
  "section",
  "article",
  "br",
  "tr",
]);

export function stripStyleAndScriptBlocks(
  raw: string,
  tags: readonly ("style" | "script")[] = ["style"],
): string {
  let current = raw;
  for (const tag of tags) {
    const openRe = new RegExp(`<${tag}(?:\\s[^>]*)?>`, "gi");
    const closeRe = new RegExp(`</${tag}\\s*>`, "gi");
    const out: string[] = [];
    let pos = 0;

    while (pos < current.length) {
      openRe.lastIndex = pos;
      const openMatch = openRe.exec(current);
      if (!openMatch) {
        out.push(current.slice(pos));
        break;
      }
      out.push(current.slice(pos, openMatch.index));
      closeRe.lastIndex = openRe.lastIndex;
      const closeMatch = closeRe.exec(current);
      if (!closeMatch) {
        // Discard unclosed trailing tag block cleanly without scanning backward
        break;
      }
      pos = closeRe.lastIndex;
    }

    current = out.join("");
  }
  return current;
}

export function stripHtmlToText(html: string, preserveBlockNewlines = false): string {
  const chunks: string[] = [];
  let pos = 0;

  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      chunks.push(html.slice(pos));
      break;
    }
    if (lt > pos) {
      chunks.push(html.slice(pos, lt));
    }

    const nextCh = html[lt + 1];
    if (!nextCh || !/[a-zA-Z/?!]/.test(nextCh)) {
      chunks.push("<");
      pos = lt + 1;
      continue;
    }

    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) {
      break;
    }

    const rawTag = html.slice(lt + 1, gt).trim();
    const tagLower = rawTag.replace(/^\//, "").split(/[\s/]/, 1)[0]?.toLowerCase() ?? "";

    if (!rawTag.startsWith("/") && (tagLower === "script" || tagLower === "style")) {
      const closeRe = tagLower === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      closeRe.lastIndex = gt + 1;
      const closeMatch = closeRe.exec(html);
      if (!closeMatch) {
        break;
      }
      pos = closeRe.lastIndex;
      chunks.push(" ");
      continue;
    }

    if (preserveBlockNewlines && BLOCK_TAGS.has(tagLower)) {
      chunks.push("\n");
    } else {
      chunks.push(" ");
    }
    pos = gt + 1;
  }

  return chunks
    .join("")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/gi, (match, name: string) => {
      return HTML_ENTITY_MAP[name.toLowerCase()] ?? match;
    })
    .replace(/\u200B/g, "");
}

export function stripMarkdownNoise(text: string): string {
  const withoutLinks = text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "");
  const noLinks = stripBraceTagBlocks(withoutLinks, "{%", "%}", " ").replace(/\{#[^}{\s]+\}/g, " ");
  return stripHtmlToText(noLinks, false).replace(/\s+/g, " ").trim();
}

const HYPOTHETICAL_BREAKING_CAVEAT_REGEX =
  /\b(?:can|may|might|could)\s+(?:include|introduce|contain|have)\s+(?:a\s+)?breaking\s+changes?\b/g;
const CRITICAL_BREAKING_REGEX =
  /\b(?:breaking|removed\s+parameter|no\s+longer\s+accept\w*|http\s+400|migration\s+required)\b/;
const WARNING_REMOVAL_REGEX =
  /\b(?:we['\u2019]ve\s+removed|removed\s+(?:support|endpoint|feature|(?:fast|beta)\s+mode)|no\s+longer\s+support\w*)\b/;
const PRICING_SIGNAL_REGEX =
  /\b(?:pricing|price|per million|cost per|billing|rates)\b|\$\d+(?:\.\d+)?\s+(?:cached\s+)?(?:input|output)\b/;
const RELEASE_SIGNAL_REGEX =
  /\b(?:generally available|now available|is available in the|releas\w*|launch\w*|introduc\w*)\b|\(ga\)|^feature\s*\u00b7\s*model:/i;
const UNSUPPORTED_CONSTRAINT_REGEX = /\bdoes\s+not\s+support\b/;

export function extractModelIds(
  text: string,
  options?: { limit?: number; allowedPrefixes?: RegExp },
): string[] {
  const limit = options?.limit ?? 8;
  const sanitized = text.replace(/\[([^\]]*)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/gi, " ");
  const displayFolded = sanitized
    .replace(
      /\b(gpt-\d+(?:\.\d+)?)\s+(astra|sol|terra|luna|cyber|rosalind|pro|mini|nano)(?:[\s-]+(healthcare|law))?\b/gi,
      (_m, base: string, tier: string, domain?: string) =>
        domain ? `${base}-${tier}-${domain}` : `${base}-${tier}`,
    )
    .replace(/\b(gpt-image-\d+(?:\.\d+)?)\s+(flare|sunburst)\b/gi, "$1-$2")
    .replace(/\b(gpt-realtime-\d+(?:\.\d+)?)\s+(mini)\b/gi, "$1-$2");
  const matches =
    displayFolded.match(
      /(?<![a-z0-9._:-])(?:gemini-[a-z0-9._-]+|gemma-[a-z0-9._-]+|genie-\d+[a-z0-9._-]*|claude-[a-z0-9._-]+|gpt-[a-z0-9._-]+|chatgpt-[a-z0-9._-]+|codex-[a-z0-9._-]+|o1(?:-pro|-mini)?|o3(?:-pro|-mini)?|o4-mini|deepseek-[a-z0-9._-]+|kimi-[a-z0-9._-]+|moonshot-[a-z0-9._-]+|grok-[a-z0-9._-]+|glm-[a-z0-9._-]+|qwen(?:\d[a-z0-9._-]*|-[a-z0-9._-]+)|qwq-[a-z0-9._-]+)\b/gi,
    ) ?? [];
  const filtered = matches
    .map((m) => m.toLowerCase().replace(/[.,;:]+$/, ""))
    .filter(
      (id) =>
        id.length > 0 &&
        !/\.(?:md|mdx|txt|html?|json|xml|ya?ml|pdf|png|svg|js|ts|py)$/i.test(id) &&
        !/-(?:quickstart|guide|guides|overview|docs|doc|best-practice|best-practices|tutorial|faq|cli|api-key)$/i.test(
          id,
        ) &&
        !/^(?:kimi-api|kimi-vision-model|gemini-api|claude-code|glm-image|glm-ocr|grok-api|qwen-api)$/i.test(
          id,
        ) &&
        !/^gpt-6(?:\.\d+)?$/i.test(id) &&
        !/^claude-.*-\d{4}-\d{2}-\d{2}$/i.test(id) &&
        !/^claude-code-\d+$/i.test(id) &&
        (!options?.allowedPrefixes || options.allowedPrefixes.test(id)),
    );
  const unique = [...new Set(filtered)];
  return Number.isFinite(limit) ? unique.slice(0, limit) : unique;
}

export function classifyUpdateText(
  text: string,
  titleHint?: string,
): {
  category: EventCategory;
  severity: EventSeverity;
  confidence: ConfidenceLevel;
} {
  const lower = text.toLowerCase().replace(HYPOTHETICAL_BREAKING_CAVEAT_REGEX, " ");
  const titleLower = (titleHint ?? firstSentence(text, 120))
    .toLowerCase()
    .replace(HYPOTHETICAL_BREAKING_CAVEAT_REGEX, " ");
  const titleIsDeprecation = DEPRECATION_SIGNAL_REGEX.test(titleLower);
  const hasReleaseSignal = RELEASE_SIGNAL_REGEX.test(lower);

  if (!titleIsDeprecation) {
    if (CRITICAL_BREAKING_REGEX.test(titleLower)) {
      return { category: "breaking_change", severity: "critical", confidence: "medium" };
    }
    if (WARNING_REMOVAL_REGEX.test(titleLower) && !hasReleaseSignal) {
      return { category: "breaking_change", severity: "warning", confidence: "medium" };
    }
  }

  if (titleIsDeprecation) {
    return { category: "deprecation", severity: "warning", confidence: "high" };
  }

  if (CRITICAL_BREAKING_REGEX.test(lower)) {
    return { category: "breaking_change", severity: "critical", confidence: "medium" };
  }
  if (WARNING_REMOVAL_REGEX.test(lower) && !hasReleaseSignal) {
    return { category: "breaking_change", severity: "warning", confidence: "medium" };
  }
  if (DEPRECATION_SIGNAL_REGEX.test(lower)) {
    return { category: "deprecation", severity: "warning", confidence: "high" };
  }
  if (
    PRICING_SIGNAL_REGEX.test(titleLower) &&
    !/\bgenerally available\b|\(ga\)/i.test(titleLower)
  ) {
    return { category: "pricing", severity: "info", confidence: "medium" };
  }
  if (hasReleaseSignal) {
    return { category: "new_model", severity: "info", confidence: "medium" };
  }
  if (PRICING_SIGNAL_REGEX.test(lower)) {
    return { category: "pricing", severity: "info", confidence: "medium" };
  }
  if (UNSUPPORTED_CONSTRAINT_REGEX.test(lower)) {
    return { category: "breaking_change", severity: "warning", confidence: "medium" };
  }
  return { category: "new_model", severity: "info", confidence: "low" };
}

export async function ingestFullCatalog(options?: {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  previousSources?: Record<string, HttpCacheMetadata>;
}): Promise<{ snapshot: CatalogSnapshot; sources: Record<string, HttpCacheMetadata> }> {
  const nowFn = options?.now ?? (() => new Date());
  const generatedAt = nowFn().toISOString();

  const [modelsDevRes, litellmRes, nativeRes, ...providerResults] = await Promise.all([
    fetchModelsDevCatalog({ fetchImpl: options?.fetchImpl, now: nowFn }).catch(() => null),
    fetchLiteLlmEnrichment({ fetchImpl: options?.fetchImpl, now: nowFn }).catch(() => null),
    fetchNativeProviderModels(options?.env, options?.fetchImpl).catch(() => []),
    ...getProviderAdapters().map((adapter) =>
      adapter
        .ingest({
          fetchImpl: options?.fetchImpl,
          now: nowFn,
          previousSources: options?.previousSources,
        })
        .catch(() => null),
    ),
  ]);

  const modelMap = new Map<string, ModelRecord>();
  const allSources: Record<string, HttpCacheMetadata> = {};
  const allEvents: UpdateEvent[] = [];

  const upsertCatalogModel = (incoming: ModelRecord) => {
    const key = `${incoming.provider}:${incoming.canonical_id.toLowerCase()}`;
    const existing = modelMap.get(key);
    if (!existing) {
      modelMap.set(key, incoming);
      return;
    }
    const mergedAliases = new Set([...existing.aliases, ...incoming.aliases]);
    modelMap.set(key, {
      ...existing,
      aliases: [...mergedAliases],
      display_name: existing.display_name ?? incoming.display_name,
      context_window: existing.context_window ?? incoming.context_window,
      max_output_tokens: existing.max_output_tokens ?? incoming.max_output_tokens,
      supports_temperature: existing.supports_temperature ?? incoming.supports_temperature,
      supports_reasoning: existing.supports_reasoning ?? incoming.supports_reasoning,
      supports_tool_call: existing.supports_tool_call ?? incoming.supports_tool_call,
      pricing_per_1m: existing.pricing_per_1m ?? incoming.pricing_per_1m,
      deprecation_date: existing.deprecation_date ?? incoming.deprecation_date,
      shutdown_date: existing.shutdown_date ?? incoming.shutdown_date,
      status:
        existing.status === "retired" || incoming.status === "retired"
          ? "retired"
          : existing.status === "deprecated" || incoming.status === "deprecated"
            ? "deprecated"
            : existing.status,
    });
  };

  if (modelsDevRes) {
    for (const m of modelsDevRes.models) upsertCatalogModel(m);
  }
  if (litellmRes) {
    for (const m of litellmRes.models) upsertCatalogModel(m);
    allEvents.push(...litellmRes.events);
  }

  for (const native of nativeRes) {
    for (const id of native.modelIds) {
      const key = `${native.provider}:${id.toLowerCase()}`;
      if (!modelMap.has(key)) {
        upsertCatalogModel({
          canonical_id: id,
          aliases: [],
          provider: native.provider,
          status: "active",
          deprecation_date: null,
          shutdown_date: null,
          replacement_id: null,
          context_window: null,
          max_output_tokens: null,
          supports_temperature: null,
          supports_reasoning: null,
          supports_tool_call: null,
          pricing_per_1m: null,
          api_constraints: [],
          official_url: native.sourceUrl,
          source_origin: "live_verified",
          last_verified_at: generatedAt,
        });
      }
    }
  }

  for (const pRes of providerResults) {
    if (!pRes) continue;
    Object.assign(allSources, pRes.sources);
    allEvents.push(...pRes.events);

    for (const patch of pRes.models) {
      const key = `${patch.provider}:${patch.canonical_id.toLowerCase()}`;
      const existing = modelMap.get(key);
      const authority = patch.authority ?? "explicit";
      if (!existing) {
        if (
          (authority === "mention" && !patch.createIfMissing) ||
          patch.createIfMissing === false
        ) {
          continue;
        }
        modelMap.set(key, {
          canonical_id: patch.canonical_id,
          aliases: patch.aliases ?? [],
          provider: patch.provider,
          display_name: patch.display_name,
          status: patch.status ?? "active",
          deprecation_date: patch.deprecation_date ?? null,
          shutdown_date: patch.shutdown_date ?? null,
          replacement_id: patch.replacement_id ?? null,
          context_window: null,
          max_output_tokens: null,
          supports_temperature: null,
          supports_reasoning: null,
          supports_tool_call: null,
          pricing_per_1m: null,
          api_constraints: patch.api_constraints ?? [],
          official_url: patch.official_url,
          source_origin: "live_verified",
          last_verified_at: generatedAt,
        });
      } else {
        const mergedAliases = new Set([...existing.aliases, ...(patch.aliases ?? [])]);
        const mergedConstraints = new Set([
          ...existing.api_constraints,
          ...(patch.api_constraints ?? []),
        ]);

        if (authority === "mention") {
          modelMap.set(key, {
            ...existing,
            aliases: [...mergedAliases],
            display_name: patch.display_name ?? existing.display_name,
            api_constraints: [...mergedConstraints],
            last_verified_at: generatedAt,
          });
        } else {
          const isExplicitActive =
            (patch.status ?? "active") === "active" &&
            !patch.deprecation_date &&
            !patch.shutdown_date;
          const isAggregatorOrigin =
            existing.official_url.includes("BerriAI/litellm") ||
            existing.official_url.includes("models.dev");
          const mergedOfficialUrl =
            isExplicitActive && !isAggregatorOrigin && /deprecat/i.test(patch.official_url)
              ? existing.official_url
              : patch.official_url;
          modelMap.set(key, {
            ...existing,
            aliases: [...mergedAliases],
            display_name: patch.display_name ?? existing.display_name,
            status: isExplicitActive ? "active" : (patch.status ?? existing.status),
            deprecation_date: isExplicitActive
              ? null
              : (patch.deprecation_date ?? existing.deprecation_date),
            shutdown_date: isExplicitActive
              ? null
              : (patch.shutdown_date ?? existing.shutdown_date),
            replacement_id: isExplicitActive
              ? null
              : (patch.replacement_id ?? existing.replacement_id),
            api_constraints: [...mergedConstraints],
            official_url: mergedOfficialUrl,
            source_origin: "live_verified",
            last_verified_at: generatedAt,
          });
        }
      }
    }
  }

  const verifiedEvents =
    modelMap.size > 0
      ? allEvents.flatMap((evt) => {
          if (!evt.id.startsWith("evt_litellm_")) {
            return [evt];
          }
          const verifiedModels = evt.models_affected
            .filter((id) => modelMap.has(`${evt.provider}:${id.toLowerCase()}`))
            .slice(0, 8);
          if (verifiedModels.length === 0) {
            return [];
          }
          return [{ ...evt, models_affected: verifiedModels }];
        })
      : allEvents;

  const dedupEvents = deduplicateEvents(verifiedEvents).sort((a, b) =>
    b.published_at.localeCompare(a.published_at),
  );

  if (modelMap.size === 0 && dedupEvents.length === 0) {
    throw new Error("All upstream catalog sources failed or returned empty data");
  }

  const activeCanonicalByProvider = new Map<ProviderId, Set<string>>();
  const activeOwnedByProvider = new Map<ProviderId, Set<string>>();
  for (const model of modelMap.values()) {
    if (model.status !== "active") continue;
    const canonLower = model.canonical_id.toLowerCase();
    let canons = activeCanonicalByProvider.get(model.provider);
    if (!canons) {
      canons = new Set<string>();
      activeCanonicalByProvider.set(model.provider, canons);
    }
    canons.add(canonLower);

    let owned = activeOwnedByProvider.get(model.provider);
    if (!owned) {
      owned = new Set<string>();
      activeOwnedByProvider.set(model.provider, owned);
    }
    owned.add(canonLower);
    for (const alias of model.aliases) {
      owned.add(alias.toLowerCase());
    }
  }

  const dedupedModels = [...modelMap.values()].map((model) => {
    if (model.aliases.length === 0) {
      return model;
    }
    const activeCanons = activeCanonicalByProvider.get(model.provider);
    const owned = activeOwnedByProvider.get(model.provider);
    if (!activeCanons && !owned) {
      return model;
    }
    const selfCanon = model.canonical_id.toLowerCase();
    const filteredAliases = model.aliases.filter((alias) => {
      const aliasLower = alias.toLowerCase();
      const bareAlias = stripVendorPrefix(aliasLower);
      if (bareAlias !== selfCanon && activeCanons?.has(bareAlias)) {
        return false;
      }
      if (model.status !== "active" && owned?.has(aliasLower)) {
        return false;
      }
      return true;
    });
    return filteredAliases.length === model.aliases.length
      ? model
      : { ...model, aliases: filteredAliases };
  });

  return {
    snapshot: {
      schema_version: "1.0.0",
      generated_at: generatedAt,
      stale: false,
      models: dedupedModels,
      events: dedupEvents,
    },
    sources: allSources,
  };
}

function splitGfmRow(line: string): string[] {
  const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function extractMarkdocRowCells(section: string): string[] {
  const cells: string[] = [];
  let current: string[] = [];
  for (const rawLine of section.split(/\r?\n/)) {
    const bullet = /^\s*[-*]\s+(.*)$/.exec(rawLine);
    if (bullet) {
      if (current.length > 0) {
        cells.push(current.join(" ").trim());
      }
      current = [bullet[1].trim()];
    } else if (current.length > 0 && rawLine.trim() !== "") {
      current.push(rawLine.trim());
    }
  }
  if (current.length > 0) {
    cells.push(current.join(" ").trim());
  }
  return cells;
}

function firstSentence(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const idx = cleaned.search(/[.!?](\s|$)/);
  const sentence = idx > 0 ? cleaned.slice(0, idx + 1) : cleaned;
  return sentence.length <= maxLen ? sentence : `${sentence.slice(0, maxLen - 3)}...`;
}

function deduplicateEvents(events: UpdateEvent[]): UpdateEvent[] {
  const byId = new Map<string, UpdateEvent>();
  for (const evt of events) {
    if (!byId.has(evt.id)) {
      byId.set(evt.id, evt);
    }
  }
  return [...byId.values()];
}
