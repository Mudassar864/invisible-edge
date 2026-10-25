'use client';

import React from 'react';

interface ScaleControlsProps {
  autoScale: boolean;
  onToggleAutoScale: () => void;
  onResetView: () => void;
}

/** Bottom-right price-scale controls: auto / free scale and reset view */
export default function ScaleControls({ autoScale, onToggleAutoScale, onResetView }: ScaleControlsProps) {
  return (
    <div className="chart-scale-controls">
      <button
        type="button"
        className={`scale-pill-btn ${autoScale ? 'active' : ''}`}
        title="Toggle Auto Price Scale (When OFF, you can drag the chart UP and DOWN freely)"
        onClick={onToggleAutoScale}
      >
        A {autoScale ? 'Auto' : 'Free 2D'}
      </button>
      <button type="button" className="scale-pill-btn" title="Center on Latest Bar & Auto-Fit Price" onClick={onResetView}>
        ⟳ Reset View
      </button>
    </div>
  );
}
