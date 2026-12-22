'use client';

import React from 'react';
import type { DrawingItem } from '@/types/trading';
import { SHAPE_TEXT, TOOL_DEFS } from '@/lib/drawing/tools';
import { IconBack, IconClone, IconFront, IconGear, IconLock, IconText, IconTrash } from './icons';

interface DrawingContextMenuProps {
  x: number;
  y: number;
  drawing: DrawingItem;
  onSettings: () => void;
  onEditText: () => void;
  onClone: () => void;
  onCopy: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onToggleLock: () => void;
  onDelete: () => void;
}

/** Right-click menu on a drawing */
export default function DrawingContextMenu({
  x,
  y,
  drawing,
  onSettings,
  onEditText,
  onClone,
  onCopy,
  onBringToFront,
  onSendToBack,
  onToggleLock,
  onDelete,
}: DrawingContextMenuProps) {
  const def = TOOL_DEFS[drawing.type];
  const item = (icon: React.ReactNode, label: string, onClick: () => void, key?: string, danger = false) => (
    <button type="button" className={`ctx-item ${danger ? 'danger' : ''}`} onClick={onClick}>
      <span className="ctx-icon">{icon}</span>
      <span className="ctx-label">{label}</span>
      {key && <span className="ctx-key">{key}</span>}
    </button>
  );
  return (
    <div
      id="drawing-context-menu"
      style={{ left: x, top: y }}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      <div className="ctx-title">{def?.label || drawing.type}</div>
      {item(<IconGear />, 'Settings…', onSettings)}
      {(def?.text || SHAPE_TEXT[drawing.type]) &&
        !drawing.locked &&
        item(<IconText />, def?.text || drawing.text ? 'Edit text' : 'Add text', onEditText, 'Dbl-click')}
      <div className="ctx-sep" />
      {item(<IconClone />, 'Clone', onClone, 'Ctrl+D')}
      {item(<IconClone />, 'Copy', onCopy, 'Ctrl+C')}
      <div className="ctx-sep" />
      {item(<IconFront />, 'Bring to front', onBringToFront)}
      {item(<IconBack />, 'Send to back', onSendToBack)}
      {item(<IconLock open={!drawing.locked} />, drawing.locked ? 'Unlock' : 'Lock', onToggleLock)}
      <div className="ctx-sep" />
      {item(<IconTrash />, 'Remove', onDelete, 'Del', true)}
    </div>
  );
}
