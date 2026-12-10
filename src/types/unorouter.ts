import { Schema } from "effect";

export const UNOROUTER_PROVIDER_ID = "unorouter";
export const UNOROUTER_CATALOG_URL = "https://api.unorouter.com/api/pricing/catalog";
/** Needs an API key, and answers with only the models that key may use. */
export const UNOROUTER_MODELS_URL = "https://api.unorouter.com/v1/models";
export const UNOROUTER_CATALOG_TTL_MS = 10 * 60 * 1000;

/**
 * One model from UnoRouter's public catalog. The catalog is the same for everyone and needs no
 * key, so it can fill the picker even before the provider is connected.
 */
export const UnoRouterModelSchema = Schema.mutable(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    vendor: Schema.String,
    free: Schema.Boolean,
    online: Schema.Boolean,
    /** Context window as UnoRouter labels it, such as "1M" or "262K". */
    context: Schema.NullOr(Schema.String),
    inputPrice: Schema.Number,
    outputPrice: Schema.Number,
    vision: Schema.Boolean,
    video: Schema.Boolean,
    files: Schema.Boolean,
    tools: Schema.Boolean,
  }),
);

export type UnoRouterModel = typeof UnoRouterModelSchema.Type;

export const UnoRouterCatalogSchema = Schema.mutable(
  Schema.Struct({
    fetchedAt: Schema.Number,
    models: Schema.mutable(Schema.Array(UnoRouterModelSchema)),
  }),
);

export type UnoRouterCatalog = typeof UnoRouterCatalogSchema.Type;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

const CONTEXT_TAG = /^\d+(?:\.\d+)?[KM]$/i;

/**
 * Turns UnoRouter's published JSON into the small shape the picker needs. Unknown fields are
 * ignored so a catalog addition can't break the list, and non-chat models are left out.
 */
export function normalizeUnoRouterCatalog(raw: unknown, fetchedAt = Date.now()): UnoRouterCatalog {
  if (!isRecord(raw) || !Array.isArray(raw.models)) {
    throw new Error("UnoRouter's catalog isn't in the expected shape.");
  }

  const byId = new Map<string, UnoRouterModel>();
  for (const entry of raw.models) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.model_name === "string" ? entry.model_name.trim() : "";
    if (!id) continue;

    const type = typeof entry.type === "string" ? entry.type.toLowerCase() : "";
    if (entry.chat === false || type === "image" || type === "video" || type === "audio") continue;
    if (type === "embedding") continue;

    const tags = Array.isArray(entry.tags)
      ? entry.tags.filter((tag): tag is string => typeof tag === "string")
      : [];
    const tagSet = new Set(tags.map((tag) => tag.toLowerCase()));

    byId.set(id, {
      id,
      name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : id,
      vendor:
        typeof entry.vendor === "string" && entry.vendor.trim() ? entry.vendor.trim() : "UnoRouter",
      free: entry.is_free === true,
      online: entry.online !== false,
      context: tags.find((tag) => CONTEXT_TAG.test(tag)) ?? null,
      inputPrice: numberOrZero(entry.input_price),
      outputPrice: numberOrZero(entry.output_price),
      vision: tagSet.has("vision"),
      video: tagSet.has("video"),
      files: tagSet.has("files"),
      tools: tagSet.has("tools"),
    });
  }

  return { fetchedAt, models: [...byId.values()] };
}
