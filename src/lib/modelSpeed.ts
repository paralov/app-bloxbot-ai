import type { Model } from "@/lib/opencode/types";
import type { ModelInfo, ModelSpeed } from "@/types";

/** Whether the model is another listed model served faster or slower, so it has no entry of its own. */
export function isSpeedOf(model: Model, models: Record<string, Model>): boolean {
  return !!model.speed && model.speed.base in models;
}

/** The other speeds of a model. */
export function speedsOf(modelId: string, models: Record<string, Model>): ModelSpeed[] {
  return Object.values(models).flatMap((model) =>
    model.speed?.base === modelId
      ? [{ id: model.speed.id, faster: model.speed.faster, modelId: model.id }]
      : [],
  );
}

/** Slower speeds, then standard (null), then faster ones, as in OpenCode's own app. */
export function orderedSpeeds(speeds: ModelSpeed[]): (ModelSpeed | null)[] {
  return [...speeds.filter((s) => !s.faster), null, ...speeds.filter((s) => s.faster)];
}

/** The entry a selected model belongs to, and the speed it's selected at (null for standard). */
export function findSelected(
  models: ModelInfo[],
  providerId: string | undefined,
  modelId: string | undefined,
): { model: ModelInfo; speed: ModelSpeed | null } | undefined {
  for (const model of models) {
    if (model.providerId !== providerId) continue;
    if (model.id === modelId) return { model, speed: null };
    const speed = model.speeds?.find((s) => s.modelId === modelId);
    if (speed) return { model, speed };
  }
  return undefined;
}

export function speedLabel(speed: ModelSpeed | null): string {
  if (!speed) return "Standard";
  return speed.id.charAt(0).toUpperCase() + speed.id.slice(1);
}

/** The speed one press turns on: "fast", or the first faster one, or the only other one there is. */
export function mainSpeed(speeds: ModelSpeed[]): ModelSpeed | undefined {
  const faster = speeds.filter((s) => s.faster);
  return faster.find((s) => s.id === "fast") ?? faster[0] ?? speeds[0];
}

/** Two bolts for the fastest of several faster speeds, one for another faster one, none for a slower one. */
export function speedBolts(speed: ModelSpeed, speeds: ModelSpeed[]): 0 | 1 | 2 {
  if (!speed.faster) return 0;
  return speed.id === mainSpeed(speeds)?.id ? 1 : 2;
}
