import { useCallback, useEffect, useRef, useState } from 'react';
import {
  INPUT_PROFILES,
  type InputProfile,
} from './inputProfiles';
import { midiFloatToPitchInfo, type PitchInfo } from './noteMath';
import { OnsetTracker } from './onsetTracker';
import { YinPitchDetector } from './pitchDetector';
import {
  VocalPitchSmoother,
  type SignalState,
  type SmoothingPreset,
} from './pitchSmoother';

export type TunerStatus = 'idle' | 'requesting' | 'listening' | 'error';

export type TunerErrorCode =
  | 'insecure-context'
  | 'unsupported'
  | 'permission-denied'
  | 'no-microphone'
  | 'generic';

export interface TunerError {
  code: TunerErrorCode;
  message: string;
}

export interface AudioFrame {
  timestampMs: number;
  rms: number;
  clarity: number;
  rawFrequency: number | null;
  midiFloat: number | null;
  signalState: SignalState;
  pitchInfo: PitchInfo | null;
  onsetDetected: boolean;
}

export interface UseVocalTunerOptions {
  a4Hz: number;
  smoothing: SmoothingPreset;
  inputProfile?: InputProfile;
  onFrame?: (frame: AudioFrame) => void;
}

export interface UseVocalTunerReturn {
  status: TunerStatus;
  error: TunerError | null;
  signalState: SignalState;
  pitchInfo: PitchInfo | null;
  inputLevel: number;
  start: () => Promise<void>;
  stop: () => void;
  toggle: () => void;
}

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

const FFT_SIZE = 4096;
const ANALYSIS_INTERVAL_MS = 25; // ~40 Hz analysis rate: responsive & battery-friendly

function mapMicError(err: unknown): TunerError {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return {
        code: 'permission-denied',
        message:
          'Permissão do microfone negada. Libere o microfone nas configurações do navegador e tente novamente.',
      };
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return {
        code: 'no-microphone',
        message:
          'Nenhum microfone encontrado neste dispositivo. Verifique se há um microfone conectado.',
      };
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return {
        code: 'generic',
        message:
          'O microfone parece estar em uso por outro aplicativo. Feche outros apps de áudio e tente novamente.',
      };
    }
  }
  return {
    code: 'generic',
    message:
      'Não foi possível acessar o microfone. Tente recarregar a página ou verificar as permissões.',
  };
}

function normalizeRmsToLevel(rms: number): number {
  if (rms <= 0.0005) return 0;
  // Convert RMS to dBFS in [-54 dB, -6 dB] mapped to [0, 1]
  const db = 20 * Math.log10(rms);
  return Math.max(0, Math.min(1, (db + 54) / 48));
}

export function useVocalTuner({
  a4Hz,
  smoothing,
  inputProfile = 'voice',
  onFrame,
}: UseVocalTunerOptions): UseVocalTunerReturn {
  const [status, setStatus] = useState<TunerStatus>('idle');
  const [error, setError] = useState<TunerError | null>(null);
  const [signalState, setSignalState] = useState<SignalState>('idle');
  const [pitchInfo, setPitchInfo] = useState<PitchInfo | null>(null);
  const [inputLevel, setInputLevel] = useState(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const highPassRef = useRef<BiquadFilterNode | null>(null);
  const lowPassRef = useRef<BiquadFilterNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const bufferRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastAnalysisRef = useRef<number>(0);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const isListeningRef = useRef<boolean>(false);

  const initialConfig = INPUT_PROFILES[inputProfile];
  const detectorRef = useRef<YinPitchDetector>(
    new YinPitchDetector(initialConfig.detector),
  );
  const smootherRef = useRef<VocalPitchSmoother>(
    new VocalPitchSmoother({ a4Hz, preset: smoothing }),
  );
  const onsetRef = useRef<OnsetTracker>(
    new OnsetTracker({ minRms: initialConfig.detector.minRms }),
  );
  const a4Ref = useRef(a4Hz);
  const profileRef = useRef<InputProfile>(inputProfile);
  const onFrameRef = useRef(onFrame);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => {
    a4Ref.current = a4Hz;
    smootherRef.current.setA4Hz(a4Hz);
  }, [a4Hz]);

  useEffect(() => {
    smootherRef.current.setPreset(smoothing);
  }, [smoothing]);

  useEffect(() => {
    profileRef.current = inputProfile;
    const cfg = INPUT_PROFILES[inputProfile];
    detectorRef.current.setOptions(cfg.detector);
    onsetRef.current = new OnsetTracker({ minRms: cfg.detector.minRms });

    if (highPassRef.current && audioCtxRef.current) {
      highPassRef.current.frequency.setValueAtTime(
        cfg.highPassHz,
        audioCtxRef.current.currentTime,
      );
    }
    if (lowPassRef.current && audioCtxRef.current) {
      lowPassRef.current.frequency.setValueAtTime(
        cfg.lowPassHz,
        audioCtxRef.current.currentTime,
      );
    }
  }, [inputProfile]);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock && !wakeLockRef.current) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake Lock is a progressive enhancement; ignore unsupported/blocked cases
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    const sentinel = wakeLockRef.current;
    wakeLockRef.current = null;
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // Ignore release errors
      }
    }
  }, []);

  const cleanupAudio = useCallback(() => {
    isListeningRef.current = false;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    analyserRef.current = null;
    highPassRef.current = null;
    lowPassRef.current = null;

    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => undefined);
    }

    smootherRef.current.reset();
    onsetRef.current.reset();
    void releaseWakeLock();
  }, [releaseWakeLock]);

  const stop = useCallback(() => {
    cleanupAudio();
    setStatus('idle');
    setSignalState('idle');
    setPitchInfo(null);
    setInputLevel(0);
  }, [cleanupAudio]);

  const start = useCallback(async () => {
    if (isListeningRef.current) return;

    setError(null);

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setStatus('error');
      setError({
        code: 'insecure-context',
        message:
          'O microfone só funciona em conexões seguras (HTTPS) ou localhost. Acesse o site usando https://.',
      });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setError({
        code: 'unsupported',
        message:
          'Este navegador não suporta captura de microfone pela Web Audio API.',
      });
      return;
    }

    setStatus('requesting');

    try {
      // Create & resume AudioContext inside user gesture (critical for iOS Safari)
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      const cfg = INPUT_PROFILES[profileRef.current];
      const source = audioCtx.createMediaStreamSource(stream);

      const highPass = audioCtx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = cfg.highPassHz;
      highPass.Q.value = 0.707;

      const lowPass = audioCtx.createBiquadFilter();
      lowPass.type = 'lowpass';
      lowPass.frequency.value = cfg.lowPassHz;
      lowPass.Q.value = 0.707;

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;

      source.connect(highPass);
      highPass.connect(lowPass);
      lowPass.connect(analyser);

      audioCtxRef.current = audioCtx;
      streamRef.current = stream;
      analyserRef.current = analyser;
      highPassRef.current = highPass;
      lowPassRef.current = lowPass;
      bufferRef.current = new Float32Array(new ArrayBuffer(FFT_SIZE * 4));
      lastAnalysisRef.current = 0;
      isListeningRef.current = true;
      smootherRef.current.reset();
      onsetRef.current.reset();

      setStatus('listening');
      void acquireWakeLock();

      const tick = (now: number) => {
        if (!isListeningRef.current || !analyserRef.current || !audioCtxRef.current) {
          return;
        }

        if (now - lastAnalysisRef.current >= ANALYSIS_INTERVAL_MS) {
          lastAnalysisRef.current = now;

          const buf = bufferRef.current!;
          analyserRef.current.getFloatTimeDomainData(buf);

          const result = detectorRef.current.detect(
            buf,
            audioCtxRef.current.sampleRate,
          );

          const level = normalizeRmsToLevel(result.rms);
          setInputLevel((prev) => prev * 0.55 + level * 0.45);

          const onsetDetected = onsetRef.current.update(result.rms, now);
          const smoothed = smootherRef.current.update(result.frequency, now);
          setSignalState(smoothed.state);

          const nextPitchInfo =
            smoothed.midiFloat !== null
              ? midiFloatToPitchInfo(smoothed.midiFloat, a4Ref.current)
              : null;

          setPitchInfo(nextPitchInfo);

          onFrameRef.current?.({
            timestampMs: now,
            rms: result.rms,
            clarity: result.clarity,
            rawFrequency: result.frequency,
            midiFloat: smoothed.midiFloat,
            signalState: smoothed.state,
            pitchInfo: nextPitchInfo,
            onsetDetected,
          });
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      cleanupAudio();
      setStatus('error');
      setError(mapMicError(err));
    }
  }, [acquireWakeLock, cleanupAudio]);

  const toggle = useCallback(() => {
    if (status === 'listening' || status === 'requesting') {
      stop();
    } else {
      void start();
    }
  }, [start, status, stop]);

  // Re-acquire Wake Lock and resume AudioContext when returning to the tab
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isListeningRef.current) {
        void acquireWakeLock();
        if (audioCtxRef.current?.state === 'suspended') {
          void audioCtxRef.current.resume().catch(() => undefined);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [acquireWakeLock]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanupAudio();
    };
  }, [cleanupAudio]);

  return {
    status,
    error,
    signalState,
    pitchInfo,
    inputLevel,
    start,
    stop,
    toggle,
  };
}
