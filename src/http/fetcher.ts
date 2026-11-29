import { createHash } from "node:crypto";

export interface FetchResourceOptions {
  etag?: string | null;
  lastModified?: string | null;
  accept?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  /** Truncate responses larger than this byte cap on a clean line boundary instead of failing. */
  truncateAtBytes?: number;
  allowHttpForTests?: boolean;
  fetchImpl?: typeof fetch;
}

export interface FetchResourceResult {
  status: number;
  notModified: boolean;
  body: string | null;
  etag: string | null;
  lastModified: string | null;
  /** SHA-256 hex digest of the returned body (or truncated prefix when `truncated` is true). */
  sha256: string | null;
  contentType: string | null;
  bytesRead: number;
  /** True when the response body was truncated at `truncateAtBytes`. */
  truncated?: boolean;
}

export class FetchLimitError extends Error {
  constructor(
    public readonly url: string,
    public readonly maxBytes: number,
  ) {
    super(`Response from ${url} exceeded maxBytes limit of ${maxBytes} bytes`);
    this.name = "FetchLimitError";
  }
}

export class FetchHttpError extends Error {
  constructor(
    public readonly url: string,
    public readonly status: number,
  ) {
    super(`HTTP GET ${url} failed with status ${status}`);
    this.name = "FetchHttpError";
  }
}

const SENSITIVE_HEADERS = new Set(["authorization", "x-api-key", "x-goog-api-key"]);
const MAX_REDIRECTS = 3;

function assertAllowedUrl(rawUrl: string, allowHttpForTests: boolean): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol === "https:") {
    return parsed;
  }
  if (allowHttpForTests && parsed.protocol === "http:") {
    return parsed;
  }
  throw new Error(`Only HTTPS URLs are permitted (received ${parsed.protocol})`);
}

function stripSensitiveHeaders(headers: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!SENSITIVE_HEADERS.has(key.toLowerCase())) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function applyPrefixTruncation(
  buf: Buffer,
  truncateAtBytes?: number,
): { body: string; bytesRead: number; sha256: string; truncated: boolean } {
  if (truncateAtBytes === undefined || truncateAtBytes <= 0 || buf.byteLength <= truncateAtBytes) {
    return {
      body: buf.toString("utf8"),
      bytesRead: buf.byteLength,
      sha256: createHash("sha256").update(buf).digest("hex"),
      truncated: false,
    };
  }

  let sub = buf.subarray(0, truncateAtBytes);
  const lastNewlineIdx = sub.lastIndexOf(0x0a);
  if (lastNewlineIdx > 0) {
    sub = sub.subarray(0, lastNewlineIdx + 1);
  } else {
    // Rewind over any incomplete trailing UTF-8 sequence when no newline exists in the prefix
    let end = sub.length;
    while (end > 0 && (sub[end - 1] & 0xc0) === 0x80) {
      end -= 1;
    }
    if (end > 0 && sub[end - 1] >= 0xc0) {
      const lead = sub[end - 1];
      const expectedLen = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : 2;
      if (sub.length - (end - 1) < expectedLen) {
        sub = sub.subarray(0, end - 1);
      }
    }
  }

  return {
    body: sub.toString("utf8"),
    bytesRead: sub.byteLength,
    sha256: createHash("sha256").update(sub).digest("hex"),
    truncated: true,
  };
}

export async function fetchResource(
  url: string,
  options: FetchResourceOptions = {},
): Promise<FetchResourceResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const truncateAtBytes =
    typeof options.truncateAtBytes === "number" && options.truncateAtBytes > 0
      ? options.truncateAtBytes
      : undefined;
  const allowHttpForTests = options.allowHttpForTests ?? false;

  let currentUrl = assertAllowedUrl(url, allowHttpForTests);
  let requestHeaders: Record<string, string> = {
    "User-Agent": "ModelCanon/0.2.1 (+https://github.com/digital-lake-ai/modelcanon)",
    ...options.headers,
  };
  if (options.accept) {
    requestHeaders.Accept = options.accept;
  }
  if (options.etag) {
    requestHeaders["If-None-Match"] = options.etag;
  }
  if (options.lastModified) {
    requestHeaders["If-Modified-Since"] = options.lastModified;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      // Always issue HTTP GET (never HEAD) to avoid upstream 500 errors on catalog endpoints.
      const res = await fetchFn(currentUrl.toString(), {
        method: "GET",
        headers: requestHeaders,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const location = res.headers.get("location");
        await res.body?.cancel();
        if (!location || hop === MAX_REDIRECTS) {
          throw new FetchHttpError(currentUrl.toString(), res.status);
        }
        const nextUrl = assertAllowedUrl(
          new URL(location, currentUrl).toString(),
          allowHttpForTests,
        );
        if (nextUrl.origin !== currentUrl.origin) {
          requestHeaders = stripSensitiveHeaders(requestHeaders);
        }
        currentUrl = nextUrl;
        continue;
      }

      response = res;
      break;
    }

    if (!response) {
      throw new FetchHttpError(currentUrl.toString(), 310);
    }

    const etag = response.headers.get("etag");
    const lastModified = response.headers.get("last-modified");
    const contentType = response.headers.get("content-type");

    if (response.status === 304) {
      return {
        status: 304,
        notModified: true,
        body: null,
        etag,
        lastModified,
        sha256: null,
        contentType,
        bytesRead: 0,
      };
    }

    if (!response.ok) {
      throw new FetchHttpError(currentUrl.toString(), response.status);
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader && truncateAtBytes === undefined) {
      const declaredBytes = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
        await response.body?.cancel();
        throw new FetchLimitError(currentUrl.toString(), maxBytes);
      }
    }

    if (!response.body) {
      const text = await response.text();
      const buf = Buffer.from(text, "utf8");
      if (truncateAtBytes === undefined && buf.byteLength > maxBytes) {
        throw new FetchLimitError(currentUrl.toString(), maxBytes);
      }
      const processed = applyPrefixTruncation(buf, truncateAtBytes);
      return {
        status: response.status,
        notModified: false,
        body: processed.body,
        etag,
        lastModified,
        sha256: processed.sha256,
        contentType,
        bytesRead: processed.bytesRead,
        ...(processed.truncated ? { truncated: true } : {}),
      };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        chunks.push(value);
        if (truncateAtBytes !== undefined && totalBytes >= truncateAtBytes) {
          await reader.cancel();
          break;
        }
        if (truncateAtBytes === undefined && totalBytes > maxBytes) {
          await reader.cancel();
          throw new FetchLimitError(currentUrl.toString(), maxBytes);
        }
      }
    }

    const combined = Buffer.concat(chunks);
    const processed = applyPrefixTruncation(combined, truncateAtBytes);
    return {
      status: response.status,
      notModified: false,
      body: processed.body,
      etag,
      lastModified,
      sha256: processed.sha256,
      contentType,
      bytesRead: processed.bytesRead,
      ...(processed.truncated ? { truncated: true } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}
