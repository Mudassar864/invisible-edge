'use client';

import React, { useEffect, useState } from 'react';
import type { DrawingItem, DrawingPoint } from '@/types/trading';
import { SHAPE_TEXT, TOOL_DEFS } from '@/lib/drawing/tools';
import ColorPicker from './ColorPicker';
import TextAlignGrid from './TextAlignGrid';
import { LineSample } from './icons';

interface DrawingSettingsDialogProps {
  drawing: DrawingItem | null;
  /** decimals of the instrument's prices */
  precision: number;
  onApply: (patch: Partial<DrawingItem>) => void;
  onClose: () => void;
}

type Tab = 'style' | 'text' | 'coords';

const toInput = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16);
const fromInput = (v: string) => {
  const t = Date.parse(`${v}:00Z`);
  return Number.isFinite(t) ? Math.round(t / 1000) : null;
};

/** TradingView-style object settings: style, text and exact coordinates */
export default function DrawingSettingsDialog({ drawing, precision, onApply, onClose }: DrawingSettingsDialogProps) {
  const [tab, setTab] = useState<Tab>('style');
  const [draft, setDraft] = useState<DrawingItem | null>(drawing);
  const [colorOpen, setColorOpen] = useState(false);
  const [textColorOpen, setTextColorOpen] = useState(false);

  useEffect(() => {
    setDraft(drawing ? { ...drawing, points: drawing.points.map(p => ({ ...p })) } : null);
    setTab('style');
    setColorOpen(false);
    setTextColorOpen(false);
  }, [drawing]);

  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing, onClose]);

  if (!drawing || !draft) return null;
  const def = TOOL_DEFS[draft.type];
  const onShape = !!SHAPE_TEXT[draft.type];
  const set = (patch: Partial<DrawingItem>) => setDraft(d => (d ? { ...d, ...patch } : d));
  const setPoint = (i: number, patch: Partial<DrawingPoint>) =>
    setDraft(d => (d ? { ...d, points: d.points.map((p, j) => (j === i ? { ...p, ...patch } : p)) } : d));
  const apply = () =>
    onApply({
      color: draft.color,
      width: draft.width,
      dash: draft.dash,
      fillOpacity: draft.fillOpacity,
      text: draft.text,
      fontSize: draft.fontSize,
      ...(onShape
        ? {
            text: draft.text?.trim() ? draft.text.replace(/\s+$/, '') : '',
            textColor: draft.textColor,
            bold: draft.bold,
            italic: draft.italic,
            hAlign: draft.hAlign,
            vAlign: draft.vAlign,
          }
        : {}),
      points: draft.points.map(p => ({ time: p.time, price: p.price })),
    });
  const color = draft.color || '#2962ff';
  const tabs: [Tab, string][] = [
    ['style', 'Style'],
    ...(def?.text || onShape ? ([['text', 'Text']] as [Tab, string][]) : []),
    ...(draft.type !== 'brush' && draft.type !== 'highlighter' ? ([['coords', 'Coordinates']] as [Tab, string][]) : []),
  ];

  return (
    <div className="modal-backdrop open" onPointerDown={onClose}>
      <div className="modal tv-settings" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
        <div className="tv-settings-head">
          <span>{def?.label || draft.type}</span>
          <button type="button" className="tv-settings-x" onClick={onClose} title="Close">
            ✕
          </button>
        </div>
        <div className="tv-settings-tabs">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>

        <div className="tv-settings-body">
          {tab === 'style' && (
            <>
              <div className="tv-settings-row">
                <span>{def?.text ? 'Color' : 'Line'}</span>
                <div className="tv-settings-ctrls">
                  <button type="button" className="tv-color-btn" style={{ background: color }} onClick={() => setColorOpen(o => !o)} />
                  {!def?.text && (
                    <>
                      <select value={draft.width || 2} onChange={e => set({ width: Number(e.target.value) })}>
                        {[1, 2, 3, 4].map(w => (
                          <option key={w} value={w}>
                            {w}px
                          </option>
                        ))}
                      </select>
                      <select value={draft.dash || 'solid'} onChange={e => set({ dash: e.target.value as DrawingItem['dash'] })}>
                        <option value="solid">Solid</option>
                        <option value="dashed">Dashed</option>
                        <option value="dotted">Dotted</option>
                      </select>
                      <span className="tv-settings-sample">
                        <LineSample width={draft.width || 2} dash={draft.dash} />
                      </span>
                    </>
                  )}
                </div>
              </div>
              {colorOpen && (
                <div className="tv-settings-picker">
                  <ColorPicker value={color} onChange={c => set({ color: c })} />
                </div>
              )}
              {def?.fill && (
                <div className="tv-settings-row">
                  <span>Background</span>
                  <div className="tv-settings-ctrls">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round((draft.fillOpacity ?? 0.18) * 100)}
                      onChange={e => set({ fillOpacity: Number(e.target.value) / 100 })}
                    />
                    <span className="tv-settings-val">{Math.round((draft.fillOpacity ?? 0.18) * 100)}%</span>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'text' && (
            <>
              <div className="tv-settings-row">
                <span>{onShape ? 'Font' : 'Font size'}</span>
                <div className="tv-settings-ctrls">
                  {onShape && (
                    <button
                      type="button"
                      className="tv-color-btn"
                      title="Text color"
                      style={{ background: draft.textColor || color }}
                      onClick={() => setTextColorOpen(o => !o)}
                    />
                  )}
                  <select value={draft.fontSize || (draft.type === 'callout' ? 13 : 14)} onChange={e => set({ fontSize: Number(e.target.value) })}>
                    {[10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 32, 40].map(s => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {onShape && (
                    <>
                      <button
                        type="button"
                        className={`tv-font-btn ${draft.bold ? 'active' : ''}`}
                        title="Bold"
                        aria-pressed={!!draft.bold}
                        onClick={() => set({ bold: !draft.bold })}
                      >
                        <b>B</b>
                      </button>
                      <button
                        type="button"
                        className={`tv-font-btn ${draft.italic ? 'active' : ''}`}
                        title="Italic"
                        aria-pressed={!!draft.italic}
                        onClick={() => set({ italic: !draft.italic })}
                      >
                        <i>I</i>
                      </button>
                    </>
                  )}
                </div>
              </div>
              {onShape && textColorOpen && (
                <div className="tv-settings-picker">
                  <ColorPicker value={draft.textColor || color} onChange={c => set({ textColor: c })} />
                </div>
              )}
              <textarea className="tv-settings-text" value={draft.text || ''} rows={4} onChange={e => set({ text: e.target.value })} placeholder={onShape ? 'Add text' : 'Text'} />
              {onShape && (
                <div className="tv-settings-row">
                  <span>Text alignment</span>
                  <TextAlignGrid type={draft.type} hAlign={draft.hAlign} vAlign={draft.vAlign} onChange={set} />
                </div>
              )}
            </>
          )}

          {tab === 'coords' && (
            <div className="tv-settings-coords">
              {draft.points.map((p, i) => (
                <div key={i} className="tv-settings-row">
                  <span>{def?.pointNames?.[i] ? `Point ${def.pointNames[i]}` : `#${i + 1}`}</span>
                  <div className="tv-settings-ctrls">
                    <input
                      type="number"
                      step={1 / 10 ** precision}
                      value={Number(p.price.toFixed(precision))}
                      onChange={e => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) setPoint(i, { price: v });
                      }}
                      title="Price"
                    />
                    <input
                      type="datetime-local"
                      value={toInput(p.time)}
                      onChange={e => {
                        const t = fromInput(e.target.value);
                        if (t != null) setPoint(i, { time: t });
                      }}
                      title="Bar time (UTC)"
                    />
                  </div>
                </div>
              ))}
              <div className="tv-settings-note">Times are UTC and snap to the nearest bar.</div>
            </div>
          )}
        </div>

        <div className="tv-settings-foot">
          <button type="button" className="tv-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="tv-btn-primary"
            onClick={() => {
              apply();
              onClose();
            }}
          >
            Ok
          </button>
        </div>
      </div>
    </div>
  );
}
