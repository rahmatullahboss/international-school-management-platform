export const CAPACITOR_APP_HOST = 'app.school.ozzyl.local';
export const DEFAULT_CAPACITOR_API_ORIGIN = 'https://school.ozzyl.com';
export const DEFAULT_ANDROID_APK_URL =
  'https://github.com/rahmatullahboss/international-school-management-platform/releases/download/android-latest/ozzyl-school-android.apk';
const NATIVE_BEARER_KEY = 'ozzyl_school_native_bearer_v1';

export function resolveAndroidApkDownloadUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ANDROID_APK_URL ===
      'string'
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ANDROID_APK_URL?.trim()
      : undefined;
  return configured && configured.length > 0 ? configured : DEFAULT_ANDROID_APK_URL;
}

interface CapacitorListenerHandle {
  remove(): Promise<void> | void;
}

interface CapacitorPluginsBridge {
  Preferences?: {
    get(options: { key: string }): Promise<{ value: string | null }>;
    set(options: { key: string; value: string }): Promise<void>;
    remove(options: { key: string }): Promise<void>;
  };
  KeepAwake?: {
    keepAwake(): Promise<void>;
    allowSleep(): Promise<void>;
  };
  TextToSpeech?: {
    speak(options: {
      text: string;
      lang: string;
      rate?: number;
      pitch?: number;
      volume?: number;
      category?: string;
    }): Promise<void>;
    stop(): Promise<void>;
  };
  Network?: {
    addListener(
      eventName: 'networkStatusChange',
      listenerFunc: (status: { connected: boolean }) => void,
    ): Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
  };
  App?: {
    addListener(
      eventName: 'appStateChange',
      listenerFunc: (state: { isActive: boolean }) => void,
    ): Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
    addListener(
      eventName: 'backButton',
      listenerFunc: (event: { canGoBack: boolean }) => void,
    ): Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
    exitApp?: () => Promise<void>;
  };
  StatusBar?: {
    setStyle(options: { style: 'DARK' | 'LIGHT' | 'DEFAULT' }): Promise<void>;
    setBackgroundColor(options: { color: string }): Promise<void>;
    setOverlaysWebView(options: { overlay: boolean }): Promise<void>;
  };
  SplashScreen?: {
    hide(options?: { fadeOutDuration?: number }): Promise<void>;
  };
  Haptics?: {
    impact(options?: { style?: 'HEAVY' | 'MEDIUM' | 'LIGHT' }): Promise<void>;
    notification(options?: { type?: 'SUCCESS' | 'WARNING' | 'ERROR' }): Promise<void>;
  };
  BarcodeScanner?: {
    requestPermissions(): Promise<{ camera?: string }>;
    startScan(options?: {
      formats?: string[];
      lensFacing?: 'FRONT' | 'BACK';
    }): Promise<void>;
    stopScan(): Promise<void>;
    enableTorch(): Promise<void>;
    disableTorch(): Promise<void>;
    addListener(
      eventName: 'barcodesScanned',
      listenerFunc: (event: { barcodes?: Array<{ rawValue?: string }> }) => void,
    ): Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
  };
  KioskLock?: {
    startLockTask(): Promise<{ locked?: boolean }>;
    stopLockTask(): Promise<{ locked?: boolean }>;
  };
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapacitorPluginsBridge;
}

declare global {
  interface Window {
    Capacitor?: CapacitorGlobal;
  }
}

function getCapacitor(): CapacitorGlobal | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.Capacitor;
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = getCapacitor();
  if (typeof cap?.isNativePlatform === 'function') {
    try {
      if (cap.isNativePlatform()) return true;
    } catch {
      // Ignore bridge errors.
    }
  }
  return window.location?.hostname === CAPACITOR_APP_HOST;
}

export function resolveApiOrigin(): string {
  if (!isCapacitorNative()) return '';
  const configured =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN ===
      'string'
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN?.trim()
      : undefined;
  const origin = configured && configured.length > 0 ? configured : DEFAULT_CAPACITOR_API_ORIGIN;
  return origin.replace(/\/+$/u, '');
}

export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/')) return path;
  const origin = resolveApiOrigin();
  return origin === '' ? path : `${origin}${path}`;
}

export async function nativePreferencesGet(key: string): Promise<string | null> {
  const prefs = getCapacitor()?.Plugins?.Preferences;
  if (prefs) {
    try {
      const result = await prefs.get({ key });
      return result.value ?? null;
    } catch {
      // Fallback below.
    }
  }
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export async function nativePreferencesSet(key: string, value: string): Promise<void> {
  const prefs = getCapacitor()?.Plugins?.Preferences;
  if (prefs) {
    try {
      await prefs.set({ key, value });
      return;
    } catch {
      // Fallback below.
    }
  }
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors.
  }
}

export async function nativePreferencesRemove(key: string): Promise<void> {
  const prefs = getCapacitor()?.Plugins?.Preferences;
  if (prefs) {
    try {
      await prefs.remove({ key });
      return;
    } catch {
      // Fallback below.
    }
  }
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    // Ignore.
  }
}

export async function nativeBearerTokenGet(): Promise<string | null> {
  if (!isCapacitorNative()) return null;
  return nativePreferencesGet(NATIVE_BEARER_KEY);
}

export async function nativeBearerTokenSet(token: string | null): Promise<void> {
  if (!isCapacitorNative()) return;
  if (token === null || token.trim() === '') {
    await nativePreferencesRemove(NATIVE_BEARER_KEY);
    return;
  }
  await nativePreferencesSet(NATIVE_BEARER_KEY, token.trim());
}

export async function nativeKeepAwake(): Promise<() => Promise<void>> {
  const keepAwakePlugin = getCapacitor()?.Plugins?.KeepAwake;
  if (isCapacitorNative() && keepAwakePlugin) {
    try {
      await keepAwakePlugin.keepAwake();
      return async () => {
        try {
          await keepAwakePlugin.allowSleep();
        } catch {
          // Ignore.
        }
      };
    } catch {
      // Fallback to web wake lock.
    }
  }
  if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
    try {
      const wakeLockApi = (
        navigator as Navigator & {
          wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> };
        }
      ).wakeLock;
      const sentinel = await wakeLockApi?.request('screen');
      if (sentinel) {
        return async () => {
          try {
            await sentinel.release();
          } catch {
            // Ignore.
          }
        };
      }
    } catch {
      // Ignore unsupported or denied wake lock.
    }
  }
  return () => Promise.resolve();
}

export async function nativeSpeak(text: string, lang: string): Promise<boolean> {
  const tts = getCapacitor()?.Plugins?.TextToSpeech;
  if (!isCapacitorNative() || !tts) return false;
  try {
    await tts.stop().catch(() => undefined);
    await tts.speak({
      text,
      lang,
      rate: 1.0,
      pitch: 1.0,
      volume: 1.0,
      category: 'ambient',
    });
    return true;
  } catch {
    return false;
  }
}

export function nativeSubscribeNetwork(onChange: (connected: boolean) => void): () => void {
  const cleanups: Array<() => void> = [];
  if (typeof window !== 'undefined') {
    const onOnline = () => onChange(true);
    const onOffline = () => onChange(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    cleanups.push(() => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    });
  }
  const network = getCapacitor()?.Plugins?.Network;
  if (isCapacitorNative() && network) {
    let active = true;
    let handle: CapacitorListenerHandle | undefined;
    void Promise.resolve(
      network.addListener('networkStatusChange', (status) => {
        if (active) onChange(Boolean(status.connected));
      }),
    )
      .then((h) => {
        handle = h;
        if (!active) void handle.remove();
      })
      .catch(() => undefined);
    cleanups.push(() => {
      active = false;
      void handle?.remove();
    });
  }
  return () => {
    for (const fn of cleanups) fn();
  };
}

export function nativeSubscribeAppResume(onResume: () => void): () => void {
  const cleanups: Array<() => void> = [];
  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onResume();
    };
    document.addEventListener('visibilitychange', onVisibility);
    cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
  }
  const app = getCapacitor()?.Plugins?.App;
  if (isCapacitorNative() && app) {
    let active = true;
    let handle: CapacitorListenerHandle | undefined;
    void Promise.resolve(
      app.addListener('appStateChange', (state) => {
        if (active && state.isActive) onResume();
      }),
    )
      .then((h) => {
        handle = h;
        if (!active) void handle.remove();
      })
      .catch(() => undefined);
    cleanups.push(() => {
      active = false;
      void handle?.remove();
    });
  }
  return () => {
    for (const fn of cleanups) fn();
  };
}

export function nativeBarcodeScannerAvailable(): boolean {
  return isCapacitorNative() && Boolean(getCapacitor()?.Plugins?.BarcodeScanner);
}

export async function nativeStartQrScanner(options: {
  readonly lensFacing: 'front' | 'back';
  readonly onScan: (rawValue: string) => void;
  readonly onError?: (message: string) => void;
}): Promise<() => Promise<void>> {
  const scanner = getCapacitor()?.Plugins?.BarcodeScanner;
  if (!isCapacitorNative() || !scanner) {
    throw new Error('Native ML Kit scanner is unavailable.');
  }
  const perm = await scanner.requestPermissions();
  if (perm.camera && perm.camera !== 'granted' && perm.camera !== 'limited') {
    throw new Error('ক্যামেরা ব্যবহারের অনুমতি দেওয়া হয়নি।');
  }
  let active = true;
  const handle = await Promise.resolve(
    scanner.addListener('barcodesScanned', (event) => {
      if (!active) return;
      for (const barcode of event.barcodes ?? []) {
        if (barcode.rawValue && barcode.rawValue.trim().length > 0) {
          options.onScan(barcode.rawValue.trim());
        }
      }
    }),
  );
  if (typeof document !== 'undefined') {
    document.body.classList.add('gate-native-scanner-active');
  }
  try {
    await scanner.startScan({
      formats: ['QR_CODE'],
      lensFacing: options.lensFacing === 'front' ? 'FRONT' : 'BACK',
    });
  } catch (err) {
    active = false;
    await Promise.resolve(handle.remove()).catch(() => undefined);
    if (typeof document !== 'undefined') {
      document.body.classList.remove('gate-native-scanner-active');
    }
    const msg = err instanceof Error ? err.message : 'নেটিভ ক্যামেরা চালু করা যায়নি।';
    options.onError?.(msg);
    throw new Error(msg, { cause: err });
  }
  return async () => {
    active = false;
    await Promise.resolve(handle.remove()).catch(() => undefined);
    await scanner.stopScan().catch(() => undefined);
    if (typeof document !== 'undefined') {
      document.body.classList.remove('gate-native-scanner-active');
    }
  };
}

export async function nativeSetTorch(enabled: boolean): Promise<boolean> {
  const scanner = getCapacitor()?.Plugins?.BarcodeScanner;
  if (!isCapacitorNative() || !scanner) return false;
  try {
    if (enabled) await scanner.enableTorch();
    else await scanner.disableTorch();
    return true;
  } catch {
    return false;
  }
}

export async function nativeKioskStartLockTask(): Promise<boolean> {
  const plugin = getCapacitor()?.Plugins?.KioskLock;
  if (!isCapacitorNative() || !plugin) return false;
  try {
    const res = await plugin.startLockTask();
    return res.locked !== false;
  } catch {
    return false;
  }
}

export async function nativeKioskStopLockTask(): Promise<boolean> {
  const plugin = getCapacitor()?.Plugins?.KioskLock;
  if (!isCapacitorNative() || !plugin) return false;
  try {
    await plugin.stopLockTask();
    return true;
  } catch {
    return false;
  }
}

export async function nativeHaptic(
  kind: 'success' | 'warning' | 'error' | 'light',
): Promise<void> {
  const haptics = getCapacitor()?.Plugins?.Haptics;
  if (isCapacitorNative() && haptics) {
    try {
      if (kind === 'light') {
        await haptics.impact({ style: 'LIGHT' });
      } else {
        await haptics.notification({
          type: kind === 'success' ? 'SUCCESS' : kind === 'warning' ? 'WARNING' : 'ERROR',
        });
      }
      return;
    } catch {
      // Fallback below.
    }
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'error' ? [40, 40, 40] : kind === 'warning' ? [35] : [18]);
    }
  } catch {
    // Ignore unsupported vibration.
  }
}

let nativeFetchShimInstalled = false;

export function installNativeApiFetchShim(): void {
  if (nativeFetchShimInstalled || typeof window === 'undefined' || !isCapacitorNative()) return;
  nativeFetchShimInstalled = true;
  const baseFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let parsed: URL | null;
    try {
      parsed = new URL(rawUrl, window.location.origin);
    } catch {
      parsed = null;
    }
    const isRelativeApiPath =
      parsed !== null &&
      parsed.origin === window.location.origin &&
      (parsed.pathname.startsWith('/auth/v1/') || parsed.pathname.startsWith('/api/'));
    const apiOrigin = resolveApiOrigin();
    const isTargetApi =
      isRelativeApiPath ||
      (parsed !== null &&
        apiOrigin.length > 0 &&
        parsed.origin === apiOrigin &&
        (parsed.pathname.startsWith('/auth/v1/') || parsed.pathname.startsWith('/api/')));

    if (!isTargetApi || parsed === null) {
      return baseFetch(input, init);
    }

    const targetUrl = isRelativeApiPath
      ? `${apiOrigin}${parsed.pathname}${parsed.search}`
      : parsed.href;
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (!headers.has('authorization') && !headers.has('x-gate-token')) {
      const token = await nativeBearerTokenGet();
      if (token) headers.set('authorization', `Bearer ${token}`);
    }
    const nextInit: RequestInit = {
      ...(input instanceof Request ? { method: input.method, body: input.body } : {}),
      ...(init ?? {}),
      credentials: 'include',
      headers,
    };
    const response = await baseFetch(targetUrl, nextInit);
    const issuedSession = response.headers.get('x-school-native-session')?.trim();
    if (issuedSession && issuedSession.length >= 20) {
      void nativeBearerTokenSet(issuedSession);
    }
    if (
      parsed.pathname === '/auth/v1/logout' ||
      (parsed.pathname === '/auth/v1/workspace' && response.status === 401)
    ) {
      void nativeBearerTokenSet(null);
    }
    return response;
  };
}

let nativeShellInitialized = false;

export async function initCapacitorNativeShell(): Promise<void> {
  if (nativeShellInitialized || typeof window === 'undefined' || !isCapacitorNative()) return;
  nativeShellInitialized = true;

  if (typeof document !== 'undefined') {
    document.body.classList.add('is-capacitor-native');
  }

  const plugins = getCapacitor()?.Plugins;
  if (plugins?.StatusBar) {
    try {
      await plugins.StatusBar.setOverlaysWebView({ overlay: false });
      await plugins.StatusBar.setBackgroundColor({ color: '#047857' });
      await plugins.StatusBar.setStyle({ style: 'DARK' });
    } catch {
      // Ignore unsupported status bar operations.
    }
  }

  if (plugins?.App) {
    try {
      void Promise.resolve(
        plugins.App.addListener('backButton', ({ canGoBack }) => {
          if (canGoBack && window.history.length > 1) {
            window.history.back();
          } else {
            void plugins.App?.exitApp?.();
          }
        }),
      );
    } catch {
      // Ignore back button listener failures.
    }
  }

  if (plugins?.SplashScreen) {
    window.setTimeout(() => {
      void plugins.SplashScreen?.hide({ fadeOutDuration: 240 }).catch(() => undefined);
    }, 180);
  }
}
