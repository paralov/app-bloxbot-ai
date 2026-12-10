import { describe, expect, it } from "vitest";

import { DEFAULT_SYSTEM_PROMPT } from "@/lib/systemPrompt";
import {
  contextTokens,
  createOpenCodeConfig,
  llamaCppProvider,
  llamaCppProviderModels,
  studioMcpCommand,
  unoRouterProviderModels,
  withBlender,
  withSystemPrompt,
  withUnoRouterModels,
} from "../../electron/opencodeConfig";

const broker = { url: "http://127.0.0.1:43210/mcp" };

describe("Studio MCP command", () => {
  it("resolves cmd.exe through ComSpec instead of PATH on Windows", () => {
    expect(
      studioMcpCommand("win32", {
        localAppData: "C:\\Users\\User\\AppData\\Local",
        comSpec: "C:\\WINDOWS\\system32\\cmd.exe",
      }),
    ).toEqual([
      "C:\\WINDOWS\\system32\\cmd.exe",
      "/c",
      "C:\\Users\\User\\AppData\\Local\\Roblox\\mcp.bat",
    ]);
  });

  it("falls back to SystemRoot, then C:\\Windows, when ComSpec is missing", () => {
    expect(studioMcpCommand("win32", { systemRoot: "D:\\Windows" })[0]).toBe(
      "D:\\Windows\\System32\\cmd.exe",
    );
    expect(studioMcpCommand("win32")[0]).toBe("C:\\Windows\\System32\\cmd.exe");
  });
});

describe("OpenCode configuration", () => {
  it("does not install third-party authentication plugins by default", () => {
    expect(createOpenCodeConfig(broker)).not.toHaveProperty("plugin");
  });
});

const catalogModel = {
  id: "acme/chat-pro",
  name: "Chat Pro",
  vendor: "Acme",
  free: false,
  online: true,
  context: "262.1K",
  inputPrice: 1.5,
  outputPrice: 4,
  vision: true,
  video: false,
  files: true,
  tools: true,
};

const llamaModel = {
  id: "qwen3-8b",
  name: "qwen3-8b",
  context: 8_192,
  image: true,
  video: false,
  audio: false,
};

describe("UnoRouter's catalog", () => {
  it("reads the context sizes UnoRouter tags", () => {
    expect(contextTokens("1.1M")).toBe(1_100_000);
    expect(contextTokens("262.1K")).toBe(262_100);
    expect(contextTokens("8K")).toBe(8_000);
    expect(contextTokens(null)).toBeNull();
    expect(contextTokens("big")).toBeNull();
  });

  it("registers models in the shape OpenCode reads, keeping abilities and limits", () => {
    expect(unoRouterProviderModels([catalogModel])).toEqual({
      "acme/chat-pro": {
        name: "Chat Pro",
        capabilities: { tools: true, input: ["text", "image", "pdf"], output: ["text"] },
        limit: { context: 262_100, output: 32_000 },
      },
    });
  });

  it("adds only the catalog when asked, so OpenCode can select the model", () => {
    const withCatalog = JSON.stringify(createOpenCodeConfig(broker, null, null, [catalogModel]));
    expect(JSON.parse(withCatalog).providers.unorouter.models).toHaveProperty("acme/chat-pro");

    const withOtherProvider = JSON.stringify({
      ...JSON.parse(withCatalog),
      providers: { other: { models: { keep: {} } } },
    });
    const added = JSON.parse(withUnoRouterModels(withOtherProvider, [catalogModel]));
    expect(added.providers.other.models).toHaveProperty("keep");
    expect(added.providers.unorouter.models).toHaveProperty("acme/chat-pro");

    const removed = JSON.parse(withUnoRouterModels(JSON.stringify(added), null));
    expect(removed.providers).toEqual({ other: { models: { keep: {} } } });
  });
});

describe("llama.cpp's models", () => {
  it("declares the local server as a custom OpenAI-compatible provider", () => {
    const config = JSON.parse(
      JSON.stringify(createOpenCodeConfig(broker, null, null, null, [llamaModel])),
    );

    expect(config.providers.llamacpp).toEqual({
      name: "llama.cpp",
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "http://127.0.0.1:8080/v1" },
      models: {
        "qwen3-8b": {
          name: "qwen3-8b",
          capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
          limit: { context: 8_192, output: 8_192 },
        },
      },
    });
  });

  it("keeps only the abilities the server reported", () => {
    expect(llamaCppProviderModels([{ ...llamaModel, image: false }])["qwen3-8b"]).toEqual({
      name: "qwen3-8b",
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 8_192, output: 8_192 },
    });
    expect(
      llamaCppProviderModels([{ ...llamaModel, context: null }])["qwen3-8b"],
    ).not.toHaveProperty("limit");
  });

  it("is absent when llama.cpp wasn't running, and doesn't replace other providers", () => {
    expect(createOpenCodeConfig(broker)).not.toHaveProperty("providers");
    expect(createOpenCodeConfig(broker, null, null, null, [])).not.toHaveProperty("providers");

    const both = JSON.parse(
      JSON.stringify(
        createOpenCodeConfig(broker, null, null, [catalogModel], [llamaModel]),
      ),
    );
    expect(both.providers.unorouter.models).toHaveProperty("acme/chat-pro");
    expect(both.providers.llamacpp.models).toHaveProperty("qwen3-8b");
    expect(llamaCppProvider([llamaModel]).name).toBe("llama.cpp");
  });

  it("survives prompt, Blender and catalog changes", () => {
    const written = JSON.stringify(createOpenCodeConfig(broker, null, null, null, [llamaModel]));

    const promptChanged = JSON.parse(withSystemPrompt(written, "Be brief."));
    expect(promptChanged.providers.llamacpp.models).toHaveProperty("qwen3-8b");

    const blender = {
      type: "local" as const,
      command: ["/blender-mcp"],
      environment: {},
    };
    const blenderChanged = JSON.parse(withBlender(written, blender, null));
    expect(blenderChanged.providers.llamacpp.models).toHaveProperty("qwen3-8b");

    const catalogChanged = JSON.parse(withUnoRouterModels(written, [catalogModel]));
    expect(catalogChanged.providers.llamacpp.models).toHaveProperty("qwen3-8b");
    expect(catalogChanged.providers.unorouter.models).toHaveProperty("acme/chat-pro");
  });
});

describe("system prompt", () => {
  it("uses the default until the user has written their own", () => {
    expect(createOpenCodeConfig(broker).agents.studio.system).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(createOpenCodeConfig(broker, null).agents.studio.system).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(createOpenCodeConfig(broker, "Be brief.").agents.studio.system).toBe("Be brief.");
  });

  it("swaps only the prompt in a written config, and resets it", () => {
    const written = JSON.stringify(createOpenCodeConfig(broker));
    const custom = JSON.parse(withSystemPrompt(written, "Be brief."));
    expect(custom.agents.studio.system).toBe("Be brief.");
    expect(custom.mcp.servers["roblox-studio"].url).toBe(broker.url);

    const reset = JSON.parse(withSystemPrompt(JSON.stringify(custom), null));
    expect(reset.agents.studio.system).toBe(DEFAULT_SYSTEM_PROMPT);
  });

  describe("Blender", () => {
    const server = { type: "local" as const, command: ["/blender-mcp"], environment: { A: "1" } };

    it("isn't there until it's set up", () => {
      const config = createOpenCodeConfig(broker);
      expect(Object.keys(config.mcp.servers)).not.toContain("blender");
      expect(config.agents.studio.system).toBe(DEFAULT_SYSTEM_PROMPT);
    });

    it("adds the server and what the agent has to know, whatever the system prompt is", () => {
      const config = createOpenCodeConfig(broker, "Be brief.", server);
      expect(config.mcp.servers).toHaveProperty("blender", server);
      expect(config.agents.studio.system).toMatch(/^Be brief\./);
      expect(config.agents.studio.system).toMatch(/don't upload it yourself/);
      expect(config.agents.studio.system).toMatch(/refuse extremist/);
    });

    it("applies being set up and removed to a config already written", () => {
      const written = JSON.stringify(createOpenCodeConfig(broker, "Be brief."));

      const added = JSON.parse(withBlender(written, server, "Be brief."));
      expect(added.mcp.servers.blender).toEqual(server);
      expect(added.agents.studio.system).toMatch(/don't upload it yourself/);

      const removed = JSON.parse(withBlender(JSON.stringify(added), null, "Be brief."));
      expect(removed.mcp.servers).not.toHaveProperty("blender");
      expect(removed.agents.studio.system).toBe("Be brief.");
    });

    it("keeps what the agent has to know when the system prompt changes", () => {
      const written = JSON.stringify(createOpenCodeConfig(broker, null, server));
      const changed = JSON.parse(withSystemPrompt(written, "Be brief."));
      expect(changed.agents.studio.system).toMatch(/^Be brief\./);
      expect(changed.agents.studio.system).toMatch(/don't upload it yourself/);
    });
  });
});

describe("uploads the AI can't make by itself", () => {
  it("asks before Studio's tools act on someone's Roblox account, with or without Blender", () => {
    for (const blender of [
      null,
      { type: "local" as const, command: ["blender-mcp"], environment: {} },
    ]) {
      const { permissions } = createOpenCodeConfig({ url: "http://127.0.0.1:1" }, null, blender);
      expect(permissions).toEqual(
        expect.arrayContaining([
          { action: "roblox-studio_upload_image", resource: "*", effect: "ask" },
          { action: "roblox_studio_upload_image", resource: "*", effect: "ask" },
          { action: "roblox-studio_open_cloud_invoke", resource: "*", effect: "ask" },
          { action: "roblox_studio_open_cloud_invoke", resource: "*", effect: "ask" },
        ]),
      );
    }
  });

  it("tells the AI to export for the upload button, and not to upload by itself", () => {
    const blender = { type: "local" as const, command: ["blender-mcp"], environment: {} };
    const { system } = createOpenCodeConfig({ url: "http://127.0.0.1:1" }, null, blender).agents
      .studio;
    expect(system).toContain("export GLB");
    expect(system).toContain("the Models folder");
    expect(system).toContain("don't upload it yourself");
    expect(system).not.toContain("API key");
  });
});
