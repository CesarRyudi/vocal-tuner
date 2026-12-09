import { midiToFrequency } from './noteMath';

export interface ScheduledToneNote {
  index: number;
  midi: number;
  startSec: number;
  durationSec: number;
}

export interface SequencePlaybackOptions {
  a4Hz?: number;
  onNoteStart?: (index: number) => void;
  onComplete?: () => void;
}

/**
 * Pure Web Audio synthesizer for reference note auditioning, passage playback,
 * and low-latency metronome clicks. Zero external audio assets required.
 */
export class MusicSynthEngine {
  private ctx: AudioContext | null = null;
  private activeTimers: number[] = [];
  private activeNodes: Set<AudioNode> = new Set();

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  /**
   * Plays a warm electric-piano-like reference pitch for a MIDI note.
   */
  playNote(
    midi: number,
    durationSec = 0.65,
    a4Hz = 440,
    startOffsetSec = 0,
    volume = 0.22,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + Math.max(0, startOffsetSec);
    const dur = Math.max(0.08, durationSec);
    const freq = midiToFrequency(midi, a4Hz);

    // Warm blend: triangle fundamental + quiet sine octave harmonic through gentle lowpass
    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.14, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(4800, freq * 5), now);

    const env = ctx.createGain();
    const attack = 0.015;
    const release = Math.min(0.16, dur * 0.45);
    const sustainEnd = Math.max(now + attack + 0.02, now + dur - release);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(volume, now + attack);
    env.gain.exponentialRampToValueAtTime(volume * 0.68, sustainEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(env);
    env.connect(ctx.destination);

    this.activeNodes.add(osc1);
    this.activeNodes.add(osc2);
    this.activeNodes.add(env);

    const cleanup = () => {
      this.activeNodes.delete(osc1);
      this.activeNodes.delete(osc2);
      this.activeNodes.delete(env);
      try {
        osc1.disconnect();
        osc2.disconnect();
        osc2Gain.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
    };

    osc1.onended = cleanup;
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.02);
    osc2.stop(now + dur + 0.02);
  }

  /**
   * Plays a short, crisp metronome click (higher pitch on downbeat).
   */
  playMetronomeClick(accent = false, volume = 0.24): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1240 : 860, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 880 : 620, now + 0.028);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(accent ? volume : volume * 0.72, now + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);

    osc.connect(env);
    env.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.042);
  }

  /**
   * Plays a subtle positive chime when completing a note or passage.
   */
  playSuccessChime(isComplete = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (isComplete) {
      this.playNote(72, 0.2, 440, 0, 0.14);
      this.playNote(76, 0.2, 440, 0.09, 0.14);
      this.playNote(79, 0.36, 440, 0.18, 0.16);
    } else {
      this.playNote(84, 0.11, 440, 0, 0.08);
    }
  }

  /**
   * Plays a sequence of notes with synced UI callbacks and returns a stop function.
   */
  playSequence(
    notes: ScheduledToneNote[],
    options: SequencePlaybackOptions = {},
  ): () => void {
    this.stopAll();
    if (notes.length === 0) {
      options.onComplete?.();
      return () => undefined;
    }

    const a4Hz = options.a4Hz ?? 440;
    const firstStart = notes[0].startSec;
    let maxEndSec = 0;

    for (const note of notes) {
      const relStart = Math.max(0, note.startSec - firstStart);
      const dur = Math.max(0.12, note.durationSec * 0.94);
      maxEndSec = Math.max(maxEndSec, relStart + note.durationSec);

      this.playNote(note.midi, dur, a4Hz, relStart + 0.04, 0.2);

      if (options.onNoteStart) {
        const timerId = window.setTimeout(
          () => options.onNoteStart?.(note.index),
          Math.round((relStart + 0.04) * 1000),
        );
        this.activeTimers.push(timerId);
      }
    }

    const endTimerId = window.setTimeout(() => {
      this.activeTimers = [];
      options.onComplete?.();
    }, Math.round((maxEndSec + 0.12) * 1000));
    this.activeTimers.push(endTimerId);

    return () => this.stopAll();
  }

  stopAll(): void {
    for (const id of this.activeTimers) {
      window.clearTimeout(id);
    }
    this.activeTimers = [];

    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore nodes already stopped
      }
    }
    this.activeNodes.clear();
  }

  dispose(): void {
    this.stopAll();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
  }
}

export const sharedSynth = new MusicSynthEngine();
