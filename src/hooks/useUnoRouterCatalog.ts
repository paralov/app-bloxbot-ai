import { useQuery } from "@tanstack/react-query";

import { desktop } from "@/lib/desktop";
import { qk } from "@/lib/queryKeys";
import { UNOROUTER_CATALOG_TTL_MS } from "@/types/unorouter";

/** UnoRouter publishes its whole catalog, so one read covers every model it can route. */
export function useUnoRouterCatalog(enabled: boolean) {
  return useQuery({
    queryKey: qk.unoRouterCatalog,
    queryFn: () => desktop.getUnoRouterCatalog(),
    enabled,
    staleTime: UNOROUTER_CATALOG_TTL_MS,
    gcTime: 60 * 60 * 1000,
    retry: 1,
  });
}
