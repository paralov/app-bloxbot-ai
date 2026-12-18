import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import {
  normalizeUnoRouterCatalog,
  UNOROUTER_CATALOG_TTL_MS,
  UNOROUTER_CATALOG_URL,
  UNOROUTER_MODELS_URL,
} from "@/types/unorouter";
import { getUnoRouterCatalog, readUnoRouterKey } from "../../electron/services/UnoRouter";

const RAW_CATALOG = {
  models: [
    {
      model_name: "acme/chat-pro",
      name: "Chat Pro",
      vendor: "Acme",
      type: "chat",
      is_free: false,
      online: true,
      input_price: 1.5,
      output_price: 4,
      tags: ["Text", "Vision", "Files", "Tools", "1M"],
    },
    {
      model_name: "acme/chat-free",
      name: "Chat Free",
      vendor: "Acme",
      type: "chat",
      is_free: true,
      tags: ["Text", "Cache"],
    },
    { model_name: "acme/painter", name: "Painter", type: "image", tags: ["Vision"] },
    { model_name: "acme/movie", name: "Movie", type: "video" },
    { model_name: "acme/indexer", name: "Indexer", type: "embedding" },
    { model_name: "   " },
    { name: "No id" },
  ],
};

describe("normalizeUnoRouterCatalog", () => {
  it("keeps chat models and reads their tags", () => {
    const catalog = normalizeUnoRouterCatalog(RAW_CATALOG, 123);

    expect(catalog.fetchedAt).toBe(123);
    expect(catalog.models.map((model) => model.id)).toEqual(["acme/chat-pro", "acme/chat-free"]);

    const [pro, free] = catalog.models;
    expect(pro).toMatchObject({
      name: "Chat Pro",
      vendor: "Acme",
      free: false,
      online: true,
      context: "1M",
      inputPrice: 1.5,
      outputPrice: 4,
      vision: true,
      files: true,
      tools: true,
      video: false,
    });
    expect(free).toMatchObject({ free: true, context: null, vision: false, tools: false });
  });

  it("rejects a catalog it can't read", () => {
    expect(() => normalizeUnoRouterCatalog({ models: "nope" })).toThrow();
    expect(() => normalizeUnoRouterCatalog(null)).toThrow();
  });
});

describe("getUnoRouterCatalog", () => {
  it("caches the catalog and keeps the last copy when the network fails", async () => {
    let now = 1_000_000;
    let calls = 0;
    const goodFetch = vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify(RAW_CATALOG));
    });

    const first = await getUnoRouterCatalog({ fetchImpl: goodFetch, now: () => now });
    expect(first.models).toHaveLength(2);
    expect(calls).toBe(1);

    const cached = await getUnoRouterCatalog({ fetchImpl: goodFetch, now: () => now });
    expect(cached).toBe(first);
    expect(calls).toBe(1);

    now += UNOROUTER_CATALOG_TTL_MS;
    await getUnoRouterCatalog({ fetchImpl: goodFetch, now: () => now });
    expect(calls).toBe(2);

    now += UNOROUTER_CATALOG_TTL_MS;
    const stale = await getUnoRouterCatalog({
      fetchImpl: async () => new Response("no", { status: 503 }),
      now: () => now,
    });
    expect(stale.models).toHaveLength(2);
  });
});

describe("UnoRouter's key-filtered catalog", () => {
  it("shows only the models the API key may use", async () => {
    const now = 10_000_000;
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url === UNOROUTER_CATALOG_URL) return new Response(JSON.stringify(RAW_CATALOG));
      if (url === UNOROUTER_MODELS_URL) {
        expect(init?.headers).toMatchObject({ Authorization: "Bearer sk-good" });
        return new Response(
          JSON.stringify({
            object: "list",
            data: [{ id: "acme/chat-pro" }, { id: "acme/painter" }, "acme/chat-free"],
          }),
        );
      }
      return new Response("no", { status: 404 });
    });

    const catalog = await getUnoRouterCatalog({
      apiKey: "sk-good",
      fetchImpl,
      now: () => now,
    });

    expect(catalog.models.map((model) => model.id)).toEqual(["acme/chat-pro", "acme/chat-free"]);
    expect(calls).toEqual([UNOROUTER_CATALOG_URL, UNOROUTER_MODELS_URL]);
  });

  it("shows every model when there is no key", async () => {
    const now = 20_000_000;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(RAW_CATALOG)));

    const catalog = await getUnoRouterCatalog({ fetchImpl, now: () => now });

    expect(catalog.models).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("falls back to every model when the key's list fails", async () => {
    const now = 30_000_000;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === UNOROUTER_MODELS_URL
        ? new Response(JSON.stringify({ success: false, message: "bad key" }))
        : new Response(JSON.stringify(RAW_CATALOG)),
    );

    const catalog = await getUnoRouterCatalog({
      apiKey: "sk-rejected",
      fetchImpl,
      now: () => now,
    });

    expect(catalog.models).toHaveLength(2);
  });

  it("falls back to every model when the key has none configured", async () => {
    const now = 40_000_000;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === UNOROUTER_MODELS_URL
        ? new Response(JSON.stringify({ object: "list", data: [] }))
        : new Response(JSON.stringify(RAW_CATALOG)),
    );

    const catalog = await getUnoRouterCatalog({
      apiKey: "sk-empty",
      fetchImpl,
      now: () => now,
    });

    expect(catalog.models).toHaveLength(2);
  });
});

describe("readUnoRouterKey", () => {
  it("reads the key OpenCode saved, and ignores other providers", async () => {
    const directory = await mkdtemp(join(tmpdir(), "bloxbot-unorouter-"));
    try {
      expect(await readUnoRouterKey(directory)).toBeNull();

      await writeFile(
        join(directory, "auth.json"),
        JSON.stringify({ unorouter: { type: "api", key: "sk-auth" } }),
      );
      expect(await readUnoRouterKey(directory)).toBe("sk-auth");

      await writeFile(
        join(directory, "auth.json"),
        JSON.stringify({ openrouter: { type: "api", key: "sk-other" } }),
      );
      expect(await readUnoRouterKey(directory)).toBeNull();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
