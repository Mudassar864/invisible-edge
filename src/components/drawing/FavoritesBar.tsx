'use client';

import React, { useEffect, useRef, useState } from 'react';
import { TOOL_DEFS, shortcutLabel } from '@/lib/drawing/tools';
import { IconGrip } from './icons';

interface FavoritesBarProps {
  tools: string[];
  activeTool: string;
  onSelectTool: (tool: string) => void;
}

const POS_KEY = 'tv_fav_bar_pos';

/** Floating, draggable bar of favourite drawing tools (TradingView's favourites toolbar) */
export default function FavoritesBar({ tools, activeTool, onSelectTool }: FavoritesBarProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') setPos(saved);
    } catch {
      // storage unavailable
    }
  }, []);

  if (!tools.length) return null;
  return (
    <div id="fav-tools-bar" style={pos ? { left: pos.x, top: pos.y } : undefined} onClick={e => e.stopPropagation()}>
      <span
        className="fav-grip"
        title="Drag to move"
        onPointerDown={e => {
          const bar = (e.currentTarget as HTMLElement).parentElement;
          if (!bar) return;
          const r = bar.getBoundingClientRect();
          dragRef.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          const d = dragRef.current;
          if (!d) return;
          setPos({
            x: Math.max(0, Math.min(window.innerWidth - 60, e.clientX - d.dx)),
            y: Math.max(0, Math.min(window.innerHeight - 40, e.clientY - d.dy)),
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
      >
        <IconGrip />
      </span>
      {tools.map(tool => {
        const def = TOOL_DEFS[tool];
        if (!def) return null;
        const key = shortcutLabel(tool);
        return (
          <button
            key={tool}
            type="button"
            className={`tool-btn ${activeTool === tool ? 'active' : ''}`}
            title={key ? `${def.label} (${key})` : def.label}
            onClick={() => onSelectTool(tool)}
            dangerouslySetInnerHTML={{ __html: def.svg }}
          />
        );
      })}
    </div>
  );
}
