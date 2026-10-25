'use client';

import React from 'react';

/** TradingView's colour palette: grey ramp, then the main hues and their tints / shades */
export const PALETTE: string[][] = [
  ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'],
  ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'],
  ['#fccbcd', '#ffe0b2', '#fff9c4', '#c8e6c9', '#ace5dc', '#b2ebf2', '#bbd9fb', '#d1c4e9', '#e1bee7', '#f8bbd0'],
  ['#f7525f', '#ffb74d', '#fff176', '#81c784', '#42bda8', '#4dd0e1', '#5b9cf6', '#9575cd', '#ba68c8', '#f06292'],
  ['#b22833', '#f57c00', '#fbc02d', '#388e3c', '#056656', '#0097a7', '#1848cc', '#512da8', '#7b1fa2', '#c2185b'],
];

interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  /** 0..1 — shown as an opacity slider when given */
  opacity?: number;
  onOpacityChange?: (opacity: number) => void;
  opacityLabel?: string;
}

/** Colour swatch grid with a custom colour and an optional opacity slider */
export default function ColorPicker({ value, onChange, opacity, onOpacityChange, opacityLabel = 'Opacity' }: ColorPickerProps) {
  const current = value.toLowerCase();
  return (
    <div className="tv-color-picker" onPointerDown={e => e.stopPropagation()}>
      {PALETTE.map((row, r) => (
        <div key={r} className="tv-color-row" style={r === 0 ? { marginBottom: 6 } : undefined}>
          {row.map(c => (
            <button
              key={c}
              type="button"
              className={`tv-color-cell ${current === c ? 'active' : ''}`}
              style={{ background: c }}
              title={c}
              onClick={() => onChange(c)}
            />
          ))}
        </div>
      ))}
      <div className="tv-color-custom">
        <label className="tv-color-add" title="Custom colour">
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#2962ff'} onChange={e => onChange(e.target.value)} />
          <span>+</span>
        </label>
        <span className="tv-color-hex">{value.toUpperCase()}</span>
      </div>
      {opacity != null && onOpacityChange && (
        <div className="tv-opacity">
          <span>{opacityLabel}</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(opacity * 100)}
            onChange={e => onOpacityChange(Number(e.target.value) / 100)}
            style={{ ['--pick' as string]: value }}
          />
          <span className="tv-opacity-val">{Math.round(opacity * 100)}%</span>
        </div>
      )}
    </div>
  );
}
