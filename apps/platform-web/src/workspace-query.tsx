import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Fragment, createContext, useContext, useEffect, useState, type ReactNode } from 'react';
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
  const [phase, setPhase] = useState<'ready' | 'checking' | 'ending' | 'denied'>('ready');
  const enabled = phase === 'ready';
  useEffect(() => {
    let active = true;
    let generation = 0;
    let hidden = false;
    let ending = false;
    const reset = () => {
      ++generation;
      setPhase('checking');
      setEpoch((value) => value + 1);
      void client.cancelQueries();
      client.removeQueries({ type: 'inactive' });
    };
    const verify = async () => {
      if (ending) return;
      const current = ++generation;
      const result = await resolveProductionWorkspace();
      if (!active || current !== generation) return;
      if (result.state !== 'current' || !sameWorkspace(workspace, result.workspace)) {
        client.clear();
        setPhase('denied');
        return;
      }
      client.removeQueries({ type: 'inactive' });
      setPhase('ready');
    };
    const onVisibility = () => {
      if (ending) return;
      if (document.visibilityState === 'hidden') {
        hidden = true;
        reset();
      } else if (hidden) {
        hidden = false;
        void verify();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!ending && event.persisted) {
        reset();
        void verify();
      }
    };
    const onSessionEnd = () => {
      ending = true;
      reset();
      client.clear();
      setPhase('ending');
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
        {phase === 'ready' ? (
          <Fragment key={epoch}>{children}</Fragment>
        ) : (
          <main lang="bn" className="school-login-card" role="status">
            <h1>
              {phase === 'ending'
                ? 'লগ আউট হচ্ছে…'
                : phase === 'denied'
                  ? 'স্কুল সেশন পুনরায় যাচাই করুন'
                  : 'স্কুল সেশন যাচাই হচ্ছে…'}
            </h1>
            {phase === 'denied' ? <a href="/app">নিরাপদ কর্মক্ষেত্রে ফিরুন</a> : null}
          </main>
        )}
      </ReadScopeContext.Provider>
    </QueryClientProvider>
  );
}
