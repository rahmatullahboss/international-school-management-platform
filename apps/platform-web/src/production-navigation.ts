import { useEffect, useRef, useState } from 'react';

type NavigationAnchor = Pick<HTMLAnchorElement, 'href' | 'target' | 'hasAttribute'>;

/** ADR-008: preserve browser-native navigation outside the authorized route graph. */
export function internalWorkspaceTarget(
  anchor: NavigationAnchor,
  current: URL,
  allowed: ReadonlySet<string>,
): URL | undefined {
  if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
  const target = new URL(anchor.href, current);
  if (
    target.origin !== current.origin ||
    target.hash ||
    target.search ||
    !allowed.has(target.pathname)
  )
    return;
  return target;
}

/** A suspended task must not retain authenticated content after the workspace expires. */
export function useWorkspaceExpired(expiresAt: string): boolean {
  const deadline = Date.parse(expiresAt);
  const [expired, setExpired] = useState(
    () => !Number.isFinite(deadline) || Date.now() >= deadline,
  );
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) {
        setExpired(true);
        return;
      }
      timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [deadline]);
  return expired;
}

/** Production navigation only; authentication and API authorization remain server-owned. */
export function useProductionNavigation(
  initialPath: string,
  allowed: ReadonlySet<string>,
  expiresAt: string,
  preload: (path: string) => void,
): string {
  const [path, setPath] = useState(initialPath);
  const previousPath = useRef(initialPath);
  useEffect(() => {
    const initialUrl = window.location.href;
    const expired = () =>
      !Number.isFinite(Date.parse(expiresAt)) || Date.now() >= Date.parse(expiresAt);
    const anchorFor = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
    const handleClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        expired()
      )
        return;
      const anchor = anchorFor(event.target);
      if (!anchor) return;
      const target = internalWorkspaceTarget(anchor, new URL(window.location.href), allowed);
      if (!target) return;
      event.preventDefault();
      if (
        target.pathname === window.location.pathname &&
        !window.location.search &&
        !window.location.hash
      )
        return;
      preload(target.pathname);
      window.history.pushState(null, '', target.pathname);
      // Commit the path immediately. A cold module uses only the task-region fallback;
      // old forms never remain interactive under a different URL.
      setPath(target.pathname);
    };
    const handleIntent = (event: Event) => {
      if (
        expired() ||
        !navigator.onLine ||
        (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
      )
        return;
      const anchor = anchorFor(event.target);
      const target =
        anchor && internalWorkspaceTarget(anchor, new URL(window.location.href), allowed);
      if (target) preload(target.pathname);
    };
    const handlePop = () => {
      if (
        expired() ||
        !allowed.has(window.location.pathname) ||
        ((window.location.search || window.location.hash) && window.location.href !== initialUrl)
      ) {
        window.location.reload();
        return;
      }
      setPath(window.location.pathname);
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
    if (path === previousPath.current) return;
    previousPath.current = path;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('management-content')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [path]);
  return path;
}
