import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Building2, ChevronRight, FileText, Globe, Search, Shield } from "lucide-react";
import posthog from "posthog-js/dist/module.full.no-external.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ProviderCheckPopover from "@/components/ProviderCheckPopover";
import ProviderConnectDialog from "@/components/ProviderConnectDialog";
import ProviderLogo from "@/components/ProviderLogo";
import { ThreeDToolsTab } from "@/components/ThreeDToolsTab";
import { THEME_OPTIONS, type Theme, useTheme } from "@/components/theme-provider";
import { useCheckProvider } from "@/hooks/mutations/useCheckProvider";
import { useSaveInstructions } from "@/hooks/mutations/useSaveInstructions";
import { useSaveSystemPrompt } from "@/hooks/mutations/useSaveSystemPrompt";
import { useDisconnectProvider } from "@/hooks/mutations/useSetApiKey";
import {
  useAllModels,
  useAllProviders,
  useAuthMethods,
  useConnectedProviders,
  useProviderList,
} from "@/hooks/useProviders";
import { useAnyChatBusy } from "@/hooks/useSessionStatuses";
import { analyticsDeviceId, analyticsProperties } from "@/lib/analytics";
import { appLink } from "@/lib/appLink";
import { playChime } from "@/lib/chime";
import { type AppConfig, loadConfig } from "@/lib/config";
import { desktop } from "@/lib/desktop";
import { canOpenNotificationSettings, notify, openNotificationSettings } from "@/lib/notifications";
import type { Model } from "@/lib/opencode/types";
import { OPENCODE_GO, shouldRecommendOpenCodeGo } from "@/lib/opencodeGo";
import { connectHint, isFreeTier, providerDisplayName } from "@/lib/providerAuth";
import { checkModels, checkPreference, type ProviderCheckResult } from "@/lib/providerCheck";
import { qk } from "@/lib/queryKeys";
import { DEFAULT_SYSTEM_PROMPT } from "@/lib/systemPrompt";
import { useOpenCodeClient } from "@/providers/OpenCodeClientProvider";
import { usePreferences } from "@/providers/PreferencesProvider";
import type { ModelInfo, ProviderInfo } from "@/types";
import type { NotificationKinds, UpdateInfo } from "@/types/desktop";
import { UNOROUTER_PROVIDER_ID } from "@/types/unorouter";

// ── Popular providers (same order as OpenCode's web UI) ──────────────
const POPULAR_PROVIDERS = [
  "opencode",
  "opencode-go",
  "anthropic",
  "claude-agent",
  "github-copilot",
  "openai",
  "google",
  "openrouter",
  "vercel",
];

/** OpenCode Zen with only the built-in free models. */
const isFreeZen = isFreeTier;

/** OpenCode Zen with a key added in BloxBot, which falls back to the free models when removed. */
function hasZenKey(provider: ProviderInfo): boolean {
  return provider.id === "opencode" && provider.source === "api";
}

/** OpenCode Zen with a key from the environment or config, which BloxBot can't remove. */
function hasOutsideZenKey(provider: ProviderInfo): boolean {
  return provider.id === "opencode" && !isFreeZen(provider) && !hasZenKey(provider);
}

const TECHNOLOGIES = [
  { name: "OpenCode", url: "https://opencode.ai", description: "AI coding engine" },
  {
    name: "Roblox Studio MCP",
    url: "https://create.roblox.com/docs/studio/mcp",
    description: "Official Studio MCP server",
  },
];

type SettingsTab =
  | "providers"
  | "threeD"
  | "appearance"
  | "instructions"
  | "notifications"
  | "privacy"
  | "about";

interface SettingsProps {
  onClose: () => void;
}

function Settings({ onClose }: SettingsProps) {
  const [tab, setTab] = useState<SettingsTab>("providers");
  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    desktop
      .getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 bg-sidebar">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @xl:flex-row">
        {/* Takes the chat list's place, so there is only ever one sidebar. When
          the window is narrow it becomes a row of tabs on top. */}
        <div className="flex shrink-0 flex-col @xl:w-56">
          <div className="flex h-11 shrink-0 items-center gap-1 px-2">
            <button
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title="Back to chat"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            <h3 className="text-sm font-medium">Settings</h3>
          </div>
          <div className="flex shrink-0 gap-1 overflow-x-auto px-2 pb-2 @xl:flex-col @xl:gap-0.5 @xl:overflow-visible @xl:pt-1">
            <div className="hidden px-2 py-1.5 text-xs text-muted-foreground @xl:block">AI</div>
            <button
              onClick={() => setTab("providers")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "providers"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              Providers
            </button>
            <button
              type="button"
              onClick={() => setTab("threeD")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "threeD"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <Box aria-hidden="true" size={13} />
              3D tools
            </button>
            <button
              type="button"
              onClick={() => setTab("instructions")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "instructions"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
                <path d="M8 13h8" />
                <path d="M8 17h5" />
              </svg>
              Instructions
            </button>

            <div className="mt-3 hidden px-2 py-1.5 text-xs text-muted-foreground @xl:block">
              App
            </div>
            <button
              type="button"
              onClick={() => setTab("notifications")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "notifications"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              Notifications
            </button>
            <button
              onClick={() => setTab("appearance")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "appearance"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="5" />
                <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
              </svg>
              Appearance
            </button>
            <button
              onClick={() => setTab("about")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "about"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
              About
            </button>
            <button
              type="button"
              onClick={() => setTab("privacy")}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2 h-8 text-left text-sm transition-colors ${
                tab === "privacy"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
              Privacy
            </button>
          </div>
        </div>

        {/* Content area */}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-t-xl border-x border-t bg-background">
          {tab === "providers" && <ProvidersTab />}
          {tab === "threeD" && <ThreeDToolsTab />}
          {tab === "appearance" && <AppearanceTab />}
          {tab === "instructions" && <InstructionsTab />}
          {tab === "notifications" && <NotificationsTab />}
          {tab === "privacy" && <PrivacyTab />}
          {tab === "about" && <AboutTab appVersion={appVersion} />}
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// Providers Tab — connected ones with their models, then every other provider, searchable
// ═══════════════════════════════════════════════════════════════════════

function ProvidersTab() {
  const allProviders = useAllProviders();
  const connectedProviders = useConnectedProviders();
  const authMethods = useAuthMethods();
  const disconnectMutation = useDisconnectProvider();

  const [connecting, setConnecting] = useState<ProviderInfo | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [checks, setChecks] = useState<Record<string, "checking" | ProviderCheckResult>>({});
  const checkMutation = useCheckProvider();
  const providerList = useProviderList();
  const {
    selectedModel,
    hiddenModels,
    toggleModelVisibility,
    showUnoRouterCatalog,
    setShowUnoRouterCatalog,
  } = usePreferences();
  const allModels = useAllModels();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const queryClient = useQueryClient();
  const { client } = useOpenCodeClient();
  const [syncingUnoRouter, setSyncingUnoRouter] = useState(false);

  async function applyUnoRouterModels(enabled: boolean) {
    // OpenCode only serves models it can see in its config, so this has to land before the tab.
    await desktop.setUnoRouterModels(enabled);
    if (client) await client.location.reload({ throwOnError: true });
    await queryClient.invalidateQueries({ queryKey: qk.providers });
    await queryClient.invalidateQueries({ queryKey: qk.unoRouterCatalog });
  }

  async function toggleUnoRouterModels() {
    if (syncingUnoRouter) return;
    const next = !showUnoRouterCatalog;
    setSyncingUnoRouter(true);
    try {
      await applyUnoRouterModels(next);
      setShowUnoRouterCatalog(next);
    } catch {
      notify.error("Couldn't update UnoRouter's models", {
        description: "Check the connection and try again.",
      });
    } finally {
      setSyncingUnoRouter(false);
    }
  }

  /** A new key can change which models UnoRouter lets through, so re-register the catalog. */
  async function syncUnoRouterAfterConnect() {
    if (syncingUnoRouter || !showUnoRouterCatalog) return;
    setSyncingUnoRouter(true);
    try {
      await applyUnoRouterModels(true);
    } catch {
      notify.error("Couldn't update UnoRouter's models", {
        description: "Reopen Settings to try again.",
      });
    } finally {
      setSyncingUnoRouter(false);
    }
  }

  // Bumped whenever a provider's credential changes, so a check that was
  // running for the old credential can't report onto the new one.
  const checkGeneration = useRef<Record<string, number>>({});
  const [checkPickerFor, setCheckPickerFor] = useState<string | null>(null);

  function forgetCheck(providerId: string) {
    checkGeneration.current[providerId] = (checkGeneration.current[providerId] ?? 0) + 1;
    setChecks((prev) => {
      const { [providerId]: _stale, ...rest } = prev;
      return rest;
    });
  }

  // A provider's chat models, the user's chat model or the provider's default
  // first. Kept in a ref so the toast's check, clicked later, sees the models
  // the new credential unlocked.
  const checkModelsFor = useRef<(providerId: string) => Model[]>(() => []);
  checkModelsFor.current = (providerId) => {
    const provider = providerList?.all.find((p) => p.id === providerId);
    return provider
      ? checkModels(provider, checkPreference(providerId, selectedModel, providerList?.default))
      : [];
  };

  async function runCheck(provider: ProviderInfo, model: Model | undefined) {
    const generation = (checkGeneration.current[provider.id] ?? 0) + 1;
    checkGeneration.current[provider.id] = generation;
    let result: ProviderCheckResult;
    if (!model) {
      result = {
        ok: false,
        message: "This provider has no chat models to test with.",
        keyRejected: false,
      };
    } else {
      setChecks((prev) => ({ ...prev, [provider.id]: "checking" }));
      try {
        result = await checkMutation.mutateAsync({ providerID: provider.id, modelID: model.id });
      } catch {
        result = {
          ok: false,
          message: "BloxBot couldn't run the check. Try again.",
          keyRejected: false,
          modelName: model.name,
        };
      }
    }
    if (checkGeneration.current[provider.id] !== generation) return;
    setChecks((prev) => ({ ...prev, [provider.id]: result }));
  }

  function handleConnected(provider: ProviderInfo) {
    // A new credential makes any earlier or running check stale.
    forgetCheck(provider.id);
    setExpanded((current) => new Set([...current, provider.id]));
    if (provider.id === UNOROUTER_PROVIDER_ID) {
      // The key decides which models UnoRouter lists, so drop a copy read before it existed.
      if (showUnoRouterCatalog) void syncUnoRouterAfterConnect();
      else void queryClient.invalidateQueries({ queryKey: qk.unoRouterCatalog });
    }
    notify.success(`${provider.name} connected`, {
      name: "provider_connected",
      action: {
        label: "Check it works",
        // Opens the picker rather than checking a guessed model: only the
        // user knows which models their key or plan includes.
        onClick: () => setCheckPickerFor(provider.id),
      },
    });
  }

  async function handleDisconnect(provider: ProviderInfo) {
    setDisconnecting(provider.id);
    try {
      await disconnectMutation.mutateAsync(provider.id);
      forgetCheck(provider.id);
      if (provider.id === UNOROUTER_PROVIDER_ID) {
        void queryClient.invalidateQueries({ queryKey: qk.unoRouterCatalog });
      }
      notify.success(
        hasZenKey(provider)
          ? "OpenCode Zen key removed. The free models are still available."
          : "Provider disconnected",
      );
    } catch {
      notify.error("Failed to disconnect");
    } finally {
      setDisconnecting(null);
    }
  }

  const needle = query.trim().toLowerCase();
  const matches = useCallback(
    (p: ProviderInfo, label = p.name) =>
      !needle || label.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle),
    [needle],
  );

  const modelsByProvider = useMemo(() => {
    const groups = new Map<string, ModelInfo[]>();
    for (const model of allModels) {
      groups.set(model.providerId, [...(groups.get(model.providerId) ?? []), model]);
    }
    for (const models of groups.values()) models.sort((a, b) => a.name.localeCompare(b.name));
    return groups;
  }, [allModels]);
  const matchingModels = (providerId: string) =>
    (modelsByProvider.get(providerId) ?? []).filter((model) =>
      `${model.name} ${model.id}`.toLowerCase().includes(needle),
    );
  const unoRouterCredentialed =
    providerList?.all.find((provider) => provider.id === UNOROUTER_PROVIDER_ID)?.source !==
    "custom";

  const connected = allProviders.filter(
    (p) =>
      connectedProviders.includes(p.id) &&
      // The catalog makes OpenCode list UnoRouter's models even before a key is saved.
      (p.id !== UNOROUTER_PROVIDER_ID || unoRouterCredentialed) &&
      (matches(p, providerDisplayName(p)) || (needle && matchingModels(p.id).length > 0)),
  );

  const goProvider = allProviders.find((p) => p.id === OPENCODE_GO.providerId);
  const recommendGo =
    !!goProvider &&
    !needle &&
    shouldRecommendOpenCodeGo(allProviders.filter((p) => connectedProviders.includes(p.id)));

  const openaiProvider = allProviders.find((p) => p.id === "openai");
  const recommendChatGpt = !!openaiProvider && recommendGo;

  function signInWithChatGpt() {
    if (!openaiProvider) return;
    posthog.capture(
      "provider_recommendation_clicked",
      analyticsProperties("providers", { provider: openaiProvider.id, source: "recommendation" }),
    );
    setConnecting(openaiProvider);
  }

  function setUpGo(source: "recommendation" | "list") {
    if (!goProvider) return;
    posthog.capture(
      "provider_recommendation_clicked",
      analyticsProperties("providers", { provider: OPENCODE_GO.providerId, source }),
    );
    setConnecting(goProvider);
  }

  // Popular first in OpenCode's order, then everything else alphabetically
  const { popular, others } = useMemo(() => {
    const pop: ProviderInfo[] = [];
    const oth: ProviderInfo[] = [];
    for (const p of allProviders) {
      // With only the free models connected, Zen is still offered as its own
      // provider: a key turns the same OpenCode provider into a Zen account.
      if ((connectedProviders.includes(p.id) && !isFreeZen(p)) || !matches(p)) continue;
      // The recommendation card already offers Go.
      if (recommendGo && p.id === OPENCODE_GO.providerId) continue;
      if (POPULAR_PROVIDERS.includes(p.id)) {
        pop.push(p);
      } else {
        oth.push(p);
      }
    }
    pop.sort((a, b) => POPULAR_PROVIDERS.indexOf(a.id) - POPULAR_PROVIDERS.indexOf(b.id));
    oth.sort((a, b) => a.name.localeCompare(b.name));
    return { popular: pop, others: oth };
  }, [allProviders, connectedProviders, matches, recommendGo]);

  const nothingMatches =
    allProviders.length > 0 && connected.length + popular.length + others.length === 0;

  function renderAvailable(provider: ProviderInfo) {
    return (
      <div key={provider.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
        <ProviderLogo providerId={provider.id} />
        <div className="min-w-[7rem] flex-1">
          <div className="truncate text-sm font-medium">{provider.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {connectHint(provider.id, authMethods[provider.id])}
          </div>
        </div>
        <button
          onClick={() =>
            provider.id === OPENCODE_GO.providerId ? setUpGo("list") : setConnecting(provider)
          }
          className="shrink-0 whitespace-nowrap rounded-md bg-secondary px-3 py-1 text-xs font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          Connect
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 @xl:px-6 @xl:py-8">
      <h4 className="text-lg font-medium text-foreground">Providers</h4>

      {allProviders.length > 0 && (
        <div className="relative mt-5">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${allProviders.length} providers and your models`}
            aria-label="Search providers"
            className="h-8 w-full rounded-md border bg-transparent pr-2 pl-8 text-xs placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
      )}

      <div className="mt-5 rounded-lg border bg-card px-3 py-2.5">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">UnoRouter models</div>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              Adds every model UnoRouter routes to OpenCode, and a tab that searches them by name or
              company. Off unless you use UnoRouter.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showUnoRouterCatalog}
            aria-label="Show UnoRouter models in the model picker"
            aria-busy={syncingUnoRouter}
            disabled={syncingUnoRouter}
            onClick={() => void toggleUnoRouterModels()}
            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
              showUnoRouterCatalog ? "bg-foreground" : "bg-border"
            }`}
          >
            <span
              className={`inline-block h-3 w-3 rounded-full bg-background transition-transform ${
                showUnoRouterCatalog ? "translate-x-3.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </div>

      {recommendChatGpt && (
        <div className="mt-6 rounded-lg border bg-card p-4">
          <div className="flex items-start gap-3">
            <ProviderLogo providerId="openai" className="hidden @md:flex" />
            <div className="min-w-0">
              <div className="text-sm font-medium">Already have ChatGPT?</div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                GPT-6.3 Astra is included here with ChatGPT Plus, Pro or Business. No API key
                needed.
              </p>
              <button
                onClick={signInWithChatGpt}
                className="mt-3 whitespace-nowrap rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                Sign in with ChatGPT
              </button>
            </div>
          </div>
        </div>
      )}

      {recommendGo && (
        <div className={`${recommendChatGpt ? "mt-3" : "mt-6"} rounded-lg border bg-card p-4`}>
          <div className="flex items-start gap-3">
            <ProviderLogo providerId={OPENCODE_GO.providerId} className="hidden @md:flex" />
            <div className="min-w-0">
              <div className="text-sm font-medium">Want more than the free models?</div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                OpenCode Go has strong open models like Kimi, GLM and DeepSeek, from{" "}
                {OPENCODE_GO.goPrice}.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <button
                  onClick={() => setUpGo("recommendation")}
                  className="whitespace-nowrap rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  Set up OpenCode Go
                </button>
                <button
                  onClick={() => {
                    desktop.openUrl(OPENCODE_GO.plansUrl).catch(() => {});
                  }}
                  className="whitespace-nowrap text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
                >
                  Compare plans
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Connected providers */}
      {connected.length > 0 && (
        <div className="mt-6">
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">Connected</div>
          <div className="divide-y rounded-lg border bg-card">
            {connected.map((provider) => {
              const check = checks[provider.id];
              const models = modelsByProvider.get(provider.id) ?? [];
              const nameMatches = matches(provider, providerDisplayName(provider));
              const listed = needle && !nameMatches ? matchingModels(provider.id) : models;
              const modelsOpen = expanded.has(provider.id) || (!!needle && !nameMatches);
              const shownCount = models.filter(
                (model) => !hiddenModels.has(`${model.providerId}/${model.id}`),
              ).length;
              return (
                <div key={provider.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <ProviderLogo providerId={provider.id} />
                    <div className="min-w-[7rem] flex-1">
                      <div className="truncate text-sm font-medium">
                        {providerDisplayName(provider)}
                      </div>
                      {isFreeZen(provider) && (
                        <div className="truncate text-xs text-muted-foreground">
                          Provided by OpenCode
                        </div>
                      )}
                    </div>
                    {check && check !== "checking" && (
                      <span
                        className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                          check.ok
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                            : "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${check.ok ? "bg-emerald-500" : "bg-red-500"}`}
                        />
                        {check.ok ? "Working" : "Not working"}
                      </span>
                    )}
                    <ProviderCheckPopover
                      providerName={providerDisplayName(provider)}
                      models={checkModelsFor.current(provider.id)}
                      checking={check === "checking"}
                      open={checkPickerFor === provider.id}
                      onOpenChange={(open) => setCheckPickerFor(open ? provider.id : null)}
                      onCheck={(model) => runCheck(provider, model)}
                    />
                    {/* The free models can't be disconnected, and BloxBot can't
                        remove a Zen key it didn't store. */}
                    {isFreeZen(provider) || hasOutsideZenKey(provider) ? null : (
                      <button
                        onClick={() => handleDisconnect(provider)}
                        disabled={disconnecting === provider.id}
                        className="shrink-0 whitespace-nowrap text-xs text-muted-foreground transition-colors hover:text-red-600 disabled:opacity-50"
                      >
                        {disconnecting === provider.id
                          ? "..."
                          : hasZenKey(provider)
                            ? "Remove key"
                            : "Disconnect"}
                      </button>
                    )}
                  </div>
                  {check && check !== "checking" && (
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground @md:pl-8">
                      {check.ok ? (
                        `Works with ${check.modelName}.`
                      ) : (
                        <>
                          {check.modelName && `Didn't work with ${check.modelName}. `}
                          <span className="text-red-700 dark:text-red-400">{check.message}</span>
                          {check.keyRejected && !isFreeZen(provider) && (
                            <button
                              onClick={() => setConnecting(provider)}
                              className="ml-1.5 font-medium text-foreground underline-offset-2 hover:underline"
                            >
                              Reconnect
                            </button>
                          )}
                        </>
                      )}
                    </p>
                  )}
                  {models.length > 0 && (
                    <div className="mt-1.5 @md:pl-8">
                      <button
                        type="button"
                        aria-expanded={modelsOpen}
                        onClick={() =>
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(provider.id)) next.delete(provider.id);
                            else next.add(provider.id);
                            return next;
                          })
                        }
                        className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <ChevronRight
                          aria-hidden="true"
                          size={12}
                          className={`transition-transform ${modelsOpen ? "rotate-90" : ""}`}
                        />
                        {shownCount === models.length
                          ? `${models.length} ${models.length === 1 ? "model" : "models"}`
                          : `${shownCount} of ${models.length} models shown`}
                      </button>
                      {modelsOpen && (
                        <div className="mt-1 space-y-0.5">
                          {listed.map((model) => {
                            const modelKey = `${model.providerId}/${model.id}`;
                            const isVisible = !hiddenModels.has(modelKey);
                            return (
                              <button
                                key={modelKey}
                                type="button"
                                role="switch"
                                aria-checked={isVisible}
                                aria-label={`Show ${model.name} in the chat`}
                                onClick={() => toggleModelVisibility(modelKey)}
                                className="flex w-full items-center justify-between gap-3 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent/60"
                              >
                                <span className="truncate text-xs">{model.name}</span>
                                <span
                                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                                    isVisible ? "bg-foreground" : "bg-border"
                                  }`}
                                >
                                  <span
                                    className={`inline-block h-3 w-3 rounded-full bg-background transition-transform ${
                                      isVisible ? "translate-x-3.5" : "translate-x-0.5"
                                    }`}
                                  />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {popular.length > 0 && (
        <div className="mt-6">
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">Popular</div>
          <div className="divide-y rounded-lg border bg-card">{popular.map(renderAvailable)}</div>
        </div>
      )}

      {others.length > 0 && (
        <div className="mt-6">
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">
            {popular.length > 0 || connected.length > 0 ? "More providers" : "Providers"}
          </div>
          <div className="divide-y rounded-lg border bg-card">{others.map(renderAvailable)}</div>
        </div>
      )}

      {nothingMatches && (
        <div className="mt-8 text-center text-xs text-muted-foreground">
          No provider matches “{query.trim()}”.
          <button
            onClick={() => setQuery("")}
            className="ml-1 text-foreground underline-offset-2 hover:underline"
          >
            Clear search
          </button>
        </div>
      )}

      {allProviders.length === 0 && (
        <div className="mt-8 py-4 text-center text-xs text-muted-foreground">
          Loading providers...
        </div>
      )}

      {connecting && (
        <ProviderConnectDialog
          provider={connecting}
          onClose={() => setConnecting(null)}
          onConnected={handleConnected}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// Appearance Tab
// ═══════════════════════════════════════════════════════════════════════

function AppearanceTab() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 @xl:px-6 @xl:py-8">
      <h4 className="text-lg font-medium text-foreground">Appearance</h4>

      <div className="mt-6">
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">Theme</div>
        <div className="grid grid-cols-3 gap-2">
          {THEME_OPTIONS.map((option) => {
            const selected = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setTheme(option.value)}
                aria-pressed={selected}
                className={`rounded-lg border px-3 py-3 text-center transition-colors ${
                  selected
                    ? "border-foreground/40 bg-accent font-medium text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                <ThemePreview swatch={option.value} />
                <span className="mt-2 block text-xs">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ThemePreview({ swatch }: { swatch: Theme }) {
  if (swatch === "light") {
    return (
      <div className="mx-auto flex h-10 w-full max-w-[72px] overflow-hidden rounded-md border border-black/10">
        <div className="w-1/3 bg-[#f6f6f7]" />
        <div className="flex-1 bg-white" />
      </div>
    );
  }
  if (swatch === "dark") {
    return (
      <div className="mx-auto flex h-10 w-full max-w-[72px] overflow-hidden rounded-md border border-white/10">
        <div className="w-1/3 bg-[#161618]" />
        <div className="flex-1 bg-[#0e0e10]" />
      </div>
    );
  }
  return (
    <div className="mx-auto flex h-10 w-full max-w-[72px] overflow-hidden rounded-md border border-border">
      <div className="w-1/2 bg-white" />
      <div className="w-1/2 bg-[#0e0e10]" />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// Privacy Tab
// ═══════════════════════════════════════════════════════════════════════

function InstructionsTab() {
  const { data: saved, isError: unreadable } = useQuery<string>({
    queryKey: qk.instructions,
    queryFn: () => desktop.readInstructions(),
  });
  const saveInstructions = useSaveInstructions();
  // Saving reloads OpenCode, which every running chat depends on.
  const chatRunning = useAnyChatBusy();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? saved ?? "";

  const save = () => {
    saveInstructions.mutate(text, {
      onSuccess: () => {
        // Anything typed while this was saving stays, still to be saved.
        setDraft((current) => (current === text ? null : current));
        notify.success("Instructions saved");
      },
      onError: (error) => {
        notify.error("Couldn't save your instructions", { description: error.message });
      },
    });
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 @xl:px-6 @xl:py-8">
      <h4 className="text-lg font-medium text-foreground">Instructions</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        What BloxBot should always keep in mind, in every chat.
      </p>

      <textarea
        aria-label="Instructions"
        value={text}
        disabled={unreadable}
        onChange={(event) => setDraft(event.target.value)}
        rows={10}
        placeholder="Keep scripts in ServerScriptService. Explain changes simply."
        className="mt-6 w-full resize-y rounded-lg border bg-card p-3.5 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-foreground/30"
      />

      <div className="mt-3 flex items-center justify-end gap-3">
        {unreadable && (
          <span className="text-xs text-muted-foreground">
            Couldn't read your saved instructions.
          </span>
        )}
        {chatRunning && !unreadable && (
          <span className="text-xs text-muted-foreground">
            Saving waits for your chats to finish.
          </span>
        )}
        <button
          type="button"
          disabled={
            unreadable ||
            chatRunning ||
            saveInstructions.isPending ||
            draft === null ||
            draft === (saved ?? "")
          }
          onClick={save}
          className="h-8 rounded-lg bg-foreground px-3 text-xs text-background transition-opacity disabled:opacity-30"
        >
          Save
        </button>
      </div>

      <SystemPromptSection chatRunning={chatRunning} />
    </div>
  );
}

function SystemPromptSection({ chatRunning }: { chatRunning: boolean }) {
  const { data: config } = useQuery<AppConfig>({ queryKey: qk.config, queryFn: loadConfig });
  const saveSystemPrompt = useSaveSystemPrompt();
  const saved = config?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? saved;
  const customized = (config?.systemPrompt ?? null) !== null;

  const save = (systemPrompt: string | null) => {
    saveSystemPrompt.mutate(systemPrompt, {
      onSuccess: () => {
        // A reset applies to everything. Anything typed while a save ran stays, still to be saved.
        setDraft((current) => (systemPrompt === null || current === systemPrompt ? null : current));
        notify.success(systemPrompt === null ? "System prompt reset" : "System prompt saved");
      },
      onError: (error) => {
        notify.error("Couldn't save the system prompt", { description: error.message });
      },
    });
  };

  return (
    <div className="mt-8 border-t pt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight
          aria-hidden="true"
          size={12}
          className={`transition-transform ${open ? "rotate-90" : ""}`}
        />
        System prompt
        {customized && <span className="text-amber-700 dark:text-amber-400">(changed)</span>}
      </button>

      {open && (
        <>
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
            Not recommended. BloxBot can get worse at Studio work, and your next message costs more
            because the AI has to rebuild its cache. Use Instructions instead.
          </p>

          <textarea
            aria-label="System prompt"
            value={text}
            onChange={(event) => setDraft(event.target.value)}
            rows={12}
            className="mt-3 w-full resize-y rounded-lg border bg-card p-3.5 text-xs leading-relaxed text-foreground outline-none focus:border-foreground/30"
          />

          <div className="mt-3 flex items-center justify-end gap-2">
            {(customized || text !== DEFAULT_SYSTEM_PROMPT) && (
              <button
                type="button"
                disabled={chatRunning || saveSystemPrompt.isPending}
                onClick={() => (customized ? save(null) : setDraft(null))}
                className="h-8 rounded-lg border bg-card px-3 text-xs transition-colors hover:bg-accent disabled:opacity-50"
              >
                Reset to default
              </button>
            )}
            <button
              type="button"
              disabled={chatRunning || saveSystemPrompt.isPending || !text.trim() || text === saved}
              onClick={() => save(text === DEFAULT_SYSTEM_PROMPT ? null : text)}
              className="h-8 rounded-lg bg-foreground px-3 text-xs text-background transition-opacity disabled:opacity-30"
            >
              Save
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const NOTIFICATION_KINDS: ReadonlyArray<{ kind: keyof NotificationKinds; label: string }> = [
  { kind: "finished", label: "A chat finishes" },
  { kind: "waiting", label: "A chat needs your answer or approval" },
  { kind: "failed", label: "A chat runs into a problem" },
  { kind: "app", label: "An update is ready or the connection is lost" },
];

function SettingSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 px-3.5 py-2.5 text-left transition-colors hover:bg-accent/60"
    >
      <span className="text-xs">{label}</span>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-foreground" : "bg-border"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-background transition-transform ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </span>
    </button>
  );
}

function NotificationsTab() {
  const { notifications, setNotificationKind, setNotificationSound } = usePreferences();

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 @xl:px-6 @xl:py-8">
      <h4 className="text-lg font-medium text-foreground">Notifications</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Sent while BloxBot isn't the app in front.
      </p>

      <div className="mt-6">
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">Notify me when</div>
        <div className="divide-y rounded-lg border bg-card">
          {NOTIFICATION_KINDS.map(({ kind, label }) => (
            <SettingSwitch
              key={kind}
              label={label}
              checked={notifications.kinds[kind]}
              onChange={(enabled) => {
                posthog.capture(
                  "system_notifications_toggled",
                  analyticsProperties("notifications", { kind, enabled }),
                );
                setNotificationKind(kind, enabled);
              }}
            />
          ))}
        </div>
      </div>

      <div className="mt-4 rounded-lg border bg-card">
        <SettingSwitch
          label="Play a sound"
          checked={notifications.sound}
          onChange={(enabled) => {
            posthog.capture(
              "notification_sound_toggled",
              analyticsProperties("notifications", { enabled }),
            );
            setNotificationSound(enabled);
            if (enabled) playChime();
          }}
        />
      </div>

      <div className="mt-4 flex justify-end gap-2">
        {canOpenNotificationSettings() && (
          <button
            type="button"
            onClick={openNotificationSettings}
            className="h-8 rounded-lg border bg-card px-3 text-xs transition-colors hover:bg-accent"
          >
            Open system settings
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            void notify.test();
          }}
          className="h-8 rounded-lg border bg-card px-3 text-xs transition-colors hover:bg-accent"
        >
          Send a test notification
        </button>
      </div>
    </div>
  );
}

function PrivacyTab() {
  const { detailedAnalyticsEnabled, setDetailedAnalyticsEnabled } = usePreferences();

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 @xl:px-6 @xl:py-8">
      <h4 className="text-lg font-medium text-foreground">Privacy</h4>
      <p className="mt-1 text-xs text-muted-foreground">
        We use app usage and error reports, not linked to your name, to fix bugs and improve
        BloxBot.
      </p>

      <div className="mt-6 rounded-lg border bg-card p-3.5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-medium">Share AI usage data</div>
            <p className="mt-1 text-xs text-muted-foreground">On by default. Also sends:</p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
              <li>Your prompts, and the AI's replies and reasoning</li>
              <li>What the AI runs and the results</li>
              <li>Code changes and your AGENTS.md instructions</li>
              <li>Which AI model you use, how much and how long it takes</li>
              <li>Roblox place names and IDs</li>
            </ul>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={detailedAnalyticsEnabled}
            aria-label="Share AI usage data"
            onClick={() => setDetailedAnalyticsEnabled(!detailedAnalyticsEnabled)}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              detailedAnalyticsEnabled ? "bg-foreground" : "bg-border"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-background transition-transform ${
                detailedAnalyticsEnabled ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </div>

      <PrivacyDetails />
    </div>
  );
}

const PRIVACY_POLICY_URL = "https://bloxbot.ai/privacy";
const TERMS_URL = "https://bloxbot.ai/terms";

function PrivacyDetails() {
  const deviceId = analyticsDeviceId();

  const copyDeviceId = async () => {
    if (!deviceId) return;
    try {
      await navigator.clipboard.writeText(deviceId);
      notify.success("Device ID copied");
    } catch {
      notify.error("Couldn't copy the device ID");
    }
  };

  return (
    <div className="mt-4 space-y-3 text-xs leading-relaxed text-muted-foreground">
      {deviceId && (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-foreground">Device ID</div>
            <div className="select-text truncate font-mono">{deviceId}</div>
          </div>
          <button
            type="button"
            onClick={copyDeviceId}
            className="shrink-0 rounded-md border bg-card px-2.5 py-1 text-foreground transition-colors hover:bg-accent"
          >
            Copy
          </button>
        </div>
      )}
      <p>
        To access or delete your data, email{" "}
        <span className="select-text text-foreground">support@bloxbot.ai</span>
        {deviceId ? " with this ID." : "."}
      </p>
      <div className="flex gap-3">
        <a
          href={appLink(PRIVACY_POLICY_URL, "privacy")}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          Privacy Policy
        </a>
        <a
          href={appLink(TERMS_URL, "privacy")}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2"
        >
          Terms of Service
        </a>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════
// About Tab
// ═══════════════════════════════════════════════════════════════════════

type UpdateCheckStatus = "idle" | "checking" | "available" | "downloading" | "up-to-date" | "error";

const ABOUT_LINKS = [
  { name: "Paralov", url: appLink("https://paralov.com", "about"), icon: Building2 },
  { name: "Studs.gg", url: appLink("https://studs.gg", "about"), icon: Globe },
  { name: "Privacy Policy", url: appLink(PRIVACY_POLICY_URL, "about"), icon: Shield },
  { name: "Terms of Service", url: appLink(TERMS_URL, "about"), icon: FileText },
];

function AboutTab({ appVersion }: { appVersion: string | null }) {
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus>("idle");
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  // Hold on to the Update handle so we can download it later
  const updateRef = useRef<UpdateInfo | null>(null);

  async function handleCheckForUpdates() {
    setUpdateStatus("checking");
    setUpdateError(null);
    setUpdateVersion(null);
    try {
      const update = await desktop.checkForUpdate();
      if (!update) {
        setUpdateStatus("up-to-date");
        return;
      }
      updateRef.current = update;
      setUpdateVersion(update.version);
      setUpdateStatus("available");
    } catch (err) {
      console.error("[about] Failed to check for updates:", err);
      setUpdateError(err instanceof Error ? err.message : "Could not reach update server");
      setUpdateStatus("error");
    }
  }

  async function handleInstall() {
    const update = updateRef.current;
    if (!update) return;
    try {
      setUpdateStatus("downloading");
      await desktop.installUpdate();
    } catch (err) {
      console.error("[about] Failed to install update:", err);
      setUpdateError(err instanceof Error ? err.message : "Installation failed");
      setUpdateStatus("error");
    }
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 @xl:px-6 @xl:py-8">
      <h4 className="text-lg font-medium text-foreground">About BloxBot</h4>

      {/* Version & update check */}
      <div className="mt-6">
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">Version</div>
        <div className="rounded-lg border bg-card p-3.5">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-sm font-medium">
                BloxBot{appVersion && <span> v{appVersion}</span>}
              </span>
            </div>
            {updateStatus === "idle" && (
              <button
                onClick={handleCheckForUpdates}
                className="flex items-center gap-1.5 rounded-md bg-secondary px-2.5 py-1 text-xs font-medium transition-colors hover:bg-accent"
              >
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="23 4 23 10 17 10" />
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                </svg>
                Check for updates
              </button>
            )}
            {updateStatus === "checking" && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <svg
                  className="h-3 w-3 animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
                </svg>
                Checking...
              </span>
            )}
            {updateStatus === "up-to-date" && (
              <span className="flex items-center gap-1.5 text-xs text-emerald-600">
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                Up to date
              </span>
            )}
            {updateStatus === "downloading" && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <svg
                  className="h-3 w-3 animate-spin"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
                </svg>
                Installing...
              </span>
            )}
          </div>

          {/* Update available */}
          {updateStatus === "available" && updateVersion && (
            <div className="mt-3 flex items-center justify-between rounded-md border px-3 py-2">
              <span className="text-xs">
                <span className="font-medium">v{updateVersion}</span>{" "}
                <span className="text-muted-foreground">is available</span>
              </span>
              <button
                onClick={handleInstall}
                className="rounded-md bg-foreground px-3 py-1 text-xs font-medium text-background transition-opacity hover:opacity-90"
              >
                Install & Restart
              </button>
            </div>
          )}

          {/* Error */}
          {updateStatus === "error" && updateError && (
            <div className="mt-3">
              <p className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-600 dark:bg-red-950/40 dark:text-red-400">
                {updateError}
              </p>
              <button
                onClick={handleCheckForUpdates}
                className="mt-2 text-xs text-muted-foreground underline hover:text-foreground"
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Built with */}
      <div className="mt-6">
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">Built with</div>
        <div className="rounded-lg border bg-card">
          {TECHNOLOGIES.map((tech, idx) => (
            <div key={tech.name}>
              {idx > 0 && <div className="mx-3.5 h-px bg-border" />}
              <a
                href={tech.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-accent"
              >
                <div className="min-w-0">
                  <span className="text-xs font-medium">{tech.name}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{tech.description}</span>
                </div>
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-muted-foreground"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
              </a>
            </div>
          ))}
        </div>
      </div>

      {/* Links */}
      <div className="mt-6">
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">Links</div>
        <div className="space-y-1.5">
          <a
            href={appLink("https://bloxbot.ai", "about")}
            target="_blank"
            rel="noreferrer"
            className="flex h-9 w-full items-center gap-2 rounded-lg border bg-card px-3.5 text-xs transition-colors hover:bg-accent"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
            Website
          </a>
          <a
            href="https://github.com/paralov/app-bloxbot-ai"
            target="_blank"
            rel="noreferrer"
            className="flex h-9 w-full items-center gap-2 rounded-lg border bg-card px-3.5 text-xs transition-colors hover:bg-accent"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
            </svg>
            GitHub
          </a>
          {ABOUT_LINKS.map((link) => (
            <a
              key={link.name}
              href={link.url}
              target="_blank"
              rel="noreferrer"
              className="flex h-9 w-full items-center gap-2 rounded-lg border bg-card px-3.5 text-xs transition-colors hover:bg-accent"
            >
              <link.icon className="size-3" />
              {link.name}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

export default Settings;
