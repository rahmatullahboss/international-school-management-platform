import { nativeSpeak } from './native-runtime';

export type GateVoiceMode = 'bn' | 'en' | 'beep';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType,
  gainLevel: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffsetSec);
  gain.gain.setValueAtTime(gainLevel, ctx.currentTime + startOffsetSec);
  gain.gain.exponentialRampToValueAtTime(
    0.001,
    ctx.currentTime + startOffsetSec + durationSec,
  );
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffsetSec);
  osc.stop(ctx.currentTime + startOffsetSec + durationSec);
}

export function playGateChime(kind: 'success' | 'birthday' | 'duplicate' | 'error'): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (kind === 'success') {
      playTone(ctx, 880, 0, 0.11, 'sine', 0.16);
      playTone(ctx, 1174.66, 0.1, 0.18, 'sine', 0.18);
    } else if (kind === 'birthday') {
      playTone(ctx, 783.99, 0, 0.1, 'triangle', 0.18);
      playTone(ctx, 987.77, 0.1, 0.1, 'triangle', 0.18);
      playTone(ctx, 1174.66, 0.2, 0.12, 'triangle', 0.2);
      playTone(ctx, 1567.98, 0.32, 0.24, 'triangle', 0.2);
    } else if (kind === 'duplicate') {
      playTone(ctx, 660, 0, 0.12, 'sine', 0.12);
    } else {
      playTone(ctx, 260, 0, 0.16, 'sawtooth', 0.14);
      playTone(ctx, 196, 0.16, 0.22, 'sawtooth', 0.14);
    }
  } catch {
    // Ignore audio context errors on locked browsers.
  }
}

async function speakWithFallback(text: string, lang: string): Promise<void> {
  const spokenNatively = await nativeSpeak(text, lang);
  if (spokenNatively) return;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.rate = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore web speech errors.
    }
  }
}

export async function announceGateArrival(input: {
  readonly name: string;
  readonly isBirthday: boolean;
  readonly mode: GateVoiceMode;
}): Promise<void> {
  playGateChime(input.isBirthday ? 'birthday' : 'success');
  if (input.mode === 'beep') return;
  const text =
    input.mode === 'bn'
      ? input.isBirthday
        ? `শুভ জন্মদিন ${input.name}, উপস্থিতি গ্রহণ করা হয়েছে`
        : `${input.name}, উপস্থিতি গ্রহণ করা হয়েছে`
      : input.isBirthday
        ? `Happy Birthday ${input.name}, attendance recorded`
        : `${input.name}, present`;
  const lang = input.mode === 'bn' ? 'bn-BD' : 'en-US';
  await speakWithFallback(text, lang);
}

export async function announceGateInvalid(mode: GateVoiceMode): Promise<void> {
  playGateChime('error');
  if (mode === 'beep') return;
  const text = mode === 'bn' ? 'কার্ডটি যাচাই করা যায়নি' : 'Invalid card';
  await speakWithFallback(text, mode === 'bn' ? 'bn-BD' : 'en-US');
}
