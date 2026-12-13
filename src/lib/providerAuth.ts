import type { ProviderAuthMethod } from "@/lib/opencode/types";

export type AuthPrompt = NonNullable<ProviderAuthMethod["prompts"]>[number];

/** OpenCode's provider that runs the user's own Claude Code through the Agent SDK. */
export const CLAUDE_AGENT_PROVIDER = "claude-agent";

export interface AuthMethodOption {
  index: number;
  type: ProviderAuthMethod["type"];
  /** OpenCode's own label for the method. */
  label: string;
  title: string;
  description?: string;
  prompts: AuthPrompt[];
}

// OpenCode labels are written for its terminal UI; these read better as buttons. Listed in the
// order to offer them.
const CHATGPT_SIGN_IN = "Sign in with ChatGPT";
const CODEX_BROWSER = "Codex browser (legacy)";
const CODEX_DEVICE_CODE = "Codex device code (legacy)";

const METHOD_COPY: Record<string, Record<string, { title: string; description: string }>> = {
  openai: {
    [CHATGPT_SIGN_IN]: {
      title: "Sign in with ChatGPT",
      description:
        "Uses your plan. Opens your browser. OpenAI's page says OpenCode, which runs BloxBot's AI.",
    },
    [CODEX_BROWSER]: {
      title: "Sign in with Codex",
      description: "An older way to use your ChatGPT plan. Opens your browser.",
    },
    [CODEX_DEVICE_CODE]: {
      title: "Sign in with a device code",
      description: "Use your ChatGPT plan by entering a code on openai.com.",
    },
    "API key": {
      title: "Use an OpenAI API key",
      description: "Pay per use with a key from platform.openai.com.",
    },
  },
};

/**
 * Every way a provider can be connected, in the order of its copy above, or else OpenCode's.
 * Providers that report no methods still accept an API key.
 */
export function authMethodOptions(
  providerId: string,
  methods: ProviderAuthMethod[] | undefined,
): AuthMethodOption[] {
  if (!methods || methods.length === 0) {
    return [{ index: -1, type: "api", label: "API key", title: "Use an API key", prompts: [] }];
  }
  const copies = METHOD_COPY[providerId] ?? {};
  const order = Object.keys(copies);
  const rank = (label: string) => (order.includes(label) ? order.indexOf(label) : order.length);
  const options = methods.map((method, index): AuthMethodOption => {
    const copy = copies[method.label];
    return {
      index,
      type: method.type,
      label: method.label,
      title: copy?.title ?? (method.type === "api" ? "Use an API key" : method.label),
      description: copy?.description,
      prompts: method.prompts ?? [],
    };
  });
  return options.sort((a, b) => rank(a.label) - rank(b.label));
}

/** The prompts to show given the answers so far; `when` hides follow-up questions. */
export function visiblePrompts(prompts: AuthPrompt[], inputs: Record<string, string>) {
  return prompts.filter((prompt) => {
    if (!prompt.when) return true;
    const value = inputs[prompt.when.key];
    return prompt.when.op === "eq" ? value === prompt.when.value : value !== prompt.when.value;
  });
}

/** Default answers, so select prompts start on their first option. */
export function initialPromptInputs(prompts: AuthPrompt[]): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const prompt of prompts) {
    if (prompt.type === "select" && prompt.options[0]) inputs[prompt.key] = prompt.options[0].value;
  }
  return inputs;
}

/** Only the answers to prompts that are still visible, so hidden answers never reach OpenCode. */
export function submittedPromptInputs(prompts: AuthPrompt[], inputs: Record<string, string>) {
  const submitted: Record<string, string> = {};
  for (const prompt of visiblePrompts(prompts, inputs)) {
    const value = inputs[prompt.key]?.trim();
    if (value) submitted[prompt.key] = value;
  }
  return submitted;
}

// OpenCode answers unexpected failures with this placeholder, which tells a user nothing.
const GENERIC_SERVER_MESSAGE = /^Unexpected server error/i;

/** The message worth showing from an SDK error body or a thrown Error, if any. */
export function authErrorMessage(error: unknown): string | undefined {
  let message: unknown;
  if (error instanceof Error) {
    message = error.message;
  } else if (error && typeof error === "object" && "data" in error) {
    const data = (error as { data?: { message?: unknown; responseBody?: unknown } }).data;
    message =
      typeof data?.message === "string" && data.message.trim() ? data.message : data?.responseBody;
  }
  if (typeof message !== "string") return undefined;
  const trimmed = message.trim();
  if (!trimmed || GENERIC_SERVER_MESSAGE.test(trimmed)) return undefined;
  return trimmed;
}

/** A device-code sign-in shows a short code such as `2T75-15CTI` in its instructions. */
export function deviceCode(instructions: string | null | undefined): string | null {
  return instructions?.match(/[A-Z0-9]{4,}-[A-Z0-9]{4,}/i)?.[0] ?? null;
}

export interface OAuthRecovery {
  hint: string;
  /** The method to steer the user toward next, if there is a better one. */
  suggestedIndex?: number;
}

/**
 * What to tell a user after a sign-in fails. Both browser sign-ins need OpenAI's
 * page to reach this computer, which the device code doesn't, so point there. The
 * Codex one also listens on the same local port as the Codex app and CLI, and once
 * it has failed OpenCode keeps handing out sign-in links that can never complete.
 */
export function oauthRecovery(
  providerId: string,
  method: AuthMethodOption | undefined,
  options: AuthMethodOption[],
): OAuthRecovery {
  const hint = "Try again, or pick another way to connect.";
  if (providerId === "openai") {
    const deviceCodeOption = options.find((o) => o.label === CODEX_DEVICE_CODE);
    if (deviceCodeOption && method?.label === CHATGPT_SIGN_IN) {
      return { hint, suggestedIndex: deviceCodeOption.index };
    }
    if (deviceCodeOption && method?.label === CODEX_BROWSER) {
      return {
        hint: "This usually means the Codex app or Codex CLI is open. Sign in with a device code instead, or quit Codex and restart BloxBot.",
        suggestedIndex: deviceCodeOption.index,
      };
    }
  }
  return { hint };
}

const CONNECT_HINTS: Record<string, string> = {
  opencode: "More models, pay as you go with a Zen key",
  "opencode-go": "Subscription for open coding models, from $10/month",
  openai: "ChatGPT plan or API key",
  "github-copilot": "GitHub Copilot subscription",
  [CLAUDE_AGENT_PROVIDER]: "Use your Claude plan or another Claude Code login",
};

/** One line on how a provider connects, so plan holders can find their way in. */
export function connectHint(providerId: string, methods: ProviderAuthMethod[] | undefined) {
  if (CONNECT_HINTS[providerId]) return CONNECT_HINTS[providerId];
  const hasOAuth = methods?.some((m) => m.type === "oauth") ?? false;
  const hasApi = !methods || methods.length === 0 || methods.some((m) => m.type === "api");
  if (hasOAuth && hasApi) return "Sign in or use an API key";
  if (hasOAuth) return "Sign in with your account";
  return "API key";
}

/**
 * The name to show for a provider. OpenCode's built-in free models come from
 * the OpenCode Zen provider, but until someone adds a Zen key they are just the
 * models BloxBot includes, so they shouldn't read as a Zen account.
 */
export function providerDisplayName(provider: { id: string; name: string; source?: string }) {
  return isFreeTier(provider) ? "Free models" : provider.name;
}

/**
 * OpenCode Zen with only its built-in free models. OpenCode reports that tier as
 * source "custom"; a Zen key shows up as "api" (added in BloxBot), or as "env"
 * or "config" (an OPENCODE_API_KEY BloxBot passes through), which are paid.
 */
export function isFreeTier(provider: { id: string; source?: string }): boolean {
  return provider.id === "opencode" && provider.source === "custom";
}

/** True until someone connects an account or key of their own. */
export function hasOnlyFreeModels(connected: { id: string; source?: string }[]): boolean {
  return connected.every(isFreeTier);
}
