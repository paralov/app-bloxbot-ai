import posthog from "posthog-js/dist/module.full.no-external.js";
import { type DragEvent, type MouseEvent, memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MENU_ITEM, MENU_SURFACE } from "@/components/ui/menu";
import { useArchiveSession } from "@/hooks/mutations/useArchiveSession";
import { useCreateSession } from "@/hooks/mutations/useCreateSession";
import { useDeleteSession } from "@/hooks/mutations/useDeleteSession";
import { useRenameSession } from "@/hooks/mutations/useRenameSession";
import { useUnarchiveSession } from "@/hooks/mutations/useUnarchiveSession";
import { useSessionOrganization } from "@/hooks/useSessionOrganization";
import { useSessionStatuses } from "@/hooks/useSessionStatuses";
import { useSessions } from "@/hooks/useSessions";
import { analyticsProperties, countBucket } from "@/lib/analytics";
import type { Session } from "@/lib/opencode/types";
import { useActiveSession } from "@/providers/ActiveSessionProvider";

interface ChatSidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onSessionSelect: () => void;
  onOpenSettings: () => void;
}

/** Internal drag type, so only chat rows are accepted by a folder. */
const SESSION_DRAG_TYPE = "application/x-bloxbot-session";

function formatTime(timestamp: number): string {
  const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
  const date = new Date(ms);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHrs = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHrs < 24) return `${diffHrs}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Only a chat that is working gets a marker. */
function statusDot(status?: { type: string }): string {
  return status?.type === "busy" ? "bg-[var(--running)] animate-pulse" : "hidden";
}

function PinIcon({ size = 10, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z" />
    </svg>
  );
}

function FolderIcon({ size = 11 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
    </svg>
  );
}

const ChatSidebar = memo(function ChatSidebar({
  collapsed,
  onToggle,
  onSessionSelect,
  onOpenSettings,
}: ChatSidebarProps) {
  const { data: sessions = [] } = useSessions();
  const { activeSessionId, selectSession } = useActiveSession();
  const { data: sessionStatuses = {} } = useSessionStatuses();
  const createSession = useCreateSession();
  const archiveSession = useArchiveSession();
  const deleteSession = useDeleteSession();
  const renameSession = useRenameSession();
  const unarchiveSession = useUnarchiveSession();
  const {
    pinnedSessions,
    folders,
    assignments,
    togglePinned,
    createFolder,
    renameFolder,
    deleteFolder,
    moveToFolder,
  } = useSessionOrganization();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [snoozedExpanded, setSnoozedExpanded] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [folderEditValue, setFolderEditValue] = useState("");
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const [dropTargetLoose, setDropTargetLoose] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    session: Session;
    x: number;
    y: number;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null);
  const [folderDeleteTarget, setFolderDeleteTarget] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [transitioningSessionId, setTransitioningSessionId] = useState<string | null>(null);
  const editRef = useRef<HTMLInputElement>(null);
  const folderEditRef = useRef<HTMLInputElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const transitionTimerRef = useRef<number | null>(null);

  const { activeSessions, snoozedSessions } = useMemo(() => {
    const active: Session[] = [];
    const snoozed: Session[] = [];
    for (const session of sessions) {
      (session.time.archived ? snoozed : active).push(session);
    }
    return { activeSessions: active, snoozedSessions: snoozed };
  }, [sessions]);

  const { pinnedActive, unpinnedActive } = useMemo(() => {
    const byId = new Map(activeSessions.map((session) => [session.id, session]));
    const pinned = pinnedSessions
      .map((id) => byId.get(id))
      .filter((session): session is Session => session !== undefined);
    const pinnedIds = new Set(pinned.map((session) => session.id));
    return {
      pinnedActive: pinned,
      unpinnedActive: activeSessions.filter((session) => !pinnedIds.has(session.id)),
    };
  }, [activeSessions, pinnedSessions]);

  const sessionsByFolder = useMemo(() => {
    const folderIds = new Set(folders.map((folder) => folder.id));
    const grouped = new Map<string, Session[]>();
    const loose: Session[] = [];
    for (const session of unpinnedActive) {
      const folderId = assignments[session.id];
      if (folderId && folderIds.has(folderId)) {
        grouped.set(folderId, [...(grouped.get(folderId) ?? []), session]);
      } else {
        loose.push(session);
      }
    }
    return { grouped, loose };
  }, [assignments, folders, unpinnedActive]);

  function handleSelect(id: string) {
    onSessionSelect();
    selectSession(id);
  }

  function handleCreate() {
    onSessionSelect();
    createSession.mutate();
  }

  function handleNewFolder() {
    const id = createFolder("New folder");
    if (!id) return;
    setCollapsedFolders((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setEditingFolderId(id);
    setFolderEditValue("New folder");
  }

  useEffect(() => {
    if (editingId && editRef.current) {
      editRef.current.focus();
      editRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    if (editingFolderId && folderEditRef.current) {
      folderEditRef.current.focus();
      folderEditRef.current.select();
    }
  }, [editingFolderId]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!deleteTarget || !cancelDeleteRef.current) return;
    cancelDeleteRef.current.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      posthog.capture(
        "permanent_delete_cancelled",
        analyticsProperties("sessions", { confirmed: false }),
      );
      setDeleteTarget(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deleteTarget]);

  useEffect(
    () => () => {
      if (transitionTimerRef.current !== null) window.clearTimeout(transitionTimerRef.current);
    },
    [],
  );

  function startRename(session: { id: string; title?: string }) {
    setEditingId(session.id);
    setEditValue(session.title || "Untitled");
  }

  function commitRename() {
    if (editingId && editValue.trim()) {
      renameSession.mutate({ sessionID: editingId, title: editValue.trim() });
    }
    setEditingId(null);
  }

  function startFolderRename(folder: { id: string; name: string }) {
    setEditingFolderId(folder.id);
    setFolderEditValue(folder.name);
  }

  function commitFolderRename() {
    if (editingFolderId) renameFolder(editingFolderId, folderEditValue);
    setEditingFolderId(null);
  }

  function toggleFolder(folderId: string) {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }

  function expandFolder(folderId: string) {
    setCollapsedFolders((current) => {
      if (!current.has(folderId)) return current;
      const next = new Set(current);
      next.delete(folderId);
      return next;
    });
  }

  async function handleCreateInFolder(folderId: string) {
    onSessionSelect();
    try {
      const session = await createSession.mutateAsync();
      moveToFolder(session.id, folderId);
      expandFolder(folderId);
    } catch {
      // The create mutation reports the failure and keeps the sidebar as it was.
    }
  }

  function handleSessionDragStart(event: DragEvent<HTMLDivElement>, sessionID: string) {
    event.dataTransfer.setData(SESSION_DRAG_TYPE, sessionID);
    event.dataTransfer.setData("text/plain", sessionID);
    event.dataTransfer.effectAllowed = "move";
  }

  function handleFolderDragOver(event: DragEvent<HTMLDivElement>, folderId: string) {
    if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTargetFolder(folderId);
  }

  function handleFolderDragLeave(event: DragEvent<HTMLDivElement>, folderId: string) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTargetFolder((current) => (current === folderId ? null : current));
  }

  function handleFolderDrop(event: DragEvent<HTMLDivElement>, folderId: string) {
    if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return;
    event.preventDefault();
    setDropTargetFolder(null);
    const sessionID = event.dataTransfer.getData(SESSION_DRAG_TYPE);
    if (!sessionID) return;
    // A pinned chat sits at the top; assigning it to a folder should also move it there.
    if (pinnedSessions.includes(sessionID)) togglePinned(sessionID);
    moveToFolder(sessionID, folderId);
    expandFolder(folderId);
  }

  function handleLooseDragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTargetLoose(true);
  }

  function handleLooseDragLeave(event: DragEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDropTargetLoose(false);
  }

  function handleLooseDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return;
    event.preventDefault();
    setDropTargetLoose(false);
    const sessionID = event.dataTransfer.getData(SESSION_DRAG_TYPE);
    if (!sessionID) return;
    // Dropping here is how a chat leaves its folder without the context menu.
    moveToFolder(sessionID, null);
  }

  function handleSnooze(sessionID: string) {
    const status = sessionStatuses[sessionID];
    if (status && status.type !== "idle") return;
    setTransitioningSessionId(sessionID);
    transitionTimerRef.current = window.setTimeout(() => {
      archiveSession.mutate(sessionID, { onSettled: () => setTransitioningSessionId(null) });
      transitionTimerRef.current = null;
    }, 180);
  }

  function handleSnoozedSelect(sessionID: string) {
    posthog.capture("snoozed_session_opened", analyticsProperties("sessions"));
    handleSelect(sessionID);
  }

  function handleUnsnooze(sessionID: string) {
    setTransitioningSessionId(sessionID);
    transitionTimerRef.current = window.setTimeout(() => {
      unarchiveSession.mutate(sessionID, { onSettled: () => setTransitioningSessionId(null) });
      transitionTimerRef.current = null;
    }, 180);
  }

  function openContextMenu(event: MouseEvent, session: Session) {
    event.preventDefault();
    setContextMenu({
      session,
      x: Math.min(event.clientX, window.innerWidth - 208),
      y: Math.min(event.clientY, window.innerHeight - 328),
    });
  }

  function handleSnoozedToggle() {
    setSnoozedExpanded((expanded) => {
      const nextExpanded = !expanded;
      posthog.capture(
        "snoozed_section_toggled",
        analyticsProperties("sessions", {
          expanded: nextExpanded,
          count_bucket: countBucket(snoozedSessions.length),
        }),
      );
      return nextExpanded;
    });
  }

  function requestDelete(session: Session) {
    posthog.capture("permanent_delete_requested", analyticsProperties("sessions"));
    setDeleteTarget(session);
  }

  function cancelDelete() {
    posthog.capture(
      "permanent_delete_cancelled",
      analyticsProperties("sessions", { confirmed: false }),
    );
    setDeleteTarget(null);
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    posthog.capture(
      "permanent_delete_confirmed",
      analyticsProperties("sessions", { confirmed: true }),
    );
    deleteSession.mutate(deleteTarget.id);
    setDeleteTarget(null);
  }

  function renderSessionRow(session: Session, index: number) {
    const isActive = session.id === activeSessionId;
    const isEditing = session.id === editingId;
    const status = sessionStatuses[session.id];
    const isPinned = pinnedSessions.includes(session.id);

    return (
      <div
        key={session.id}
        draggable={!isEditing}
        onDragStart={(event) => handleSessionDragStart(event, session.id)}
        className={
          transitioningSessionId === session.id ? "animate-slide-out-left" : "animate-slide-in-left"
        }
        style={{ animationDelay: `${index * 30}ms` }}
      >
        <div
          onContextMenu={(event) => openContextMenu(event, session)}
          className={`group relative mx-1 rounded-md transition-colors duration-150 ${
            isActive
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          }`}
        >
          {isEditing ? (
            <div className="flex items-start gap-2 px-2 py-1.5">
              <div
                className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-300 ${statusDot(status)}`}
              />
              <div className="min-w-0 flex-1">
                <input
                  ref={editRef}
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitRename();
                    if (e.key === "Escape") setEditingId(null);
                  }}
                  className="w-full rounded bg-transparent px-1 text-sm outline-none ring-1 ring-ring"
                />
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {formatTime(session.time.updated)}
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              aria-current={isActive ? "page" : undefined}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left"
              onClick={() => handleSelect(session.id)}
            >
              <div
                className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-300 ${statusDot(status)}`}
              />
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-sm leading-snug group-focus-within:pr-24 group-hover:pr-24"
                  title={session.title || undefined}
                >
                  {session.title || "Untitled"}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {formatTime(session.time.updated)}
                </div>
              </div>
            </button>
          )}

          {!isEditing && (
            <div
              className={`absolute inset-y-0 right-0 flex items-center gap-0.5 rounded-r-md pl-4 pr-1.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 ${
                isActive
                  ? "bg-gradient-to-l from-accent from-60% to-transparent"
                  : "bg-gradient-to-l from-card from-60% to-transparent group-hover:from-accent/50"
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePinned(session.id);
                }}
                className={`flex h-5 w-5 items-center justify-center rounded transition-colors hover:text-foreground ${
                  isPinned ? "text-foreground" : "text-muted-foreground"
                }`}
                title={isPinned ? "Unpin" : "Pin to top"}
              >
                <PinIcon size={10} filled={isPinned} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startRename(session);
                }}
                className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground"
                title="Rename"
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                </svg>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSnooze(session.id);
                }}
                disabled={status !== undefined && status.type !== "idle"}
                className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
                title={status && status.type !== "idle" ? "Wait for session to finish" : "Snooze"}
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 7h18" />
                  <path d="M5 7l1 13h12l1-13" />
                  <path d="M9 11h6" />
                  <path d="M8 4h8l1 3H7l1-3z" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  function renderFolder(folder: { id: string; name: string }) {
    const sessionsInFolder = sessionsByFolder.grouped.get(folder.id) ?? [];
    const isCollapsed = collapsedFolders.has(folder.id);
    const isEditingFolder = editingFolderId === folder.id;
    return (
      <div
        key={folder.id}
        onDragOver={(event) => handleFolderDragOver(event, folder.id)}
        onDragLeave={(event) => handleFolderDragLeave(event, folder.id)}
        onDrop={(event) => handleFolderDrop(event, folder.id)}
      >
        <div
          className={`group mx-1 flex h-7 items-center gap-1 rounded-md px-2 transition-colors ${
            dropTargetFolder === folder.id
              ? "bg-accent text-foreground ring-1 ring-ring"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          }`}
        >
          <button
            type="button"
            onClick={() => toggleFolder(folder.id)}
            className="flex h-5 w-4 shrink-0 items-center justify-center"
            title={isCollapsed ? "Expand folder" : "Collapse folder"}
            aria-expanded={!isCollapsed}
          >
            <svg
              width="9"
              height="9"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className={`transition-transform ${isCollapsed ? "" : "rotate-90"}`}
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
          <FolderIcon />
          {isEditingFolder ? (
            <input
              ref={folderEditRef}
              value={folderEditValue}
              onChange={(e) => setFolderEditValue(e.target.value)}
              onBlur={commitFolderRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitFolderRename();
                if (e.key === "Escape") setEditingFolderId(null);
              }}
              className="min-w-0 flex-1 rounded bg-transparent px-1 text-xs outline-none ring-1 ring-ring"
              aria-label="Folder name"
            />
          ) : (
            <button
              type="button"
              onClick={() => toggleFolder(folder.id)}
              className="min-w-0 flex-1 truncate text-left text-xs font-medium"
              title={folder.name}
            >
              {folder.name}
            </button>
          )}
          <span className="shrink-0 text-xs font-normal tabular-nums opacity-70">
            {sessionsInFolder.length}
          </span>
          <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              onClick={() => void handleCreateInFolder(folder.id)}
              className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:text-foreground"
              title="New chat in folder"
            >
              <svg
                width="9"
                height="9"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              >
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => startFolderRename(folder)}
              className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:text-foreground"
              title="Rename folder"
            >
              <svg
                width="9"
                height="9"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setFolderDeleteTarget({ id: folder.id, name: folder.name })}
              className="flex h-5 w-5 items-center justify-center rounded transition-colors hover:text-destructive"
              title="Delete folder"
            >
              <svg
                width="9"
                height="9"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 6h18" />
                <path d="M8 6V4h8v2" />
                <path d="M19 6l-1 14H6L5 6" />
              </svg>
            </button>
          </div>
        </div>
        {!isCollapsed && (
          <div className="ml-2">
            {sessionsInFolder.length === 0 && (
              <div className="mx-2 mb-1 rounded border border-dashed border-border px-2 py-1 text-[11px] text-muted-foreground">
                Drag a chat here or use +
              </div>
            )}
            {sessionsInFolder.map((session) => renderSessionRow(session, nextRowIndex()))}
          </div>
        )}
      </div>
    );
  }

  const allActiveCount = activeSessions.length;
  const hasGroups = pinnedActive.length > 0 || folders.length > 0;
  let rowCounter = 0;
  const nextRowIndex = () => rowCounter++;

  return (
    <div
      className={`flex shrink-0 flex-col bg-sidebar transition-[width] duration-200 ease-out ${
        collapsed ? "w-10" : "w-56"
      }`}
    >
      {collapsed ? (
        <div className="flex flex-1 flex-col items-center justify-between py-2">
          <div className="flex flex-col items-center">
            <button
              onClick={onToggle}
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title="Expand sidebar"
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
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
            <button
              onClick={handleCreate}
              className="mt-2 flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title="New chat"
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
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          </div>
          <button
            onClick={onOpenSettings}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title="Settings"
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
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      ) : (
        <>
          <div className="flex h-11 items-center justify-between px-3">
            <span className="text-sm font-medium text-muted-foreground">Chats</span>
            <div className="flex items-center gap-0.5">
              <button
                onClick={handleNewFolder}
                className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="New folder"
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
                  <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                  <line x1="12" y1="10" x2="12" y2="16" />
                  <line x1="9" y1="13" x2="15" y2="13" />
                </svg>
              </button>
              <button
                onClick={handleCreate}
                className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="New chat"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <button
                onClick={onToggle}
                className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="Collapse sidebar"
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
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overflow-x-hidden py-1">
            {activeSessions.length === 0 && snoozedSessions.length === 0 && (
              <div className="animate-fade-in px-3 py-6 text-center text-xs text-muted-foreground">
                No sessions yet.
                <br />
                Start a new one to begin.
              </div>
            )}

            {pinnedActive.length > 0 && (
              <div className="mb-1">
                <div className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-muted-foreground">
                  <PinIcon size={10} filled />
                  Pinned
                  <span className="ml-auto font-normal tabular-nums">{pinnedActive.length}</span>
                </div>
                {pinnedActive.map((session) => renderSessionRow(session, nextRowIndex()))}
              </div>
            )}

            {folders.length > 0 && (
              <div className="mb-1">{folders.map((folder) => renderFolder(folder))}</div>
            )}

            {(sessionsByFolder.loose.length > 0 || folders.length > 0) && (
              <div
                onDragOver={handleLooseDragOver}
                onDragLeave={handleLooseDragLeave}
                onDrop={handleLooseDrop}
                className={
                  dropTargetLoose
                    ? "rounded-md bg-accent/40 ring-1 ring-inset ring-ring"
                    : undefined
                }
              >
                {hasGroups && (
                  <div className="px-3 py-1.5 text-xs font-medium text-muted-foreground">Chats</div>
                )}
                {sessionsByFolder.loose.map((session) => renderSessionRow(session, nextRowIndex()))}
                {folders.length > 0 && sessionsByFolder.loose.length === 0 && (
                  <div className="mx-2 my-1 rounded-md border border-dashed border-border/70 px-2 py-1.5 text-center text-[11px] text-muted-foreground">
                    Drop a chat here to move it out of a folder
                  </div>
                )}
              </div>
            )}

            {allActiveCount === 0 && snoozedSessions.length > 0 && folders.length > 0 && (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                Nothing open. Check Snoozed below.
              </div>
            )}
          </div>

          {snoozedSessions.length > 0 && (
            <div className="shrink-0 border-t border-border/70">
              <button
                type="button"
                aria-expanded={snoozedExpanded}
                onClick={handleSnoozedToggle}
                className="flex w-full items-center gap-1.5 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className={`transition-transform ${snoozedExpanded ? "rotate-90" : ""}`}
                >
                  <polyline points="9 18 15 12 9 6" />
                </svg>
                Snoozed
                <span className="ml-auto font-normal tabular-nums">{snoozedSessions.length}</span>
              </button>

              {snoozedExpanded && (
                <div className="max-h-40 overflow-y-auto overflow-x-hidden pb-1">
                  {snoozedSessions.map((session) => (
                    <div
                      key={session.id}
                      onContextMenu={(event) => openContextMenu(event, session)}
                      className={`group relative mx-1 flex min-w-0 items-center rounded-md text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground ${
                        transitioningSessionId === session.id
                          ? "animate-slide-out-left"
                          : "animate-slide-in-left"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSnoozedSelect(session.id)}
                        className="min-w-0 flex-1 px-2 py-1.5 text-left"
                        title={`Open snoozed session ${session.title || "Untitled"}`}
                      >
                        <div className="truncate text-sm leading-snug opacity-80">
                          {session.title || "Untitled"}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUnsnooze(session.id)}
                        className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-focus-within:opacity-100 group-hover:opacity-100"
                        title="Unsnooze"
                      >
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M3 7h18" />
                          <path d="M5 7l1 13h12l1-13" />
                          <path d="M9 11h6" />
                          <path d="M12 16v-5" />
                          <path d="m9.5 13.5 2.5-2.5 2.5 2.5" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="shrink-0 border-t px-3 py-2 space-y-1">
            <button
              onClick={onOpenSettings}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              Settings
            </button>
          </div>

          {contextMenu && (
            <div
              className={`fixed z-[200] max-h-[320px] w-52 overflow-y-auto ${MENU_SURFACE}`}
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onPointerDown={(event) => event.stopPropagation()}
              role="menu"
            >
              <button
                type="button"
                role="menuitem"
                className={MENU_ITEM}
                onClick={() => {
                  togglePinned(contextMenu.session.id);
                  setContextMenu(null);
                }}
              >
                <PinIcon size={11} filled={pinnedSessions.includes(contextMenu.session.id)} />
                {pinnedSessions.includes(contextMenu.session.id) ? "Unpin" : "Pin to top"}
              </button>
              <div className="my-1 border-t" />
              <div className="px-2 py-1 text-xs text-muted-foreground">Move to folder</div>
              {folders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM}
                  onClick={() => {
                    const sessionID = contextMenu.session.id;
                    if (pinnedSessions.includes(sessionID)) togglePinned(sessionID);
                    moveToFolder(sessionID, folder.id);
                    setContextMenu(null);
                  }}
                >
                  <FolderIcon size={11} />
                  <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                  {assignments[contextMenu.session.id] === folder.id && (
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      className="shrink-0"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  )}
                </button>
              ))}
              {assignments[contextMenu.session.id] && (
                <button
                  type="button"
                  role="menuitem"
                  className={MENU_ITEM}
                  onClick={() => {
                    moveToFolder(contextMenu.session.id, null);
                    setContextMenu(null);
                  }}
                >
                  <FolderIcon size={11} />
                  No folder
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className={MENU_ITEM}
                onClick={() => {
                  const session = contextMenu.session;
                  setContextMenu(null);
                  if (pinnedSessions.includes(session.id)) togglePinned(session.id);
                  const id = createFolder("New folder", session.id);
                  if (!id) return;
                  setEditingFolderId(id);
                  setFolderEditValue("New folder");
                }}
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
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                New folder…
              </button>
              <div className="my-1 border-t" />
              <button
                type="button"
                role="menuitem"
                className={`${MENU_ITEM} text-destructive`}
                onClick={() => {
                  const session = contextMenu.session;
                  setContextMenu(null);
                  requestDelete(session);
                }}
              >
                Delete
              </button>
            </div>
          )}

          {deleteTarget &&
            createPortal(
              <div
                className="animate-lightbox-backdrop fixed inset-0 z-[300] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) cancelDelete();
                }}
              >
                <div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="delete-session-title"
                  aria-describedby="delete-session-description"
                  className="animate-scale-in w-full max-w-sm rounded-xl border bg-card p-5 text-card-foreground shadow-2xl"
                >
                  <h2 id="delete-session-title" className="text-base font-medium">
                    Delete chat?
                  </h2>
                  <p
                    id="delete-session-description"
                    className="mt-1.5 text-xs leading-relaxed text-muted-foreground"
                  >
                    “{deleteTarget.title || "Untitled"}” and its full conversation history will be
                    permanently deleted. This cannot be undone.
                  </p>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      ref={cancelDeleteRef}
                      type="button"
                      onClick={cancelDelete}
                      className="rounded-md bg-secondary px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={confirmDelete}
                      className="rounded-md bg-destructive px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )}

          {folderDeleteTarget &&
            createPortal(
              <div
                className="animate-lightbox-backdrop fixed inset-0 z-[300] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) setFolderDeleteTarget(null);
                }}
              >
                <div
                  role="alertdialog"
                  aria-modal="true"
                  aria-labelledby="delete-folder-title"
                  className="animate-scale-in w-full max-w-sm rounded-xl border bg-card p-5 text-card-foreground shadow-2xl"
                >
                  <h2 id="delete-folder-title" className="text-base font-medium">
                    Delete folder?
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    “{folderDeleteTarget.name}” will be removed. The chats inside stay, back in your
                    chat list.
                  </p>
                  <div className="mt-5 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setFolderDeleteTarget(null)}
                      className="rounded-md bg-secondary px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        deleteFolder(folderDeleteTarget.id);
                        setFolderDeleteTarget(null);
                      }}
                      className="rounded-md bg-destructive px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )}
        </>
      )}
    </div>
  );
});

export default ChatSidebar;
