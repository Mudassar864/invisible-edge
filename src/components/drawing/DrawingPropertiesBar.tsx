'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { DrawingItem, TextHAlign, TextVAlign } from '@/types/trading';
import { SHAPE_TEXT, TOOL_DEFS, defaultTextAlign } from '@/lib/drawing/tools';
import ColorPicker from './ColorPicker';
import TextAlignGrid from './TextAlignGrid';
import {
  IconAlign,
  IconBack,
  IconBucket,
  IconClone,
  IconFront,
  IconGear,
  IconGrip,
  IconLock,
  IconMore,
  IconPencil,
  IconText,
  IconTrash,
  LineSample,
} from './icons';

export interface DrawingStyle {
  color: string;
  width: number;
  dash: 'solid' | 'dashed' | 'dotted';
  fillOpacity: number;
  /** text size in px */
  fontSize?: number;
  /** text on lines and boxes */
  textColor?: string;
  bold?: boolean;
  italic?: boolean;
  hAlign?: TextHAlign;
  vAlign?: TextVAlign;
}

interface DrawingPropertiesBarProps {
  /** the selected drawing, or null while a tool is armed (edits the defaults) */
  drawing: DrawingItem | null;
  /** tool shown when nothing is selected */
  activeTool: string;
  style: DrawingStyle;
  onStyleChange: (patch: Partial<DrawingStyle>) => void;
  onEditText: () => void;
  onSettings: () => void;
  onClone: () => void;
  onToggleLock: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onDelete: () => void;
  /** extra buttons (e.g. execute the R:R position) */
  children?: React.ReactNode;
}

type Pop = 'color' | 'fill' | 'width' | 'style' | 'size' | 'text' | 'align' | 'more' | null;
const FONT_SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40];
const POS_KEY = 'tv_props_bar_pos';

/** Floating toolbar for the selected drawing, like TradingView's */
export default function DrawingPropertiesBar({
  drawing,
  activeTool,
  style,
  onStyleChange,
  onEditText,
  onSettings,
  onClone,
  onToggleLock,
  onBringToFront,
  onSendToBack,
  onDelete,
  children,
}: DrawingPropertiesBarProps) {
  const [pop, setPop] = useState<Pop>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const type = drawing?.type ?? activeTool;
  const def = TOOL_DEFS[type];
  const locked = !!drawing?.locked;

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') setPos(saved);
    } catch {
      // storage unavailable
    }
  }, []);

  // Close pop-overs on any outside press
  useEffect(() => {
    if (!pop) return;
    const close = (e: PointerEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setPop(null);
    };
    window.addEventListener('pointerdown', close, true); // the chart stops presses on drawings
    return () => window.removeEventListener('pointerdown', close, true);
  }, [pop]);

  useEffect(() => setPop(null), [drawing?.id]);

  const toggle = (p: Pop) => setPop(cur => (cur === p ? null : p));
  const lineTool = type !== 'text' && type !== 'callout';

  return (
    <div
      id="drawing-floating-bar"
      ref={barRef}
      className={pos ? 'moved' : ''}
      style={pos ? { left: pos.x, top: pos.y } : undefined}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      <span
        className="dfb-grip"
        title="Drag to move"
        onPointerDown={e => {
          const bar = barRef.current;
          const parent = bar?.offsetParent as HTMLElement | null;
          if (!bar || !parent) return;
          const r = bar.getBoundingClientRect();
          dragRef.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          const d = dragRef.current;
          const bar = barRef.current;
          const parent = bar?.offsetParent as HTMLElement | null;
          if (!d || !bar || !parent) return;
          const pr = parent.getBoundingClientRect();
          setPos({
            x: Math.max(0, Math.min(pr.width - bar.offsetWidth, e.clientX - pr.left - d.dx)),
            y: Math.max(0, Math.min(pr.height - bar.offsetHeight, e.clientY - pr.top - d.dy)),
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
          try {
            if (pos) localStorage.setItem(POS_KEY, JSON.stringify(pos));
          } catch {
            // storage unavailable
          }
        }}
        onDoubleClick={() => {
          setPos(null);
          try {
            localStorage.removeItem(POS_KEY);
          } catch {
            // storage unavailable
          }
        }}
      >
        <IconGrip />
      </span>
      <span className="dfb-title">{def?.label || type}</span>
      <span className="dfb-sep" />

      <div className="dfb-item">
        <button
          type="button"
          className={`dfb-btn ${pop === 'color' ? 'open' : ''}`}
          title={lineTool ? 'Line color' : 'Text color'}
          disabled={locked}
          onClick={() => toggle('color')}
        >
          {lineTool ? <IconPencil /> : <IconText />}
          <span className="dfb-swatch" style={{ background: style.color }} />
        </button>
        {pop === 'color' && (
          <div className="dfb-pop">
            <ColorPicker value={style.color} onChange={c => onStyleChange({ color: c })} />
          </div>
        )}
      </div>

      {def?.text && (
        <div className="dfb-item">
          <button
            type="button"
            className={`dfb-btn dfb-size ${pop === 'size' ? 'open' : ''}`}
            title="Text size"
            disabled={locked}
            onClick={() => toggle('size')}
          >
            {style.fontSize ?? 14}
            <svg width="8" height="5" viewBox="0 0 8 5" fill="currentColor">
              <path d="M0 0h8L4 5z" />
            </svg>
          </button>
          {pop === 'size' && (
            <div className="dfb-pop dfb-list dfb-sizes">
              {FONT_SIZES.map(sz => (
                <button
                  key={sz}
                  type="button"
                  className={`dfb-list-item ${style.fontSize === sz ? 'active' : ''}`}
                  onClick={() => {
                    onStyleChange({ fontSize: sz });
                    setPop(null);
                  }}
                >
                  <span>{sz}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {def?.fill && (
        <div className="dfb-item">
          <button
            type="button"
            className={`dfb-btn ${pop === 'fill' ? 'open' : ''}`}
            title="Background"
            disabled={locked}
            onClick={() => toggle('fill')}
          >
            <IconBucket />
            <span className="dfb-swatch" style={{ background: style.color, opacity: Math.max(0.15, style.fillOpacity * 2) }} />
          </button>
          {pop === 'fill' && (
            <div className="dfb-pop">
              <ColorPicker
                value={style.color}
                onChange={c => onStyleChange({ color: c })}
                opacity={style.fillOpacity}
                onOpacityChange={o => onStyleChange({ fillOpacity: o })}
                opacityLabel="Fill opacity"
              />
            </div>
          )}
        </div>
      )}

      {lineTool && (
        <>
          <div className="dfb-item">
            <button
              type="button"
              className={`dfb-btn ${pop === 'width' ? 'open' : ''}`}
              title="Line width"
              disabled={locked}
              onClick={() => toggle('width')}
            >
              <LineSample width={Math.min(style.width, 4)} />
              <span className="dfb-px">{style.width}px</span>
            </button>
            {pop === 'width' && (
              <div className="dfb-pop dfb-list">
                {[1, 2, 3, 4].map(w => (
                  <button
                    key={w}
                    type="button"
                    className={`dfb-list-item ${style.width === w ? 'active' : ''}`}
                    onClick={() => {
                      onStyleChange({ width: w });
                      setPop(null);
                    }}
                  >
                    <LineSample width={w} />
                    <span>{w}px</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="dfb-item">
            <button
              type="button"
              className={`dfb-btn ${pop === 'style' ? 'open' : ''}`}
              title="Line style"
              disabled={locked}
              onClick={() => toggle('style')}
            >
              <LineSample width={1.4} dash={style.dash} />
            </button>
            {pop === 'style' && (
              <div className="dfb-pop dfb-list">
                {(['solid', 'dashed', 'dotted'] as const).map(s => (
                  <button
                    key={s}
                    type="button"
                    className={`dfb-list-item ${style.dash === s ? 'active' : ''}`}
                    onClick={() => {
                      onStyleChange({ dash: s });
                      setPop(null);
                    }}
                  >
                    <LineSample width={1.6} dash={s} />
                    <span style={{ textTransform: 'capitalize' }}>{s}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {SHAPE_TEXT[type] && (
        <>
          <div className="dfb-item">
            <button
              type="button"
              className={`dfb-btn ${pop === 'text' ? 'open' : ''}`}
              title="Text"
              disabled={locked}
              onClick={() => toggle('text')}
            >
              <IconText />
              <span className="dfb-swatch" style={{ background: style.textColor }} />
            </button>
            {pop === 'text' && (
              <div className="dfb-pop dfb-text">
                <div className="dfb-text-row">
                  {drawing && (
                    <button
                      type="button"
                      className="dfb-text-edit"
                      onClick={() => {
                        setPop(null);
                        onEditText();
                      }}
                    >
                      {drawing.text ? 'Edit text' : 'Add text'}
                    </button>
                  )}
                  <select
                    title="Text size"
                    aria-label="Text size"
                    value={style.fontSize ?? 14}
                    onChange={e => onStyleChange({ fontSize: Number(e.target.value) })}
                  >
                    {FONT_SIZES.map(s => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={style.bold ? 'active' : ''}
                    title="Bold"
                    aria-pressed={!!style.bold}
                    onClick={() => onStyleChange({ bold: !style.bold })}
                  >
                    <b>B</b>
                  </button>
                  <button
                    type="button"
                    className={style.italic ? 'active' : ''}
                    title="Italic"
                    aria-pressed={!!style.italic}
                    onClick={() => onStyleChange({ italic: !style.italic })}
                  >
                    <i>I</i>
                  </button>
                </div>
                <ColorPicker value={style.textColor || style.color} onChange={c => onStyleChange({ textColor: c })} />
              </div>
            )}
          </div>
          <div className="dfb-item">
            <button
              type="button"
              className={`dfb-btn ${pop === 'align' ? 'open' : ''}`}
              title="Text alignment"
              disabled={locked}
              onClick={() => toggle('align')}
            >
              <IconAlign h={style.hAlign ?? defaultTextAlign(type).hAlign} />
            </button>
            {pop === 'align' && (
              <div className="dfb-pop">
                <TextAlignGrid type={type} hAlign={style.hAlign} vAlign={style.vAlign} onChange={onStyleChange} />
              </div>
            )}
          </div>
        </>
      )}

      {children}

      {drawing && (
        <>
          <span className="dfb-sep" />
          {def?.text && (
            <button type="button" className="dfb-btn" title="Edit text (double-click)" disabled={locked} onClick={onEditText}>
              <IconText />
            </button>
          )}
          <button type="button" className="dfb-btn" title="Settings" onClick={() => { setPop(null); onSettings(); }}>
            <IconGear />
          </button>
          <button type="button" className={`dfb-btn ${locked ? 'on' : ''}`} title={locked ? 'Unlock' : 'Lock'} onClick={onToggleLock}>
            <IconLock open={!locked} />
          </button>
          <button type="button" className="dfb-btn danger" title="Remove (Del)" onClick={onDelete}>
            <IconTrash />
          </button>
          <div className="dfb-item">
            <button type="button" className={`dfb-btn ${pop === 'more' ? 'open' : ''}`} title="More" onClick={() => toggle('more')}>
              <IconMore />
            </button>
            {pop === 'more' && (
              <div className="dfb-pop dfb-list dfb-more">
                <button type="button" className="dfb-list-item" onClick={() => { onClone(); setPop(null); }}>
                  <IconClone />
                  <span>Clone</span>
                  <kbd>Ctrl+D</kbd>
                </button>
                <button type="button" className="dfb-list-item" onClick={() => { onBringToFront(); setPop(null); }}>
                  <IconFront />
                  <span>Bring to front</span>
                </button>
                <button type="button" className="dfb-list-item" onClick={() => { onSendToBack(); setPop(null); }}>
                  <IconBack />
                  <span>Send to back</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
