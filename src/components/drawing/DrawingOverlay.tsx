'use client';

import React, { useRef } from 'react';
import type { DrawingItem, DrawingPoint } from '@/types/trading';
import type { Projector } from '@/lib/drawing/engine';
import { constrainPoint } from '@/lib/drawing/edit';
import { TOOL_DEFS } from '@/lib/drawing/tools';

type PointerLike = React.PointerEvent | React.MouseEvent;

export interface DrawingCreationApi {
  /** the armed tool */
  activeTool: () => string;
  /** chart point under the pointer (snapped to a bar unless freehand) */
  eventPoint: (e: PointerLike, snap?: boolean, snapToBar?: boolean) => DrawingPoint | null;
  projector: () => Projector | null;
  /** the drawing being placed (shared with the renderer) */
  draftRef: React.MutableRefObject<DrawingItem | null>;
  /** a new draft for a tool, carrying the current default style */
  newDraft: (tool: string, points: DrawingPoint[]) => DrawingItem;
  commit: (d: Partial<DrawingItem> & { type: string; points: DrawingPoint[] }) => void;
  /** one-click long / short position */
  placePosition: (tool: 'longpos' | 'shortpos', pt: DrawingPoint) => void;
  /** finishes a path / polyline; false when there is none */
  finishMulti: () => boolean;
  /** text / callout: ask for the text at this point */
  placeText: (tool: string, pt: DrawingPoint) => void;
  setHover: (pt: DrawingPoint | null) => void;
  redraw: () => void;
  /** re-renders the hint text */
  bumpTick: () => void;
  touchSlop: (px: number) => number;
}

interface DrawingOverlayProps {
  armed: boolean;
  api: DrawingCreationApi;
  overlayRef: React.RefObject<HTMLDivElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

/**
 * Transparent layer over the chart that turns clicks into drawings, TradingView style:
 * click-click or press-drag-release for two points, one click per point for N-point
 * tools, double-click / Enter to finish a path, and Shift to lock angles or square boxes.
 */
export default function DrawingOverlay({ armed, api, overlayRef, canvasRef }: DrawingOverlayProps) {
  const brushingRef = useRef(false);
  const pressRef = useRef<{ x: number; y: number } | null>(null);

  /** Shift: lock the point being placed to 0/45/90° (or a square) from the previous point */
  const constrained = (e: PointerLike, pt: DrawingPoint) => {
    const draft = api.draftRef.current;
    const proj = api.projector();
    if (!e.shiftKey || !draft || draft.points.length < 2 || !proj) return pt;
    return constrainPoint(draft.type, draft.points[draft.points.length - 2], pt, proj);
  };

  return (
    <div
      id="draw-overlay"
      ref={overlayRef}
      className={armed ? 'armed' : ''}
      onPointerDown={e => {
        if (e.button !== 0 || !armed) return;
        const tool = api.activeTool();
        const def = TOOL_DEFS[tool];
        if (!def || def.group === 'cursors') return;
        const mode = def.create;
        const freehand = mode === 'free';
        const raw = api.eventPoint(e, !freehand, !freehand);
        if (!raw) return;
        const draft = api.draftRef.current;
        const pt = constrained(e, raw);

        if (mode === 'rr') {
          api.placePosition(tool as 'longpos' | 'shortpos', pt);
          return;
        }

        if (freehand) {
          brushingRef.current = true;
          api.draftRef.current = api.newDraft(tool, [pt]);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          api.redraw();
          return;
        }

        if (mode === 'n') {
          const count = def.count ?? 2;
          if (!draft) {
            // First point; press-drag-release also places the second
            api.draftRef.current = api.newDraft(tool, [pt, { ...pt }]);
            pressRef.current = { x: pt.x ?? 0, y: pt.y ?? 0 };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          } else {
            draft.points[draft.points.length - 1] = pt;
            pressRef.current = null;
            if (draft.points.length >= count) {
              api.draftRef.current = null;
              api.commit(draft);
              return;
            }
            draft.points.push({ ...pt });
          }
          api.bumpTick();
          api.redraw();
          return;
        }

        if (mode === 'multi') {
          if (!draft) {
            api.draftRef.current = api.newDraft(tool, [pt, { ...pt }]);
          } else {
            // Double-click, or a click back on the last point, finishes the path
            const proj = api.projector();
            const placed = draft.points[draft.points.length - 2];
            const px = placed && proj ? proj.x(placed.time) : null;
            const py = placed && proj ? proj.y(placed.price) : null;
            const onLast =
              px != null && py != null && Math.hypot((pt.x ?? 0) - px, (pt.y ?? 0) - py) <= api.touchSlop(6);
            if (e.detail >= 2 || onLast) {
              api.finishMulti();
              return;
            }
            draft.points[draft.points.length - 1] = pt;
            draft.points.push({ ...pt });
          }
          api.bumpTick();
          api.redraw();
        }
      }}
      onPointerMove={e => {
        const draft = api.draftRef.current;
        const freehand = brushingRef.current;
        const raw = api.eventPoint(e, !freehand, !freehand);
        api.setHover(raw);
        if (freehand && draft && raw) {
          const last = draft.points[draft.points.length - 1];
          if (last.x != null && last.y != null && raw.x != null && raw.y != null && Math.hypot(raw.x - last.x, raw.y - last.y) > 2) {
            draft.points.push(raw);
          }
        } else if (draft && raw) {
          // The last point of every draft follows the pointer
          draft.points[draft.points.length - 1] = constrained(e, raw);
        }
        api.redraw();
      }}
      onPointerUp={e => {
        const draft = api.draftRef.current;
        if (brushingRef.current && draft) {
          brushingRef.current = false;
          api.draftRef.current = null;
          if (draft.points.length > 1) api.commit(draft);
          else api.redraw();
          return;
        }

        // Press-drag-release places the second point
        const start = pressRef.current;
        pressRef.current = null;
        if (!draft || !start || TOOL_DEFS[draft.type]?.create !== 'n' || draft.points.length !== 2) return;
        const raw = api.eventPoint(e);
        if (!raw || raw.x == null || raw.y == null) return;
        if (Math.hypot(raw.x - start.x, raw.y - start.y) <= 6) return; // a plain click
        draft.points[1] = constrained(e, raw);
        if ((TOOL_DEFS[draft.type].count ?? 2) <= 2) {
          api.draftRef.current = null;
          api.commit(draft);
        } else {
          draft.points.push({ ...draft.points[1] });
          api.bumpTick();
          api.redraw();
        }
      }}
      onClick={e => {
        // Clicks inside the on-chart text field belong to the field
        if (e.target !== e.currentTarget && e.target !== canvasRef.current) return;
        if (!armed) return;
        const tool = api.activeTool();
        const def = TOOL_DEFS[tool];
        // The click that finishes a drawing can land after the tool went back to the cursor
        if (!def || def.group === 'cursors') return;
        const mode = def.create;
        if (mode !== 'one' && mode !== 'text') return;
        const pt = api.eventPoint(e);
        if (!pt) return;
        if (mode === 'one') api.commit({ type: tool, points: [pt] });
        else api.placeText(tool, pt);
      }}
    >
      <canvas id="draw-canvas" ref={canvasRef} />
    </div>
  );
}
