'use client';

import React, { useEffect, useState } from 'react';
import { GROUP_MENUS, TOOL_DEFS } from '@/config/instruments';

interface LeftDrawingToolbarProps {
  activeTool: string;
  magnetOn: boolean;
  stayInDrawingMode: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  drawingsCount: number;
  hasSelectedDrawing: boolean;
  onSelectTool: (tool: string) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onToggleMagnet: () => void;
  onToggleStayInDrawing: () => void;
  onToggleLockDrawings: () => void;
  onToggleHideDrawings: () => void;
  onDeleteSelected: () => void;
  onClearDrawings: () => void;
  onRemoveVolume: () => void;
}

export default function LeftDrawingToolbar({
  activeTool,
  magnetOn,
  stayInDrawingMode,
  drawingsLocked,
  drawingsHidden,
  drawingsCount,
  hasSelectedDrawing,
  onSelectTool,
  onZoomIn,
  onZoomOut,
  onToggleMagnet,
  onToggleStayInDrawing,
  onToggleLockDrawings,
  onToggleHideDrawings,
  onDeleteSelected,
  onClearDrawings,
  onRemoveVolume,
}: LeftDrawingToolbarProps) {
  const [groupTools, setGroupTools] = useState<Record<string, string>>({
    cursors: 'cursor',
    lines: 'trend',
    fibs: 'fib',
    shapes: 'brush',
    annos: 'text',
    positions: 'longpos',
  });
  const [openFlyout, setOpenFlyout] = useState<{ group: string; top: number } | null>(null);

  useEffect(() => {
    const def = TOOL_DEFS[activeTool];
    if (def && GROUP_MENUS[def.group]) {
      setGroupTools(prev => ({ ...prev, [def.group]: activeTool }));
    }
  }, [activeTool]);

  useEffect(() => {
    const close = () => setOpenFlyout(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const handleToggleFlyout = (e: React.MouseEvent, group: string) => {
    e.stopPropagation();
    if (openFlyout?.group === group) {
      setOpenFlyout(null);
      return;
    }
    const rect = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect();
    const top = rect ? Math.max(44, Math.min(window.innerHeight - 260, rect.top)) : 60;
    setOpenFlyout({ group, top });
  };

  return (
    <>
      <aside id="toolbar">
        {Object.entries(GROUP_MENUS).map(([groupKey, menu]) => {
          const currentToolKey = groupTools[groupKey] || menu.defaultTool;
          const def = TOOL_DEFS[currentToolKey] || TOOL_DEFS[menu.defaultTool];
          const isGroupActive = menu.items.includes(activeTool);
          return (
            <div
              key={groupKey}
              className={`tv-tool-wrap ${openFlyout?.group === groupKey ? 'open' : ''}`}
            >
              <button
                type="button"
                className={`tool-btn ${isGroupActive ? 'active' : ''}`}
                title={def.label}
                onClick={() => onSelectTool(currentToolKey)}
                dangerouslySetInnerHTML={{ __html: def.svg }}
              />
              <button
                type="button"
                className="tool-flyout-arrow"
                title={menu.title}
                onClick={e => handleToggleFlyout(e, groupKey)}
              >
                ▸
              </button>
            </div>
          );
        })}

        <div className="tool-sep" />

        {/* Measure Ruler */}
        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${activeTool === 'measure' ? 'active' : ''}`}
            title="Measure (Shift + Click)"
            onClick={() => onSelectTool('measure')}
            dangerouslySetInnerHTML={{ __html: TOOL_DEFS.measure.svg }}
          />
        </div>

        {/* Zoom In / Out */}
        <div className="tv-tool-wrap">
          <button type="button" className="tool-btn" title="Zoom In" onClick={onZoomIn}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="M15.5 15.5L20 20M10.5 7.5v6M7.5 10.5h6" />
            </svg>
          </button>
        </div>
        <div className="tv-tool-wrap">
          <button type="button" className="tool-btn" title="Zoom Out" onClick={onZoomOut}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="M15.5 15.5L20 20M7.5 10.5h6" />
            </svg>
          </button>
        </div>

        <div className="tool-sep" />

        {/* Magnet Mode */}
        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${magnetOn ? 'on' : ''}`}
            title="Magnet Mode — Snap to OHLC"
            onClick={onToggleMagnet}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M6 4v7a6 6 0 0 0 12 0V4" />
              <path d="M6 4h3.5v5H6zM14.5 4H18v5h-3.5z" />
            </svg>
          </button>
        </div>

        {/* Stay in Drawing Mode */}
        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${stayInDrawingMode ? 'on' : ''}`}
            title="Stay in Drawing Mode"
            onClick={onToggleStayInDrawing}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M15.5 4.5l4 4L8 20H4v-4L15.5 4.5z" />
              <rect x="14" y="14" width="6" height="5" rx="1" />
              <path d="M15.5 14v-1.5a1.5 1.5 0 0 1 3 0V14" />
            </svg>
          </button>
        </div>

        {/* Lock All Drawing Tools */}
        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${drawingsLocked ? 'on' : ''}`}
            title="Lock All Drawing Tools"
            onClick={onToggleLockDrawings}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </button>
        </div>

        {/* Hide All Drawings */}
        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${drawingsHidden ? 'on' : ''}`}
            title="Hide All Drawings"
            onClick={onToggleHideDrawings}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" />
              <circle cx="12" cy="12" r="2.8" />
            </svg>
          </button>
        </div>

        <div className="tool-spacer" />
        <div className="tool-sep" />

        {/* Trash / Remove Objects */}
        <div className={`tv-tool-wrap ${openFlyout?.group === 'trash' ? 'open' : ''}`}>
          <button
            type="button"
            className="tool-btn"
            title="Delete Selected / Remove Objects (Del)"
            onClick={e => {
              if (hasSelectedDrawing) {
                onDeleteSelected();
              } else {
                handleToggleFlyout(e, 'trash');
              }
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13" />
            </svg>
          </button>
          <button
            type="button"
            className="tool-flyout-arrow"
            title="Remove Options"
            onClick={e => handleToggleFlyout(e, 'trash')}
          >
            ▸
          </button>
        </div>
      </aside>

      {openFlyout && (
        <div
          className="tv-flyout-menu"
          style={{ top: openFlyout.top }}
          onClick={e => e.stopPropagation()}
        >
          {openFlyout.group === 'trash' ? (
            <>
              <div className="tv-flyout-section">Remove Objects</div>
              <button
                type="button"
                className="tv-flyout-item"
                onClick={() => {
                  onClearDrawings();
                  setOpenFlyout(null);
                }}
              >
                <span>Remove All Drawings ({drawingsCount})</span>
              </button>
              <button
                type="button"
                className="tv-flyout-item"
                onClick={() => {
                  onRemoveVolume();
                  setOpenFlyout(null);
                }}
              >
                <span>Remove Volume Indicator</span>
              </button>
              <button
                type="button"
                className="tv-flyout-item"
                onClick={() => {
                  onClearDrawings();
                  onRemoveVolume();
                  setOpenFlyout(null);
                }}
              >
                <span>Remove Drawings &amp; Indicators</span>
              </button>
            </>
          ) : (
            (() => {
              const menu = GROUP_MENUS[openFlyout.group];
              if (!menu) return null;
              return (
                <>
                  <div className="tv-flyout-section">{menu.title}</div>
                  {menu.items.map(toolKey => {
                    const def = TOOL_DEFS[toolKey];
                    return (
                      <button
                        key={toolKey}
                        type="button"
                        className={`tv-flyout-item ${activeTool === toolKey ? 'active' : ''}`}
                        onClick={() => {
                          setGroupTools(prev => ({ ...prev, [openFlyout.group]: toolKey }));
                          onSelectTool(toolKey);
                          setOpenFlyout(null);
                        }}
                      >
                        <span dangerouslySetInnerHTML={{ __html: def.svg }} />
                        <span>{def.label}</span>
                        <span className="tv-flyout-shortcut">{def.shortcut}</span>
                      </button>
                    );
                  })}
                </>
              );
            })()
          )}
        </div>
      )}
    </>
  );
}
