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
