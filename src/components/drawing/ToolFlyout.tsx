'use client';

import React from 'react';
import { TOOL_DEFS, shortcutLabel, type ToolGroup } from '@/lib/drawing/tools';
import { IconStar } from './icons';

interface ToolFlyoutProps {
  group: ToolGroup;
  top: number;
  activeTool: string;
  favoriteTools: string[];
  /** cursors can't be favourites */
  allowFavorites: boolean;
  onPick: (tool: string) => void;
  onToggleFavorite: (tool: string) => void;
}

/** A toolbar group's menu: sections of tools with shortcut and favourite star */
export default function ToolFlyout({ group, top, activeTool, favoriteTools, allowFavorites, onPick, onToggleFavorite }: ToolFlyoutProps) {
  return (
    <div className="tv-flyout-menu" style={{ top }} onClick={e => e.stopPropagation()}>
      {group.sections.map(section => (
        <React.Fragment key={section.title}>
          <div className="tv-flyout-section">{section.title}</div>
          {section.items.map(tool => {
            const def = TOOL_DEFS[tool];
            if (!def) return null;
            const fav = favoriteTools.includes(tool);
            return (
              <button
                key={tool}
                type="button"
                className={`tv-flyout-item ${activeTool === tool ? 'active' : ''}`}
                onClick={() => onPick(tool)}
              >
                <span className="tv-flyout-icon" dangerouslySetInnerHTML={{ __html: def.svg }} />
                <span className="tv-flyout-label">{def.label}</span>
                <span className="tv-flyout-shortcut">{shortcutLabel(tool)}</span>
                {allowFavorites && (
                  <span
                    role="button"
                    tabIndex={0}
                    className={`tv-fav-star ${fav ? 'on' : ''}`}
                    title={fav ? 'Remove from favorites' : 'Add to favorites'}
                    onClick={e => {
                      e.stopPropagation();
                      onToggleFavorite(tool);
                    }}
                  >
                    <IconStar filled={fav} />
                  </span>
                )}
              </button>
            );
          })}
        </React.Fragment>
      ))}
    </div>
  );
}
