import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { ModelTune } from "@/components/ModelTune";
import type { ModelSpeed } from "@/types";

const FAST: ModelSpeed = { id: "fast", faster: true, modelId: "gpt-6.2-astra-fast" };
const ULTRAFAST: ModelSpeed = { id: "ultrafast", faster: true, modelId: "gpt-6.2-astra-ultrafast" };

function Harness({ speeds }: { speeds: ModelSpeed[] }) {
  const [variant, setVariant] = useState<string | null>(null);
  const [speed, setSpeed] = useState<ModelSpeed | null>(null);
  return (
    <>
      <output>{`${variant} ${speed?.modelId ?? "standard"}`}</output>
      <ModelTune
        variants={["low", "high"]}
        variant={variant}
        onVariant={setVariant}
        speeds={speeds}
        speed={speed}
        onSpeed={setSpeed}
      />
    </>
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("ModelTune", () => {
  it("starts at standard speed and turns Fast on and off, leaving effort alone", () => {
    render(<Harness speeds={[FAST]} />);
    press("High effort");
    expect(screen.getByRole("status").textContent).toBe("high standard");
    press("Fast");
    expect(screen.getByRole("status").textContent).toBe("high gpt-6.2-astra-fast");
    expect(screen.getByText(/Uses more plan allowance/)).toBeTruthy();
    press("Fast");
    expect(screen.getByRole("status").textContent).toBe("high standard");
    expect(screen.queryByRole("button", { name: "All speeds" })).toBeNull();
  });

  it("offers every speed of a model with several", () => {
    render(<Harness speeds={[FAST, ULTRAFAST]} />);
    press("All speeds");
    press("Ultrafast");
    expect(screen.getByRole("status").textContent).toBe("null gpt-6.2-astra-ultrafast");
    press("Ultrafast");
    expect(screen.getByRole("status").textContent).toBe("null standard");
  });

  it("has no speed button for a model with one speed", () => {
    render(<Harness speeds={[]} />);
    expect(screen.queryByRole("button", { name: "Fast" })).toBeNull();
  });
});
