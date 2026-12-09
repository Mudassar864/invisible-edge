'use client';

import React, { useEffect, useState } from 'react';
import { TOOL_DEFS, TOOL_GROUPS, groupItems, shortcutLabel } from '@/lib/drawing/tools';
import FavoritesBar from './FavoritesBar';
import ToolFlyout from './ToolFlyout';
import { IconStar } from './icons';

interface DrawingToolbarProps {
  activeTool: string;
  magnetOn: boolean;
  /** strong magnet always snaps to O/H/L/C; weak only when close */
  magnetStrong: boolean;
  favoriteTools: string[];
  favoritesVisible: boolean;
  stayInDrawingMode: boolean;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  drawingsCount: number;
  hasSelectedDrawing: boolean;
  onSelectTool: (tool: string) => void;
  onToggleFavorite: (tool: string) => void;
  onToggleFavoritesBar: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onToggleMagnet: () => void;
  onSetMagnetMode: (strong: boolean) => void;
  onToggleStayInDrawing: () => void;
  onToggleLockDrawings: () => void;
  onToggleHideDrawings: () => void;
  onDeleteSelected: () => void;
  onClearDrawings: () => void;
  drawingsListOpen: boolean;
  onToggleDrawingsList: () => void;
}

const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const MagnetIcon = ({ strong }: { strong: boolean }) => (
  <Svg>
    <path d="M8 5v8a6 6 0 0 0 12 0V5" />
    <path d="M8 5h3.5v5H8zM16.5 5H20v5h-3.5z" fill={strong ? 'currentColor' : 'none'} />
  </Svg>
);

/** TradingView-style left drawing toolbar */
export default function DrawingToolbar(props: DrawingToolbarProps) {
  const {
    activeTool,
    magnetOn,
    magnetStrong,
    favoriteTools,
    favoritesVisible,
    stayInDrawingMode,
    drawingsLocked,
    drawingsHidden,
    drawingsCount,
    hasSelectedDrawing,
    onSelectTool,
  } = props;
  const [groupTools, setGroupTools] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(TOOL_GROUPS).map(([k, g]) => [k, g.defaultTool]))
  );
  const [openFlyout, setOpenFlyout] = useState<{ group: string; top: number } | null>(null);

  // The group button shows the last tool used from it
  useEffect(() => {
    const def = TOOL_DEFS[activeTool];
    if (def && TOOL_GROUPS[def.group] && groupItems(TOOL_GROUPS[def.group]).includes(activeTool)) {
      setGroupTools(prev => ({ ...prev, [def.group]: activeTool }));
    }
  }, [activeTool]);

  useEffect(() => {
    const close = () => setOpenFlyout(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const toggleFlyout = (e: React.MouseEvent, group: string, height = 320) => {
    e.stopPropagation();
    if (openFlyout?.group === group) {
      setOpenFlyout(null);
      return;
    }
    const rect = (e.currentTarget as HTMLElement).parentElement?.getBoundingClientRect();
    const top = rect ? Math.max(44, Math.min(window.innerHeight - height, rect.top)) : 60;
    setOpenFlyout({ group, top });
  };

  const simple = (key: string, title: string, active: boolean, onClick: () => void, icon: React.ReactNode) => (
    <div className="tv-tool-wrap" key={key}>
      <button type="button" className={`tool-btn ${active ? 'on' : ''}`} title={title} onClick={onClick}>
        {icon}
      </button>
    </div>
  );

  return (
    <>
      <aside id="toolbar">
        {Object.entries(TOOL_GROUPS).map(([groupKey, group]) => {
          const tool = groupTools[groupKey] || group.defaultTool;
          const def = TOOL_DEFS[tool] || TOOL_DEFS[group.defaultTool];
          const key = shortcutLabel(tool);
          const isActive = groupItems(group).includes(activeTool);
          return (
            <div key={groupKey} className={`tv-tool-wrap ${openFlyout?.group === groupKey ? 'open' : ''}`}>
              <button
                type="button"
                className={`tool-btn ${isActive ? 'active' : ''}`}
                title={key ? `${def.label} (${key})` : def.label}
                onClick={() => onSelectTool(tool)}
                dangerouslySetInnerHTML={{ __html: def.svg }}
              />
              <button type="button" className="tool-flyout-arrow" title={group.title} onClick={e => toggleFlyout(e, groupKey, 420)}>
                <svg width="6" height="8" viewBox="0 0 6 8" fill="currentColor">
                  <path d="M1 0l5 4-5 4z" />
                </svg>
              </button>
            </div>
          );
        })}

        <div className="tool-sep" />

        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${activeTool === 'measure' ? 'active' : ''}`}
            title="Measure (Shift + Click)"
            onClick={() => onSelectTool('measure')}
            dangerouslySetInnerHTML={{ __html: TOOL_DEFS.measure.svg }}
          />
        </div>
        {simple('zin', 'Zoom In', false, props.onZoomIn, (
          <Svg>
            <circle cx="12.5" cy="12.5" r="6.5" />
            <path d="M17.5 17.5L22 22M12.5 9.5v6M9.5 12.5h6" />
          </Svg>
        ))}
        {simple('zout', 'Zoom Out', false, props.onZoomOut, (
          <Svg>
            <circle cx="12.5" cy="12.5" r="6.5" />
            <path d="M17.5 17.5L22 22M9.5 12.5h6" />
          </Svg>
        ))}

        <div className="tool-sep" />

        {/* Magnet: click toggles, the menu picks weak / strong */}
        <div className={`tv-tool-wrap ${openFlyout?.group === 'magnet' ? 'open' : ''}`}>
          <button
            type="button"
            className={`tool-btn ${magnetOn ? 'on' : ''}`}
            title={`${magnetStrong ? 'Strong' : 'Weak'} Magnet ${magnetOn ? 'on' : 'off'} (hold Ctrl to snap once)`}
            onClick={props.onToggleMagnet}
          >
            <MagnetIcon strong={magnetStrong} />
          </button>
          <button type="button" className="tool-flyout-arrow" title="Magnet mode" onClick={e => toggleFlyout(e, 'magnet', 120)}>
            <svg width="6" height="8" viewBox="0 0 6 8" fill="currentColor">
              <path d="M1 0l5 4-5 4z" />
            </svg>
          </button>
        </div>
        {simple('stay', 'Stay in Drawing Mode', stayInDrawingMode, props.onToggleStayInDrawing, (
          <Svg>
            <path d="M16.5 5.5l4 4L10 20H6v-4z" />
            <rect x="16" y="17" width="7" height="6" rx="1" />
            <path d="M17.5 17v-1.5a2 2 0 0 1 4 0V17" />
          </Svg>
        ))}
        {simple('lock', 'Lock All Drawing Tools', drawingsLocked, props.onToggleLockDrawings, (
          <Svg>
            <rect x="7" y="12" width="14" height="10" rx="2" />
            <path d="M10 12V9a4 4 0 0 1 8 0v3" />
          </Svg>
        ))}
        {simple('hide', drawingsHidden ? 'Show All Drawings' : 'Hide All Drawings', drawingsHidden, props.onToggleHideDrawings, (
          <Svg>
            <path d="M4 14s3.8-6.5 10-6.5S24 14 24 14s-3.8 6.5-10 6.5S4 14 4 14z" />
            <circle cx="14" cy="14" r="2.8" />
            {drawingsHidden && <path d="M5 23L23 5" />}
          </Svg>
        ))}
        <div className="tv-tool-wrap">
          <button
            type="button"
            className={`tool-btn ${favoritesVisible && favoriteTools.length ? 'on' : ''}`}
            title={favoriteTools.length ? 'Show / Hide Favorites Toolbar' : 'Favorites: star tools in any menu to add them'}
            onClick={props.onToggleFavoritesBar}
          >
            <IconStar filled={favoritesVisible && favoriteTools.length > 0} />
          </button>
        </div>

        <div className="tool-spacer" />
        <div className="tool-sep" />

        <button
          type="button"
          className={`tool-btn ${props.drawingsListOpen ? 'active' : ''}`}
          title="Drawings list: every drawing on every symbol, click one to go to it"
          aria-pressed={props.drawingsListOpen}
          onClick={props.onToggleDrawingsList}
        >
          <Svg>
            <path d="M10 8h12M10 14h12M10 20h12" />
            <circle cx="6" cy="8" r="1.2" fill="currentColor" stroke="none" />
            <circle cx="6" cy="14" r="1.2" fill="currentColor" stroke="none" />
            <circle cx="6" cy="20" r="1.2" fill="currentColor" stroke="none" />
          </Svg>
        </button>

        <div className={`tv-tool-wrap ${openFlyout?.group === 'trash' ? 'open' : ''}`}>
          <button
            type="button"
            className="tool-btn"
            title="Remove Selected / Remove Objects (Del)"
            onClick={e => (hasSelectedDrawing ? props.onDeleteSelected() : toggleFlyout(e, 'trash', 160))}
          >
            <Svg>
              <path d="M6 8h16M11 8V5.5h6V8M8.5 8l1 14h9l1-14M12 12v6M16 12v6" />
            </Svg>
          </button>
          <button type="button" className="tool-flyout-arrow" title="Remove Options" onClick={e => toggleFlyout(e, 'trash', 160)}>
            <svg width="6" height="8" viewBox="0 0 6 8" fill="currentColor">
              <path d="M1 0l5 4-5 4z" />
            </svg>
          </button>
        </div>
      </aside>

      {openFlyout && openFlyout.group === 'trash' && (
        <div className="tv-flyout-menu" style={{ top: openFlyout.top }} onClick={e => e.stopPropagation()}>
          <div className="tv-flyout-section">Remove Objects</div>
          {[
            [`Remove ${drawingsCount} Drawing${drawingsCount === 1 ? '' : 's'}`, () => props.onClearDrawings()],
          ].map(([label, fn]) => (
            <button
              key={label as string}
              type="button"
              className="tv-flyout-item"
              onClick={() => {
                (fn as () => void)();
                setOpenFlyout(null);
              }}
            >
              <span>{label as string}</span>
            </button>
          ))}
        </div>
      )}

      {openFlyout && openFlyout.group === 'magnet' && (
        <div className="tv-flyout-menu" style={{ top: openFlyout.top }} onClick={e => e.stopPropagation()}>
          <div className="tv-flyout-section">Magnet</div>
          {[
            [false, 'Weak Magnet', 'Snaps when the pointer is near a candle’s O/H/L/C'],
            [true, 'Strong Magnet', 'Always snaps to the nearest O/H/L/C'],
          ].map(([strong, label, hint]) => (
            <button
              key={label as string}
              type="button"
              className={`tv-flyout-item ${magnetOn && magnetStrong === strong ? 'active' : ''}`}
              title={hint as string}
              onClick={() => {
                props.onSetMagnetMode(strong as boolean);
                setOpenFlyout(null);
              }}
            >
              <span className="tv-flyout-icon">
                <MagnetIcon strong={strong as boolean} />
              </span>
              <span className="tv-flyout-label">{label as string}</span>
            </button>
          ))}
        </div>
      )}

      {openFlyout && TOOL_GROUPS[openFlyout.group] && (
        <ToolFlyout
          group={TOOL_GROUPS[openFlyout.group]}
          top={openFlyout.top}
          activeTool={activeTool}
          favoriteTools={favoriteTools}
          allowFavorites={openFlyout.group !== 'cursors'}
          onPick={tool => {
            setGroupTools(prev => ({ ...prev, [openFlyout.group]: tool }));
            onSelectTool(tool);
            setOpenFlyout(null);
          }}
          onToggleFavorite={props.onToggleFavorite}
        />
      )}

      {favoritesVisible && <FavoritesBar tools={favoriteTools} activeTool={activeTool} onSelectTool={onSelectTool} />}
    </>
  );
}
