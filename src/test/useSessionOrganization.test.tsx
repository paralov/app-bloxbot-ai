import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadConfig: vi.fn(), patchConfig: vi.fn() }));

vi.mock("@/lib/config", () => ({
  loadConfig: mocks.loadConfig,
  patchConfig: mocks.patchConfig,
}));

import { useSessionOrganization } from "@/hooks/useSessionOrganization";
import type { AppConfig } from "@/lib/config";
import { qk } from "@/lib/queryKeys";
import { DEFAULT_APP_CONFIG } from "@/types/desktop";

const savedConfig = (patch: Partial<AppConfig>): AppConfig => ({ ...DEFAULT_APP_CONFIG, ...patch });

function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } },
  });
}

function wrapperFor(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => {
  mocks.loadConfig.mockReset();
  mocks.patchConfig.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useSessionOrganization", () => {
  it("does not write over saved organization before the config loads", async () => {
    let resolveConfig: (config: AppConfig) => void = () => {};
    mocks.loadConfig.mockReturnValue(
      new Promise<AppConfig>((resolve) => {
        resolveConfig = resolve;
      }),
    );
    const queryClient = createQueryClient();
    const { result } = renderHook(() => useSessionOrganization(), {
      wrapper: wrapperFor(queryClient),
    });

    expect(result.current.ready).toBe(false);
    act(() => {
      result.current.togglePinned("s1");
      result.current.createFolder("Early folder", "s1");
    });
    expect(mocks.patchConfig).not.toHaveBeenCalled();

    await act(async () => {
      resolveConfig(savedConfig({
        pinnedSessions: ["saved"],
        sessionFolders: [{ id: "saved-folder", name: "Saved" }],
        sessionFolderAssignments: { s2: "saved-folder" },
      }));
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.pinnedSessions).toEqual(["saved"]);
    expect(result.current.folders).toEqual([{ id: "saved-folder", name: "Saved" }]);
    expect(result.current.assignments).toEqual({ s2: "saved-folder" });
    expect(mocks.patchConfig).not.toHaveBeenCalled();
  });

  it("keeps a folder in the config cache so a remounted sidebar sees it", async () => {
    mocks.loadConfig.mockResolvedValue(
      savedConfig({
        pinnedSessions: [],
        sessionFolders: [],
        sessionFolderAssignments: {},
      }),
    );
    const queryClient = createQueryClient();
    const first = renderHook(() => useSessionOrganization(), {
      wrapper: wrapperFor(queryClient),
    });
    await waitFor(() => expect(first.result.current.ready).toBe(true));

    let folderID = "";
    act(() => {
      folderID = first.result.current.createFolder("Work", "s1");
    });
    expect(folderID).not.toBe("");
    expect(mocks.patchConfig).toHaveBeenCalledWith({
      sessionFolders: [{ id: folderID, name: "Work" }],
      sessionFolderAssignments: { s1: folderID },
    });
    expect(
      queryClient.getQueryData<AppConfig>(qk.config)?.sessionFolders,
    ).toEqual([{ id: folderID, name: "Work" }]);

    first.unmount();
    const second = renderHook(() => useSessionOrganization(), {
      wrapper: wrapperFor(queryClient),
    });
    expect(second.result.current.folders).toEqual([{ id: folderID, name: "Work" }]);
    expect(second.result.current.assignments).toEqual({ s1: folderID });
    expect(mocks.loadConfig).toHaveBeenCalledTimes(1);
  });
});
