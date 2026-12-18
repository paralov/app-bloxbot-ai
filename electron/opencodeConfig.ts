import { win32 } from "node:path";

import { STUDIO_MCP_SERVER_NAME } from "../src/lib/studioMcp";
import { DEFAULT_SYSTEM_PROMPT } from "../src/lib/systemPrompt";
import {
  type LlamaCppModel,
  LLAMACPP_BASE_URL,
  LLAMACPP_PROVIDER_ID,
} from "../src/types/llamacpp";
import { type UnoRouterModel, UNOROUTER_PROVIDER_ID } from "../src/types/unorouter";

export const BLENDER_MCP_SERVER_NAME = "blender";

export interface StudioMcpWindowsEnvironment {
  localAppData?: string;
  comSpec?: string;
  systemRoot?: string;
}

export function studioMcpCommand(
  platform: NodeJS.Platform,
  environment: StudioMcpWindowsEnvironment = {},
): string[] {
  if (platform === "darwin") {
    return ["/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP"];
  }

  if (platform === "win32") {
    const dataDirectory = environment.localAppData ?? "C:\\Users\\Default\\AppData\\Local";
    // Resolve cmd.exe absolutely: the MCP stdio transport spawns with a reduced
    // environment, so a PATH without System32 makes a bare "cmd.exe" fail with ENOENT.
    const systemRoot = environment.systemRoot ?? "C:\\Windows";
    const comSpec = environment.comSpec ?? win32.join(systemRoot, "System32", "cmd.exe");
    return [comSpec, "/c", win32.join(dataDirectory, "Roblox", "mcp.bat")];
  }

  return ["studio-mcp"];
}

/**
 * The file Roblox Studio installs for its MCP helper, or null when the command is looked up
 * on PATH. When the file is missing, Studio isn't installed or hasn't set up MCP yet.
 */
export function studioMcpInstallPath(
  platform: NodeJS.Platform,
  environment: StudioMcpWindowsEnvironment = {},
): string | null {
  if (platform === "darwin" || platform === "win32") {
    return studioMcpCommand(platform, environment).at(-1) ?? null;
  }
  return null;
}

/**
 * Keeps other setups out of BloxBot. OpenCode would otherwise walk up from ~/BloxBot and load
 * ~/AGENTS.md, ~/opencode.json and ~/.opencode, which belong to the user's own OpenCode.
 */
export const OPENCODE_ISOLATION_ENV = { OPENCODE_DISABLE_PROJECT_CONFIG: "1" };

/** Added to whatever the system prompt is while Blender's set up, and gone again when it's removed. */
const BLENDER_PROMPT =
  "Blender's tools run code on this computer, so use them only when someone asks for 3D work. If they can't connect, Blender isn't open: ask the person to open it from Settings, 3D tools. For Roblox, export GLB with its textures embedded, or FBX if GLB isn't possible, under 20,000 triangles per mesh, into the Models folder in your working folder, and link the file with a file:// URL. That shows the person the model, with a button to upload it after they've checked it, so don't upload it yourself. Uploads are permanent and go on the game owner's account. Roblox bans accounts for what they upload, so refuse extremist, hateful or sexual models and flags, whatever the reason given, and tell them moderation can still reject anything.";

/** Studio's tools that act on someone's Roblox account, not just the place that's open. */
const ASK_FIRST = ["upload_image", "open_cloud_invoke"];

interface McpLocalServer {
  type: "local";
  command: string[];
  environment: Record<string, string>;
}

const agentSystem = (systemPrompt: string | null | undefined, hasBlender: boolean) => {
  const base = systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  return hasBlender ? `${base}\n\n${BLENDER_PROMPT}` : base;
};

const CONTEXT_TAG = /^(\d+(?:\.\d+)?)([KM])$/i;

/** "262.1K" and "1.1M" as token counts, or null when UnoRouter didn't tag a size. */
export function contextTokens(context: string | null): number | null {
  const match = context ? CONTEXT_TAG.exec(context) : null;
  if (!match?.[1] || !match[2]) return null;
  const scale = match[2].toUpperCase() === "M" ? 1_000_000 : 1_000;
  return Math.round(Number(match[1]) * scale);
}

export interface UnoRouterProviderModel {
  name: string;
  capabilities: {
    tools: boolean;
    input: string[];
    output: string[];
  };
  limit?: { context: number; output: number };
}

/** UnoRouter's catalog in the shape OpenCode reads from `providers.unorouter.models`. */
export function unoRouterProviderModels(
  models: ReadonlyArray<UnoRouterModel>,
): Record<string, UnoRouterProviderModel> {
  const entries: Record<string, UnoRouterProviderModel> = {};
  for (const model of models) {
    const context = contextTokens(model.context);
    const input = ["text"];
    if (model.vision) input.push("image");
    if (model.video) input.push("video");
    if (model.files) input.push("pdf");
    entries[model.id] = {
      name: model.name,
      capabilities: { tools: model.tools, input, output: ["text"] },
      ...(context ? { limit: { context, output: Math.min(context, 32_000) } } : {}),
    };
  }
  return entries;
}

/** Models a running llama.cpp server answered with, in the shape OpenCode reads. */
export function llamaCppProviderModels(
  models: ReadonlyArray<LlamaCppModel>,
): Record<string, UnoRouterProviderModel> {
  const entries: Record<string, UnoRouterProviderModel> = {};
  for (const model of models) {
    const input = ["text"];
    if (model.image) input.push("image");
    if (model.video) input.push("video");
    if (model.audio) input.push("audio");
    entries[model.id] = {
      name: model.name,
      capabilities: { tools: true, input, output: ["text"] },
      ...(model.context
        ? { limit: { context: model.context, output: Math.min(model.context, 32_000) } }
        : {}),
    };
  }
  return entries;
}

/**
 * llama.cpp speaks the OpenAI API but isn't in OpenCode's catalog, so it's declared as a custom
 * provider. Its models have to be listed here because OpenCode can't discover them by itself.
 */
export function llamaCppProvider(models: ReadonlyArray<LlamaCppModel>) {
  return {
    name: "llama.cpp",
    package: "@opencode/ai/providers/openai-compatible",
    settings: { baseURL: LLAMACPP_BASE_URL },
    models: llamaCppProviderModels(models),
  };
}

export function createOpenCodeConfig(
  broker: { url: string },
  systemPrompt?: string | null,
  blender?: McpLocalServer | null,
  unoRouterModels?: ReadonlyArray<UnoRouterModel> | null,
  llamaCppModels?: ReadonlyArray<LlamaCppModel> | null,
) {
  const providers: Record<string, unknown> = {};
  if (unoRouterModels?.length) {
    providers[UNOROUTER_PROVIDER_ID] = { models: unoRouterProviderModels(unoRouterModels) };
  }
  if (llamaCppModels?.length) {
    providers[LLAMACPP_PROVIDER_ID] = llamaCppProvider(llamaCppModels);
  }
  return {
    // Keep OpenCode's standard automatic context compaction enabled for long sessions.
    compaction: {
      auto: true,
    },
    // OpenCode can run prompts and shell commands on a schedule, which BloxBot has no way to show or stop.
    automations: false,
    // The chat's task list. OpenCode 2 only offers the todo tool behind this flag.
    experimental: {
      todo: true,
      // Says which models are another one served faster or slower, so each is listed once.
      model_speeds: true,
    },
    mcp: {
      servers: {
        [STUDIO_MCP_SERVER_NAME]: {
          type: "remote",
          url: broker.url,
        },
        ...(blender ? { [BLENDER_MCP_SERVER_NAME]: blender } : {}),
      },
    },
    // Roblox bans accounts for what they upload, and the AI shouldn't be able to do that by itself.
    // OpenCode's docs say unsupported characters in a tool's name become _, without listing them.
    permissions: ASK_FIRST.flatMap((tool) => [
      { action: `${STUDIO_MCP_SERVER_NAME}_${tool}`, resource: "*", effect: "ask" },
      { action: `${STUDIO_MCP_SERVER_NAME.replaceAll("-", "_")}_${tool}`, resource: "*", effect: "ask" },
    ]),
    // OpenCode would otherwise load skills from ~/.claude and ~/.agents, which belong to other tools.
    plugins: ["*", "-opencode.config.compatibility"],
    ...(Object.keys(providers).length > 0 ? { providers } : {}),
    default_agent: "studio",
    agents: {
      studio: {
        mode: "primary",
        description: "Roblox Studio development assistant",
        system: agentSystem(systemPrompt, !!blender),
      },
    },
  };
}

/** The config with its system prompt swapped, for a change while OpenCode is running. */
export function withSystemPrompt(contents: string, systemPrompt: string | null): string {
  const config = JSON.parse(contents);
  config.agents.studio.system = agentSystem(
    systemPrompt,
    !!config.mcp.servers[BLENDER_MCP_SERVER_NAME],
  );
  return JSON.stringify(config, null, 2);
}

/** Applies Blender being set up or removed to a config OpenCode has already read. */
export function withBlender(
  contents: string,
  blender: McpLocalServer | null,
  systemPrompt: string | null,
): string {
  const config = JSON.parse(contents);
  if (blender) config.mcp.servers[BLENDER_MCP_SERVER_NAME] = blender;
  else delete config.mcp.servers[BLENDER_MCP_SERVER_NAME];
  config.agents.studio.system = agentSystem(systemPrompt, !!blender);
  return JSON.stringify(config, null, 2);
}

/** Adds or removes UnoRouter's catalog in a config OpenCode has already read. */
export function withUnoRouterModels(
  contents: string,
  models: ReadonlyArray<UnoRouterModel> | null,
): string {
  const config = JSON.parse(contents);
  const providers = config.providers ?? {};
  if (models && models.length > 0) {
    providers[UNOROUTER_PROVIDER_ID] = {
      ...providers[UNOROUTER_PROVIDER_ID],
      models: unoRouterProviderModels(models),
    };
  } else {
    const provider = providers[UNOROUTER_PROVIDER_ID];
    if (provider) {
      delete provider.models;
      if (Object.keys(provider).length === 0) delete providers[UNOROUTER_PROVIDER_ID];
    }
  }
  if (Object.keys(providers).length > 0) config.providers = providers;
  else delete config.providers;
  return JSON.stringify(config, null, 2);
}
