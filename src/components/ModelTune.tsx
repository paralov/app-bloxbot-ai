import { Check, ChevronDown, Clock, Zap } from "lucide-react";
import { useState } from "react";

import { MENU_ITEM, MenuLabel } from "@/components/ui/menu";
import { mainSpeed, orderedSpeeds, speedBolts, speedLabel } from "@/lib/modelSpeed";
import { cn } from "@/lib/utils";
import type { ModelSpeed } from "@/types";

const EFFORT_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** For a row with many levels, where the full names don't fit. */
const SHORT_EFFORT_LABELS: Record<string, string> = {
  minimal: "Min",
  medium: "Med",
  xhigh: "X-high",
};

/** OpenCode's names for a model's thinking levels, or Auto when the model decides. */
export function effortLabel(variant: string | null): string {
  if (!variant) return "Auto";
  return EFFORT_LABELS[variant] ?? variant;
}

/** A clock for a slower speed, a bolt for a faster one, two for the fastest of several. */
export function SpeedIcon({ speed, speeds }: { speed: ModelSpeed; speeds: ModelSpeed[] }) {
  const bolts = speedBolts(speed, speeds);
  if (bolts === 0) return <Clock aria-hidden="true" size={12} className="shrink-0" />;
  return (
    <span aria-hidden="true" className="inline-flex shrink-0">
      <Zap size={12} className="fill-current" />
      {bolts > 1 && <Zap size={12} className="-ml-1 fill-current" />}
    </span>
  );
}

/** The bottom of the model menu: the selected model's effort, and its speed when it has more than one. */
export function ModelTune({
  variants,
  variant,
  onVariant,
  speeds,
  speed,
  onSpeed,
}: {
  variants: string[];
  variant: string | null;
  onVariant: (variant: string | null) => void;
  speeds: ModelSpeed[];
  speed: ModelSpeed | null;
  onSpeed: (speed: ModelSpeed | null) => void;
}) {
  const [allSpeeds, setAllSpeeds] = useState(false);
  const main = mainSpeed(speeds);
  // The button stands for the speed in use, or the one a press turns on.
  const shown = speed ?? main;
  const crowded = variants.length + (speeds.length > 0 ? 2 : 0) > 6;
  if (variants.length === 0 && !shown) return null;

  return (
    <div className="relative shrink-0 border-t p-2">
      {allSpeeds && (
        <fieldset
          aria-label="Speed"
          className="absolute right-2 bottom-full z-10 mb-1 w-44 rounded-lg border bg-popover p-1 shadow-lg"
        >
          <MenuLabel>Speed</MenuLabel>
          {orderedSpeeds(speeds).map((option) => (
            <button
              key={option?.id ?? "standard"}
              type="button"
              aria-pressed={option?.id === speed?.id}
              className={MENU_ITEM}
              onClick={() => {
                onSpeed(option);
                setAllSpeeds(false);
              }}
            >
              <span className="flex w-5 shrink-0 justify-center text-muted-foreground">
                {option && <SpeedIcon speed={option} speeds={speeds} />}
              </span>
              <span className="min-w-0 flex-1 truncate">{speedLabel(option)}</span>
              {option?.id === speed?.id && (
                <Check aria-hidden="true" size={14} className="shrink-0" />
              )}
            </button>
          ))}
        </fieldset>
      )}
      <div className="flex items-center justify-end gap-1.5">
        {variants.length > 0 && (
          <fieldset
            aria-label="Effort"
            className="flex min-w-0 flex-1 gap-0.5 rounded-md border bg-muted/50 p-0.5"
          >
            {[null, ...variants].map((level) => (
              <button
                key={level ?? "auto"}
                type="button"
                aria-pressed={level === variant}
                aria-label={`${effortLabel(level)} effort`}
                title={effortLabel(level)}
                onClick={() => onVariant(level)}
                className="h-6 min-w-0 flex-auto truncate rounded px-1 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-sm"
              >
                {(crowded && level && SHORT_EFFORT_LABELS[level]) || effortLabel(level)}
              </button>
            ))}
          </fieldset>
        )}
        {shown && (
          <div
            className={cn(
              "flex h-[30px] shrink-0 items-center rounded-md border text-xs text-muted-foreground",
              speed && "border-foreground/20 bg-accent font-medium text-foreground",
            )}
          >
            <button
              type="button"
              aria-pressed={!!speed}
              onClick={() => onSpeed(speed ? null : shown)}
              className="flex h-full items-center gap-1 rounded-md px-2.5 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SpeedIcon speed={shown} speeds={speeds} />
              {speedLabel(shown)}
            </button>
            {speeds.length > 1 && (
              <button
                type="button"
                aria-label="All speeds"
                aria-expanded={allSpeeds}
                onClick={() => setAllSpeeds((open) => !open)}
                className="flex h-full items-center rounded-md border-l px-1.5 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronDown aria-hidden="true" size={12} />
              </button>
            )}
          </div>
        )}
      </div>
      <p className="px-0.5 pt-1.5 text-xs text-muted-foreground">
        {speed?.faster
          ? "Faster answers. Uses more plan allowance or costs more with an API key."
          : variants.length > 0
            ? "Effort sets how long the model thinks. More effort takes longer."
            : null}
      </p>
    </div>
  );
}
