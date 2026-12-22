'use client';

import React from 'react';
import type { TextHAlign, TextVAlign } from '@/types/trading';
import { SHAPE_TEXT, defaultTextAlign } from '@/lib/drawing/tools';
import { IconAlign } from './icons';

const BOX_ROWS: [TextVAlign, string][] = [
  ['above', 'Above'],
  ['top', 'Top'],
  ['middle', 'Middle'],
  ['bottom', 'Bottom'],
  ['below', 'Below'],
];
const LINE_ROWS = BOX_ROWS.slice(1, 4);
const COLS: TextHAlign[] = ['left', 'center', 'right'];

/** Picks where text sits on a line or box: one click sets both directions */
export default function TextAlignGrid({
  type,
  hAlign,
  vAlign,
  onChange,
}: {
  type: string;
  hAlign?: TextHAlign;
  vAlign?: TextVAlign;
  onChange: (align: { hAlign: TextHAlign; vAlign: TextVAlign }) => void;
}) {
  const def = defaultTextAlign(type);
  const h = hAlign ?? def.hAlign;
  const v = vAlign ?? def.vAlign;
  return (
    <div className="text-align-grid" role="group" aria-label="Text alignment">
      {(SHAPE_TEXT[type] === 'box' ? BOX_ROWS : LINE_ROWS).map(([row, label]) => (
        <React.Fragment key={row}>
          <span>{label}</span>
          {COLS.map(col => (
            <button
              key={col}
              type="button"
              className={h === col && v === row ? 'active' : ''}
              title={`${label}, ${col}`}
              aria-label={`${label}, ${col}`}
              aria-pressed={h === col && v === row}
              onClick={() => onChange({ hAlign: col, vAlign: row })}
            >
              <IconAlign h={col} />
            </button>
          ))}
        </React.Fragment>
      ))}
    </div>
  );
}
