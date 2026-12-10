import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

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
 * stay put across engine versions. The configuration cache is the source of truth: a change is
 * written to it before disk, which keeps the sidebar from reading stale organization back after it
 * remounts. Nothing is written until the saved configuration has loaded, so an early click can't
 * replace it with empty lists.
 */
export function useSessionOrganization() {
  const queryClient = useQueryClient();
  const { data: config } = useQuery<AppConfig>({
    queryKey: qk.config,
    queryFn: loadConfig,
  });

  const update = useCallback(
    (change: (current: AppConfig) => Partial<AppConfig>): Partial<AppConfig> | null => {
      const current = queryClient.getQueryData<AppConfig>(qk.config);
      if (!current) return null;
      const patch = change(current);
      queryClient.setQueryData<AppConfig>(qk.config, { ...current, ...patch });
      patchConfig(patch).catch(() => {});
      return patch;
    },
    [queryClient],
  );

  const togglePinned = useCallback(
    (sessionID: string) => {
      update((current) => {
        const pinned = current.pinnedSessions ?? [];
        return {
          pinnedSessions: pinned.includes(sessionID)
            ? pinned.filter((id) => id !== sessionID)
            : [sessionID, ...pinned],
        };
      });
    },
    [update],
  );

  const createFolder = useCallback(
    (name: string, sessionID?: string): string => {
      const folder: SessionFolder = { id: newFolderId(), name: name.trim() || "New folder" };
      const patch = update((current) => ({
        sessionFolders: [...(current.sessionFolders ?? []), folder],
        ...(sessionID
          ? {
              sessionFolderAssignments: {
                ...(current.sessionFolderAssignments ?? {}),
                [sessionID]: folder.id,
              },
            }
          : {}),
      }));
      // Without a saved configuration there is nowhere to put the folder yet.
      return patch ? folder.id : "";
    },
    [update],
  );

  const renameFolder = useCallback(
    (folderID: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      update((current) => ({
        sessionFolders: (current.sessionFolders ?? []).map((folder) =>
          folder.id === folderID ? { ...folder, name: trimmed } : folder,
        ),
      }));
    },
    [update],
  );

  const deleteFolder = useCallback(
    (folderID: string) => {
      update((current) => {
        const assignments = { ...(current.sessionFolderAssignments ?? {}) };
        for (const [sessionID, assigned] of Object.entries(assignments)) {
          if (assigned === folderID) delete assignments[sessionID];
        }
        return {
          sessionFolders: (current.sessionFolders ?? []).filter(
            (folder) => folder.id !== folderID,
          ),
          sessionFolderAssignments: assignments,
        };
      });
    },
    [update],
  );

  const moveToFolder = useCallback(
    (sessionID: string, folderID: string | null) => {
      update((current) => {
        const assignments = { ...(current.sessionFolderAssignments ?? {}) };
        if (folderID) assignments[sessionID] = folderID;
        else delete assignments[sessionID];
        return { sessionFolderAssignments: assignments };
      });
    },
    [update],
  );

  return {
    pinnedSessions: config?.pinnedSessions ?? [],
    folders: config?.sessionFolders ?? [],
    assignments: config?.sessionFolderAssignments ?? {},
    ready: config !== undefined,
    togglePinned,
    createFolder,
    renameFolder,
    deleteFolder,
    moveToFolder,
  };
}
