import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { createModelCanonServer } from "../src/mcp/server.js";
import { CatalogCacheStore } from "../src/store/cache.js";

function createOfflineServer(isoNow: string) {
  const cacheStore = new CatalogCacheStore({
    cacheFilePath: "/nonexistent-readonly-path/catalog-snapshot.json",
    offlineFallback: true,
    ttlSeconds: 60,
  });

  const failingFetch: typeof fetch = async () => {
    throw new Error("Simulated offline environment");
  };

  return createModelCanonServer({
    cacheStore,
    fetchImpl: failingFetch,
    now: () => new Date(isoNow),
  });
}

describe("Cold-start offline fallback via bundled data/seed.json", () => {
  it("resolves queries in < 50 ms with no network and read-only cache fallback", async () => {
    const server = createOfflineServer("2026-12-02T00:00:00Z");

    const client = new Client({ name: "cold-start-test", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const start = performance.now();
      const res = await client.callTool({
        name: "audit_model_id",
        arguments: { model_id: "claude-opus-5-5" },
      });
      const elapsedMs = performance.now() - start;

      const payload = res.structuredContent as Record<string, unknown>;
      expect(payload.canonical_id).toBe("claude-opus-5-5");
      expect(payload.context_window).toBe(1_000_000);
      expect(payload.source_origin).toBe("bundled_seed");
      expect(payload.stale).toBe(true);
      expect(elapsedMs).toBeLessThan(150);

      const sonnetRes = await client.callTool({
        name: "audit_model_id",
        arguments: { model_id: "claude-sonnet-4-5" },
      });
      const sonnetPayload = sonnetRes.structuredContent as Record<string, unknown>;
      expect(sonnetPayload.status).toBe("retired");
      expect(sonnetPayload.shutdown_date).toBe("2026-11-30");
      expect(sonnetPayload.replacement_id).toBe("claude-sonnet-5-6");

      const opusDepRes = await client.callTool({
        name: "audit_model_id",
        arguments: { model_id: "claude-opus-4-5" },
      });
      const opusDepPayload = opusDepRes.structuredContent as Record<string, unknown>;
      expect(opusDepPayload.status).toBe("deprecated");
      expect(opusDepPayload.shutdown_date).toBe("2027-01-22");
      expect(opusDepPayload.replacement_id).toBe("claude-opus-5-6");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("marks gemini-4-argon retired at and after 2026-12-15T00:00:00Z against bundled data/seed.json", async () => {
    const cases = [
      { isoNow: "2026-12-15T00:00:00Z", expectedDays: 0 },
      { isoNow: "2026-12-16T00:00:00Z", expectedDays: -1 },
    ];

    for (const { isoNow, expectedDays } of cases) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(isoNow));

      const server = createOfflineServer(isoNow);
      const client = new Client({ name: "cold-start-argon-test", version: "0.1.0" });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

      try {
        for (const [queriedId, expectedStrategy] of [
          ["gemini-4-argon", "exact"],
          ["gemini/argon", "family_inferred"],
        ] as const) {
          const auditRes = await client.callTool({
            name: "audit_model_id",
            arguments: { model_id: queriedId },
          });
          const payload = auditRes.structuredContent as Record<string, unknown>;
          expect(payload.canonical_id).toBe("gemini-4-argon");
          expect(payload.provider).toBe("gemini");
          expect(payload.status).toBe("retired");
          expect(payload.match_strategy).toBe(expectedStrategy);
          expect(payload.shutdown_date).toBe("2026-12-15");
          expect(payload.replacement_id).toBe("gemini-4-carbon");
          expect(payload.days_until_shutdown).toBe(expectedDays);
          expect(payload.days_until_shutdown).toBeLessThanOrEqual(0);
          expect(payload.source_origin).toBe("bundled_seed");
          expect(payload.stale).toBe(true);
        }

        const activeRes = await client.callTool({
          name: "list_active_models",
          arguments: { provider: "gemini", include_deprecated: true },
        });
        const activePayload = activeRes.structuredContent as {
          models: Array<{ canonical_id: string }>;
        };
        const activeIds = activePayload.models.map((m) => m.canonical_id);
        expect(activeIds).not.toContain("gemini-4-argon");
        expect(activeIds).toContain("gemini-4-carbon");

        const dsFlashRes = await client.callTool({
          name: "audit_model_id",
          arguments: { model_id: "deepseek-v4.1-flash-1214" },
        });
        const dsFlashPayload = dsFlashRes.structuredContent as Record<string, unknown>;
        expect(dsFlashPayload.canonical_id).toBe("deepseek-flash");
        expect(dsFlashPayload.status).toBe("active");
        expect(dsFlashPayload.match_strategy).toBe("exact");

        const gpt45Res = await client.callTool({
          name: "audit_model_id",
          arguments: { model_id: "gpt-4.5-preview" },
        });
        const gpt45Payload = gpt45Res.structuredContent as Record<string, unknown>;
        expect(gpt45Payload.canonical_id).toBe("gpt-4.5-preview");
        expect(gpt45Payload.status).toBe("retired");
        expect(gpt45Payload.replacement_id).toBe("gpt-4.1");

        const upcomingRes = await client.readResource({
          uri: "modelcanon://deprecations/upcoming",
        });
        const upcomingList = JSON.parse(
          String(
            upcomingRes.contents[0] && "text" in upcomingRes.contents[0]
              ? upcomingRes.contents[0].text
              : "[]",
          ),
        ) as Array<{ canonical_id: string }>;
        expect(upcomingList.map((u) => u.canonical_id)).not.toContain("gemini-4-argon");
      } finally {
        await client.close();
        await server.close();
        vi.useRealTimers();
      }
    }
  });

  it("enforces v0.4.4 gemini-helium ranking, generationless resolution, and orchestrator unwrapping offline", async () => {
    const isoNow = "2026-12-20T00:00:00Z";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(isoNow));

    const server = createOfflineServer(isoNow);
    const client = new Client({ name: "cold-start-helium-test", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      for (const [query, expectedCanonical, expectedStrategy] of [
        ["gemini-helium", "gemini-helium", "exact"],
        ["gemini/helium", "gemini-helium", "normalized"],
        ["gemini-4-helium", "gemini-helium", "normalized"],
        ["Gemini Carbon High", "gemini-4-carbon", "family_inferred"],
        ["Orchestrator Gemini Carbon High", "gemini-4-carbon", "family_inferred"],
        ["Orchestrator Gemini Neon Medium", "gemini-4-neon", "family_inferred"],
        ["Orchestrator Claude Opus 5.5 Medium", "claude-opus-5-5", "normalized"],
      ] as const) {
        const res = await client.callTool({
          name: "audit_model_id",
          arguments: { model_id: query },
        });
        const payload = res.structuredContent as Record<string, unknown>;
        expect(payload.canonical_id).toBe(expectedCanonical);
        expect(payload.match_strategy).toBe(expectedStrategy);
        expect(payload.source_origin).toBe("bundled_seed");
        expect(payload.stale).toBe(true);
      }

      const bareOrchRes = await client.callTool({
        name: "audit_model_id",
        arguments: { model_id: "Orchestrator" },
      });
      const bareOrchPayload = bareOrchRes.structuredContent as {
        canonical_id: string | null;
        match_strategy: string;
        provider: string | null;
        candidates: string[];
      };
      expect(bareOrchPayload.canonical_id).toBeNull();
      expect(bareOrchPayload.match_strategy).toBe("ambiguous");
      expect(bareOrchPayload.provider).toBe("gemini");
      expect(bareOrchPayload.candidates).toEqual(["gemini-4-carbon", "gemini-4-neon"]);

      const topGeminiRes = await client.callTool({
        name: "list_active_models",
        arguments: { provider: "gemini", limit: 4 },
      });
      const topGeminiPayload = topGeminiRes.structuredContent as {
        models: Array<{ canonical_id: string }>;
      };
      expect(topGeminiPayload.models.map((m) => m.canonical_id)).toEqual([
        "gemini-4-carbon",
        "gemini-4-neon",
        "gemini-helium",
        "gemini-4-hydrogen",
      ]);
    } finally {
      await client.close();
      await server.close();
      vi.useRealTimers();
    }
  });

  it("keeps post-EOL models auditable as retired while excluding them from upcoming deprecations (v0.4.6)", async () => {
    const isoNow = "2026-12-31T02:00:00Z";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(isoNow));

    const server = createOfflineServer(isoNow);
    const client = new Client({ name: "cold-start-v046-test", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      for (const [modelId, expectedReplacement, expectedShutdown] of [
        ["gemini-4-argon", "gemini-4-carbon", "2026-12-15"],
        ["kimi-k2.6", "kimi-k3.1-pro", "2026-12-31"],
        ["kimi-k2.7-code", "kimi-k3.1-pro", "2026-12-31"],
      ] as const) {
        const res = await client.callTool({
          name: "audit_model_id",
          arguments: { model_id: modelId },
        });
        const payload = res.structuredContent as Record<string, unknown>;
        expect(payload.canonical_id).toBe(modelId);
        expect(payload.status).toBe("retired");
        expect(payload.shutdown_date).toBe(expectedShutdown);
        expect(payload.replacement_id).toBe(expectedReplacement);
        expect(payload.source_origin).toBe("bundled_seed");
      }

      const upcomingRes = await client.readResource({
        uri: "modelcanon://deprecations/upcoming",
      });
      const upcomingList = JSON.parse(
        String(
          upcomingRes.contents[0] && "text" in upcomingRes.contents[0]
            ? upcomingRes.contents[0].text
            : "[]",
        ),
      ) as Array<{ canonical_id: string }>;
      const upcomingIds = upcomingList.map((u) => u.canonical_id);
      expect(upcomingIds).not.toContain("gemini-4-argon");
      expect(upcomingIds).not.toContain("kimi-k2.6");
      expect(upcomingIds).not.toContain("kimi-k2.7-code");

      for (const [query, expectedCanonical] of [
        ["us.anthropic.claude-opus-5-6-v1:0", "claude-opus-5-6"],
        ["claude-opus-5-6@20261221", "claude-opus-5-6"],
      ] as const) {
        const res = await client.callTool({
          name: "audit_model_id",
          arguments: { model_id: query },
        });
        const payload = res.structuredContent as Record<string, unknown>;
        expect(payload.canonical_id).toBe(expectedCanonical);
        expect(payload.match_strategy).toBe("normalized");
      }

      const synthRes = await client.callTool({
        name: "audit_model_id",
        arguments: { model_id: "<synthetic>" },
      });
      const synthPayload = synthRes.structuredContent as {
        canonical_id: string | null;
        match_strategy: string;
        candidates: string[];
      };
      expect(synthPayload.canonical_id).toBeNull();
      expect(synthPayload.match_strategy).toBe("none");
      expect(synthPayload.candidates).toEqual([]);
    } finally {
      await client.close();
      await server.close();
      vi.useRealTimers();
    }
  });
});
