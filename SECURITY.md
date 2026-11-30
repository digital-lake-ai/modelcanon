# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `0.3.x` | Yes |
| `0.2.x` | Security fixes only |
| `< 0.2.0` | No |

## Reporting a Vulnerability

Please report security vulnerabilities privately via [GitHub Security Advisories](https://github.com/digital-lake-ai/modelcanon/security/advisories/new). This is the only supported reporting channel. Do not open public issues for unpatched vulnerabilities.

### What to Include
1. A clear description of the vulnerability and potential impact.
2. Minimal reproduction steps (MCP tool payload, CLI invocation, or fixture).
3. Your runtime details (Node.js version, Python `uvx` version if applicable, OS, and ModelCanon version).

### Response Timeline
- **Initial Acknowledgment:** Within 48 hours of submission.
- **Triage & Remediation:** Assessment and targeted release timeline within 5 business days.
- **Coordinated Disclosure:** We credit reporters in release advisories unless anonymity is requested.

## Runtime Security & Capability Boundaries

ModelCanon is designed as a deterministic, read-only MCP server with strict isolation boundaries:
- **HTTPS-Only Transport:** Outbound HTTP ingestion enforces `https:` URLs, caps response size (`maxBytes`), limits redirects (`<= 3`), rejects `https` to `http` downgrades, and strips `Authorization`, `x-api-key`, and `x-goog-api-key` headers on cross-origin redirects.
- **Zero Shell Execution:** Runtime code never spawns a shell (`shell: false` in Node.js and `shell=False` in Python `uvx` wrappers).
- **Read-Only Tool Contracts:** All three MCP tools declare `readOnlyHint: true`, `destructiveHint: false`, and `idempotentHint: true`.
- **No Secret Persistence:** Optional provider API keys (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`, `XAI_API_KEY`) are used strictly in memory via headers (`x-goog-api-key` for Gemini, never query parameters) and are never written to disk or logs.
- **Offline & Read-Only Resilience:** Falls back automatically to in-memory caching and the bundled `data/seed.json` snapshot when disk writes or network calls fail.

## Streamable HTTP Transport Security

- **Local Loopback Default:** `stdio` remains the default transport everywhere (`npx`, `uvx`, `Dockerfile`, `server.json`, `smithery.yaml`). Enabling `--http` binds `127.0.0.1:3000` by default.
- **Fail-Closed Non-Loopback Guard:** Non-loopback bindings (such as `0.0.0.0`) refuse to start unless `MODELCANON_ALLOWED_HOSTS` is explicitly configured.
- **DNS Rebinding & Abuse Protections:** Every request validates `Host` (allowing `localhost`, `127.0.0.1`, and `[::1]` in loopback mode) and `Origin` (when present) using strict URL parsing, rejects non-`POST` requests on `/mcp` with `405 Allow: POST`, enforces a `64 KiB` request body limit (`413`), and applies `30s` request / `10s` header / `5s` keep-alive timeouts.
- **No Built-In Authentication or TLS:** `--http` is an unauthenticated loopback transport. Do **not** expose ModelCanon `--http` beyond localhost without placing a reverse proxy enforcing TLS and authentication (e.g., mTLS, OAuth2, or bearer token validation) in front of it.

## Supply-Chain Posture & Dependency Disposition

We audit supply-chain alerts rigorously (`0` known CVEs/GHSAs via `npm audit`, `0` license conflicts; see [#24](https://github.com/digital-lake-ai/modelcanon/issues/24)):

| Package | Scope | Shipped in Runtime Package? | Assessment & Boundary |
| :--- | :--- | :--- | :--- |
| `@modelcontextprotocol/sdk`, `zod` | Direct `dependencies` (Production) | **Yes** | Required for official MCP SDK protocol compliance and Zod `outputSchema` validation. Remains under active security monitoring. |
| `es-module-lexer` | Transitive `devDependencies` (via `vitest`) | **No** (`--omit=dev`, excluded from `package.json#files`) | Compiled WebAssembly ESM parser used exclusively during local/CI test runs (`0` CVEs/GHSAs). |
| `@tybys/wasm-util` | Optional peer `devDependencies` (via `@napi-rs/wasm-runtime`) | **No** (not shipped in runtime distributions) | Uninstalled/optional dev-only WASI utility; never installed or executed by production MCP users. |
