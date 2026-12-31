import type { ModelRecord, ProviderId } from "../schema/models.js";
import { compareModelsForListing, MODIFIER_TOKENS, parseModelShape } from "./rank.js";

export const MATCH_STRATEGIES = [
  "exact",
  "normalized",
  "family_inferred",
  "ambiguous",
  "none",
] as const;
export type MatchStrategy = (typeof MATCH_STRATEGIES)[number];

export interface ModelMatchResolution {
  model: ModelRecord | null;
  strategy: MatchStrategy;
  candidates: string[];
  ambiguousProvider: ProviderId | null;
}

const KNOWN_VENDOR_PREFIXES = [
  "google/",
  "vertex/",
  "vertexai/",
  "vertex_ai/",
  "anthropic/",
  "openai/",
  "deepseek/",
  "moonshot/",
  "moonshotai/",
  "models/",
  "gemini/",
  "claude/",
  "kimi/",
  "xai/",
  "x-ai/",
  "zai/",
  "z-ai/",
  "zhipu/",
  "zhipuai/",
  "dashscope/",
  "alibaba/",
  "qwen/",
];

const VENDOR_PREFIX_TO_PROVIDER: Record<string, ProviderId> = {
  "google/": "gemini",
  "vertex/": "gemini",
  "vertexai/": "gemini",
  "vertex_ai/": "gemini",
  "gemini/": "gemini",
  "anthropic/": "claude",
  "claude/": "claude",
  "openai/": "openai",
  "deepseek/": "deepseek",
  "moonshot/": "kimi",
  "moonshotai/": "kimi",
  "kimi/": "kimi",
  "xai/": "xai",
  "x-ai/": "xai",
  "zai/": "zai",
  "z-ai/": "zai",
  "zhipu/": "zai",
  "zhipuai/": "zai",
  "dashscope/": "qwen",
  "alibaba/": "qwen",
  "qwen/": "qwen",
};

const SHORT_ALIAS_PROVIDER_MAP: Record<string, ProviderId> = {
  gemini: "gemini",
  google: "gemini",
  claude: "claude",
  anthropic: "claude",
  openai: "openai",
  deepseek: "deepseek",
  kimi: "kimi",
  moonshot: "kimi",
  "moonshot-ai": "kimi",
  moonshotai: "kimi",
  xai: "xai",
  "x-ai": "xai",
  grok: "xai",
  zai: "zai",
  "z-ai": "zai",
  zhipu: "zai",
  "zhipu-ai": "zai",
  zhipuai: "zai",
  glm: "zai",
  qwen: "qwen",
  alibaba: "qwen",
  "alibaba-cloud": "qwen",
  dashscope: "qwen",
};

const BARE_HARNESS_NAMES = new Set([
  "cursor",
  "antigravity",
  "claude code",
  "claude-code",
  "windsurf",
  "vs code",
  "vscode",
  "copilot",
  "github copilot",
  "github-copilot",
  "cline",
  "roo code",
  "roo-code",
  "aider",
  "opencode",
]);

const BILLING_PLAN_LABELS = new Set([
  "claude max",
  "claude-max",
  "claude pro",
  "claude-pro",
  "chatgpt plus",
  "chatgpt-plus",
  "chatgpt pro",
  "chatgpt-pro",
  "gemini advanced",
  "gemini-advanced",
]);

const SYNTHETIC_PLACEHOLDER_LABELS = new Set(["<synthetic>"]);

const BEDROCK_ARN_PREFIXES = [
  "arn:aws:bedrock:",
  "arn:aws-us-gov:bedrock:",
  "arn:aws-cn:bedrock:",
] as const;

const BEDROCK_ARN_RESOURCE_MARKERS = [
  ":foundation-model/",
  ":inference-profile/",
  "/foundation-model/",
  "/inference-profile/",
] as const;

const BEDROCK_GEO_PREFIXES = new Set([
  "us",
  "eu",
  "apac",
  "ap",
  "jp",
  "au",
  "ca",
  "us-gov",
  "global",
]);

const VERTEX_PREFIXES = ["vertex/", "vertexai/", "vertex_ai/"] as const;

const CLAUDE_TIER_FIRST_DOT_REGEX = /^claude-([a-z]+)-(\d+)\.(\d+)(?=-|$)/;
const CLAUDE_GEN3_FIRST_DOT_REGEX = /^claude-(3)\.(\d+)-([a-z]+)(?=-|$)/;
const CLAUDE_BARE_GEN_REGEX = /^claude-(\d+)(?:[.-](\d+))?$/;

const DISPLAY_VENDOR_WORDS = [
  "alibaba cloud",
  "moonshot ai",
  "zhipu ai",
  "anthropic",
  "dashscope",
  "deepseek",
  "moonshot",
  "alibaba",
  "google",
  "openai",
  "zhipu",
  "z.ai",
  "x-ai",
  "xai",
  "zai",
] as const;

const ORCHESTRATOR_HEAD_REGEX =
  /^(?:(?:google|gemini)\/)?(?:antigravity[\s-]+)?orchestrator(?=$|[\s(:-])/;
const ORCHESTRATOR_HYPHEN_REGEX =
  /^(?:(?:google|gemini)\/)?gemini-(?:pro-)?orchestrator-([a-z0-9._-]+)$/;
const GEMINI_BUILDER_CODENAMES = new Set(["helium", "hydrogen"]);
const GEMINI_4_ELEMENT_REGEX = /^gemini-4-(carbon|neon|argon|helium|hydrogen)(?=-|$)/;

const MODEL_FAMILY_PREFIX_REGEX =
  /^(?:gemini-|gemma-|genie-|claude-|gpt-|chatgpt-|codex-|o1|o3|o4|deepseek-|kimi-|moonshot-|grok-|glm-|qwen(?:\d|-)|qwq-)/;

const SEGMENT_TO_FAMILY_STEM: Record<string, string> = {
  // Canonical family stems
  gemini: "gemini",
  claude: "claude",
  gpt: "gpt",
  deepseek: "deepseek",
  kimi: "kimi",
  grok: "grok",
  glm: "glm",
  qwen: "qwen",
  qwq: "qwq",
  // Vendor prefixes -> canonical family stems
  google: "gemini",
  anthropic: "claude",
  openai: "gpt",
  xai: "grok",
  "x-ai": "grok",
  zai: "glm",
  "z-ai": "glm",
  zhipu: "glm",
  "zhipu-ai": "glm",
  zhipuai: "glm",
  moonshot: "kimi",
  moonshotai: "kimi",
  "moonshot-ai": "kimi",
  alibaba: "qwen",
  "alibaba-cloud": "qwen",
  dashscope: "qwen",
};

const LOCAL_RUNTIME_NAMES = new Set(["ollama", "lmstudio", "vllm", "llamacpp", "localai"]);

const COLON_SIZE_TOKEN_REGEX = /^(?:e?\d+(?:\.\d+)?[bmkt]|\d+bit)$/;
const COLON_QUANT_TOKEN_REGEX =
  /^(?:latest|gguf|awq|gptq|exl2|mlx|qat|nf4|fp4|fp8|fp16|fp32|bf16|int4|int8|f16|f32|i?q\d[a-z0-9_]*)$/;

function isColonTagSuffix(tagRaw: string): boolean {
  const tag = tagRaw.trim();
  if (!tag) return false;
  for (const part of tag.split("-")) {
    if (!part) continue;
    if (COLON_SIZE_TOKEN_REGEX.test(part) || COLON_QUANT_TOKEN_REGEX.test(part)) {
      return true;
    }
    for (const sub of part.split("_")) {
      if (sub && (COLON_SIZE_TOKEN_REGEX.test(sub) || COLON_QUANT_TOKEN_REGEX.test(sub))) {
        return true;
      }
    }
  }
  return false;
}

function hasLocalRuntimePrefix(withoutTagLower: string): boolean {
  const slashParts = withoutTagLower.split("/");
  if (slashParts.length >= 2) {
    for (let i = 0; i < slashParts.length - 1; i += 1) {
      if (LOCAL_RUNTIME_NAMES.has(slashParts[i].trim())) {
        return true;
      }
    }
  }

  const firstColon = withoutTagLower.indexOf(":");
  if (firstColon > 0) {
    const firstPrefix = withoutTagLower.slice(0, firstColon).trim();
    if (LOCAL_RUNTIME_NAMES.has(firstPrefix)) {
      return true;
    }
  }

  return false;
}

function isLocalRuntimeOrColonTag(withoutTagLower: string): boolean {
  if (hasLocalRuntimePrefix(withoutTagLower)) {
    return true;
  }

  const colonIdx = withoutTagLower.lastIndexOf(":");
  if (colonIdx > 0) {
    const prefix = withoutTagLower.slice(0, colonIdx).trim();
    if (LOCAL_RUNTIME_NAMES.has(prefix)) {
      return true;
    }
    if (isColonTagSuffix(withoutTagLower.slice(colonIdx + 1))) {
      return true;
    }
  }

  return false;
}

function isAllAsciiDigits(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

function isBedrockContextWindowToken(token: string): boolean {
  if (token === "mm") return true;
  if (token.length >= 2 && (token.endsWith("k") || token.endsWith("m"))) {
    return isAllAsciiDigits(token.slice(0, -1));
  }
  return false;
}

function stripBedrockVersionSuffix(modelPart: string): string | null {
  if (!modelPart.includes(":")) {
    return modelPart;
  }

  const lastColon = modelPart.lastIndexOf(":");
  if (lastColon <= 0) return null;
  const lastSeg = modelPart.slice(lastColon + 1);

  let versionColon = lastColon;
  if (isBedrockContextWindowToken(lastSeg)) {
    const prevColon = modelPart.lastIndexOf(":", lastColon - 1);
    if (prevColon <= 0) return null;
    const midSeg = modelPart.slice(prevColon + 1, lastColon);
    if (!isAllAsciiDigits(midSeg)) return null;
    versionColon = prevColon;
  } else if (!isAllAsciiDigits(lastSeg)) {
    return null;
  }

  if (modelPart.indexOf(":") !== versionColon) return null;

  let digitStart = versionColon;
  while (digitStart > 0) {
    const code = modelPart.charCodeAt(digitStart - 1);
    if (code < 48 || code > 57) break;
    digitStart -= 1;
  }
  if (digitStart === versionColon || digitStart < 2) return null;
  if (modelPart.charCodeAt(digitStart - 1) !== 118) return null;
  if (modelPart.charCodeAt(digitStart - 2) !== 45) return null;

  const end = digitStart - 2;
  return end > 0 ? modelPart.slice(0, end) : null;
}

function unwrapBedrockModelId(withoutTagLower: string): string | null {
  const hasBedrockSlash = withoutTagLower.startsWith("bedrock/");
  let candidate = hasBedrockSlash ? withoutTagLower.slice("bedrock/".length) : withoutTagLower;

  let fromArn = false;
  if (candidate.startsWith("arn:")) {
    if (!BEDROCK_ARN_PREFIXES.some((prefix) => candidate.startsWith(prefix))) {
      return null;
    }
    let bestIdx = -1;
    let bestMarkerLen = 0;
    for (const marker of BEDROCK_ARN_RESOURCE_MARKERS) {
      const idx = candidate.indexOf(marker);
      if (idx >= 0 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestMarkerLen = marker.length;
      }
    }
    if (bestIdx === -1) return null;
    candidate = candidate.slice(bestIdx + bestMarkerLen);
    fromArn = true;
  }

  if (!candidate || candidate.includes("/") || /\s/.test(candidate)) {
    return null;
  }

  const firstDot = candidate.indexOf(".");
  if (firstDot <= 0) return null;

  const firstSeg = candidate.slice(0, firstDot);
  const afterFirst = candidate.slice(firstDot + 1);
  let vendor: string;
  let modelPart: string;

  if (BEDROCK_GEO_PREFIXES.has(firstSeg)) {
    const secondDot = afterFirst.indexOf(".");
    if (secondDot <= 0) return null;
    vendor = afterFirst.slice(0, secondDot);
    modelPart = afterFirst.slice(secondDot + 1);
  } else {
    vendor = firstSeg;
    modelPart = afterFirst;
  }

  if (!(`${vendor}/` in VENDOR_PREFIX_TO_PROVIDER) || !modelPart) {
    return null;
  }

  const stripped = stripBedrockVersionSuffix(modelPart);
  if (!stripped) return null;

  const hasBedrockSuffix = stripped !== modelPart;
  const hasGeoPrefix = vendor !== firstSeg;
  if (!fromArn && !hasBedrockSlash && !hasGeoPrefix && !hasBedrockSuffix) {
    return null;
  }

  return `${vendor}/${stripped}`;
}

function stripVertexVersionSuffix(modelWithVer: string): string | null {
  const atIdx = modelWithVer.indexOf("@");
  if (atIdx <= 0) return null;
  if (modelWithVer.indexOf("@", atIdx + 1) !== -1) return null;

  const base = modelWithVer.slice(0, atIdx);
  const suffix = modelWithVer.slice(atIdx + 1);
  if (!base || /\s/.test(base) || /\s/.test(suffix)) return null;
  if (suffix === "default") return base;
  if (suffix.length === 8 && isAllAsciiDigits(suffix)) {
    return `${base}-${suffix}`;
  }
  return null;
}

function isValidVertexPathPrefix(prefix: string): boolean {
  if (!prefix) return true;
  const parts = prefix.split("/");
  if (parts.length === 2) {
    return parts[0] === "locations" && parts[1].length > 0 && !/\s/.test(parts[1]);
  }
  if (parts.length === 4) {
    return (
      parts[0] === "projects" &&
      parts[1].length > 0 &&
      !/\s/.test(parts[1]) &&
      parts[2] === "locations" &&
      parts[3].length > 0 &&
      !/\s/.test(parts[3])
    );
  }
  return false;
}

function unwrapVertexModelId(withoutTagLower: string): string | null {
  let candidate = withoutTagLower;
  let hadVertexPrefix = false;
  for (const prefix of VERTEX_PREFIXES) {
    if (candidate.startsWith(prefix)) {
      candidate = candidate.slice(prefix.length);
      hadVertexPrefix = true;
      break;
    }
  }

  const pubMarkerIdx = candidate.startsWith("publishers/") ? 0 : candidate.indexOf("/publishers/");
  if (pubMarkerIdx !== -1) {
    const pathPrefix = pubMarkerIdx === 0 ? "" : candidate.slice(0, pubMarkerIdx);
    if (!isValidVertexPathPrefix(pathPrefix)) return null;

    const afterPublishers = candidate.slice(
      pubMarkerIdx === 0 ? "publishers/".length : pubMarkerIdx + "/publishers/".length,
    );
    const pubSlash = afterPublishers.indexOf("/");
    if (pubSlash <= 0) return null;
    const publisher = afterPublishers.slice(0, pubSlash);
    const rest = afterPublishers.slice(pubSlash + 1);
    if (!rest.startsWith("models/")) return null;
    const modelWithVer = rest.slice("models/".length);
    if (!modelWithVer || modelWithVer.includes("/") || /\s/.test(modelWithVer)) {
      return null;
    }
    if (!(`${publisher}/` in VENDOR_PREFIX_TO_PROVIDER)) return null;

    if (modelWithVer.includes("@")) {
      const stripped = stripVertexVersionSuffix(modelWithVer);
      return stripped ? `${publisher}/${stripped}` : null;
    }
    return `${publisher}/${modelWithVer}`;
  }

  if (candidate.includes("@")) {
    if (candidate.includes("/")) {
      const slashIdx = candidate.indexOf("/");
      if (candidate.indexOf("/", slashIdx + 1) !== -1) return null;
      const prefixWithSlash = candidate.slice(0, slashIdx + 1);
      if (!(prefixWithSlash in VENDOR_PREFIX_TO_PROVIDER)) return null;
      const rest = candidate.slice(slashIdx + 1);
      const stripped = stripVertexVersionSuffix(rest);
      return stripped ? `${prefixWithSlash}${stripped}` : null;
    }
    return stripVertexVersionSuffix(candidate);
  }

  if (hadVertexPrefix && candidate && !candidate.includes("/") && !/\s/.test(candidate)) {
    const familyProvider = inferFamilyPrefixProvider(candidate);
    if (familyProvider && familyProvider !== "gemini") {
      return candidate;
    }
  }

  return null;
}

function unwrapCloudRoutedModelId(withoutTagLower: string): string | null {
  return unwrapBedrockModelId(withoutTagLower) ?? unwrapVertexModelId(withoutTagLower);
}

export function stripVendorPrefix(rawId: string): string {
  const lower = rawId.trim().toLowerCase();
  for (const prefix of KNOWN_VENDOR_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return lower.slice(prefix.length);
    }
  }
  return lower;
}

export function stripDateSuffix(id: string): string {
  return id.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");
}

function inferVendorPrefixProvider(rawTrimmedLower: string): ProviderId | null {
  for (const [prefix, provider] of Object.entries(VENDOR_PREFIX_TO_PROVIDER)) {
    if (rawTrimmedLower.startsWith(prefix)) {
      return provider;
    }
  }
  return null;
}

function selectUniqueProviderMatch(matches: readonly ModelRecord[]): ModelRecord | null {
  if (matches.length === 0) return null;
  const distinctProviders = new Set(matches.map((m) => m.provider));
  if (distinctProviders.size !== 1) return null;
  return matches.find((m) => m.status === "active") ?? matches[0];
}

function collapseSpacesToHyphens(s: string): string {
  return s.trim().replace(/\s+/g, "-").replace(/-{2,}/g, "-");
}

function inferFamilyPrefixProvider(id: string): ProviderId | null {
  if (/^(?:gemini-|gemma-|genie-|lyria-|veo-|imagen-)/.test(id)) return "gemini";
  if (/^claude-/.test(id)) return "claude";
  if (/^(?:gpt-|chatgpt-|codex-|o1(?:-|$)|o3(?:-|$)|o4(?:-|$))/.test(id)) return "openai";
  if (/^deepseek-/.test(id)) return "deepseek";
  if (/^(?:kimi-|moonshot-)/.test(id)) return "kimi";
  if (/^grok-/.test(id)) return "xai";
  if (/^glm-/.test(id)) return "zai";
  if (/^(?:qwen(?:\d|-)|qwq-)/.test(id)) return "qwen";
  return null;
}

function effectiveStatusForRank(model: ModelRecord, now: Date): ModelRecord["status"] {
  if (model.status === "retired") {
    return "retired";
  }
  if (model.shutdown_date && /^\d{4}-\d{2}-\d{2}$/.test(model.shutdown_date)) {
    const targetMs = Date.parse(`${model.shutdown_date}T00:00:00Z`);
    const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (Number.isFinite(targetMs) && targetMs <= todayUtcMs) {
      return "retired";
    }
  }
  return model.status;
}

function rankAmbiguousCandidates(
  matches: readonly ModelRecord[],
  now: Date,
  explicitProvider?: ProviderId | null,
): { candidates: string[]; ambiguousProvider: ProviderId | null } {
  const seen = new Set<string>();
  const unique: ModelRecord[] = [];
  for (const m of matches) {
    const key = `${m.provider}:${m.canonical_id}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(m);
    }
  }
  if (unique.length === 0) {
    return { candidates: [], ambiguousProvider: null };
  }

  const active = unique.filter((m) => isEffectiveActive(m, now));
  const pool = active.length > 0 ? active : unique;
  const ranked = pool
    .map((model) => ({ model, effectiveStatus: effectiveStatusForRank(model, now) }))
    .sort(compareModelsForListing);

  const candidates: string[] = [];
  const seenIds = new Set<string>();
  for (const entry of ranked) {
    if (!seenIds.has(entry.model.canonical_id)) {
      seenIds.add(entry.model.canonical_id);
      candidates.push(entry.model.canonical_id);
      if (candidates.length >= 5) break;
    }
  }

  const distinctProviders = new Set(unique.map((m) => m.provider));
  const ambiguousProvider =
    explicitProvider !== undefined
      ? explicitProvider
      : distinctProviders.size === 1
        ? ([...distinctProviders][0] ?? null)
        : null;

  return { candidates, ambiguousProvider };
}

function findDirectOrAliasMatch(
  rawTrimmedLower: string,
  models: readonly ModelRecord[],
  allowExact = true,
  onAmbiguous?: (matches: readonly ModelRecord[]) => void,
): { model: ModelRecord; strategy: "exact" | "normalized" } | null {
  const hintedProvider = inferVendorPrefixProvider(rawTrimmedLower);
  const searchPool = hintedProvider
    ? models.filter((m) => (m.provider as string) === hintedProvider)
    : models;

  const withoutPrefix = stripVendorPrefix(rawTrimmedLower);
  const hasPrefix = withoutPrefix !== rawTrimmedLower;
  const withoutDate = stripDateSuffix(withoutPrefix);

  // 1. Literal canonical_id match (unprefixed only for "exact")
  const literalCanonicalMatches = searchPool.filter(
    (candidate) => candidate.canonical_id.toLowerCase() === rawTrimmedLower,
  );
  const uniqueLiteralCanonical = selectUniqueProviderMatch(literalCanonicalMatches);
  if (uniqueLiteralCanonical) {
    return {
      model: uniqueLiteralCanonical,
      strategy: !hasPrefix && allowExact ? "exact" : "normalized",
    };
  }
  if (literalCanonicalMatches.length > 1) {
    onAmbiguous?.(literalCanonicalMatches);
  }

  // 2. Literal alias match (evaluated before prefix stripping; vendor-prefixed inputs remain "normalized")
  const literalAliasMatches = searchPool.filter((candidate) =>
    candidate.aliases.some((alias) => alias.toLowerCase() === rawTrimmedLower),
  );
  const uniqueLiteralAlias = selectUniqueProviderMatch(literalAliasMatches);
  if (uniqueLiteralAlias) {
    return {
      model: uniqueLiteralAlias,
      strategy: !hasPrefix && allowExact ? "exact" : "normalized",
    };
  }
  if (literalAliasMatches.length > 1) {
    onAmbiguous?.(literalAliasMatches);
  }

  // 3-4. Vendor-prefix-stripped canonical_id and alias match (always normalized)
  if (hasPrefix) {
    const strippedCanonicalMatches = searchPool.filter(
      (candidate) => candidate.canonical_id.toLowerCase() === withoutPrefix,
    );
    const uniqueStrippedCanonical = selectUniqueProviderMatch(strippedCanonicalMatches);
    if (uniqueStrippedCanonical) {
      return { model: uniqueStrippedCanonical, strategy: "normalized" };
    }
    if (strippedCanonicalMatches.length > 1) {
      onAmbiguous?.(strippedCanonicalMatches);
    }

    const strippedAliasMatches = searchPool.filter((candidate) =>
      candidate.aliases.some((alias) => {
        const lowerAlias = alias.toLowerCase();
        return lowerAlias === withoutPrefix || stripVendorPrefix(lowerAlias) === withoutPrefix;
      }),
    );
    const uniqueStrippedAlias = selectUniqueProviderMatch(strippedAliasMatches);
    if (uniqueStrippedAlias) {
      return { model: uniqueStrippedAlias, strategy: "normalized" };
    }
    if (strippedAliasMatches.length > 1) {
      onAmbiguous?.(strippedAliasMatches);
    }
  }

  // 5. Date-suffix-normalized match (dated <-> undated alias)
  const dateNormalizedMatches = searchPool.filter((candidate) => {
    const canonBase = stripDateSuffix(stripVendorPrefix(candidate.canonical_id));
    if (canonBase === withoutDate) {
      return true;
    }
    return candidate.aliases.some(
      (alias) => stripDateSuffix(stripVendorPrefix(alias)) === withoutDate,
    );
  });
  const uniqueDateMatch = selectUniqueProviderMatch(dateNormalizedMatches);
  if (uniqueDateMatch) {
    return { model: uniqueDateMatch, strategy: "normalized" };
  }
  if (dateNormalizedMatches.length > 1) {
    onAmbiguous?.(dateNormalizedMatches);
  }

  return null;
}

function foldQwenGenerationHyphen(id: string): string {
  return id.replace(/^qwen-(\d)/, "qwen$1");
}

function foldGemini4Element(id: string): string {
  return id.replace(GEMINI_4_ELEMENT_REGEX, "gemini-$1");
}

function stripEffortSuffix(id: string): string {
  const effortSuffixRegex = /^qwen/i.test(id)
    ? /-(?:minimal|low|medium|high|xhigh)$/
    : /-(?:minimal|low|medium|high|xhigh|max)$/;
  return id.replace(effortSuffixRegex, "");
}

function foldClaudeVersionDots(id: string): string {
  const tierFirst = CLAUDE_TIER_FIRST_DOT_REGEX.exec(id);
  if (tierFirst) {
    return `claude-${tierFirst[1]}-${tierFirst[2]}-${tierFirst[3]}${id.slice(tierFirst[0].length)}`;
  }
  const gen3First = CLAUDE_GEN3_FIRST_DOT_REGEX.exec(id);
  if (gen3First) {
    return `claude-${gen3First[1]}-${gen3First[2]}-${gen3First[3]}${id.slice(gen3First[0].length)}`;
  }
  return id;
}

function isAlphaSegment(seg: string | undefined): boolean {
  return Boolean(seg && /^[a-z]+$/.test(seg));
}

function isDigitSegment(seg: string | undefined): boolean {
  return Boolean(seg && /^\d+$/.test(seg));
}

function matchesClaudeBareGeneration(
  canonicalIdLower: string,
  maj: string,
  min: string | undefined,
): boolean {
  const segs = canonicalIdLower.split("-");
  if (segs[0] !== "claude") return false;
  if (min !== undefined) {
    // Tier-first: claude-<tier>-<maj>-<min>(-...)
    if (isAlphaSegment(segs[1]) && segs[2] === maj && segs[3] === min) return true;
    // Gen-first: claude-<maj>-<min>-<tier>(-...)
    if (segs[1] === maj && segs[2] === min && isAlphaSegment(segs[3])) return true;
    // Legacy dotted exact/prefix: claude-<maj>.<min>(-...)
    const dotted = `claude-${maj}.${min}`;
    return canonicalIdLower === dotted || canonicalIdLower.startsWith(`${dotted}-`);
  }
  // Major-only (e.g. Claude 5, Claude 4, Claude 2):
  // Tier-first: claude-<tier>-<maj>(-...)
  if (isAlphaSegment(segs[1]) && segs[2] === maj) return true;
  // Gen-first: claude-<maj>-<tier>(-...) or claude-<maj>-<min>-<tier>(-...)
  if (
    segs[1] === maj &&
    (isAlphaSegment(segs[2]) || (isDigitSegment(segs[2]) && isAlphaSegment(segs[3])))
  ) {
    return true;
  }
  // Legacy dotted major: claude-2.0 / claude-2.1
  return canonicalIdLower.startsWith(`claude-${maj}.`);
}

function stripTrailingClientTag(input: string): string {
  const trimmed = input.trim();
  if (!trimmed.endsWith(")")) return trimmed;
  const openIdx = trimmed.lastIndexOf("(");
  return openIdx > 0 ? trimmed.slice(0, openIdx).trim() : trimmed;
}

function normalizeDisplaySegment(seg: string): string {
  const cleanSpaces = seg.trim().replace(/\s+/g, " ");
  if (!cleanSpaces) return "";
  for (const vendor of DISPLAY_VENDOR_WORDS) {
    if (cleanSpaces.startsWith(`${vendor} `)) {
      const rest = cleanSpaces.slice(vendor.length + 1).trim();
      if (rest) {
        const collapsedRest = collapseSpacesToHyphens(rest);
        if (MODEL_FAMILY_PREFIX_REGEX.test(collapsedRest)) {
          return collapsedRest;
        }
      }
      break;
    }
  }
  return collapseSpacesToHyphens(cleanSpaces);
}

function normalizeSegmentsWithHarnessRules(
  segments: readonly string[],
  rawFallback: string,
): string {
  if (segments.length >= 2) {
    const last = segments[segments.length - 1];
    const prev = segments[segments.length - 2];
    if (MODEL_FAMILY_PREFIX_REGEX.test(last)) {
      return last;
    }
    const familyStem = SEGMENT_TO_FAMILY_STEM[prev];
    if (familyStem) {
      if (last === familyStem || last in SEGMENT_TO_FAMILY_STEM) {
        return last;
      }
      return `${familyStem}-${last}`;
    }
    return stripVendorPrefix(last);
  }
  return stripVendorPrefix(rawFallback);
}

function normalizeHarnessNotation(rawTrimmedLower: string, allowDisplay: boolean): string {
  const withoutTag = stripTrailingClientTag(rawTrimmedLower);
  if (allowDisplay && /\s/.test(withoutTag)) {
    const rawParts = withoutTag.split("/");
    const segments = rawParts.map((part) => normalizeDisplaySegment(part)).filter(Boolean);
    const singleFallback = segments[0] ?? "";
    return normalizeSegmentsWithHarnessRules(segments, singleFallback);
  }
  const segments = withoutTag.split("/").filter(Boolean);
  return normalizeSegmentsWithHarnessRules(segments, withoutTag);
}

function isEffectiveActive(model: ModelRecord, now: Date): boolean {
  if (model.status !== "active") return false;
  if (model.shutdown_date && /^\d{4}-\d{2}-\d{2}$/.test(model.shutdown_date)) {
    const targetMs = Date.parse(`${model.shutdown_date}T00:00:00Z`);
    const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (Number.isFinite(targetMs) && targetMs <= todayUtcMs) {
      return false;
    }
  }
  return true;
}

function compareNonAlphabeticalRankKeys(a: ModelRecord, b: ModelRecord): number {
  const aVerified = a.source_origin === "live_verified" ? 0 : 1;
  const bVerified = b.source_origin === "live_verified" ? 0 : 1;
  if (aVerified !== bVerified) return aVerified - bVerified;

  const aLite = a.official_url.includes("BerriAI/litellm") ? 1 : 0;
  const bLite = b.official_url.includes("BerriAI/litellm") ? 1 : 0;
  if (aLite !== bLite) return aLite - bLite;

  const aShape = parseModelShape(a.canonical_id);
  const bShape = parseModelShape(b.canonical_id);

  const aHasGen = aShape.generation.length > 0 ? 0 : 1;
  const bHasGen = bShape.generation.length > 0 ? 0 : 1;
  if (aHasGen !== bHasGen) return aHasGen - bHasGen;

  const maxLen = Math.max(aShape.generation.length, bShape.generation.length);
  for (let i = 0; i < maxLen; i += 1) {
    const diff = (bShape.generation[i] ?? 0) - (aShape.generation[i] ?? 0);
    if (diff !== 0) return diff;
  }

  if (aShape.tierRank !== bShape.tierRank) {
    return aShape.tierRank - bShape.tierRank;
  }
  return aShape.segmentCount - bShape.segmentCount;
}

function resolveProviderCodename(
  targetProvider: ProviderId,
  rawToken: string,
  models: readonly ModelRecord[],
  now: Date,
  onAmbiguous: (matches: readonly ModelRecord[], explicitProvider?: ProviderId | null) => void,
): ModelRecord | null {
  const token = rawToken.trim().toLowerCase();
  if (!/^[a-z]{3,}$/.test(token)) {
    return null;
  }

  if (MODIFIER_TOKENS.has(token)) {
    const modifierMatches = models.filter(
      (m) =>
        m.provider === targetProvider &&
        m.canonical_id.toLowerCase().split("-").filter(Boolean).includes(token),
    );
    if (modifierMatches.length > 0) {
      onAmbiguous(modifierMatches, targetProvider);
    }
    return null;
  }

  type BaseCandidate = { model: ModelRecord; lineageKey: string };
  const activeCandidates: BaseCandidate[] = [];
  const nonActiveCandidates: BaseCandidate[] = [];

  for (const candidate of models) {
    if (candidate.provider !== targetProvider) continue;
    const idSegs = candidate.canonical_id.toLowerCase().split("-").filter(Boolean);
    if (!idSegs.includes(token)) continue;

    const shape = parseModelShape(candidate.canonical_id);
    if (shape.isSnapshot || shape.variantRank !== 0 || shape.isAuxiliary) continue;

    const lineageKey = shape.lineageSegments.filter((s) => !MODIFIER_TOKENS.has(s)).join("-");
    if (isEffectiveActive(candidate, now)) {
      activeCandidates.push({ model: candidate, lineageKey });
    } else {
      nonActiveCandidates.push({ model: candidate, lineageKey });
    }
  }

  if (activeCandidates.length > 0) {
    if (new Set(activeCandidates.map((c) => c.lineageKey)).size !== 1) {
      onAmbiguous(
        activeCandidates.map((c) => c.model),
        targetProvider,
      );
      return null;
    }
    const ranked = activeCandidates
      .map(({ model }) => ({ model, effectiveStatus: "active" as const }))
      .sort(compareModelsForListing);
    if (
      ranked.length >= 2 &&
      compareNonAlphabeticalRankKeys(ranked[0].model, ranked[1].model) === 0
    ) {
      onAmbiguous(
        ranked.map((r) => r.model),
        targetProvider,
      );
      return null;
    }
    return ranked[0]?.model ?? null;
  }

  if (nonActiveCandidates.length > 0) {
    if (new Set(nonActiveCandidates.map((c) => c.lineageKey)).size !== 1) {
      onAmbiguous(
        nonActiveCandidates.map((c) => c.model),
        targetProvider,
      );
      return null;
    }
    const ranked = nonActiveCandidates
      .map(({ model }) => ({ model, effectiveStatus: effectiveStatusForRank(model, now) }))
      .sort(compareModelsForListing);
    if (
      ranked.length >= 2 &&
      compareNonAlphabeticalRankKeys(ranked[0].model, ranked[1].model) === 0
    ) {
      onAmbiguous(
        ranked.map((r) => r.model),
        targetProvider,
      );
      return null;
    }
    return ranked[0]?.model ?? null;
  }

  return null;
}

function getGeminiCodenameCandidates(models: readonly ModelRecord[], now: Date): ModelRecord[] {
  const activeGemini = models.filter((m) => m.provider === "gemini" && isEffectiveActive(m, now));
  const codenameModels = activeGemini.filter((m) => {
    const shape = parseModelShape(m.canonical_id);
    if (shape.isSnapshot || shape.variantRank !== 0 || shape.isAuxiliary) return false;
    const segs = m.canonical_id.toLowerCase().split("-").filter(Boolean);
    const lastSeg = segs[segs.length - 1] ?? "";
    return (
      /^[a-z]{3,}$/.test(lastSeg) &&
      !MODIFIER_TOKENS.has(lastSeg) &&
      !GEMINI_BUILDER_CODENAMES.has(lastSeg)
    );
  });
  return codenameModels.length > 0 ? codenameModels : activeGemini;
}

function matchedResolution(
  model: ModelRecord,
  strategy: "exact" | "normalized" | "family_inferred",
): ModelMatchResolution {
  return { model, strategy, candidates: [], ambiguousProvider: null };
}

type OrchestratorAction =
  | { kind: "bare" }
  | { kind: "hyphen"; token: string }
  | { kind: "paren" | "prefix"; inner: string };

function extractOrchestratorAction(trimmed: string): OrchestratorAction | null {
  const headMatch = ORCHESTRATOR_HEAD_REGEX.exec(trimmed);
  if (headMatch) {
    const tailAfterHead = trimmed.slice(headMatch[0].length).trimStart();
    if (!tailAfterHead) {
      return { kind: "bare" };
    }
    if (
      tailAfterHead.startsWith("(") &&
      tailAfterHead.endsWith(")") &&
      tailAfterHead.indexOf(")") === tailAfterHead.length - 1
    ) {
      const inner = tailAfterHead.slice(1, -1).trim();
      return inner ? { kind: "paren", inner } : null;
    }
  }

  const withoutTag = stripTrailingClientTag(trimmed);
  const hyphenMatch = ORCHESTRATOR_HYPHEN_REGEX.exec(withoutTag);
  if (hyphenMatch) {
    return { kind: "hyphen", token: hyphenMatch[1] };
  }

  const headWithoutTag = ORCHESTRATOR_HEAD_REGEX.exec(withoutTag);
  if (!headWithoutTag) {
    return null;
  }

  const tail = withoutTag.slice(headWithoutTag[0].length);
  if (!tail) {
    return { kind: "bare" };
  }
  if (tail.startsWith("(")) {
    return null;
  }

  let idx = 0;
  while (idx < tail.length && /\s/.test(tail[idx])) {
    idx += 1;
  }
  if (idx < tail.length && (tail[idx] === ":" || tail[idx] === "-")) {
    idx += 1;
    while (idx < tail.length && /\s/.test(tail[idx])) {
      idx += 1;
    }
  }
  const inner = tail.slice(idx).trim();
  return inner ? { kind: "prefix", inner } : null;
}

function unwrapOrchestratorTarget(
  innerRaw: string,
  models: readonly ModelRecord[],
  now: Date,
  recordAmbiguity: (matches: readonly ModelRecord[], explicitProvider?: ProviderId | null) => void,
): ModelMatchResolution | null {
  const innerSingleSpaced = innerRaw.trim().replace(/\s+/g, " ");
  if (!innerSingleSpaced) return null;
  if (BARE_HARNESS_NAMES.has(innerSingleSpaced)) {
    recordAmbiguity(getGeminiCodenameCandidates(models, now), "gemini");
    return null;
  }

  const innerRes = resolveModelMatchInternal(innerRaw, models, now, false);
  if (innerRes.model) {
    return {
      ...innerRes,
      strategy: innerRes.strategy === "exact" ? "normalized" : innerRes.strategy,
    };
  }
  if (innerRes.strategy === "ambiguous") {
    return innerRes;
  }

  const fallbackToken = stripEffortSuffix(collapseSpacesToHyphens(innerSingleSpaced));
  const resolved = resolveProviderCodename("gemini", fallbackToken, models, now, recordAmbiguity);
  if (resolved) {
    return matchedResolution(resolved, "family_inferred");
  }
  return null;
}

function resolveModelMatchInternal(
  rawModelId: string,
  models: readonly ModelRecord[],
  now: Date,
  allowOrchestratorUnwrap: boolean,
): ModelMatchResolution {
  const trimmed = rawModelId.trim().toLowerCase();
  if (!trimmed) {
    return { model: null, strategy: "none", candidates: [], ambiguousProvider: null };
  }

  let firstAmbiguity: {
    matches: readonly ModelRecord[];
    explicitProvider?: ProviderId | null;
  } | null = null;
  const recordAmbiguity = (
    matches: readonly ModelRecord[],
    explicitProvider?: ProviderId | null,
  ): void => {
    if (!firstAmbiguity && matches.length > 0) {
      firstAmbiguity = { matches, explicitProvider };
    }
  };

  // (A) Direct / literal match on trimmed
  const direct = findDirectOrAliasMatch(trimmed, models, true, recordAmbiguity);
  if (direct) {
    return matchedResolution(direct.model, direct.strategy);
  }

  const allowDisplay = rawModelId.length <= 256;

  // (B) G3 Orchestrator check (before stripTrailingClientTag, skipped if rawModelId.length > 256)
  if (allowDisplay && allowOrchestratorUnwrap) {
    const action = extractOrchestratorAction(trimmed);
    if (action) {
      if (action.kind === "bare") {
        recordAmbiguity(getGeminiCodenameCandidates(models, now), "gemini");
      } else if (action.kind === "hyphen") {
        const resolved = resolveProviderCodename(
          "gemini",
          action.token,
          models,
          now,
          recordAmbiguity,
        );
        if (resolved) {
          return matchedResolution(resolved, "family_inferred");
        }
      } else if (action.kind === "paren" && /^[a-z0-9._-]+$/.test(action.inner)) {
        if (BARE_HARNESS_NAMES.has(action.inner)) {
          recordAmbiguity(getGeminiCodenameCandidates(models, now), "gemini");
        } else {
          const resolved = resolveProviderCodename(
            "gemini",
            action.inner,
            models,
            now,
            recordAmbiguity,
          );
          if (resolved) {
            return matchedResolution(resolved, "family_inferred");
          }
        }
      } else {
        const unwrapped = unwrapOrchestratorTarget(action.inner, models, now, recordAmbiguity);
        if (unwrapped) {
          return unwrapped;
        }
      }
    }
  }

  // (C) stripTrailingClientTag + Bare Harness / Billing Plan / Synthetic / Local Runtime Guards + Cloud Unwrap + G2 Display Space Collapse
  const withoutTag = stripTrailingClientTag(trimmed);
  const withoutTagSingleSpaced = allowDisplay ? withoutTag.replace(/\s+/g, " ") : withoutTag;
  if (
    BARE_HARNESS_NAMES.has(withoutTagSingleSpaced) ||
    BILLING_PLAN_LABELS.has(withoutTagSingleSpaced) ||
    SYNTHETIC_PLACEHOLDER_LABELS.has(withoutTagSingleSpaced) ||
    hasLocalRuntimePrefix(withoutTag)
  ) {
    return { model: null, strategy: "none", candidates: [], ambiguousProvider: null };
  }

  const cloudUnwrapped = unwrapCloudRoutedModelId(withoutTag);
  if (cloudUnwrapped && isLocalRuntimeOrColonTag(cloudUnwrapped)) {
    return { model: null, strategy: "none", candidates: [], ambiguousProvider: null };
  }
  if (!cloudUnwrapped && isLocalRuntimeOrColonTag(withoutTag)) {
    return { model: null, strategy: "none", candidates: [], ambiguousProvider: null };
  }

  const effectiveWithoutTag = cloudUnwrapped ?? withoutTag;
  if (effectiveWithoutTag !== trimmed) {
    const fromWithoutTag = findDirectOrAliasMatch(
      effectiveWithoutTag,
      models,
      false,
      recordAmbiguity,
    );
    if (fromWithoutTag) {
      return matchedResolution(fromWithoutTag.model, "normalized");
    }
  }

  const normalized = normalizeHarnessNotation(cloudUnwrapped ?? trimmed, allowDisplay);
  if (BILLING_PLAN_LABELS.has(normalized)) {
    return { model: null, strategy: "none", candidates: [], ambiguousProvider: null };
  }
  if (normalized && normalized !== trimmed) {
    const fromNormalized = findDirectOrAliasMatch(normalized, models, false, recordAmbiguity);
    if (fromNormalized) {
      return matchedResolution(fromNormalized.model, "normalized");
    }
  }

  // (D) Effort suffix strip (with Qwen -max guard) + Qwen/Claude/Gemini-4 element folding
  const strippedEffort = stripEffortSuffix(normalized);
  if (strippedEffort && strippedEffort !== normalized) {
    const fromEffort = findDirectOrAliasMatch(strippedEffort, models, false, recordAmbiguity);
    if (fromEffort) {
      return matchedResolution(fromEffort.model, "normalized");
    }
  }

  const vendorHintSource = cloudUnwrapped ?? trimmed;
  const hintedProvider =
    inferFamilyPrefixProvider(normalized) ?? inferVendorPrefixProvider(vendorHintSource);
  const scopedModels = hintedProvider
    ? models.filter((m) => (m.provider as string) === hintedProvider)
    : models;
  for (const baseCandidate of [normalized, strippedEffort]) {
    for (const foldFn of [foldQwenGenerationHyphen, foldClaudeVersionDots, foldGemini4Element]) {
      const folded = foldFn(baseCandidate);
      if (folded && folded !== baseCandidate) {
        const fromFold = findDirectOrAliasMatch(folded, scopedModels, false, recordAmbiguity);
        if (fromFold) {
          return matchedResolution(fromFold.model, "normalized");
        }
      }
    }
  }

  // (E) Unified <vendor>/<codename> and <family>-<codename> short-alias resolution
  const slashSegments =
    allowDisplay && /\s/.test(effectiveWithoutTag)
      ? effectiveWithoutTag
          .split("/")
          .map((part) => normalizeDisplaySegment(part))
          .filter(Boolean)
      : effectiveWithoutTag.split("/").filter(Boolean);
  if (slashSegments.length === 2) {
    const targetProvider = SHORT_ALIAS_PROVIDER_MAP[slashSegments[0]];
    if (targetProvider) {
      const codenameToken = stripEffortSuffix(slashSegments[1]);
      const inferred = resolveProviderCodename(
        targetProvider,
        codenameToken,
        models,
        now,
        recordAmbiguity,
      );
      if (inferred) {
        return matchedResolution(inferred, "family_inferred");
      }
    }
  }

  for (const baseCandidate of [...new Set([strippedEffort, normalized])]) {
    const hyphenIdx = baseCandidate.indexOf("-");
    if (hyphenIdx <= 0) continue;
    const familySeg = baseCandidate.slice(0, hyphenIdx);
    const codenameSeg = baseCandidate.slice(hyphenIdx + 1);
    const targetProvider = SHORT_ALIAS_PROVIDER_MAP[familySeg];
    if (targetProvider) {
      const inferred = resolveProviderCodename(
        targetProvider,
        codenameSeg,
        models,
        now,
        recordAmbiguity,
      );
      if (inferred) {
        return matchedResolution(inferred, "family_inferred");
      }
    }
  }

  // (F) Ambiguity emission
  if (!firstAmbiguity) {
    const vendorTarget =
      SHORT_ALIAS_PROVIDER_MAP[normalized] ?? SHORT_ALIAS_PROVIDER_MAP[withoutTagSingleSpaced];
    if (vendorTarget) {
      const providerModels = models.filter((m) => m.provider === vendorTarget);
      recordAmbiguity(providerModels, vendorTarget);
    }
  }

  if (!firstAmbiguity) {
    const prefixStems = [...new Set([strippedEffort, normalized])].filter(
      (stem) => stem.includes("-") || /\d/.test(stem),
    );
    for (const stem of prefixStems) {
      const stemPrefix = `${stem}-`;
      const scopeProvider =
        inferFamilyPrefixProvider(stem) ?? inferVendorPrefixProvider(vendorHintSource);
      const pool = scopeProvider ? models.filter((m) => m.provider === scopeProvider) : models;
      const prefixMatches = pool.filter((candidate) => {
        if (candidate.canonical_id.toLowerCase().startsWith(stemPrefix)) {
          return true;
        }
        return candidate.aliases.some((alias) => stripVendorPrefix(alias).startsWith(stemPrefix));
      });
      if (prefixMatches.length > 0) {
        recordAmbiguity(prefixMatches, scopeProvider ?? undefined);
        break;
      }
    }
  }

  if (!firstAmbiguity) {
    for (const stem of [...new Set([strippedEffort, normalized])]) {
      const bareGen = CLAUDE_BARE_GEN_REGEX.exec(stem);
      if (!bareGen) continue;
      const maj = bareGen[1];
      const min = bareGen[2];
      const claudeGenMatches = models.filter(
        (candidate) =>
          candidate.provider === "claude" &&
          matchesClaudeBareGeneration(candidate.canonical_id.toLowerCase(), maj, min),
      );
      if (claudeGenMatches.length > 0) {
        recordAmbiguity(claudeGenMatches, "claude");
        break;
      }
    }
  }

  if (firstAmbiguity) {
    const resolvedAmbiguity: {
      matches: readonly ModelRecord[];
      explicitProvider?: ProviderId | null;
    } = firstAmbiguity;
    const { candidates, ambiguousProvider } = rankAmbiguousCandidates(
      resolvedAmbiguity.matches,
      now,
      resolvedAmbiguity.explicitProvider,
    );
    if (candidates.length > 0) {
      return { model: null, strategy: "ambiguous", candidates, ambiguousProvider };
    }
  }

  return { model: null, strategy: "none", candidates: [], ambiguousProvider: null };
}

export function resolveModelMatchWithStrategy(
  rawModelId: string,
  models: readonly ModelRecord[],
  now: Date = new Date(),
): ModelMatchResolution {
  return resolveModelMatchInternal(rawModelId, models, now, true);
}

export function resolveModelMatch(
  rawModelId: string,
  models: readonly ModelRecord[],
  now: Date = new Date(),
): ModelRecord | null {
  return resolveModelMatchWithStrategy(rawModelId, models, now).model;
}
