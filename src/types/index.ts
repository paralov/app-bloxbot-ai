import type { Message, Part } from "@/lib/opencode/types";

// ── Chat types ──────────────────────────────────────────────────────────

export interface MessageWithParts {
  info: Message;
  parts: Part[];
}

/** Model info as returned by provider.list() */
export interface ModelInfo {
  id: string;
  name: string;
  providerId: string;
  providerName: string;
  status?: "alpha" | "beta" | "deprecated" | "active";
  variants?: Record<string, Record<string, unknown>>;
  released?: number;
  /** The other speeds this model is served at, each a model of its own to OpenCode. */
  speeds?: ModelSpeed[];
}

export interface ModelSpeed {
  /** Such as "fast" or "flex". */
  id: string;
  faster: boolean;
  /** What to send instead of the model's own ID to run at this speed. */
  modelId: string;
}

/** Provider info from the API */
export interface ProviderInfo {
  id: string;
  name: string;
  env: string[];
  /** "api" when a key or sign-in is stored; OpenCode Zen's free tier reports "custom". */
  source?: "env" | "config" | "custom" | "api";
}
