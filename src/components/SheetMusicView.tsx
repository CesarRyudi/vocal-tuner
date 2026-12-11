import { useEffect, useMemo, useRef } from 'react';
import type { NotationMode, TuningDirection } from '../audio/noteMath';
import { formatNoteSpelling } from '../music/musicTheory';
import {
  beatToSheetX,
  buildSheetLayout,
  midiFloatToStaffY,
  STAFF_BOTTOM_Y,
  STAFF_LINE_SPACING,
  STAFF_MIDDLE_Y,
  STAFF_TOP_Y,
} from '../music/sheetLayout';
import type { ScoreNote, Song, SongTrack } from '../music/types';

export type NoteVisualStatus = 'hit' | 'partial' | 'miss' | 'active-error';

export interface MeasureRange {
  startMeasure: number;
  endMeasure: number;
  /** Optional extra notes beyond endMeasure (e.g. a phrase resolving on the downbeat of the next measure). */
  extraEndNotes?: number;
}

interface SheetMusicViewProps {
  song: Song;
  track: SongTrack;
  notation: NotationMode;
  activeNoteIndex: number;
  noteStatuses?: Record<number, NoteVisualStatus>;
  noteBadges?: Record<number, string>;
  sectionRange?: MeasureRange | null;
  /** Optional inclusive global note index window for 2-note / 3-note / N-note drill highlighting. */
  noteIndexRange?: { startIndex: number; endIndex: number } | null;
  liveMidiFloat?: number | null;
  liveDirection?: TuningDirection | 'idle';
  /** Detected note name currently being sung/played (e.g. "F#4" or "Fá#4"). */
  liveNoteLabel?: string | null;
  /** Signed percentage deviation from target note (-100..+100 or beyond). */
  liveDeviationPercent?: number | null;
  /** Current error margin percentage (15..100) for rendering the target sweet-spot band. */
  errorMarginPercent?: number;
  /** 0..1 confirmation hold progress around the active target note. */
  holdProgress?: number;
  /** Continuous beat playhead for Rhythm validation mode. */
  playheadBeat?: number | null;
  /** Octave transposition applied to user voice/instrument (-2..+2). */
  octaveShift?: number;
  showNoteLabels?: boolean;
  /** Highlights notes for interactive score editing instead of live practice. */
  editMode?: boolean;
  /** True right after the last note of the passage is confirmed — clears active target spotlight and celebrates completion. */
  passageCompleted?: boolean;
  /** Optional pill label shown at the top of the sheet when passageCompleted is true. */
  completedLabel?: string;
  onNoteClick?: (note: ScoreNote) => void;
  onMeasureClick?: (measureNumber: number) => void;
}

const STAFF_LINE_Y = [0, 1, 2, 3, 4].map(
  (i) => STAFF_TOP_Y + i * STAFF_LINE_SPACING,
);

function getNoteColor(
  isTarget: boolean,
  status: NoteVisualStatus | undefined,
  editMode = false,
): string {
  if (isTarget) {
    if (editMode) return '#fbbf24';
    if (status === 'active-error') return '#fb7185';
    return '#34d399';
  }
  if (editMode) return '#e2e8f0';
  if (status === 'hit') return '#34d399';
  if (status === 'partial') return '#fbbf24';
  if (status === 'miss') return '#fb7185';
  return '#e2e8f0';
}

function getNoteOpacity(
  index: number,
  activeNoteIndex: number,
  inSection: boolean,
  status: NoteVisualStatus | undefined,
  editMode = false,
  passageCompleted = false,
): number {
  if (editMode) return index === activeNoteIndex ? 1 : 0.72;
  if (!inSection) return 0.13;
  if (passageCompleted) return 0.96;
  if (index === activeNoteIndex) return 1;
  if (index === activeNoteIndex + 1) return 0.56;
  if (status === 'hit' || status === 'partial' || status === 'miss') {
    return 0.48;
  }
  return 0.27;
}

export function SheetMusicView({
  song,
  track,
  notation,
  activeNoteIndex,
  noteStatuses = {},
  noteBadges = {},
  sectionRange = null,
  noteIndexRange = null,
  liveMidiFloat = null,
  liveDirection = 'idle',
  liveNoteLabel = null,
  liveDeviationPercent = null,
  errorMarginPercent = 70,
  holdProgress = 0,
  playheadBeat = null,
  octaveShift = 0,
  showNoteLabels = true,
  editMode = false,
  passageCompleted = false,
  completedLabel = '✓ Trecho concluído!',
  onNoteClick,
  onMeasureClick,
}: SheetMusicViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const layout = useMemo(() => buildSheetLayout(song, track), [song, track]);

  const effectiveActiveIndex =
    passageCompleted && !editMode ? -1 : activeNoteIndex;
  const activeLayoutNote = layout.notes[effectiveActiveIndex] ?? null;
  const playheadX =
    playheadBeat !== null ? beatToSheetX(layout, playheadBeat) : null;

  // Auto-center active note (or moving playhead) smoothly in viewport
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    const focusX = playheadX ?? activeLayoutNote?.x;
    if (focusX === undefined) return;

    const viewWidth = scroller.clientWidth;
    if (viewWidth <= 0) return;

    const targetScrollLeft = Math.max(
      0,
      Math.min(
        layout.totalWidth - viewWidth,
        focusX - viewWidth * (playheadX !== null ? 0.34 : 0.42),
      ),
    );

    if (playheadX !== null) {
      // Smooth continuous scroll in rhythm mode without fighting CSS smooth animation
      scroller.scrollLeft = targetScrollLeft;
    } else if (Math.abs(scroller.scrollLeft - targetScrollLeft) > 26) {
      scroller.scrollTo({ left: targetScrollLeft, behavior: 'smooth' });
    }
  }, [activeLayoutNote?.x, playheadX, layout.totalWidth]);

  // Anchor live pitch cursor directly to activeLayoutNote.y by exact semitone offset
  // so accidentals (e.g. Bb, F#) are ALWAYS dead-center on the notehead at 0 deviation,
  // strictly above when sharp (+), and strictly below when flat (−).
  const PX_PER_SEMITONE = 8;
  const rawLiveCursorY =
    liveMidiFloat !== null
      ? activeLayoutNote
        ? activeLayoutNote.y -
          (liveMidiFloat - octaveShift * 12 - activeLayoutNote.note.midi) *
            PX_PER_SEMITONE
        : midiFloatToStaffY(liveMidiFloat - octaveShift * 12, layout.clef)
      : null;

  const liveCursorY =
    rawLiveCursorY !== null
      ? Math.max(30, Math.min(layout.height - 20, rawLiveCursorY))
      : null;

  const liveCursorColor =
    liveDirection === 'in-tune'
      ? '#34d399'
      : liveDirection === 'flat'
        ? '#38bdf8'
        : liveDirection === 'sharp'
          ? '#fb923c'
          : '#94a3b8';

  // Match visual green corridor to the exact tolerance half-width in semitones (0.5 * margin%)
  const sweetBandHalfH = Math.max(
    2.5,
    (errorMarginPercent / 100) * 0.5 * PX_PER_SEMITONE,
  );

  const sectionNoteIndexSet = useMemo(() => {
    if (noteIndexRange) {
      const set = new Set<number>();
      for (const item of layout.notes) {
        if (
          item.note.index >= noteIndexRange.startIndex &&
          item.note.index <= noteIndexRange.endIndex
        ) {
          set.add(item.note.index);
        }
      }
      return set;
    }
    if (!sectionRange) return null;
    const start = Math.min(sectionRange.startMeasure, sectionRange.endMeasure);
    const end = Math.max(sectionRange.startMeasure, sectionRange.endMeasure);
    const extra = Math.max(0, Math.round(sectionRange.extraEndNotes ?? 0));

    let firstIdx = -1;
    let lastIdx = -1;
    for (let i = 0; i < layout.notes.length; i++) {
      const m = layout.notes[i].note.measure;
      if (m >= start && m <= end) {
        if (firstIdx === -1) firstIdx = i;
        lastIdx = i;
      }
    }
    if (firstIdx === -1) return new Set<number>();
    const sliceEnd = Math.min(layout.notes.length, lastIdx + 1 + extra);
    const set = new Set<number>();
    for (let i = firstIdx; i < sliceEnd; i++) {
      set.add(layout.notes[i].note.index);
    }
    return set;
  }, [layout.notes, sectionRange, noteIndexRange]);

  const sectionHighlight = useMemo(() => {
    if (noteIndexRange) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const item of layout.notes) {
        if (
          item.note.index >= noteIndexRange.startIndex &&
          item.note.index <= noteIndexRange.endIndex
        ) {
          minX = Math.min(minX, item.x - 22);
          maxX = Math.max(maxX, item.x + 22);
        }
      }
      if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
      return { x: Math.max(14, minX), width: Math.max(44, maxX - Math.max(14, minX)) };
    }
    if (!sectionRange) return null;
    const first = layout.measures.find(
      (m) => m.measureNumber === sectionRange.startMeasure,
    );
    const last = layout.measures.find(
      (m) => m.measureNumber === sectionRange.endMeasure,
    );
    if (!first || !last) return null;
    let endX = last.endX;
    if (sectionNoteIndexSet && sectionNoteIndexSet.size > 0) {
      let maxNoteX = endX;
      for (const item of layout.notes) {
        if (sectionNoteIndexSet.has(item.note.index)) {
          maxNoteX = Math.max(maxNoteX, item.x + 20);
        }
      }
      endX = Math.max(endX, maxNoteX);
    }
    return { x: first.startX, width: endX - first.startX };
  }, [layout.measures, layout.notes, sectionRange, noteIndexRange, sectionNoteIndexSet]);

  const clampedHold = Math.max(0, Math.min(1, holdProgress));
  const ringRadius = 17;
  const ringCircumference = 2 * Math.PI * ringRadius;

  return (
    <div
      className={`sheet-card ${editMode ? 'edit-mode' : ''} ${passageCompleted && !editMode ? 'completed' : ''}`}
    >
      {passageCompleted && !editMode && (
        <div className="sheet-complete-pill" role="status" aria-live="polite">
          {completedLabel}
        </div>
      )}
      <div className="sheet-scroll" ref={scrollRef}>
        <svg
          className="sheet-svg"
          width={layout.totalWidth}
          height={layout.height}
          viewBox={`0 0 ${layout.totalWidth} ${layout.height}`}
          role="img"
          aria-label={`Partitura de ${song.title}`}
        >
          <defs>
            <radialGradient id="targetNoteHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(52, 211, 153, 0.38)" />
              <stop offset="100%" stopColor="rgba(52, 211, 153, 0)" />
            </radialGradient>
            <radialGradient id="errorNoteHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(251, 113, 133, 0.42)" />
              <stop offset="100%" stopColor="rgba(251, 113, 133, 0)" />
            </radialGradient>
            <radialGradient id="editNoteHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(251, 191, 36, 0.42)" />
              <stop offset="100%" stopColor="rgba(251, 191, 36, 0)" />
            </radialGradient>
          </defs>

          {/* Active passage region backdrop */}
          {sectionHighlight && !editMode && (
            <g className="sheet-section-highlight">
              <rect
                x={sectionHighlight.x}
                y={28}
                width={sectionHighlight.width}
                height={layout.height - 46}
                rx={10}
                fill={
                  passageCompleted
                    ? 'rgba(52, 211, 153, 0.11)'
                    : 'rgba(56, 189, 248, 0.06)'
                }
                stroke={
                  passageCompleted
                    ? 'rgba(52, 211, 153, 0.72)'
                    : 'rgba(56, 189, 248, 0.28)'
                }
                strokeWidth={passageCompleted ? 1.8 : 1}
                strokeDasharray={passageCompleted ? undefined : '4 4'}
              />
            </g>
          )}

          {/* Subtle vertical spotlight column + target sweet-spot band behind target note */}
          {activeLayoutNote && (
            <g className="sheet-target-spotlight">
              <rect
                x={activeLayoutNote.x - 24}
                y={30}
                width={48}
                height={layout.height - 52}
                rx={12}
                fill={
                  editMode
                    ? 'rgba(251, 191, 36, 0.11)'
                    : noteStatuses[effectiveActiveIndex] === 'active-error'
                      ? 'rgba(251, 113, 133, 0.09)'
                      : 'rgba(52, 211, 153, 0.08)'
                }
              />
              {!editMode && (
                <rect
                  x={activeLayoutNote.x - 24}
                  y={activeLayoutNote.y - sweetBandHalfH}
                  width={48}
                  height={sweetBandHalfH * 2}
                  rx={4}
                  fill="rgba(52, 211, 153, 0.16)"
                  stroke="rgba(52, 211, 153, 0.34)"
                  strokeWidth={0.8}
                  strokeDasharray="2 2"
                />
              )}
            </g>
          )}

          {/* 5 Staff Lines */}
          {STAFF_LINE_Y.map((y) => (
            <line
              key={y}
              x1={14}
              y1={y}
              x2={layout.totalWidth - 16}
              y2={y}
              stroke="rgba(226, 232, 240, 0.24)"
              strokeWidth={1.15}
            />
          ))}

          {/* Starting vertical bar */}
          <line
            x1={14}
            y1={STAFF_TOP_Y}
            x2={14}
            y2={STAFF_BOTTOM_Y}
            stroke="rgba(226, 232, 240, 0.42)"
            strokeWidth={2}
          />

          {/* Clef Glyph (Treble or Bass) */}
          <text
            x={layout.clefX}
            y={layout.clef === 'bass' ? STAFF_TOP_Y + 34 : STAFF_BOTTOM_Y - 3}
            fontSize={layout.clef === 'bass' ? 42 : 58}
            fill="rgba(248, 250, 252, 0.78)"
            fontFamily="serif"
            style={{ pointerEvents: 'none' }}
          >
            {layout.clef === 'bass' ? '𝄢' : '𝄞'}
          </text>

          {/* Octave shift indication when transposed */}
          {octaveShift !== 0 && (
            <text
              x={layout.clefX + 16}
              y={octaveShift > 0 ? STAFF_TOP_Y - 14 : STAFF_BOTTOM_Y + 22}
              fontSize={10}
              fontWeight={700}
              fill="#38bdf8"
              textAnchor="middle"
              fontFamily="var(--font-mono)"
            >
              {octaveShift > 0 ? `8va (+${octaveShift})` : `8vb (${octaveShift})`}
            </text>
          )}

          {/* Key Signature Accidentals */}
          {layout.keySigGlyphs.map((g, i) => (
            <text
              key={i}
              x={g.x}
              y={g.y + 5}
              fontSize={16}
              fontWeight={700}
              fill="rgba(248, 250, 252, 0.75)"
              textAnchor="middle"
              style={{ pointerEvents: 'none' }}
            >
              {g.symbol}
            </text>
          ))}

          {/* Time Signature */}
          <g fill="rgba(248, 250, 252, 0.8)" fontFamily="var(--font-mono)" fontWeight={700}>
            <text
              x={layout.timeSigX}
              y={STAFF_TOP_Y + 20}
              fontSize={19}
              textAnchor="middle"
            >
              {song.timeSignature.beats}
            </text>
            <text
              x={layout.timeSigX}
              y={STAFF_BOTTOM_Y - 4}
              fontSize={19}
              textAnchor="middle"
            >
              {song.timeSignature.beatType}
            </text>
          </g>

          {/* Measure Barlines & Numbers */}
          {layout.measures.map((m, idx) => {
            const isLast = idx === layout.measures.length - 1;
            const inRange =
              !sectionRange ||
              (m.measureNumber >= sectionRange.startMeasure &&
                m.measureNumber <= sectionRange.endMeasure);
            return (
              <g key={m.measureNumber} opacity={inRange ? 1 : 0.32}>
                <text
                  x={m.startX + 8}
                  y={23}
                  fontSize={10.5}
                  fontWeight={700}
                  fontFamily="var(--font-mono)"
                  fill={inRange ? 'rgba(148, 163, 184, 0.85)' : 'rgba(148, 163, 184, 0.45)'}
                  className={onMeasureClick ? 'sheet-measure-btn' : undefined}
                  onClick={() => onMeasureClick?.(m.measureNumber)}
                >
                  {m.measureNumber}
                </text>

                {/* Closing barline (double bar on final measure) */}
                {isLast ? (
                  <>
                    <line
                      x1={m.endX - 5}
                      y1={STAFF_TOP_Y}
                      x2={m.endX - 5}
                      y2={STAFF_BOTTOM_Y}
                      stroke="rgba(226, 232, 240, 0.36)"
                      strokeWidth={1.2}
                    />
                    <line
                      x1={m.endX}
                      y1={STAFF_TOP_Y}
                      x2={m.endX}
                      y2={STAFF_BOTTOM_Y}
                      stroke="rgba(226, 232, 240, 0.6)"
                      strokeWidth={3.2}
                    />
                  </>
                ) : (
                  <line
                    x1={m.endX}
                    y1={STAFF_TOP_Y}
                    x2={m.endX}
                    y2={STAFF_BOTTOM_Y}
                    stroke="rgba(226, 232, 240, 0.28)"
                    strokeWidth={1.2}
                  />
                )}
              </g>
            );
          })}

          {/* Rests */}
          {layout.rests.map((item) => {
            const inSection =
              !sectionRange ||
              (item.rest.measure >= sectionRange.startMeasure &&
                item.rest.measure <= sectionRange.endMeasure);
            return (
              <g key={item.rest.id} opacity={inSection ? 0.34 : 0.12}>
                {item.rest.durationType === 'whole' ||
                item.rest.durationType === 'half' ? (
                  <rect
                    x={item.x - 6}
                    y={
                      item.rest.durationType === 'whole'
                        ? STAFF_TOP_Y + STAFF_LINE_SPACING
                        : STAFF_MIDDLE_Y - 5
                    }
                    width={12}
                    height={5}
                    rx={1}
                    fill="#cbd5e1"
                  />
                ) : (
                  <text
                    x={item.x}
                    y={STAFF_MIDDLE_Y + 9}
                    fontSize={22}
                    fill="#cbd5e1"
                    textAnchor="middle"
                    fontFamily="serif"
                  >
                    {item.rest.durationType === 'eighth' ||
                    item.rest.durationType === 'sixteenth'
                      ? '𝄾'
                      : '𝄽'}
                  </text>
                )}
              </g>
            );
          })}

          {/* Notes with Focus Opacity Hierarchy */}
          {layout.notes.map((item) => {
            const { note, x, y, stemDirection, ledgerLinesY, accidental } = item;
            const inSection =
              editMode || !sectionNoteIndexSet || sectionNoteIndexSet.has(note.index);
            const isTarget = note.index === effectiveActiveIndex && inSection;
            const status = noteStatuses[note.index];
            const badge = noteBadges[note.index];
            const opacity = getNoteOpacity(
              note.index,
              effectiveActiveIndex,
              inSection,
              status,
              editMode,
              passageCompleted,
            );
            const color = getNoteColor(isTarget, status, editMode);
            const isHollow =
              note.durationType === 'whole' || note.durationType === 'half';
            const hasStem = note.durationType !== 'whole';
            const hasFlag =
              note.durationType === 'eighth' ||
              note.durationType === 'sixteenth';
            const stemX = stemDirection === 'up' ? x + 6.4 : x - 6.4;
            const stemY2 = stemDirection === 'up' ? y - 34 : y + 34;

            const noteLabel = formatNoteSpelling(
              note.step,
              note.alter,
              note.octave + octaveShift,
              notation,
            );

            return (
              <g
                key={note.id}
                className={`sheet-note ${isTarget ? 'target' : ''}`}
                style={{ opacity, cursor: onNoteClick ? 'pointer' : 'default' }}
                onClick={() => onNoteClick?.(note)}
              >
                {/* Generous invisible tap target in edit mode for effortless mobile selection */}
                {editMode && (
                  <rect
                    x={x - 18}
                    y={32}
                    width={36}
                    height={layout.height - 54}
                    fill="transparent"
                  />
                )}

                {/* Target Halo + Hold Progress Ring */}
                {isTarget && (
                  <>
                    <circle
                      cx={x}
                      cy={y}
                      r={24}
                      fill={
                        editMode
                          ? 'url(#editNoteHalo)'
                          : status === 'active-error'
                            ? 'url(#errorNoteHalo)'
                            : 'url(#targetNoteHalo)'
                      }
                    />
                    <circle
                      cx={x}
                      cy={y}
                      r={ringRadius}
                      fill="none"
                      stroke={
                        editMode
                          ? 'rgba(251, 191, 36, 0.72)'
                          : status === 'active-error'
                            ? 'rgba(251, 113, 133, 0.45)'
                            : 'rgba(52, 211, 153, 0.28)'
                      }
                      strokeWidth={2}
                      strokeDasharray={editMode ? '4 3' : undefined}
                    />
                    {!editMode && clampedHold > 0.02 && (
                      <circle
                        cx={x}
                        cy={y}
                        r={ringRadius}
                        fill="none"
                        stroke="#34d399"
                        strokeWidth={3}
                        strokeLinecap="round"
                        strokeDasharray={ringCircumference}
                        strokeDashoffset={ringCircumference * (1 - clampedHold)}
                        transform={`rotate(-90 ${x} ${y})`}
                      />
                    )}

                    {/* Target Note Top Callout Pill */}
                    <g transform={`translate(${x}, 42)`}>
                      <rect
                        x={-22}
                        y={-12}
                        width={44}
                        height={19}
                        rx={9.5}
                        fill={
                          editMode
                            ? 'rgba(251, 191, 36, 0.22)'
                            : status === 'active-error'
                              ? 'rgba(251, 113, 133, 0.22)'
                              : 'rgba(52, 211, 153, 0.22)'
                        }
                        stroke={
                          editMode
                            ? 'rgba(251, 191, 36, 0.72)'
                            : status === 'active-error'
                              ? 'rgba(251, 113, 133, 0.65)'
                              : 'rgba(52, 211, 153, 0.65)'
                        }
                        strokeWidth={1}
                      />
                      <text
                        x={0}
                        y={1}
                        fontSize={10.5}
                        fontWeight={800}
                        fontFamily="var(--font-mono)"
                        fill={
                          editMode
                            ? '#fde68a'
                            : status === 'active-error'
                              ? '#fda4af'
                              : '#6ee7b7'
                        }
                        textAnchor="middle"
                      >
                        {noteLabel}
                      </text>
                    </g>
                  </>
                )}

                {/* Ledger lines */}
                {ledgerLinesY.map((ly) => (
                  <line
                    key={ly}
                    x1={x - 12}
                    y1={ly}
                    x2={x + 12}
                    y2={ly}
                    stroke={isTarget ? color : 'rgba(226, 232, 240, 0.55)'}
                    strokeWidth={1.4}
                  />
                ))}

                {/* Accidental */}
                {accidental && (
                  <text
                    x={x - 14}
                    y={y + 5}
                    fontSize={15}
                    fontWeight={700}
                    fill={color}
                    textAnchor="middle"
                  >
                    {accidental}
                  </text>
                )}

                {/* Notehead */}
                <ellipse
                  cx={x}
                  cy={y}
                  rx={7.2}
                  ry={5.2}
                  transform={`rotate(-18 ${x} ${y})`}
                  fill={isHollow ? '#0b0f18' : color}
                  stroke={color}
                  strokeWidth={isHollow ? 2.2 : 1}
                />

                {/* Augmentation dot */}
                {note.dotted && (
                  <circle cx={x + 12} cy={y - 2} r={2.2} fill={color} />
                )}

                {/* Stem & Flag */}
                {hasStem && (
                  <line
                    x1={stemX}
                    y1={y}
                    x2={stemX}
                    y2={stemY2}
                    stroke={color}
                    strokeWidth={1.8}
                    strokeLinecap="round"
                  />
                )}

                {hasStem && hasFlag && (
                  <>
                    <path
                      d={
                        stemDirection === 'up'
                          ? `M ${stemX} ${stemY2} C ${stemX + 8} ${stemY2 + 4}, ${stemX + 10} ${stemY2 + 12}, ${stemX + 4} ${stemY2 + 18}`
                          : `M ${stemX} ${stemY2} C ${stemX + 8} ${stemY2 - 4}, ${stemX + 10} ${stemY2 - 12}, ${stemX + 4} ${stemY2 - 18}`
                      }
                      fill="none"
                      stroke={color}
                      strokeWidth={2}
                      strokeLinecap="round"
                    />
                    {note.durationType === 'sixteenth' && (
                      <path
                        d={
                          stemDirection === 'up'
                            ? `M ${stemX} ${stemY2 + 7} C ${stemX + 8} ${stemY2 + 11}, ${stemX + 10} ${stemY2 + 19}, ${stemX + 4} ${stemY2 + 24}`
                            : `M ${stemX} ${stemY2 - 7} C ${stemX + 8} ${stemY2 - 11}, ${stemX + 10} ${stemY2 - 19}, ${stemX + 4} ${stemY2 - 24}`
                        }
                        fill="none"
                        stroke={color}
                        strokeWidth={2}
                        strokeLinecap="round"
                      />
                    )}
                  </>
                )}

                {/* Note label below staff (optional learning aid) */}
                {showNoteLabels && !isTarget && (
                  <text
                    x={x}
                    y={STAFF_BOTTOM_Y + 46}
                    fontSize={9.5}
                    fontWeight={600}
                    fontFamily="var(--font-mono)"
                    fill="#94a3b8"
                    textAnchor="middle"
                  >
                    {noteLabel}
                  </text>
                )}

                {/* Lyrics (singers) */}
                {note.lyric && (
                  <text
                    x={x}
                    y={STAFF_BOTTOM_Y + (showNoteLabels ? 64 : 48)}
                    fontSize={11}
                    fontWeight={isTarget ? 700 : 500}
                    fill={isTarget ? '#f8fafc' : '#cbd5e1'}
                    textAnchor="middle"
                  >
                    {note.lyric}
                  </text>
                )}

                {/* Rhythm micro-badge (cedo / tarde / curta) or completion checkmark */}
                {badge && !isTarget ? (
                  <text
                    x={x}
                    y={STAFF_TOP_Y - 14}
                    fontSize={9}
                    fontWeight={700}
                    fill={status === 'miss' ? '#fda4af' : '#fcd34d'}
                    textAnchor="middle"
                  >
                    {badge}
                  </text>
                ) : (
                  passageCompleted &&
                  !editMode &&
                  inSection &&
                  status === 'hit' && (
                    <g transform={`translate(${x}, ${STAFF_TOP_Y - 17})`}>
                      <circle
                        cx={0}
                        cy={0}
                        r={8}
                        fill="rgba(52, 211, 153, 0.22)"
                        stroke="rgba(52, 211, 153, 0.72)"
                        strokeWidth={1.1}
                      />
                      <text
                        x={0}
                        y={3.5}
                        fontSize={10}
                        fontWeight={900}
                        fill="#6ee7b7"
                        textAnchor="middle"
                      >
                        ✓
                      </text>
                    </g>
                  )
                )}
              </g>
            );
          })}

          {/* Continuous Rhythm Playhead (Mode 3) */}
          {playheadX !== null && (
            <g className="sheet-playhead">
              <line
                x1={playheadX}
                y1={28}
                x2={playheadX}
                y2={STAFF_BOTTOM_Y + 26}
                stroke="#38bdf8"
                strokeWidth={2.2}
                strokeLinecap="round"
              />
              <polygon
                points={`${playheadX - 5},26 ${playheadX + 5},26 ${playheadX},33`}
                fill="#38bdf8"
              />
            </g>
          )}

          {/* Live Detected Pitch Overlay Cursor + Distance Connector + Sung Note Pill */}
          {!editMode &&
            !passageCompleted &&
            liveCursorY !== null &&
            (playheadX !== null || activeLayoutNote) &&
            (() => {
              const cursorX = playheadX ?? activeLayoutNote!.x;
              const targetY = activeLayoutNote?.y ?? null;
              const deltaY = targetY !== null ? liveCursorY - targetY : 0;
              const showConnector =
                targetY !== null && Math.abs(deltaY) > sweetBandHalfH + 3;
              const arrowDir = deltaY > 0 ? -1 : 1; // -1 = point up (sing higher), +1 = point down (sing lower)
              const dirSymbol =
                liveDirection === 'in-tune'
                  ? '✓'
                  : liveDirection === 'flat'
                    ? '↑'
                    : liveDirection === 'sharp'
                      ? '↓'
                      : '';
              const absDev =
                liveDeviationPercent !== null
                  ? Math.abs(Math.round(liveDeviationPercent))
                  : null;
              const pillText = liveNoteLabel
                ? dirSymbol
                  ? `${liveNoteLabel} ${dirSymbol}`
                  : liveNoteLabel
                : absDev !== null
                  ? `${dirSymbol} ${absDev}%`
                  : dirSymbol;
              const pillWidth = Math.max(46, pillText.length * 7.2 + 14);
              const placeRight = cursorX < pillWidth + 32;
              const pillX = placeRight ? 20 : -(pillWidth + 20);

              return (
                <g className="sheet-live-pitch" style={{ pointerEvents: 'none' }}>
                  {/* Dashed vertical distance guide from sung pitch to target note */}
                  {showConnector && targetY !== null && (
                    <g>
                      <line
                        x1={cursorX}
                        y1={liveCursorY}
                        x2={cursorX}
                        y2={targetY + (deltaY > 0 ? 11 : -11)}
                        stroke={liveCursorColor}
                        strokeWidth={2}
                        strokeDasharray="3 3"
                        strokeOpacity={0.85}
                      />
                      {/* Small directional arrowhead pointing toward target note */}
                      <polygon
                        points={
                          arrowDir === -1
                            ? `${cursorX},${targetY + 8} ${cursorX - 4.5},${targetY + 15} ${cursorX + 4.5},${targetY + 15}`
                            : `${cursorX},${targetY - 8} ${cursorX - 4.5},${targetY - 15} ${cursorX + 4.5},${targetY - 15}`
                        }
                        fill={liveCursorColor}
                        fillOpacity={0.92}
                      />
                    </g>
                  )}

                  {/* Horizontal pitch bar + glowing pitch marker */}
                  <g transform={`translate(${cursorX}, ${liveCursorY})`}>
                    <line
                      x1={-16}
                      y1={0}
                      x2={16}
                      y2={0}
                      stroke={liveCursorColor}
                      strokeWidth={2.2}
                      strokeOpacity={0.85}
                      strokeLinecap="round"
                    />
                    <circle
                      cx={placeRight ? 16 : -16}
                      cy={0}
                      r={5.5}
                      fill={liveCursorColor}
                      stroke="#090b10"
                      strokeWidth={1.6}
                    />

                    {/* Floating sung-note badge right next to the live cursor */}
                    {pillText && (
                      <g transform={`translate(${pillX}, -10.5)`}>
                        <rect
                          x={0}
                          y={0}
                          width={pillWidth}
                          height={21}
                          rx={10.5}
                          fill="#0b101b"
                          fillOpacity={0.95}
                          stroke={liveCursorColor}
                          strokeWidth={1.4}
                        />
                        <text
                          x={pillWidth / 2}
                          y={14}
                          fontSize={10.5}
                          fontWeight={800}
                          fontFamily="var(--font-mono)"
                          fill={liveCursorColor}
                          textAnchor="middle"
                        >
                          {pillText}
                        </text>
                      </g>
                    )}
                  </g>
                </g>
              );
            })()}
        </svg>
      </div>
    </div>
  );
}
