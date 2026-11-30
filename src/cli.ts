#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { auditModelId } from "./domain/query.js";
import { startHttpMcpServer, startMcpServer } from "./mcp/server.js";
import { ingestFullCatalog } from "./registry/providers.js";
import { CatalogCacheStore } from "./store/cache.js";

export interface McpCliOptions {
  http: boolean;
  host?: string;
  port?: number;
}

export interface RunCliOptions {
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

function isAsciiDigits(value: string): boolean {
  if (value.length === 0) return false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

function parseCliPort(rawPort: string, sourceLabel: string): number {
  const trimmed = rawPort.trim();
  if (!isAsciiDigits(trimmed)) {
    throw new Error(`Invalid ${sourceLabel} '${rawPort}': expected an integer from 1 to 65535.`);
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid ${sourceLabel} '${rawPort}': expected an integer from 1 to 65535.`);
  }
  return parsed;
}

export function parseMcpCliOptions(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): McpCliOptions {
  let http = false;
  let cliHost: string | undefined;
  let cliPortRaw: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--http") {
      http = true;
      continue;
    }
    if (arg === "--host") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("Missing value for --host.");
      }
      cliHost = next.trim();
      if (!cliHost) {
        throw new Error("Value for --host cannot be empty.");
      }
      i += 1;
      continue;
    }
    if (arg.startsWith("--host=")) {
      const val = arg.slice("--host=".length).trim();
      if (!val) {
        throw new Error("Value for --host cannot be empty.");
      }
      cliHost = val;
      continue;
    }
    if (arg === "--port") {
      const next = args[i + 1];
      if (!next) {
        throw new Error("Missing value for --port.");
      }
      cliPortRaw = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--port=")) {
      cliPortRaw = arg.slice("--port=".length);
      continue;
    }
    throw new Error(`Unknown MCP option: ${arg}`);
  }

  const parsedCliPort = cliPortRaw !== undefined ? parseCliPort(cliPortRaw, "--port") : undefined;
  const envHost = env.MODELCANON_HOST?.trim();
  const envPortRaw = env.MODELCANON_PORT?.trim();
  const parsedEnvPort =
    http && parsedCliPort === undefined && envPortRaw !== undefined && envPortRaw !== ""
      ? parseCliPort(envPortRaw, "MODELCANON_PORT")
      : undefined;

  return {
    http,
    host: cliHost ?? (http && envHost ? envHost : undefined),
    port: parsedCliPort ?? parsedEnvPort,
  };
}

export function getCliVersion(): string {
  return "0.3.0";
}

function printHelp(): void {
  process.stdout.write(
    [
      `ModelCanon CLI (v${getCliVersion()})`,
      "",
      "Usage:",
      "  modelcanon [mcp]                        Start the stdio MCP server (default)",
      "  modelcanon [mcp] --http [--host] [--port]  Start stateless Streamable HTTP server",
      "  modelcanon audit <id> [--json]          Audit a single AI model identifier",
      "  modelcanon sync [--json]                Force live refresh of the local catalog cache",
      "  modelcanon --version | -v               Print version",
      "  modelcanon --help | -h                  Print help",
      "",
      "HTTP Environment Variables:",
      "  MODELCANON_HOST           Bind address (default: 127.0.0.1)",
      "  MODELCANON_PORT           TCP port 1..65535 (default: 3000)",
      "  MODELCANON_ALLOWED_HOSTS  Comma-separated hostnames (required for non-loopback bind)",
      "",
    ].join("\n"),
  );
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  options: RunCliOptions = {},
): Promise<number> {
  const [command, ...rest] = argv;
  const env = options.env ?? process.env;

  if (command === "--version" || command === "-v" || command === "version") {
    process.stdout.write(`${getCliVersion()}\n`);
    return 0;
  }

  if (command === "--help" || command === "-h" || command === "help") {
    printHelp();
    return 0;
  }

  if (!command || command === "mcp" || command.startsWith("-")) {
    let mcpOpts: McpCliOptions;
    try {
      const mcpArgs = command === "mcp" ? rest : command ? argv : [];
      mcpOpts = parseMcpCliOptions(mcpArgs, env);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${msg}\n`);
      printHelp();
      return 1;
    }

    if (!mcpOpts.http) {
      await startMcpServer();
      return 0;
    }

    const allowedEnv = env.MODELCANON_ALLOWED_HOSTS
      ? env.MODELCANON_ALLOWED_HOSTS.split(",")
      : undefined;
    const handle = await startHttpMcpServer({
      host: mcpOpts.host,
      port: mcpOpts.port,
      allowedHosts: allowedEnv,
    });
    process.stderr.write(`ModelCanon Streamable HTTP MCP server listening on ${handle.address}\n`);

    await new Promise<void>((resolve) => {
      let settled = false;
      const shutdown = () => {
        if (settled) return;
        settled = true;
        process.off("SIGINT", shutdown);
        process.off("SIGTERM", shutdown);
        resolve();
      };
      if (options.signal?.aborted) {
        shutdown();
        return;
      }
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      options.signal?.addEventListener("abort", shutdown, { once: true });
    });

    await handle.close();
    return 0;
  }

  if (command === "audit") {
    const modelId = rest.find((arg) => !arg.startsWith("-"));
    if (!modelId) {
      process.stderr.write("Usage: modelcanon audit <model_id> [--json]\n");
      return 1;
    }
    const asJson = rest.includes("--json");
    const store = new CatalogCacheStore();
    const snapshot = await store.resolveSnapshot({
      mode: "cli",
      refresh: (previousSources) => ingestFullCatalog({ previousSources }),
    });
    const result = auditModelId(snapshot, modelId);
    if (asJson) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(
        `${result.queried_id} => ${result.status} (canonical: ${result.canonical_id ?? "none"}, shutdown: ${result.shutdown_date ?? "none"}, replacement: ${result.replacement_id ?? "none"})\n`,
      );
    }
    return 0;
  }

  if (command === "sync") {
    const asJson = rest.includes("--json");
    const store = new CatalogCacheStore();
    const previousSources = store.readEnvelope()?.sources ?? {};
    const { snapshot, sources } = await ingestFullCatalog({ previousSources });
    const { persistedToDisk } = store.writeEnvelope(snapshot, sources);
    const summary = {
      generated_at: snapshot.generated_at,
      models: snapshot.models.length,
      events: snapshot.events.length,
      persisted_to_disk: persistedToDisk,
    };
    process.stdout.write(
      asJson
        ? `${JSON.stringify(summary, null, 2)}\n`
        : `Synced ${summary.models} models and ${summary.events} updates.\n`,
    );
    return 0;
  }

  process.stderr.write(`Unknown command: ${command}\n`);
  printHelp();
  return 1;
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli().then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Fatal error: ${msg}\n`);
      process.exitCode = 1;
    },
  );
}
