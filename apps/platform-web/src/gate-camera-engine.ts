import {
  nativeBarcodeScannerAvailable,
  nativeSetTorch,
  nativeStartQrScanner,
} from './native-runtime';

export type CameraFacing = 'environment' | 'user';

export interface GateCameraSession {
  readonly mode: 'native-mlkit' | 'web-barcode-detector' | 'manual-only';
  readonly torchSupported: boolean;
  setTorch(enabled: boolean): Promise<void>;
  stop(): Promise<void>;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<readonly { rawValue?: string }[]>;
}

function createWebBarcodeDetector(): BarcodeDetectorLike | null {
  if (typeof window === 'undefined') return null;
  const Ctor = (
    window as unknown as {
      BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
    }
  ).BarcodeDetector;
  if (!Ctor) return null;
  try {
    return new Ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

export async function startGateCamera(input: {
  readonly videoElement: HTMLVideoElement | null;
  readonly facing: CameraFacing;
  readonly onDetect: (rawPayload: string) => void;
  readonly onError: (message: string) => void;
}): Promise<GateCameraSession> {
  if (nativeBarcodeScannerAvailable()) {
    try {
      const stopNative = await nativeStartQrScanner({
        lensFacing: input.facing === 'user' ? 'front' : 'back',
        onScan: input.onDetect,
        onError: input.onError,
      });
      return {
        mode: 'native-mlkit',
        torchSupported: true,
        async setTorch(enabled: boolean) {
          await nativeSetTorch(enabled);
        },
        async stop() {
          await stopNative();
        },
      };
    } catch {
      // Fallback to web camera if native scan fails.
    }
  }

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices?.getUserMedia ||
    !input.videoElement
  ) {
    return {
      mode: 'manual-only',
      torchSupported: false,
      async setTorch() {},
      async stop() {},
    };
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: input.facing },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
  } catch {
    input.onError('ক্যামেরা চালু করা যায়নি। ব্রাউজার বা অ্যাপ থেকে ক্যামেরার অনুমতি দিন।');
    return {
      mode: 'manual-only',
      torchSupported: false,
      async setTorch() {},
      async stop() {},
    };
  }

  const video = input.videoElement;
  video.srcObject = stream;
  video.playsInline = true;
  video.muted = true;
  try {
    await video.play();
  } catch {
    // Autoplay may be deferred until user gesture.
  }

  const track = stream.getVideoTracks()[0];
  const caps =
    track && typeof track.getCapabilities === 'function'
      ? (track.getCapabilities() as { torch?: boolean })
      : undefined;
  const torchSupported = Boolean(caps?.torch);

  const detector = createWebBarcodeDetector();
  let stopped = false;
  let rafId = 0;
  let lastFrameMs = 0;

  if (detector) {
    const loop = (now: number) => {
      if (stopped) return;
      if (now - lastFrameMs >= 140 && video.readyState >= 2) {
        lastFrameMs = now;
        void detector
          .detect(video)
          .then((codes) => {
            if (stopped) return;
            for (const code of codes) {
              const raw = code.rawValue?.trim();
              if (raw) {
                input.onDetect(raw);
                break;
              }
            }
          })
          .catch(() => undefined);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
  }

  return {
    mode: detector ? 'web-barcode-detector' : 'manual-only',
    torchSupported,
    async setTorch(enabled: boolean) {
      if (!track || !torchSupported) return;
      try {
        await track.applyConstraints({
          advanced: [{ torch: enabled } as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore unsupported torch errors.
      }
    },
    stop() {
      stopped = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
      return Promise.resolve();
    },
  };
}
