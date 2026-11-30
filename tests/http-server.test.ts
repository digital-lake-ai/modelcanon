import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { describe, expect, it, vi } from "vitest";
import { parseMcpCliOptions, runCli } from "../src/cli.js";
import { MCP_SERVER_VERSION, startHttpMcpServer, startHttpServer } from "../src/mcp/server.js";
import type { CatalogSnapshot } from "../src/schema/models.js";
import { CatalogCacheStore } from "../src/store/cache.js";

const SAMPLE_SNAPSHOT: CatalogSnapshot = {
  schema_version: "1.0.0",
  generated_at: "2026-11-26T08:00:00Z",
  stale: false,
  models: [
    {
      canonical_id: "claude-opus-5-5",
      aliases: ["anthropic/claude-opus-5-5"],
      provider: "claude",
      status: "active",
      deprecation_date: null,
      shutdown_date: null,
      replacement_id: null,
      context_window: 1_000_000,
      max_output_tokens: 128_000,
      supports_temperature: false,
      supports_reasoning: true,
      supports_tool_call: true,
      pricing_per_1m: { input_usd: 15, output_usd: 75 },
      api_constraints: ["temperature parameter unsupported"],
      official_url: "https://platform.claude.com/docs/en/release-notes/overview.md",
      source_origin: "live_verified",
      last_verified_at: "2026-11-26T08:00:00Z",
    },
    {
      canonical_id: "gemini-3.8-flash",
      aliases: [],
      provider: "gemini",
      status: "active",
      deprecation_date: null,
      shutdown_date: null,
      replacement_id: null,
      context_window: 1_000_000,
      max_output_tokens: 65_536,
      supports_temperature: true,
      supports_reasoning: true,
      supports_tool_call: true,
      pricing_per_1m: null,
      api_constraints: [],
      official_url: "https://ai.google.dev/gemini-api/docs",
      source_origin: "live_verified",
      last_verified_at: "2026-11-26T08:00:00Z",
    },
  ],
  events: [
    {
      id: "evt_claude_opus_5_5",
      slug: "claude-opus-5-5-launch",
      provider: "claude",
      category: "new_model",
      severity: "info",
      confidence: "high",
      models_affected: ["claude-opus-5-5"],
      title: "Claude Opus 5.5 launched",
      agent_summary: "Claude Opus 5.5 launched with 1M context window.",
      evidence_quote: "Claude Opus 5.5 now generally available.",
      source_url: "https://platform.claude.com/docs/en/release-notes/overview.md",
      published_at: "2026-11-20",
      detected_at: "2026-11-26T08:00:00Z",
    },
  ],
};

function sendRawHttp(options: {
  port: number;
  host?: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: options.host ?? "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe("Stateless Streamable HTTP MCP transport", () => {
  it("serves MCP tools and resources over Streamable HTTP using the official SDK client", async () => {
    expect(startHttpServer).toBe(startHttpMcpServer);

    const handle = await startHttpMcpServer({
      port: 0,
      getSnapshot: async () => SAMPLE_SNAPSHOT,
      now: () => new Date("2026-11-26T08:00:00Z"),
    });

    const client = new Client({ name: "http-test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(handle.address));

    try {
      await client.connect(transport);

      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name).sort()).toEqual([
        "audit_model_id",
        "get_latest_updates",
        "list_active_models",
      ]);

      const auditRes = await client.callTool({
        name: "audit_model_id",
        arguments: { model_id: "claude-opus-5-5" },
      });
      const auditParsed = JSON.parse(
        (auditRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "{}",
      );
      expect(auditParsed.status).toBe("active");
      expect(auditParsed.context_window).toBe(1_000_000);

      const listRes = await client.callTool({
        name: "list_active_models",
        arguments: { provider: "gemini" },
      });
      const listParsed = JSON.parse(
        (listRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "{}",
      );
      expect(listParsed.models[0]?.canonical_id).toBe("gemini-3.8-flash");

      const updatesRes = await client.callTool({
        name: "get_latest_updates",
        arguments: { provider: "claude" },
      });
      const updatesParsed = JSON.parse(
        (updatesRes.content as Array<{ type: string; text: string }>)[0]?.text ?? "{}",
      );
      expect(updatesParsed.updates).toHaveLength(1);

      const resources = await client.listResources();
      expect(resources.resources.map((r) => r.uri)).toContain("modelcanon://catalog/summary");

      const summary = await client.readResource({ uri: "modelcanon://catalog/summary" });
      const summaryText =
        summary.contents[0] && "text" in summary.contents[0] ? summary.contents[0].text : "{}";
      expect(JSON.parse(summaryText).total_models).toBe(2);
    } finally {
      await client.close();
      await handle.close();
    }
  });

  it("shares a single CatalogCacheStore across concurrent stateless POST /mcp requests", async () => {
    const dir = mkdtempSync(join(tmpdir(), "modelcanon-http-cache-"));
    let fetchCount = 0;

    const slowFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("models.dev")) {
        fetchCount += 1;
        await new Promise((r) => setTimeout(r, 60));
      }
      return new Response("{}", { status: 200 });
    };

    const cacheStore = new CatalogCacheStore({
      cacheFilePath: join(dir, "snapshot.json"),
      now: () => new Date("2026-11-26T08:00:00Z"),
      ttlSeconds: 3600,
    });

    const handle = await startHttpMcpServer({
      port: 0,
      cacheStore,
      fetchImpl: slowFetch,
      now: () => new Date("2026-11-26T08:00:00Z"),
    });

    try {
      const payload = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "list_active_models",
          arguments: { limit: 1 },
        },
      });

      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          sendRawHttp({
            port: handle.port,
            method: "POST",
            path: "/mcp",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
            },
            body: payload,
          }),
        ),
      );

      for (const res of responses) {
        expect(res.status).toBe(200);
        const parsed = JSON.parse(res.body) as { result?: { content?: unknown[] } };
        expect(parsed.result?.content).toBeDefined();
      }
      expect(fetchCount).toBe(1);
    } finally {
      await handle.close();
      await cacheStore.drain();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces method routing, healthz isolation, Host/Origin validation, body limits, and fail-closed non-loopback", async () => {
    let snapshotCalls = 0;
    const handle = await startHttpMcpServer({
      port: 0,
      getSnapshot: async () => {
        snapshotCalls += 1;
        return SAMPLE_SNAPSHOT;
      },
    });

    try {
      for (const method of ["GET", "DELETE", "PUT"]) {
        const res = await sendRawHttp({
          port: handle.port,
          method,
          path: "/mcp",
        });
        expect(res.status).toBe(405);
        expect(res.headers.allow).toBe("POST");
        expect(JSON.parse(res.body).error.code).toBe(-32000);
      }

      const healthGet = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/healthz",
      });
      expect(healthGet.status).toBe(200);
      expect(JSON.parse(healthGet.body)).toEqual({
        status: "ok",
        version: MCP_SERVER_VERSION,
      });

      const healthHead = await sendRawHttp({
        port: handle.port,
        method: "HEAD",
        path: "/healthz",
      });
      expect(healthHead.status).toBe(200);
      expect(healthHead.body).toBe("");
      expect(snapshotCalls).toBe(0);

      const unknownRoute = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/unknown",
      });
      expect(unknownRoute.status).toBe(404);

      const evilHostHealth = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/healthz",
        headers: { Host: "evil.example.com:3000" },
      });
      expect(evilHostHealth.status).toBe(403);

      const evilHostMcp = await sendRawHttp({
        port: handle.port,
        method: "POST",
        path: "/mcp",
        headers: {
          Host: "evil.example.com",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: "{}",
      });
      expect(evilHostMcp.status).toBe(403);

      const badHost = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/healthz",
        headers: { Host: "bad/host" },
      });
      expect(badHost.status).toBe(400);

      const localhostHost = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/healthz",
        headers: { Host: `localhost:${handle.port}` },
      });
      expect(localhostHost.status).toBe(200);

      const badOrigin = await sendRawHttp({
        port: handle.port,
        method: "POST",
        path: "/mcp",
        headers: {
          Origin: "https://evil.example.com",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: "{}",
      });
      expect(badOrigin.status).toBe(403);

      const nullOrigin = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/healthz",
        headers: { Origin: "null" },
      });
      expect(nullOrigin.status).toBe(403);

      const okOrigin = await sendRawHttp({
        port: handle.port,
        method: "GET",
        path: "/healthz",
        headers: { Origin: "http://localhost:5173" },
      });
      expect(okOrigin.status).toBe(200);

      const oversizedPayload = JSON.stringify({
        jsonrpc: "2.0",
        id: 99,
        method: "tools/list",
        params: { padding: "x".repeat(70 * 1024) },
      });
      const oversizedRes = await sendRawHttp({
        port: handle.port,
        method: "POST",
        path: "/mcp",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Content-Length": String(Buffer.byteLength(oversizedPayload, "utf8")),
        },
        body: oversizedPayload,
      });
      expect(oversizedRes.status).toBe(413);
    } finally {
      await handle.close();
    }

    await expect(startHttpMcpServer({ host: "0.0.0.0", port: 0 })).rejects.toThrow(
      /non-loopback host/i,
    );

    const wildcardHandle = await startHttpMcpServer({
      host: "0.0.0.0",
      port: 0,
      allowedHosts: ["mcp.example.internal"],
      getSnapshot: async () => SAMPLE_SNAPSHOT,
    });
    try {
      const deniedDefault = await sendRawHttp({
        port: wildcardHandle.port,
        host: "127.0.0.1",
        method: "GET",
        path: "/healthz",
        headers: { Host: `localhost:${wildcardHandle.port}` },
      });
      expect(deniedDefault.status).toBe(403);

      const allowedExplicit = await sendRawHttp({
        port: wildcardHandle.port,
        host: "127.0.0.1",
        method: "GET",
        path: "/healthz",
        headers: { Host: "mcp.example.internal:3000" },
      });
      expect(allowedExplicit.status).toBe(200);
    } finally {
      await wildcardHandle.close();
    }
  });

  it("parses --http CLI options with flag > env precedence and keeps default stdio port-free", async () => {
    expect(parseMcpCliOptions([])).toEqual({
      http: false,
      host: undefined,
      port: undefined,
    });

    expect(
      parseMcpCliOptions(["--http", "--host", "127.0.0.1", "--port", "4100"], {
        MODELCANON_HOST: "0.0.0.0",
        MODELCANON_PORT: "9999",
      }),
    ).toEqual({
      http: true,
      host: "127.0.0.1",
      port: 4100,
    });

    expect(
      parseMcpCliOptions(["--http"], {
        MODELCANON_HOST: "::1",
        MODELCANON_PORT: "4200",
      }),
    ).toEqual({
      http: true,
      host: "::1",
      port: 4200,
    });

    for (const invalidPort of ["0", "65536", "-1", "3000px", "abc", ""]) {
      expect(() => parseMcpCliOptions(["--http", "--port", invalidPort], {})).toThrow();
      expect(() =>
        parseMcpCliOptions(["--http"], {
          MODELCANON_PORT: invalidPort === "" ? "invalid" : invalidPort,
        }),
      ).toThrow();
    }

    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      const badCode = await runCli(["--http", "--port", "0"]);
      expect(badCode).toBe(1);

      const freePort = await new Promise<number>((resolve, reject) => {
        const probe = createNetServer();
        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
          const addr = probe.address();
          const port = typeof addr === "object" && addr !== null ? addr.port : 0;
          probe.close((err) => (err ? reject(err) : resolve(port)));
        });
      });

      stdoutSpy.mockClear();
      stderrSpy.mockClear();

      const ac = new AbortController();
      const cliPromise = runCli(["mcp", "--http", "--port", String(freePort)], {
        signal: ac.signal,
        env: {},
      });

      await new Promise((r) => setTimeout(r, 40));
      const health = await sendRawHttp({
        port: freePort,
        method: "GET",
        path: "/healthz",
      });
      expect(health.status).toBe(200);
      expect(stdoutSpy).not.toHaveBeenCalled();
      expect(stderrSpy.mock.calls.map((c) => String(c[0])).join("")).toContain(
        `http://127.0.0.1:${freePort}/mcp`,
      );

      ac.abort();
      expect(await cliPromise).toBe(0);

      // Default invocation ("stdio") must never start an HTTP server
      const stdioStartSpy = vi
        .spyOn(StdioServerTransport.prototype, "start")
        .mockResolvedValueOnce(undefined);
      expect(await runCli([])).toBe(0);
      expect(stdioStartSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
