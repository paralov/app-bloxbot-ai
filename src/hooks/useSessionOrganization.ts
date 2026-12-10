import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { type AppConfig, loadConfig, patchConfig } from "@/lib/config";
import { qk } from "@/lib/queryKeys";
import type { SessionFolder } from "@/types/desktop";

let folderCounter = 0;

function newFolderId(): string {
  folderCounter += 1;
  return `folder-${Date.now().toString(36)}-${folderCounter.toString(36)}`;
}

/**
 * Pins and folders live in the app configuration rather than in OpenCode's session store, so they
 * stay put across engine versions. The sidebar is the only writer, so its local state is the
 * source of truth once the saved values have been read.
 */
export function useSessionOrganization() {
  const { data: config } = useQuery<AppConfig>({
    queryKey: qk.config,
    queryFn: loadConfig,
  });

  const [pinnedSessions, setPinnedSessions] = useState<string[]>([]);
  const [folders, setFolders] = useState<SessionFolder[]>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (!config || hydratedRef.current) return;
    hydratedRef.current = true;
    setPinnedSessions([...(config.pinnedSessions ?? [])]);
    setFolders([...(config.sessionFolders ?? [])]);
    setAssignments({ ...(config.sessionFolderAssignments ?? {}) });
  }, [config]);

  const togglePinned = useCallback((sessionID: string) => {
    setPinnedSessions((current) => {
      const next = current.includes(sessionID)
        ? current.filter((id) => id !== sessionID)
        : [sessionID, ...current];
      patchConfig({ pinnedSessions: next }).catch(() => {});
      return next;
    });
  }, []);

  const createFolder = useCallback((name: string, sessionID?: string): string => {
    const folder: SessionFolder = { id: newFolderId(), name: name.trim() || "New folder" };
    setFolders((current) => {
      const next = [...current, folder];
      patchConfig({ sessionFolders: next }).catch(() => {});
      return next;
    });
    if (sessionID) {
      setAssignments((current) => {
        const next = { ...current, [sessionID]: folder.id };
        patchConfig({ sessionFolderAssignments: next }).catch(() => {});
        return next;
      });
    }
    return folder.id;
  }, []);

  const renameFolder = useCallback((folderID: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setFolders((current) => {
      const next = current.map((folder) =>
        folder.id === folderID ? { ...folder, name: trimmed } : folder,
      );
      patchConfig({ sessionFolders: next }).catch(() => {});
      return next;
    });
  }, []);

  const deleteFolder = useCallback((folderID: string) => {
    setFolders((current) => {
      const next = current.filter((folder) => folder.id !== folderID);
      patchConfig({ sessionFolders: next }).catch(() => {});
      return next;
    });
    setAssignments((current) => {
      const next = { ...current };
      for (const [sessionID, assigned] of Object.entries(next)) {
        if (assigned === folderID) delete next[sessionID];
      }
      patchConfig({ sessionFolderAssignments: next }).catch(() => {});
      return next;
    });
  }, []);

  const moveToFolder = useCallback((sessionID: string, folderID: string | null) => {
    setAssignments((current) => {
      const next = { ...current };
      if (folderID) next[sessionID] = folderID;
      else delete next[sessionID];
      patchConfig({ sessionFolderAssignments: next }).catch(() => {});
      return next;
    });
  }, []);

  return {
    pinnedSessions,
    folders,
    assignments,
    togglePinned,
    createFolder,
    renameFolder,
    deleteFolder,
    moveToFolder,
  };
}
