import { describe, expect, it } from "vitest";

import { findSelected, isSpeedOf, orderedSpeeds, speedsOf } from "@/lib/modelSpeed";
import type { Model } from "@/lib/opencode/types";
import type { ModelInfo } from "@/types";

const model = (id: string, speed?: Model["speed"]) => ({ id, speed }) as Model;
const ASTRA = {
  "gpt-6.3-astra": model("gpt-6.3-astra"),
  "gpt-6.3-astra-fast": model("gpt-6.3-astra-fast", {
    base: "gpt-6.3-astra",
    id: "fast",
    faster: true,
  }),
  "gpt-6.3-astra-flex": model("gpt-6.3-astra-flex", {
    base: "gpt-6.3-astra",
    id: "flex",
    faster: false,
  }),
};

describe("model speeds", () => {
  it("lists a model once, with its other speeds around standard", () => {
    const listed = Object.values(ASTRA).filter((m) => !isSpeedOf(m, ASTRA));
    expect(listed.map((m) => m.id)).toEqual(["gpt-6.3-astra"]);
    const speeds = orderedSpeeds(speedsOf("gpt-6.3-astra", ASTRA));
    expect(speeds.map((s) => s?.modelId ?? null)).toEqual([
      "gpt-6.3-astra-flex",
      null,
      "gpt-6.3-astra-fast",
    ]);
  });

  it("keeps a speed whose standard model isn't offered", () => {
    const only = { "gpt-6.3-astra-fast": ASTRA["gpt-6.3-astra-fast"] };
    expect(isSpeedOf(only["gpt-6.3-astra-fast"], only)).toBe(false);
  });

  it("finds the model and speed a saved choice means", () => {
    const models: ModelInfo[] = [
      {
        id: "gpt-6.3-astra",
        name: "GPT-6.3 Astra",
        providerId: "openai",
        providerName: "OpenAI",
        speeds: speedsOf("gpt-6.3-astra", ASTRA),
      },
    ];
    expect(findSelected(models, "openai", "gpt-6.3-astra")?.speed).toBeNull();
    expect(findSelected(models, "openai", "gpt-6.3-astra-fast")).toMatchObject({
      model: { name: "GPT-6.3 Astra" },
      speed: { id: "fast" },
    });
    expect(findSelected(models, "opencode", "gpt-6.3-astra")).toBeUndefined();
  });
});
