import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  normalizeUnoRouterCatalog,
  type UnoRouterCatalog,
  UNOROUTER_CATALOG_TTL_MS,
  UNOROUTER_CATALOG_URL,
  UNOROUTER_MODELS_URL,
  UNOROUTER_PROVIDER_ID,
} from "../../src/types/unorouter";

let cached: UnoRouterCatalog | null = null;
let permitted: { digest: string; fetchedAt: number; ids: Set<string> } | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the UnoRouter API key OpenCode saved, so the catalog can ask which models that key may
 * use. A missing or unreadable file just means "no key": the full catalog is shown.
 */
export async function readUnoRouterKey(dataDirectory: string): Promise<string | null> {
  try {
    const auth = JSON.parse(await readFile(join(dataDirectory, "auth.json"), "utf8"));
    if (!isRecord(auth)) return null;
    const entry = auth[UNOROUTER_PROVIDER_ID];
    if (!isRecord(entry) || entry.type !== "api") return null;
    const key = typeof entry.key === "string" ? entry.key.trim() : "";
    return key || null;
  } catch {
    return null;
  }
}

/**
 * OpenAI-compatible list, sometimes wrapped in UnoRouter's `{ success, data }` envelope. Anything
 * unrecognized is treated as no answer, which falls back to the complete catalog.
 */
function permittedModelIds(raw: unknown): Set<string> {
  if (!isRecord(raw) || raw.success === false) return new Set();

  const list = Array.isArray(raw.data)
    ? raw.data
    : Array.isArray(raw.models)
      ? raw.models
      : isRecord(raw.data) && Array.isArray(raw.data.models)
        ? raw.data.models
        : [];

  const ids = new Set<string>();
  for (const entry of list) {
    const id =
      typeof entry === "string"
        ? entry
        : isRecord(entry) && typeof (entry.id ?? entry.model_name) === "string"
          ? String(entry.id ?? entry.model_name)
          : "";
    if (id.trim()) ids.add(id.trim());
  }
  return ids;
}

async function loadPermittedModelIds(
  apiKey: string,
  options: { fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number },
): Promise<Set<string> | null> {
  const now = options.now ?? Date.now;
  // Keep the key itself out of the long-lived cache.
  const digest = createHash("sha256").update(apiKey).digest("hex");
  if (
    permitted &&
    permitted.digest === digest &&
    now() - permitted.fetchedAt < UNOROUTER_CATALOG_TTL_MS
  ) {
    return permitted.ids;
  }

  try {
    const response = await (options.fetchImpl ?? fetch)(UNOROUTER_MODELS_URL, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "User-Agent": "BloxBot",
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    if (!response.ok) return null;
    const ids = permittedModelIds(await response.json());
    if (ids.size === 0) return null;
    permitted = { digest, fetchedAt: now(), ids };
    return ids;
  } catch {
    // The account list is a refinement; the public catalog still works without it.
    return null;
  }
}

async function loadCatalog(options: {
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}): Promise<UnoRouterCatalog> {
  const now = options.now ?? Date.now;
  if (cached && now() - cached.fetchedAt < UNOROUTER_CATALOG_TTL_MS) return cached;

  const request = options.fetchImpl ?? fetch;
  try {
    const response = await request(UNOROUTER_CATALOG_URL, {
      headers: { Accept: "application/json", "User-Agent": "BloxBot" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    if (!response.ok) throw new Error(`UnoRouter's catalog answered ${response.status}.`);
    const catalog = normalizeUnoRouterCatalog(await response.json(), now());
    cached = catalog;
    permitted = null;
    return catalog;
  } catch (error) {
    if (cached) return cached;
    throw error instanceof Error
      ? error
      : new Error("Couldn't read UnoRouter's catalog. Check the connection and try again.");
  }
}

/**
 * Reads UnoRouter's public model catalog. It lives in the main process because the API doesn't
 * allow cross-origin reads from the renderer; a stale copy beats no list when the network is out.
 *
 * With an API key the list is narrowed to the models that key may use. No key, a failed request,
 * or an empty answer all leave the complete catalog in place.
 */
export async function getUnoRouterCatalog(
  options: {
    apiKey?: string | null;
    fetchImpl?: typeof fetch;
    now?: () => number;
    timeoutMs?: number;
  } = {},
): Promise<UnoRouterCatalog> {
  const apiKey = options.apiKey?.trim();
  const [catalog, ids] = await Promise.all([
    loadCatalog(options),
    apiKey ? loadPermittedModelIds(apiKey, options) : Promise.resolve(null),
  ]);
  if (!ids) return catalog;

  const models = catalog.models.filter((model) => ids.has(model.id));
  return models.length > 0 ? { ...catalog, models } : catalog;
}
