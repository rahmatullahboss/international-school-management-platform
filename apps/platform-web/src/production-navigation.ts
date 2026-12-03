import { startTransition, useEffect, useState } from 'react';

/** Preserve native links and never widen the server-authorized route graph. */
export function internalWorkspaceTarget(anchor: HTMLAnchorElement, current: URL, allowed: ReadonlySet<string>): URL | undefined {
  if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
  const target = new URL(anchor.href, current);
  if (target.origin !== current.origin || target.hash || target.search || !allowed.has(target.pathname)) return;
  return target;
}

/** ADR-008 production adapter. Authentication and API authorization stay server-owned. */
export function useProductionNavigation(
  initialPath: string,
  allowed: ReadonlySet<string>,
  expiresAt: string,
  preload: (path: string) => void,
): string {
  const [path, setPath] = useState(initialPath);
  useEffect(() => {
    const expired = () => Date.now() >= Date.parse(expiresAt);
    const anchorFor = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
    const handleClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || expired()) return;
      const anchor = anchorFor(event.target);
      if (!anchor) return;
      const target = internalWorkspaceTarget(anchor, new URL(window.location.href), allowed);
      if (!target) return;
      event.preventDefault();
      if (target.pathname === window.location.pathname && !window.location.search) return;
      window.history.pushState(null, '', target.pathname);
      startTransition(() => setPath(target.pathname));
    };
    const handleIntent = (event: Event) => {
      if (expired() || !navigator.onLine || (navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData) return;
      const anchor = anchorFor(event.target);
      const target = anchor && internalWorkspaceTarget(anchor, new URL(window.location.href), allowed);
      if (target) preload(target.pathname);
    };
    const handlePop = () => {
      if (expired() || !allowed.has(window.location.pathname) || window.location.search || window.location.hash) {
        window.location.reload();
        return;
      }
      startTransition(() => setPath(window.location.pathname));
    };
    document.addEventListener('click', handleClick);
    document.addEventListener('pointerover', handleIntent, { passive: true });
    document.addEventListener('focusin', handleIntent);
    window.addEventListener('popstate', handlePop);
    return () => {
      document.removeEventListener('click', handleClick);
      document.removeEventListener('pointerover', handleIntent);
      document.removeEventListener('focusin', handleIntent);
      window.removeEventListener('popstate', handlePop);
    };
  }, [allowed, expiresAt, preload]);
  useEffect(() => {
    if (path === initialPath) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('management-content')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [path, initialPath]);
  return path;
}
