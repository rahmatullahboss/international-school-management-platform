import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { resolveProductionWorkspace, type ProductionWorkspace } from './production-gateway';

export function createWorkspaceQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 0,
        gcTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        networkMode: 'always',
      },
    },
  });
}

interface ReadScope {
  client: QueryClient;
  epoch: number;
  enabled: boolean;
  shared: boolean;
}
const ReadScopeContext = createContext<ReadScope | undefined>(undefined);

export function useScopedQueryClient(): ReadScope {
  const scope = useContext(ReadScopeContext);
  const [local] = useState(createWorkspaceQueryClient);
  useEffect(() => () => local.clear(), [local]);
  return scope ?? { client: local, epoch: 0, enabled: true, shared: false };
}

function sameWorkspace(previous: ProductionWorkspace, next: ProductionWorkspace): boolean {
  return (
    previous.path === next.path &&
    previous.role === next.role &&
    previous.assurance === next.assurance &&
    previous.expiresAt === next.expiresAt &&
    JSON.stringify([...previous.capabilities].sort()) ===
      JSON.stringify([...next.capabilities].sort())
  );
}

/** In-memory reads only. Never reuse prior cached data across a background/restore boundary. */
export function WorkspaceQueries({
  workspace,
  children,
}: {
  workspace: ProductionWorkspace;
  children: ReactNode;
}) {
  const [client] = useState(createWorkspaceQueryClient);
  const [epoch, setEpoch] = useState(0);
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    let active = true;
    let generation = 0;
    let hidden = false;
    const reset = () => {
      ++generation;
      setEnabled(false);
      setEpoch((value) => value + 1);
      void client.cancelQueries();
      client.removeQueries({ type: 'inactive' });
    };
    const verify = async () => {
      const current = ++generation;
      const result = await resolveProductionWorkspace();
      if (!active || current !== generation) return;
      if (result.state !== 'current' || !sameWorkspace(workspace, result.workspace)) {
        client.clear();
        window.location.reload();
        return;
      }
      client.removeQueries({ type: 'inactive' });
      setEnabled(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hidden = true;
        reset();
      } else if (hidden) {
        hidden = false;
        void verify();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        reset();
        void verify();
      }
    };
    const onSessionEnd = () => {
      reset();
      client.clear();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('school-session-ending', onSessionEnd);
    return () => {
      active = false;
      ++generation;
      void client.cancelQueries();
      client.clear();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('school-session-ending', onSessionEnd);
    };
  }, [client, workspace]);
  return (
    <QueryClientProvider client={client}>
      <ReadScopeContext.Provider value={{ client, epoch, enabled, shared: true }}>
        {children}
      </ReadScopeContext.Provider>
    </QueryClientProvider>
  );
}
