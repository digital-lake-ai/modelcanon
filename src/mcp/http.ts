import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CatalogCacheStore } from "../store/cache.js";
import { type CreateServerOptions, createModelCanonServer, MCP_SERVER_VERSION } from "./server.js";

export const DEFAULT_HTTP_HOST = "127.0.0.1";
export const DEFAULT_HTTP_PORT = 3000;
export const MAX_HTTP_BODY_BYTES = 64 * 1024;

const HTTP_REQUEST_TIMEOUT_MS = 30_000;
const HTTP_HEADERS_TIMEOUT_MS = 10_000;
const HTTP_KEEP_ALIVE_TIMEOUT_MS = 5_000;

const LOOPBACK_BIND_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DEFAULT_LOOPBACK_ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export interface HttpServerOptions extends CreateServerOptions {
  host?: string;
  port?: number;
  allowedHosts?: string[];
}

export interface HttpServerHandle {
  server: Server;
  host: string;
  port: number;
  address: string;
  close: () => Promise<void>;
}

function isAsciiDigits(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

function parsePortValue(
  rawPort: number | string | undefined,
  allowZero: boolean,
): number | undefined {
  if (rawPort === undefined) return undefined;
  if (typeof rawPort === "number") {
    const min = allowZero ? 0 : 1;
    if (!Number.isInteger(rawPort) || rawPort < min || rawPort > 65535) {
      throw new Error(
        `Invalid HTTP port '${rawPort}': expected an integer between ${min} and 65535.`,
      );
    }
    return rawPort;
  }
  const trimmed = rawPort.trim();
  if (trimmed === "") return undefined;
  if (!isAsciiDigits(trimmed)) {
    throw new Error(`Invalid HTTP port '${rawPort}': expected digits between 1 and 65535.`);
  }
  const parsed = Number(trimmed);
  const min = allowZero ? 0 : 1;
  if (!Number.isInteger(parsed) || parsed < min || parsed > 65535) {
    throw new Error(
      `Invalid HTTP port '${rawPort}': expected an integer between ${min} and 65535.`,
    );
  }
  return parsed;
}

function hasAuthorityDelimiters(value: string): boolean {
  if (value.length === 0) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20) return true;
    const ch = value[i];
    if (ch === "/" || ch === "\\" || ch === "@" || ch === "?" || ch === "#") {
      return true;
    }
  }
  return false;
}

function extractHostname(rawHostHeader: string): string | null {
  if (hasAuthorityDelimiters(rawHostHeader)) {
    return null;
  }
  try {
    const url = new URL(`http://${rawHostHeader}`);
    if (url.username !== "" || url.password !== "" || url.pathname !== "/") {
      return null;
    }
    const hostname = url.hostname.toLowerCase();
    return hostname.length > 0 ? hostname : null;
  } catch {
    return null;
  }
}

function extractOriginHostname(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim();
  if (trimmed === "" || trimmed === "null") {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    if (
      url.username !== "" ||
      url.password !== "" ||
      (url.pathname !== "/" && url.pathname !== "") ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return null;
    }
    const hostname = url.hostname.toLowerCase();
    return hostname.length > 0 ? hostname : null;
  } catch {
    return null;
  }
}

function resolveAllowedHostnames(bindHost: string, explicitAllowed?: string[]): Set<string> {
  const envAllowed = process.env.MODELCANON_ALLOWED_HOSTS
    ? process.env.MODELCANON_ALLOWED_HOSTS.split(",")
    : [];
  const rawEntries = explicitAllowed ?? envAllowed;

  const normalizedExplicit: string[] = [];
  for (const rawEntry of rawEntries) {
    const trimmed = rawEntry.trim();
    if (!trimmed) continue;
    const candidate = trimmed === "::1" ? "[::1]" : trimmed;
    const hostname = extractHostname(candidate);
    if (!hostname) {
      throw new Error(`Invalid MODELCANON_ALLOWED_HOSTS entry '${rawEntry}'.`);
    }
    normalizedExplicit.push(hostname);
  }

  const isLoopback = LOOPBACK_BIND_HOSTS.has(bindHost.toLowerCase());
  if (!isLoopback && normalizedExplicit.length === 0) {
    throw new Error(
      `Refusing to bind HTTP MCP server to non-loopback host '${bindHost}' without MODELCANON_ALLOWED_HOSTS or options.allowedHosts.`,
    );
  }

  if (isLoopback) {
    return new Set([...DEFAULT_LOOPBACK_ALLOWED_HOSTS, ...normalizedExplicit]);
  }
  return new Set(normalizedExplicit);
}

function sendJsonRpcError(
  res: ServerResponse,
  statusCode: number,
  code: number,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    error: { code, message },
    id: null,
  });
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(body);
}

function formatHttpAddress(bindHost: string, actualPort: number): string {
  const cleanHost =
    bindHost.startsWith("[") && bindHost.endsWith("]") ? bindHost.slice(1, -1) : bindHost;
  const formattedHost = cleanHost.includes(":") ? `[${cleanHost}]` : cleanHost;
  return `http://${formattedHost}:${actualPort}/mcp`;
}

export async function startHttpMcpServer(
  options: HttpServerOptions = {},
): Promise<HttpServerHandle> {
  const envHost = process.env.MODELCANON_HOST?.trim();
  const bindHost = (options.host ?? (envHost || DEFAULT_HTTP_HOST)).trim() || DEFAULT_HTTP_HOST;
  const bindPort =
    parsePortValue(options.port, true) ??
    parsePortValue(process.env.MODELCANON_PORT, false) ??
    DEFAULT_HTTP_PORT;
  const allowedHostnames = resolveAllowedHostnames(bindHost, options.allowedHosts);

  const now = options.now ?? (() => new Date());
  const cacheStore = options.cacheStore ?? new CatalogCacheStore({ now });

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rawHost = req.headers.host;
    if (typeof rawHost !== "string") {
      sendJsonRpcError(res, 400, -32000, "Missing Host header.");
      return;
    }

    const hostHostname = extractHostname(rawHost);
    if (!hostHostname) {
      sendJsonRpcError(res, 400, -32000, "Invalid Host header.");
      return;
    }
    if (!allowedHostnames.has(hostHostname)) {
      sendJsonRpcError(res, 403, -32000, "Invalid Host header.");
      return;
    }

    if (req.headers.origin !== undefined) {
      const originHostname =
        typeof req.headers.origin === "string" ? extractOriginHostname(req.headers.origin) : null;
      if (!originHostname || !allowedHostnames.has(originHostname)) {
        sendJsonRpcError(res, 403, -32000, "Invalid Origin header.");
        return;
      }
    }

    let pathname: string;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      sendJsonRpcError(res, 400, -32000, "Invalid request URL.");
      return;
    }

    if (pathname === "/healthz") {
      if (req.method === "GET" || req.method === "HEAD") {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        if (req.method === "HEAD") {
          res.end();
        } else {
          res.end(JSON.stringify({ status: "ok", version: MCP_SERVER_VERSION }));
        }
        return;
      }
      sendJsonRpcError(res, 405, -32000, "Method not allowed.", { Allow: "GET, HEAD" });
      return;
    }

    if (pathname !== "/mcp") {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    if (req.method !== "POST") {
      sendJsonRpcError(res, 405, -32000, "Method not allowed.", { Allow: "POST" });
      return;
    }

    const mcpServer = createModelCanonServer({
      cacheStore,
      fetchImpl: options.fetchImpl,
      now,
      getSnapshot: options.getSnapshot,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_HTTP_BODY_BYTES,
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      void transport.close().catch(() => {});
      void mcpServer.close().catch(() => {});
    };

    res.on("close", cleanup);

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      cleanup();
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, -32603, "Internal server error.");
      }
    }
  };

  const httpServer = createServer((req, res) => {
    void handleRequest(req, res);
  });

  httpServer.requestTimeout = HTTP_REQUEST_TIMEOUT_MS;
  httpServer.headersTimeout = HTTP_HEADERS_TIMEOUT_MS;
  httpServer.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS;

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.off("error", onError);
      resolve();
    };
    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(bindPort, bindHost);
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === "object" && addr !== null ? addr.port : bindPort;
  const resolvedBindHost =
    typeof addr === "object" && addr !== null && bindHost !== "localhost" ? addr.address : bindHost;

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolve, reject) => {
      httpServer.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
      httpServer.closeIdleConnections?.();
      httpServer.closeAllConnections?.();
    });
  };

  return {
    server: httpServer,
    host: resolvedBindHost,
    port: actualPort,
    address: formatHttpAddress(resolvedBindHost, actualPort),
    close,
  };
}

export const startHttpServer = startHttpMcpServer;
