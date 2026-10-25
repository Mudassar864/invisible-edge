'use client';

import React from 'react';

export type ReplayMode = 'off' | 'pick' | 'pause' | 'play';

interface ReplayBarProps {
  mode: ReplayMode;
  status: string;
  speed: number;
  onJumpToStart: () => void;
  onStepBack: () => void;
  onPlayPause: () => void;
  onStepForward: () => void;
  onCenter: () => void;
  onSpeedChange: (ms: number) => void;
  onExit: () => void;
}

const SPEEDS: [number, string][] = [
  [800, '0.5×'],
  [400, '1×'],
  [200, '2×'],
  [80, '5×'],
  [30, '10×'],
];

/** Bar Replay controls under the chart */
export default function ReplayBar({
  mode,
  status,
  speed,
  onJumpToStart,
  onStepBack,
  onPlayPause,
  onStepForward,
  onCenter,
  onSpeedChange,
  onExit,
}: ReplayBarProps) {
  if (mode === 'off') return null;
  const picking = mode === 'pick';
  return (
    <div id="replay-bar">
      <span id="replay-status">{status}</span>
      <button type="button" disabled={picking} title="Jump back to picked start bar" onClick={onJumpToStart}>
        |&lt;
      </button>
      <button type="button" disabled={picking} title="Step 1 bar back" onClick={onStepBack}>
        &lt;
      </button>
      <button type="button" id="replay-play" disabled={picking} onClick={onPlayPause}>
        {mode === 'play' ? 'Pause' : 'Play'}
      </button>
      <button type="button" disabled={picking} title="Step 1 bar forward" onClick={onStepForward}>
        &gt;
      </button>
      <button type="button" disabled={picking} title="Center view on current replay bar" onClick={onCenter}>
        Center Bar
      </button>
      <select value={speed} onChange={e => onSpeedChange(Number(e.target.value))} title="Replay speed">
        {SPEEDS.map(([ms, label]) => (
          <option key={ms} value={ms}>
            {label}
          </option>
        ))}
      </select>
      <button type="button" onClick={onExit}>
        Exit replay
      </button>
    </div>
  );
}
