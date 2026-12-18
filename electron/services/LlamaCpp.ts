import { LLAMACPP_BASE_URL, type LlamaCppModel } from "../../src/types/llamacpp";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}

/**
 * Reads llama.cpp's `/v1/models` answer. Newer servers tag the model's context and the input
 * kinds it accepts; older ones only send an id, which is enough to offer the model.
 */
export function parseLlamaCppModels(raw: unknown): LlamaCppModel[] {
  if (!isRecord(raw)) return [];

  // `data` is the OpenAI list; the `models` list is llama.cpp's Ollama-style extra.
  const list = Array.isArray(raw.data)
    ? raw.data
    : Array.isArray(raw.models)
      ? raw.models
      : [];

  const models = new Map<string, LlamaCppModel>();
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const id = text(entry.id) ?? text(entry.model) ?? text(entry.name);
    if (!id || models.has(id)) continue;

    const meta = isRecord(entry.meta) ? entry.meta : {};
    const architecture = isRecord(entry.architecture) ? entry.architecture : {};
    const inputs = Array.isArray(architecture.input_modalities)
      ? architecture.input_modalities.filter((input): input is string => typeof input === "string")
      : [];

    models.set(id, {
      id,
      name: id,
      context: positiveNumber(meta.n_ctx) ?? positiveNumber(meta.n_ctx_train),
      image: inputs.includes("image"),
      video: inputs.includes("video"),
      audio: inputs.includes("audio"),
    });
  }
  return [...models.values()];
}

/**
 * Asks a running llama.cpp server which model it serves. A server that isn't running is the
 * normal case, so every failure just means "no local models" and the app starts as usual.
 */
export async function discoverLlamaCppModels(
  options: {
    baseURL?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<LlamaCppModel[]> {
  const baseURL = (options.baseURL ?? LLAMACPP_BASE_URL).replace(/\/+$/, "");
  try {
    const response = await (options.fetchImpl ?? fetch)(`${baseURL}/models`, {
      headers: { Accept: "application/json", "User-Agent": "BloxBot" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 2_000),
    });
    if (!response.ok) return [];
    return parseLlamaCppModels(await response.json());
  } catch {
    return [];
  }
}
