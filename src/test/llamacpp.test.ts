import { describe, expect, it, vi } from "vitest";

import { discoverLlamaCppModels, parseLlamaCppModels } from "../../electron/services/LlamaCpp";

const ANSWER = {
  object: "list",
  data: [
    {
      id: "qwen3-8b",
      object: "model",
      owned_by: "llamacpp",
      architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
      meta: { n_ctx: 8_192, n_ctx_train: 32_768, n_params: 8_000_000_000 },
    },
  ],
};

describe("llama.cpp's model list", () => {
  it("reads the model, its context and what it accepts", () => {
    expect(parseLlamaCppModels(ANSWER)).toEqual([
      {
        id: "qwen3-8b",
        name: "qwen3-8b",
        context: 8_192,
        image: true,
        video: false,
        audio: false,
      },
    ]);
  });

  it("falls back to the trained context and stays text-only when abilities are missing", () => {
    const answer = {
      data: [{ id: "tiny", architecture: {}, meta: { n_ctx_train: 4_096 } }],
    };

    expect(parseLlamaCppModels(answer)).toEqual([
      {
        id: "tiny",
        name: "tiny",
        context: 4_096,
        image: false,
        video: false,
        audio: false,
      },
    ]);
  });

  it("also reads llama.cpp's Ollama-style list, and ignores junk and duplicates", () => {
    const answer = {
      models: [{ model: "qwen3-8b" }, { name: "qwen3-8b" }, { id: "  other  " }, null, 7],
    };

    expect(parseLlamaCppModels(answer).map((model) => model.id)).toEqual([
      "qwen3-8b",
      "other",
    ]);
  });

  it("answers nothing for a shape it doesn't recognize", () => {
    expect(parseLlamaCppModels(null)).toEqual([]);
    expect(parseLlamaCppModels("nope")).toEqual([]);
    expect(parseLlamaCppModels({ data: [] })).toEqual([]);
  });
});

describe("discovering llama.cpp", () => {
  it("asks the server's own model list", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(ANSWER)));

    const models = await discoverLlamaCppModels({ fetchImpl });

    expect(models.map((model) => model.id)).toEqual(["qwen3-8b"]);
    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:8080/v1/models",
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: "application/json" }),
      }),
    );
  });

  it("uses a server on another port when asked", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(ANSWER)));

    await discoverLlamaCppModels({ baseURL: "http://127.0.0.1:9090/v1/", fetchImpl });

    expect(fetchImpl).toHaveBeenCalledWith(
      "http://127.0.0.1:9090/v1/models",
      expect.anything(),
    );
  });

  it("treats a server that isn't running, refuses, or answers badly as no models", async () => {
    const refuser = vi.fn(async () => new Response("no", { status: 500 }));
    await expect(discoverLlamaCppModels({ fetchImpl: refuser })).resolves.toEqual([]);

    const broken = vi.fn(async () => new Response("{"));
    await expect(discoverLlamaCppModels({ fetchImpl: broken })).resolves.toEqual([]);

    const offline = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(discoverLlamaCppModels({ fetchImpl: offline })).resolves.toEqual([]);
  });
});
