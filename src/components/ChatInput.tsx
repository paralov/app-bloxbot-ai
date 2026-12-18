import { useQueryClient } from "@tanstack/react-query";
import type { SerializedEditorState } from "lexical";
import { FileText, Paperclip, Play, Plus } from "lucide-react";
import posthog from "posthog-js/dist/module.full.no-external.js";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import GoalPill from "@/components/GoalPill";
import ModelStatusBadge from "@/components/ModelStatusBadge";
import { effortLabel, ModelTune, SpeedIcon } from "@/components/ModelTune";
import PromptEditor, { type PromptEditorHandle } from "@/components/PromptEditor";
import ProviderLogo from "@/components/ProviderLogo";
import TodoPill, { hasOpenTodos } from "@/components/TodoPill";
import { MENU_TRIGGER, MenuChevron, MenuItem, MenuLabel, MenuSearch } from "@/components/ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAbort } from "@/hooks/mutations/useAbort";
import { useSendMessage } from "@/hooks/mutations/useSendMessage";
import { useComposerCommands } from "@/hooks/useComposerCommands";
import {
  useAllModels,
  useAllProviders,
  useConnectedProviders,
  useProviderList,
} from "@/hooks/useProviders";
import { useSessionGoal } from "@/hooks/useSessionGoal";
import { useIsBusy } from "@/hooks/useSessionStatuses";
import { useTodos } from "@/hooks/useTodos";
import { useUnoRouterCatalog } from "@/hooks/useUnoRouterCatalog";
import { analyticsProperties } from "@/lib/analytics";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_HINT,
  type Attachment,
  describeFile,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  normalizeAttachment,
  type OutgoingFile,
  prepareAttachment,
  prepareOutgoingFiles,
} from "@/lib/attachments";
import { desktop } from "@/lib/desktop";
import { EXPLORER_WAIT_NOTICES, OBJECT_DRAG_NAME_TYPE, OBJECT_DRAG_TYPE } from "@/lib/explorer";
import { findSelected, speedLabel } from "@/lib/modelSpeed";
import { notify } from "@/lib/notifications";
import { CLIENT_COMMANDS, needsStudio, parseSlashCommand } from "@/lib/promptSuggestions";
import { hasOnlyFreeModels, isFreeTier } from "@/lib/providerAuth";
import { qk } from "@/lib/queryKeys";
import { splitModelKey } from "@/lib/splitModelKey";
import { useActiveSession } from "@/providers/ActiveSessionProvider";
import { useExplorerReference } from "@/providers/ExplorerReferenceProvider";
import { useOpenCodeClient } from "@/providers/OpenCodeClientProvider";
import { usePreferences } from "@/providers/PreferencesProvider";
import { useStudioTargetOptional } from "@/providers/StudioTargetProvider";
import type { ModelInfo } from "@/types";
import { UNOROUTER_PROVIDER_ID, type UnoRouterModel } from "@/types/unorouter";

let attachmentCounter = 0;

// ── Lightbox overlay ────────────────────────────────────────────────────

interface LightboxItem {
  url: string;
  mime: string;
  filename: string;
}

const LightboxOverlay = memo(function LightboxOverlay({
  items,
  index,
  slideDir,
  animKey,
  onClose,
  onPrev,
  onNext,
}: {
  items: LightboxItem[];
  index: number;
  slideDir: "left" | "right" | null;
  animKey: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const hasMultiple = items.length > 1;
  const current = items[index];
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (hasMultiple && (e.key === "ArrowRight" || e.key === "ArrowDown")) onNext();
      if (hasMultiple && (e.key === "ArrowLeft" || e.key === "ArrowUp")) onPrev();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, onPrev, onNext, hasMultiple]);

  const slideClass =
    slideDir === "left"
      ? "animate-lightbox-slide-left"
      : slideDir === "right"
        ? "animate-lightbox-slide-right"
        : "animate-lightbox-image";

  return (
    <div
      className="animate-lightbox-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
      {hasMultiple && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPrev();
          }}
          className="absolute left-4 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-all hover:scale-110 hover:bg-white/20"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
      )}
      {current?.mime.startsWith("video/") ? (
        // biome-ignore lint/a11y/useMediaCaption: this is the person's own attachment, not a video for watching
        <video
          key={animKey}
          src={current.url}
          controls
          autoPlay
          playsInline
          className={`max-h-[85vh] max-w-[90vw] rounded-lg object-contain shadow-2xl ${slideClass}`}
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <img
          key={animKey}
          src={current?.url}
          alt={current ? current.filename : `Attachment ${index + 1} of ${items.length}`}
          className={`max-h-[85vh] max-w-[90vw] rounded-lg object-contain shadow-2xl ${slideClass}`}
          onClick={(e) => e.stopPropagation()}
        />
      )}
      {hasMultiple && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNext();
          }}
          className="absolute right-4 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-all hover:scale-110 hover:bg-white/20"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      )}
      {hasMultiple && (
        <div className="animate-fade-in-up absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-xs font-medium text-white/80 backdrop-blur-sm">
          {index + 1} / {items.length}
        </div>
      )}
    </div>
  );
});

// ── Send/Abort button ───────────────────────────────────────────────────

const SendButton = memo(function SendButton({
  text,
  hasAttachments,
  isBusy,
  blockedReason,
  onSend,
}: {
  text: string;
  hasAttachments: boolean;
  isBusy: boolean;
  /** Why sending is off, shown on the button. */
  blockedReason?: string | null;
  onSend: () => void;
}) {
  const abort = useAbort();
  const canSend = !isBusy;

  return (
    <>
      {isBusy ? (
        <button
          type="button"
          onClick={() =>
            abort.mutate(undefined, {
              onError: (error) => {
                notify.error("Couldn't stop the session", {
                  description: error.message,
                });
              },
            })
          }
          disabled={abort.isPending}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground transition-colors hover:bg-accent hover:text-foreground"
          title="Stop"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
            <rect x="4" y="4" width="16" height="16" rx="2" />
          </svg>
        </button>
      ) : (
        <button
          type="button"
          onClick={onSend}
          disabled={(!text.trim() && !hasAttachments) || !canSend}
          aria-disabled={!!blockedReason}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity disabled:opacity-30 aria-disabled:opacity-30"
          title={blockedReason ?? "Send"}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
          </svg>
        </button>
      )}
    </>
  );
});

/** Opens the model list at the model in use. */
function showSelected(list: HTMLDivElement | null) {
  const selected = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!list || !selected) return;
  const bottom = selected.offsetTop + selected.offsetHeight;
  if (bottom > list.clientHeight) list.scrollTop = bottom - list.clientHeight / 2;
}

/** What was in the message box when something else took over the screen, by chat. */
interface Draft {
  text: string;
  attachments: Attachment[];
  editorState?: SerializedEditorState;
}

const KEPT_DRAFTS_KEY = "bloxbot-kept-drafts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only the outline Lexical needs to start reading a saved state. */
function isEditorState(value: unknown): value is SerializedEditorState {
  return (
    isRecord(value) &&
    isRecord(value.root) &&
    value.root.type === "root" &&
    Array.isArray(value.root.children)
  );
}

// Storage can hold anything, and a bad entry mustn't stop the app from opening.
function isKeptDraft(value: unknown): value is [string, Draft] {
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== "string") return false;
  const draft: unknown = value[1];
  return (
    isRecord(draft) &&
    typeof draft.text === "string" &&
    Array.isArray(draft.attachments) &&
    draft.attachments.every((attachment) => normalizeAttachment(attachment) !== null)
  );
}

/** A draft's text is worth keeping even when its editor state isn't, which then restores as text. */
function keptDraft([id, draft]: [string, Draft]): [string, Draft] {
  const attachments = draft.attachments.flatMap(
    (attachment) => normalizeAttachment(attachment) ?? [],
  );
  const normalized = { ...draft, attachments };
  if (draft.editorState === undefined || isEditorState(draft.editorState)) return [id, normalized];
  const { editorState: _unreadable, ...rest } = normalized;
  return [id, rest];
}

/** Reconnecting reloads the page or restarts the app, neither of which should take a draft with it. */
export function takeKeptDrafts(): [string, Draft][] {
  try {
    const stored = localStorage.getItem(KEPT_DRAFTS_KEY);
    localStorage.removeItem(KEPT_DRAFTS_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(parsed) ? parsed.filter(isKeptDraft).map(keptDraft) : [];
  } catch {
    return [];
  }
}

export const savedDrafts = new Map<string, Draft>(takeKeptDrafts());

function keepDrafts() {
  try {
    if (savedDrafts.size > 0) {
      localStorage.setItem(KEPT_DRAFTS_KEY, JSON.stringify([...savedDrafts]));
    }
  } catch {
    // Too big to keep, as with large images. The page is going either way.
  }
}

/** Work that finished after its chat closed waits there as a draft instead of landing elsewhere. */
function keepDraft(sessionID: string | null, text: string, attachments: Attachment[]) {
  if (!sessionID) return;
  const draft = savedDrafts.get(sessionID);
  const known = new Set((draft?.attachments ?? []).map((attachment) => attachment.id));
  savedDrafts.set(sessionID, {
    text: draft?.text || text,
    attachments: [
      ...(draft?.attachments ?? []),
      ...attachments.filter((attachment) => !known.has(attachment.id)),
    ].slice(0, MAX_ATTACHMENTS),
    editorState: draft?.editorState,
  });
}

window.addEventListener("beforeunload", keepDrafts);

function ChatInput({
  onOpenSettings,
  focusOnMount = false,
}: {
  onOpenSettings?: () => void;
  focusOnMount?: boolean;
}) {
  const {
    pendingReference,
    consumeReference,
    referenceObject,
    objects,
    objectIndex,
    objectsLoading,
    objectsFailed,
    objectsWaiting,
    requestSync,
  } = useExplorerReference();
  const allModels = useAllModels();
  const connectedProviders = useConnectedProviders();
  const allProviders = useAllProviders();
  const onlyFreeModels =
    allProviders.some((p) => p.id === "openai") &&
    hasOnlyFreeModels(allProviders.filter((p) => connectedProviders.includes(p.id)));
  const providerList = useProviderList();
  const unoRouterProvider = providerList?.all.find(
    (provider) => provider.id === UNOROUTER_PROVIDER_ID,
  );
  // Adding the catalog makes OpenCode list the provider; only a real credential means it works.
  const unoRouterConnected =
    connectedProviders.includes(UNOROUTER_PROVIDER_ID) && unoRouterProvider?.source !== "custom";
  const { activeSessionId, activeSessionIdRef } = useActiveSession();
  const isBusy = useIsBusy(activeSessionId);
  const {
    selectedModel,
    selectedVariant,
    hiddenModels,
    unavailableModels,
    showUnoRouterCatalog,
    setSelectedModel,
    setSelectedVariant,
  } = usePreferences();
  const [selectedProviderId, selectedModelId] = selectedModel
    ? splitModelKey(selectedModel)
    : [undefined, undefined];
  const [modelPickerMode, setModelPickerMode] = useState<"connected" | "unorouter">("connected");
  useEffect(() => {
    if (!showUnoRouterCatalog && modelPickerMode === "unorouter") {
      setModelPickerMode("connected");
    }
  }, [modelPickerMode, showUnoRouterCatalog]);
  const unoRouterCatalog = useUnoRouterCatalog(
    (showUnoRouterCatalog && modelPickerMode === "unorouter") ||
      selectedProviderId === UNOROUTER_PROVIDER_ID,
  );
  const queryClient = useQueryClient();
  const { client } = useOpenCodeClient();
  const [retryingUnoRouter, setRetryingUnoRouter] = useState(false);
  const selected = useMemo(
    () => findSelected(allModels, selectedProviderId, selectedModelId),
    [allModels, selectedProviderId, selectedModelId],
  );
  const selectedCatalogModel =
    !selected && selectedProviderId === UNOROUTER_PROVIDER_ID
      ? unoRouterCatalog.data?.models.find((model) => model.id === selectedModelId)
      : undefined;
  const modelDisplay =
    selected?.model.name ?? selectedCatalogModel?.name ?? selectedModelId ?? "Select model";
  const studioTarget = useStudioTargetOptional();
  const studioTargetReference = studioTarget?.promptReference ?? null;
  const studioId = studioTarget?.selected?.key ?? null;
  const sendBlock = studioTarget?.sendBlock ?? null;
  const goal = useSessionGoal();
  const todos = useTodos();
  const showTodos = isBusy && hasOpenTodos(todos);
  const { commands, run: runCommand } = useComposerCommands({
    chooseModel: () => setShowModelPicker(true),
    openSettings: () => onOpenSettings?.(),
    restoreDraft: (draft, sessionID) => {
      if (activeSessionIdRef.current === sessionID) promptEditorRef.current?.insertText(draft);
    },
  });
  // Replies link to these objects, and a turn can add some, so stay current without the Explorer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different Studio needs reading too
  useEffect(() => {
    if (!isBusy) requestSync();
  }, [isBusy, requestSync, studioId]);

  // Available variants for the currently selected model
  const availableVariants = useMemo(() => {
    const variants = selected?.model.variants;
    return variants ? Object.keys(variants) : [];
  }, [selected]);

  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isDraggingObject, setIsDraggingObject] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lbSlideDir, setLbSlideDir] = useState<"left" | "right" | null>(null);
  const [lbAnimKey, setLbAnimKey] = useState(0);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [rejectShake, setRejectShake] = useState(false);
  const promptEditorRef = useRef<PromptEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const rejectTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const previousSessionRef = useRef(activeSessionId);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const preparingRef = useRef(false);
  const failedSendRef = useRef<{
    sessionId: string | null;
    text: string;
    attachments: Attachment[];
  } | null>(null);
  const sendMessage = useSendMessage({
    onError: (error) => {
      const failed = failedSendRef.current;
      failedSendRef.current = null;
      if (!failed || activeSessionIdRef.current !== failed.sessionId) return;
      notify.error("Message not sent", { description: error.message });
      if (failed.text) promptEditorRef.current?.insertText(failed.text);
      setAttachments((current) => {
        const currentIds = new Set(current.map((attachment) => attachment.id));
        const restored = failed.attachments.filter((attachment) => !currentIds.has(attachment.id));
        return [...restored, ...current];
      });
    },
  });

  // Setup and Settings replace the message box for a while, and what was typed should still be here.
  // Plain text can't bring an object's chip back, so the editor's own state goes with a draft.
  const editorStateRef = useRef<SerializedEditorState>();
  const handleEditorChange = useCallback((nextText: string, state: SerializedEditorState) => {
    setText(nextText);
    editorStateRef.current = state;
  }, []);
  const restoreDraft = useCallback((draft: Draft) => {
    let restored = false;
    if (draft.editorState) {
      // A kept state can still hold nodes Lexical won't read, and the words are worth keeping.
      try {
        promptEditorRef.current?.restore(draft.editorState);
        restored = true;
      } catch (error) {
        console.error("[chat-input] couldn't restore a draft", error);
      }
    }
    if (!restored && draft.text) promptEditorRef.current?.insertText(draft.text);
    setAttachments(draft.attachments);
  }, []);
  const draftRef = useRef({ text, attachments, sessionId: activeSessionId });
  draftRef.current = { text, attachments, sessionId: activeSessionId };
  // biome-ignore lint/correctness/useExhaustiveDependencies: restores once, and saves on the way out
  useEffect(() => {
    const draft = activeSessionId ? savedDrafts.get(activeSessionId) : undefined;
    if (activeSessionId && draft) {
      savedDrafts.delete(activeSessionId);
      restoreDraft(draft);
    }
    if (focusOnMount) requestAnimationFrame(() => promptEditorRef.current?.focus());
    return () => {
      const { text: lastText, attachments: lastAttachments, sessionId } = draftRef.current;
      if (sessionId && (lastText || lastAttachments.length > 0)) {
        savedDrafts.set(sessionId, {
          text: lastText,
          attachments: lastAttachments,
          editorState: editorStateRef.current,
        });
      }
    };
  }, []);

  // Before the page goes, so the message box's draft is saved with the others.
  useEffect(() => {
    const keepDraft = () => {
      const { text: lastText, attachments: lastAttachments, sessionId } = draftRef.current;
      if (sessionId && (lastText || lastAttachments.length > 0)) {
        savedDrafts.set(sessionId, {
          text: lastText,
          attachments: lastAttachments,
          editorState: editorStateRef.current,
        });
        keepDrafts();
      }
    };
    window.addEventListener("beforeunload", keepDraft);
    return () => window.removeEventListener("beforeunload", keepDraft);
  }, []);

  useEffect(() => {
    if (previousSessionRef.current === activeSessionId) return;
    const leaving = previousSessionRef.current;
    const { text: leftText, attachments: leftAttachments } = draftRef.current;
    if (leaving && (leftText || leftAttachments.length > 0)) {
      savedDrafts.set(leaving, {
        text: leftText,
        attachments: leftAttachments,
        editorState: editorStateRef.current,
      });
    }
    previousSessionRef.current = activeSessionId;
    setText("");
    setAttachments([]);
    promptEditorRef.current?.clear();
    const draft = activeSessionId ? savedDrafts.get(activeSessionId) : undefined;
    if (activeSessionId && draft) {
      savedDrafts.delete(activeSessionId);
      restoreDraft(draft);
    }
  }, [activeSessionId, restoreDraft]);

  useEffect(() => {
    if (!pendingReference) return;
    promptEditorRef.current?.insertObject(pendingReference);
    consumeReference();
    requestAnimationFrame(() => promptEditorRef.current?.focus());
  }, [pendingReference, consumeReference]);

  const triggerRejectShake = useCallback(() => {
    setRejectShake(true);
    clearTimeout(rejectTimerRef.current);
    rejectTimerRef.current = setTimeout(() => setRejectShake(false), 600);
  }, []);

  useEffect(() => {
    return () => {
      clearTimeout(rejectTimerRef.current);
    };
  }, []);

  const addQueueRef = useRef<Promise<void>>(Promise.resolve());
  const addFilesNow = useCallback(
    async (files: FileList | File[]) => {
      // Validate here, not before the queue, so a second pick sees the first pick's attachments.
      const current = attachmentsRef.current;
      const room = MAX_ATTACHMENTS - current.length;
      if (room <= 0) {
        notify.error(`Maximum ${MAX_ATTACHMENTS} attachments allowed`);
        triggerRejectShake();
        return;
      }

      let total = current.reduce((sum, attachment) => sum + (attachment.size ?? 0), 0);
      const accepted: File[] = [];
      for (const file of Array.from(files)) {
        if (accepted.length >= room) {
          notify.error(`Only ${room} more attachment${room === 1 ? "" : "s"} allowed`);
          triggerRejectShake();
          break;
        }
        if (!describeFile(file)) {
          notify.error(`That file type isn't supported. Try ${ATTACHMENT_HINT.toLowerCase()}.`);
          triggerRejectShake();
          continue;
        }
        if (file.size > MAX_FILE_BYTES) {
          notify.error("That file is too large", {
            description: `${file.name} is over 20 MB. Attach a smaller file.`,
          });
          triggerRejectShake();
          continue;
        }
        if (total + file.size > MAX_TOTAL_BYTES) {
          notify.error("Those attachments are too large together", {
            description: "Files can add up to 20 MB per message.",
          });
          triggerRejectShake();
          continue;
        }
        accepted.push(file);
        total += file.size;
      }
      if (accepted.length === 0) return;

      const sessionAtAdd = activeSessionIdRef.current;
      const results = await Promise.allSettled(
        accepted.map((file) => prepareAttachment(file, `file-${++attachmentCounter}`)),
      );
      const succeeded: Attachment[] = [];
      for (const result of results) {
        if (result.status === "fulfilled") {
          succeeded.push(result.value);
        } else {
          const reason =
            result.reason instanceof Error ? result.reason.message : "Couldn't read that file";
          notify.error("Attachment not added", { description: reason });
          triggerRejectShake();
        }
      }
      if (succeeded.length === 0) return;
      // A slow document can outlive the chat it was chosen in; it belongs to that chat's draft.
      if (activeSessionIdRef.current !== sessionAtAdd) {
        keepDraft(sessionAtAdd, "", succeeded);
        return;
      }

      const latest = attachmentsRef.current;
      const known = new Set(latest.map((attachment) => attachment.id));
      const fresh = succeeded.filter((attachment) => !known.has(attachment.id));
      const roomNow = Math.max(0, MAX_ATTACHMENTS - latest.length);
      const added = fresh.slice(0, roomNow);
      if (fresh.length > added.length) {
        notify.error(
          `Only ${roomNow} more attachment${roomNow === 1 ? "" : "s"} allowed`,
          { description: "The rest of those files weren't added." },
        );
        triggerRejectShake();
      }
      if (added.length === 0) return;
      setAttachments((previous) => {
        const currentIds = new Set(previous.map((attachment) => attachment.id));
        return [...previous, ...added.filter((attachment) => !currentIds.has(attachment.id))];
      });
    },
    [triggerRejectShake],
  );
  const addFiles = useCallback(
    (files: FileList | File[]) => {
      // One batch at a time, so overlapping picks share the same count and byte budget.
      const adding = addQueueRef.current.then(() => addFilesNow(files));
      addQueueRef.current = adding.catch(() => undefined);
      return adding;
    },
    [addFilesNow],
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);
  const lightboxItems = useMemo(
    () =>
      attachments
        .filter((attachment) => attachment.kind === "image" || attachment.kind === "video")
        .map((attachment) => ({
          url: attachment.dataUrl,
          mime: attachment.mime,
          filename: attachment.filename,
        })),
    [attachments],
  );
  const openAttachment = useCallback(
    (attachment: Attachment) => {
      const index = lightboxItems.findIndex(
        (item) => item.url === attachment.dataUrl && item.filename === attachment.filename,
      );
      if (index < 0) return;
      setLightboxIndex(index);
      setLbSlideDir(null);
      setLbAnimKey((k) => k + 1);
    },
    [lightboxItems],
  );
  const closeLightbox = useCallback(() => setLightboxIndex(null), []);
  const lightboxPrev = useCallback(() => {
    setLbSlideDir("right");
    setLbAnimKey((k) => k + 1);
    setLightboxIndex((i) =>
      i !== null ? (i - 1 + lightboxItems.length) % lightboxItems.length : null,
    );
  }, [lightboxItems.length]);
  const lightboxNext = useCallback(() => {
    setLbSlideDir("left");
    setLbAnimKey((k) => k + 1);
    setLightboxIndex((i) => (i !== null ? (i + 1) % lightboxItems.length : null));
  }, [lightboxItems.length]);

  const onDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current++;
    if (dragCounterRef.current === 1) {
      setIsDragging(true);
      setIsDraggingObject(e.dataTransfer.types.includes(OBJECT_DRAG_TYPE));
    }
  }, []);
  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  }, []);
  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDragging(false);
  }, []);
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setIsDragging(false);
      const path = e.dataTransfer.getData(OBJECT_DRAG_TYPE);
      // The panel can be ahead of this list while a big place loads, and the path is what counts.
      if (path)
        referenceObject(
          objectIndex.get(path) ?? { name: e.dataTransfer.getData(OBJECT_DRAG_NAME_TYPE), path },
        );
      else if (e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files);
    },
    [addFiles, objectIndex, referenceObject],
  );

  const modelsByProvider = useMemo(() => {
    const POPULAR = [
      "opencode",
      "anthropic",
      "github-copilot",
      "openai",
      "google",
      "openrouter",
      "vercel",
    ];
    const query = modelSearch.toLowerCase().trim();
    const groups: Record<string, { providerName: string; models: ModelInfo[] }> = {};
    for (const model of allModels) {
      if (!connectedProviders.includes(model.providerId)) continue;
      // The catalog registers UnoRouter's models even before a key is saved.
      if (model.providerId === UNOROUTER_PROVIDER_ID && !unoRouterConnected) continue;
      const modelKey = `${model.providerId}/${model.id}`;
      if (hiddenModels.has(modelKey)) continue;
      if (query) {
        const haystack = `${model.name} ${model.id} ${model.providerName}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }
      if (!groups[model.providerId])
        groups[model.providerId] = { providerName: model.providerName, models: [] };
      groups[model.providerId].models.push(model);
    }
    for (const group of Object.values(groups))
      group.models.sort(
        (a, b) => (b.released ?? 0) - (a.released ?? 0) || a.name.localeCompare(b.name),
      );
    // Someone's own providers first, popular ones leading, and the free models after them.
    const free = new Set(allProviders.filter(isFreeTier).map((provider) => provider.id));
    const entries = Object.entries(groups);
    entries.sort(([aId], [bId]) => {
      if (free.has(aId) !== free.has(bId)) return free.has(aId) ? 1 : -1;
      const aIdx = POPULAR.indexOf(aId);
      const bIdx = POPULAR.indexOf(bId);
      if (aIdx >= 0 && bIdx >= 0) return aIdx - bIdx;
      if (aIdx >= 0) return -1;
      if (bIdx >= 0) return 1;
      return groups[aId].providerName.localeCompare(groups[bId].providerName);
    });
    return entries;
  }, [allModels, allProviders, connectedProviders, hiddenModels, modelSearch, unoRouterConnected]);

  const unoRouterModels = useMemo(() => {
    const models = (unoRouterCatalog.data?.models ?? []).filter(
      (model) => !hiddenModels.has(`${UNOROUTER_PROVIDER_ID}/${model.id}`),
    );
    const query = modelSearch.toLowerCase().trim();
    if (!query) return models;
    return models.filter((model) =>
      `${model.name} ${model.id} ${model.vendor} ${model.free ? "free" : ""}`
        .toLowerCase()
        .includes(query),
    );
  }, [modelSearch, unoRouterCatalog.data, hiddenModels]);

  /** Puts a message that didn't send back where the person can try again. */
  function restoreSubmitted(text: string, list: Attachment[]) {
    if (text) promptEditorRef.current?.insertText(text);
    if (list.length > 0) {
      setAttachments((current) => {
        const currentIds = new Set(current.map((attachment) => attachment.id));
        return [...list.filter((attachment) => !currentIds.has(attachment.id)), ...current].slice(
          0,
          MAX_ATTACHMENTS,
        );
      });
    }
  }

  async function handleSubmit() {
    if (preparingRef.current) return;
    const editorText = promptEditorRef.current?.getText() ?? text;
    const trimmed = editorText.trim();
    if (!trimmed && attachments.length === 0) return;
    if (sendBlock && needsStudio(trimmed)) {
      if (studioTarget?.status === "loading") notify.message(sendBlock);
      else notify.error(sendBlock);
      return;
    }

    const submittedText = editorText;
    const submittedAttachments = attachments;
    const sessionAtSubmit = activeSessionId;
    const parsed = parseSlashCommand(trimmed);
    const runsAsCommand =
      parsed !== null &&
      (CLIENT_COMMANDS.some((command) => command.name === parsed.name) ||
        commands.some((command) => command.name === parsed.name));
    // Commands still run while a reply streams; an ordinary message waits in the box.
    if (isBusy && !runsAsCommand) return;

    // The snapshot leaves the box before anything asynchronous, so text and files added while a
    // video is sampled belong to the next message instead of being cleared with this one.
    promptEditorRef.current?.clear();
    setText("");
    setAttachments([]);

    let files: OutgoingFile[] | undefined;
    if (submittedAttachments.length > 0) {
      preparingRef.current = true;
      try {
        // A video is sampled here rather than sent as bytes, since this OpenCode line
        // has no video input.
        files = await prepareOutgoingFiles(submittedAttachments, {
          onVideoUnreadable: (attachment) => {
            notify.message("Couldn't read this video's frames", {
              description: `${attachment.filename} will be sent as a file instead.`,
            });
          },
        });
      } catch (error) {
        notify.error("Couldn't prepare the attachments", {
          description: error instanceof Error ? error.message : undefined,
        });
        if (activeSessionIdRef.current === sessionAtSubmit) {
          restoreSubmitted(submittedText, submittedAttachments);
        } else {
          keepDraft(sessionAtSubmit, submittedText, submittedAttachments);
        }
        return;
      } finally {
        preparingRef.current = false;
      }
      if (activeSessionIdRef.current !== sessionAtSubmit) {
        // It was meant for the chat that is no longer open, so wait for it there.
        keepDraft(sessionAtSubmit, submittedText, submittedAttachments);
        return;
      }
    }

    const ranCommand = runCommand(trimmed, {
      files,
      system: studioTargetReference,
      onFailed: (error) => {
        notify.error("Command failed", { description: error.message });
        if (activeSessionIdRef.current !== sessionAtSubmit) {
          keepDraft(sessionAtSubmit, submittedText, submittedAttachments);
          return;
        }
        restoreSubmitted(submittedText, submittedAttachments);
      },
    });
    if (ranCommand) return;
    if (isBusy) {
      // The chat started working while the attachments were being prepared.
      restoreSubmitted(submittedText, submittedAttachments);
      return;
    }
    // Only a message that goes to the agent uses a Studio. Commands like /model and /new run here,
    // and a message typed while the chat is busy isn't sent.
    if (needsStudio(trimmed)) studioTarget?.noteRouted?.();
    failedSendRef.current = {
      sessionId: sessionAtSubmit,
      text: submittedText,
      attachments: submittedAttachments,
    };
    void sendMessage
      .mutateAsync({ text: trimmed || " ", files, studioTargetReference })
      .catch(() => undefined);
  }

  function handleModelClick(model: ModelInfo) {
    const current = model === selected?.model;
    if (!current) setSelectedModel(`${model.providerId}/${model.id}`);
    // The menu stays open to set the new model's effort and speed. Clicking it again is done.
    const tunable = !!model.speeds || Object.keys(model.variants ?? {}).length > 0;
    if (!current && tunable) return;
    setShowModelPicker(false);
    setModelSearch("");
  }

  function handleUnoRouterClick(model: UnoRouterModel) {
    if (!unoRouterConnected) {
      setShowModelPicker(false);
      setModelSearch("");
      notify.error("Connect UnoRouter first", {
        description:
          "Add your UnoRouter API key in Settings → Providers, then pick the model again.",
      });
      onOpenSettings?.();
      return;
    }
    setSelectedModel(`${UNOROUTER_PROVIDER_ID}/${model.id}`);
    setShowModelPicker(false);
    setModelSearch("");
  }

  /** A retry after the startup catalog failed has to teach OpenCode the models too. */
  async function retryUnoRouterCatalog() {
    if (retryingUnoRouter) return;
    setRetryingUnoRouter(true);
    try {
      const result = await unoRouterCatalog.refetch();
      if (result.isError || !showUnoRouterCatalog) return;
      const catalogModels = result.data?.models ?? [];
      if (catalogModels.length === 0) return;
      // OpenCode can keep an empty UnoRouter provider, so its presence doesn't mean its models
      // were registered; only skip the write when every catalog model is already listed.
      const registered = new Set(Object.keys(unoRouterProvider?.models ?? {}));
      if (catalogModels.every((model) => registered.has(model.id))) return;
      await desktop.setUnoRouterModels(true);
      if (client) await client.location.reload({ throwOnError: true });
      await queryClient.invalidateQueries({ queryKey: qk.providers });
    } catch {
      notify.error("Couldn't apply UnoRouter's models", {
        description: "Check the connection and try again.",
      });
    } finally {
      setRetryingUnoRouter(false);
    }
  }

  function renderProviderGroup(
    providerId: string,
    group: { providerName: string; models: ModelInfo[] },
  ) {
    return (
      <div key={providerId}>
        <MenuLabel>{group.providerName}</MenuLabel>
        {group.models.map((model) => {
          const fullId = `${model.providerId}/${model.id}`;
          const refused = unavailableModels.has(fullId);
          return (
            <MenuItem
              key={fullId}
              checked={selected?.model === model}
              disabled={refused}
              description={refused ? "Not offered in your region" : undefined}
              className={refused ? "opacity-60" : undefined}
              onClick={() => handleModelClick(model)}
            >
              <span className="truncate">{model.name}</span>
              <ModelStatusBadge status={model.status} />
            </MenuItem>
          );
        })}
      </div>
    );
  }

  return (
    <div className="shrink-0 px-4 pb-3 pt-1">
      <div className="mx-auto max-w-2xl">
        {goal || showTodos ? (
          <div className="mb-1 flex min-w-0 items-center gap-1">
            {goal ? (
              <GoalPill
                goal={goal}
                onCommand={(command) => {
                  if (sendBlock && needsStudio(`/goal ${command}`)) {
                    notify.error(sendBlock);
                    return false;
                  }
                  return runCommand(`/goal ${command}`, {
                    system: studioTargetReference,
                    onFailed: (error) =>
                      notify.error("Command failed", { description: error.message }),
                  });
                }}
              />
            ) : null}
            {showTodos ? <TodoPill todos={todos} /> : null}
          </div>
        ) : null}
        <input
          ref={fileInputRef}
          type="file"
          accept={ATTACHMENT_ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <div
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          data-composer=""
          className={`relative rounded-xl border bg-card transition-colors focus-within:border-foreground/20 ${isDragging ? "ring-2 ring-blue-400 border-blue-300 bg-blue-50/30" : ""}`}
        >
          {attachments.length > 0 && (
            <div className="flex gap-2 overflow-x-auto px-3 pt-2 pb-1">
              {attachments.map((a) => {
                const extension = a.filename.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE";
                return (
                  <div key={a.id} className="group relative shrink-0">
                    {a.kind === "image" || a.kind === "video" ? (
                      <button
                        type="button"
                        onClick={() => openAttachment(a)}
                        className="relative block cursor-zoom-in overflow-hidden rounded-lg border transition-opacity hover:opacity-80"
                        title={`Preview ${a.filename}`}
                      >
                        {a.kind === "video" ? (
                          <>
                            <video
                              src={a.dataUrl}
                              muted
                              playsInline
                              preload="metadata"
                              aria-label={a.filename}
                              className="h-16 w-16 object-cover"
                            />
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-white">
                              <Play aria-hidden="true" size={16} fill="currentColor" />
                            </span>
                          </>
                        ) : (
                          <img
                            src={a.dataUrl}
                            alt={a.filename}
                            className="h-16 w-16 object-cover"
                          />
                        )}
                      </button>
                    ) : (
                      <a
                        href={a.dataUrl}
                        download={a.filename}
                        title={`Download ${a.filename}`}
                        className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-lg border bg-muted/30 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <FileText aria-hidden="true" size={20} />
                        <span className="max-w-[56px] truncate px-1 text-[9px] font-semibold uppercase">
                          {extension}
                        </span>
                      </a>
                    )}
                    <button
                      onClick={() => removeAttachment(a.id)}
                      className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background opacity-0 transition-opacity group-hover:opacity-100"
                      title="Remove"
                    >
                      <svg
                        width="8"
                        height="8"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                      </svg>
                    </button>
                    <div className="mt-0.5 max-w-[64px] truncate text-center text-xs text-muted-foreground">
                      {a.filename}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex min-h-10 items-start px-2 pt-1.5">
            <PromptEditor
              ref={promptEditorRef}
              commands={commands}
              objects={objects}
              objectsLoading={objectsLoading}
              objectsUnavailable={
                !studioId
                  ? (studioTarget?.targets.length ?? 0) > 0
                    ? "Choose a Studio to reference its objects."
                    : "Open a place in Studio to reference its objects."
                  : objectsWaiting
                    ? EXPLORER_WAIT_NOTICES[objectsWaiting]
                    : objectsFailed
                      ? "Couldn't read this place in Studio. Type @ again to retry."
                      : null
              }
              onObjectsWanted={requestSync}
              noStudio={!studioId}
              onChange={handleEditorChange}
              onSubmit={handleSubmit}
              onPaste={(e) => {
                const items = e.clipboardData.items;
                const imageFiles: File[] = [];
                for (const item of Array.from(items)) {
                  if (item.kind === "file" && item.type.startsWith("image/")) {
                    const file = item.getAsFile();
                    if (file) imageFiles.push(file);
                  }
                }
                if (imageFiles.length > 0) {
                  e.preventDefault();
                  addFiles(imageFiles);
                }
              }}
              placeholder={
                isDragging
                  ? isDraggingObject
                    ? "Drop to reference this object..."
                    : "Drop images, videos, or documents here..."
                  : "Describe what you want to build..."
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div className="relative flex min-w-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${rejectShake ? "animate-reject-shake text-destructive" : ""}`}
                title="Attach files"
              >
                <Paperclip aria-hidden="true" size={14} />
              </button>

              <Popover
                open={showModelPicker}
                onOpenChange={(open) => {
                  setShowModelPicker(open);
                  if (!open) {
                    setModelSearch("");
                    setModelPickerMode("connected");
                  }
                }}
              >
                <PopoverTrigger asChild>
                  <button type="button" className={MENU_TRIGGER}>
                    <span className="truncate text-foreground">{modelDisplay}</span>
                    {selectedVariant && (
                      <span className="ml-0.5 shrink-0">
                        {effortLabel(selectedVariant)}
                        <span className="sr-only"> effort</span>
                      </span>
                    )}
                    {selected?.speed && (
                      <span className="flex shrink-0" title={speedLabel(selected.speed)}>
                        <SpeedIcon speed={selected.speed} speeds={selected.model.speeds ?? []} />
                        <span className="sr-only">{speedLabel(selected.speed)} speed</span>
                      </span>
                    )}
                    <MenuChevron />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="start"
                  className="flex max-h-96 w-[440px] max-w-[calc(100vw-16px)] flex-col p-0!"
                >
                  <div
                    className="flex shrink-0 gap-1 border-b px-2 py-1.5"
                    role="tablist"
                    aria-label="Model source"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={modelPickerMode === "connected"}
                      onClick={() => {
                        setModelPickerMode("connected");
                        setModelSearch("");
                      }}
                      className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                        modelPickerMode === "connected"
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Your models
                    </button>
                    {showUnoRouterCatalog && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={modelPickerMode === "unorouter"}
                        onClick={() => {
                          setModelPickerMode("unorouter");
                          setModelSearch("");
                        }}
                        className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                          modelPickerMode === "unorouter"
                            ? "bg-accent text-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        UnoRouter
                      </button>
                    )}
                  </div>
                  <MenuSearch
                    inputRef={modelSearchRef}
                    value={modelSearch}
                    onChange={setModelSearch}
                    placeholder={
                      modelPickerMode === "unorouter"
                        ? "Search UnoRouter models..."
                        : "Search models..."
                    }
                  />
                  <div ref={showSelected} className="relative min-h-0 flex-1 overflow-y-auto p-1">
                    {modelPickerMode === "connected" ? (
                      <>
                        {modelsByProvider.map(([id, group]) => renderProviderGroup(id, group))}
                        {modelsByProvider.length === 0 && (
                          <MenuLabel className="text-center">
                            {modelSearch ? `No models matching "${modelSearch}"` : "No models yet"}
                          </MenuLabel>
                        )}
                      </>
                    ) : (
                      <>
                        {!unoRouterConnected && (
                          <div className="mx-1 mb-1 rounded-md border bg-card px-2 py-1.5 text-xs leading-relaxed text-muted-foreground">
                            Connect UnoRouter to use its models. All {unoRouterModels.length} are
                            already listed here.
                          </div>
                        )}
                        {unoRouterCatalog.isPending && (
                          <MenuLabel className="text-center">Loading UnoRouter's models…</MenuLabel>
                        )}
                        {unoRouterCatalog.isError && (
                          <div className="px-2 py-2 text-center text-xs text-muted-foreground">
                            <p>Couldn't read UnoRouter's catalog.</p>
                            <button
                              type="button"
                              onClick={() => void retryUnoRouterCatalog()}
                              disabled={retryingUnoRouter}
                              className="mt-1.5 rounded-md bg-secondary px-2 py-1 font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                            >
                              {retryingUnoRouter ? "Trying…" : "Try again"}
                            </button>
                          </div>
                        )}
                        {!unoRouterCatalog.isPending &&
                          !unoRouterCatalog.isError &&
                          unoRouterModels.map((model) => {
                            const fullId = `${UNOROUTER_PROVIDER_ID}/${model.id}`;
                            const refused = unavailableModels.has(fullId);
                            return (
                              <MenuItem
                                key={model.id}
                                checked={selectedModel === fullId}
                                disabled={!unoRouterConnected || refused}
                                description={
                                  refused
                                    ? "Not offered in your region"
                                    : `${model.vendor} · ${model.free ? "Free" : "Paid"}${
                                        model.context ? ` · ${model.context} context` : ""
                                      }`
                                }
                                title={[
                                  model.vision ? "Vision" : null,
                                  model.video ? "Video" : null,
                                  model.files ? "Files" : null,
                                  model.tools ? "Tools" : null,
                                  !model.online ? "Offline right now" : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                                onClick={() => handleUnoRouterClick(model)}
                              >
                                <span className="truncate">{model.name}</span>
                                {model.free ? (
                                  <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                                    Free
                                  </span>
                                ) : null}
                                {!model.online ? (
                                  <span className="shrink-0 text-[10px] text-muted-foreground">
                                    offline
                                  </span>
                                ) : null}
                              </MenuItem>
                            );
                          })}
                        {!unoRouterCatalog.isPending &&
                          !unoRouterCatalog.isError &&
                          unoRouterModels.length === 0 && (
                            <MenuLabel className="text-center">
                              {modelSearch
                                ? `No UnoRouter models matching "${modelSearch}"`
                                : "No UnoRouter models right now"}
                            </MenuLabel>
                          )}
                      </>
                    )}
                  </div>
                  {modelPickerMode === "connected" && selected && (
                    <ModelTune
                      key={`${selected.model.providerId}/${selected.model.id}`}
                      variants={availableVariants}
                      variant={selectedVariant}
                      onVariant={setSelectedVariant}
                      speeds={selected.model.speeds ?? []}
                      speed={selected.speed}
                      onSpeed={(speed) =>
                        setSelectedModel(
                          `${selected.model.providerId}/${speed?.modelId ?? selected.model.id}`,
                          { keepVariant: true },
                        )
                      }
                    />
                  )}
                  {modelPickerMode === "unorouter" ? (
                    <div className="flex shrink-0 items-center justify-between gap-2 border-t px-2 py-1.5 text-xs text-muted-foreground">
                      <span className="truncate">
                        {unoRouterCatalog.data
                          ? `${unoRouterCatalog.data.models.length} models on unorouter.com`
                          : "unorouter.com"}
                      </span>
                      {unoRouterConnected ? (
                        <button
                          type="button"
                          onClick={() => void retryUnoRouterCatalog()}
                          disabled={unoRouterCatalog.isFetching || retryingUnoRouter}
                          className="shrink-0 font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                        >
                          {unoRouterCatalog.isFetching || retryingUnoRouter
                            ? "Refreshing…"
                            : "Refresh"}
                        </button>
                      ) : onOpenSettings ? (
                        <button
                          type="button"
                          onClick={() => {
                            setShowModelPicker(false);
                            setModelSearch("");
                            onOpenSettings();
                          }}
                          className="shrink-0 font-medium text-foreground transition-opacity hover:opacity-80"
                        >
                          Connect UnoRouter
                        </button>
                      ) : null}
                    </div>
                  ) : onOpenSettings ? (
                    <div className="shrink-0 border-t p-1">
                      {onlyFreeModels && (
                        <MenuItem
                          role="button"
                          onClick={() => {
                            posthog.capture(
                              "model_picker_connect_chatgpt_clicked",
                              analyticsProperties("chat"),
                            );
                            setShowModelPicker(false);
                            setModelSearch("");
                            onOpenSettings();
                          }}
                        >
                          <ProviderLogo providerId="openai" className="-mx-[3px]" />
                          Connect ChatGPT for GPT-6.3 Astra
                        </MenuItem>
                      )}
                      <MenuItem
                        role="button"
                        onClick={() => {
                          posthog.capture(
                            "model_picker_add_models_clicked",
                            analyticsProperties("chat"),
                          );
                          setShowModelPicker(false);
                          setModelSearch("");
                          onOpenSettings();
                        }}
                      >
                        <Plus aria-hidden="true" size={14} className="shrink-0" />
                        Add providers and models
                      </MenuItem>
                    </div>
                  ) : null}
                </PopoverContent>
              </Popover>
            </div>
            <SendButton
              text={text}
              hasAttachments={attachments.length > 0}
              isBusy={isBusy}
              blockedReason={sendBlock && needsStudio(text.trim()) ? sendBlock : null}
              onSend={handleSubmit}
            />
          </div>
        </div>
      </div>

      {lightboxIndex !== null && lightboxItems[lightboxIndex] && (
        <LightboxOverlay
          items={lightboxItems}
          index={lightboxIndex}
          slideDir={lbSlideDir}
          animKey={lbAnimKey}
          onClose={closeLightbox}
          onPrev={lightboxPrev}
          onNext={lightboxNext}
        />
      )}
    </div>
  );
}

export default ChatInput;
