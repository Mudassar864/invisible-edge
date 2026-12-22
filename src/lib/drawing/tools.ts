/**
 * Drawing-tool catalog, laid out like TradingView's left toolbar: every tool's name,
 * group, icon, how it is created (clicks / points) and its keyboard shortcut.
 */

import type { TextHAlign, TextVAlign } from '@/types/trading';

export type CreateMode = 'one' | 'text' | 'n' | 'multi' | 'free' | 'rr';

export interface ToolDef {
  label: string;
  group: string;
  svg: string;
  create: CreateMode;
  /** number of clicks for 'n' tools */
  count?: number;
  /** keyboard shortcut, matched on KeyboardEvent.code */
  key?: { code: string; alt?: boolean; shift?: boolean };
  /** what Shift does while placing / dragging a point */
  shift?: 'angle' | 'square';
  /** the tool has an area fill (fill colour / opacity apply) */
  fill?: boolean;
  /** the tool carries text */
  text?: boolean;
  /** colour used instead of the default drawing colour */
  defaultColor?: string;
  /** point names shown in the coordinates dialog */
  pointNames?: string[];
}

/** TradingView-style 28px outline icon */
const I = (body: string) =>
  `<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
/** anchor point marker */
const o = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="1.9" fill="currentColor" stroke="none"/>`;

export const TOOL_DEFS: Record<string, ToolDef> = {
  // Cursors
  cursor: { label: 'Cross', group: 'cursors', create: 'one', svg: I('<path d="M14 5v6.5M14 16.5V23M5 14h6.5M16.5 14H23"/>') },
  dot: { label: 'Dot', group: 'cursors', create: 'one', svg: I('<circle cx="14" cy="14" r="2.6" fill="currentColor" stroke="none"/>') },
  arrowCursor: { label: 'Arrow', group: 'cursors', create: 'one', svg: I('<path d="M9 5l11 10-5.2.6 3 6.2-2.2 1.1-3-6.3L9 20.5z"/>') },
  eraser: { label: 'Eraser', group: 'cursors', create: 'one', svg: I('<path d="M17.5 5.5l5 5L13 20H8.5l-3-3z"/><path d="M11 12l5 5M8.5 22.5H22"/>') },

  // Lines
  trend: { label: 'Trend Line', group: 'lines', create: 'n', count: 2, shift: 'angle', key: { code: 'KeyT', alt: true }, svg: I(`<path d="M7 21L21 7"/>${o(7, 21)}${o(21, 7)}`) },
  ray: { label: 'Ray', group: 'lines', create: 'n', count: 2, shift: 'angle', svg: I(`<path d="M7 21L24 4"/>${o(7, 21)}${o(14, 14)}`) },
  infoline: { label: 'Info Line', group: 'lines', create: 'n', count: 2, shift: 'angle', svg: I(`<path d="M6 22L20 8"/><rect x="15" y="17" width="9" height="6" rx="1"/>${o(6, 22)}${o(20, 8)}`) },
  extline: { label: 'Extended Line', group: 'lines', create: 'n', count: 2, shift: 'angle', svg: I(`<path d="M3 25L25 3"/>${o(10, 18)}${o(18, 10)}`) },
  trendangle: { label: 'Trend Angle', group: 'lines', create: 'n', count: 2, shift: 'angle', svg: I(`<path d="M6 21L21 8M6 21h16"/><path d="M14 21a8 8 0 0 0-1.6-4.9"/>${o(6, 21)}${o(21, 8)}`) },
  hline: { label: 'Horizontal Line', group: 'lines', create: 'one', key: { code: 'KeyH', alt: true }, svg: I(`<path d="M3 14h22"/>${o(14, 14)}`) },
  hray: { label: 'Horizontal Ray', group: 'lines', create: 'one', key: { code: 'KeyJ', alt: true }, svg: I(`<path d="M8 14h17"/>${o(8, 14)}`) },
  vline: { label: 'Vertical Line', group: 'lines', create: 'one', key: { code: 'KeyV', alt: true }, svg: I(`<path d="M14 3v22"/>${o(14, 14)}`) },
  crossline: { label: 'Cross Line', group: 'lines', create: 'one', key: { code: 'KeyC', alt: true }, svg: I(`<path d="M3 14h22M14 3v22"/>${o(14, 14)}`) },

  // Channels
  channel: { label: 'Parallel Channel', group: 'lines', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M4 16L18 6M10 23L24 13"/><path d="M7 19.5L21 9.5" stroke-dasharray="2 2"/>${o(4, 16)}${o(18, 6)}${o(24, 13)}`) },
  flatchannel: { label: 'Flat Top/Bottom', group: 'lines', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M4 21L23 11M4 7h20"/>${o(4, 21)}${o(23, 11)}${o(14, 7)}`) },
  disjoint: { label: 'Disjoint Channel', group: 'lines', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M4 8l19 5M4 22l19-7"/>${o(4, 8)}${o(23, 13)}${o(4, 22)}`) },

  // Pitchforks
  pitchfork: { label: 'Pitchfork', group: 'lines', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M4 14h21M11 7h14M11 21h14M11 7v14"/>${o(4, 14)}${o(11, 7)}${o(11, 21)}`) },
  schiff: { label: 'Schiff Pitchfork', group: 'lines', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M4 18L25 14M12 7h13M12 21h13M12 7v14"/>${o(4, 18)}${o(12, 7)}${o(12, 21)}`) },
  modschiff: { label: 'Modified Schiff Pitchfork', group: 'lines', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M7 12l18 2M14 7h11M14 21h11M14 7v14"/>${o(4, 17)}${o(14, 7)}${o(14, 21)}`) },

  // Fibonacci
  fib: { label: 'Fib Retracement', group: 'fibs', create: 'n', count: 2, fill: true, key: { code: 'KeyF', alt: true }, svg: I(`<path d="M4 6h20M4 11h20M4 16h20M4 22h20"/>${o(6, 6)}${o(22, 22)}`) },
  fibext: { label: 'Trend-Based Fib Extension', group: 'fibs', create: 'n', count: 3, fill: true, key: { code: 'KeyE', alt: true, shift: true }, svg: I(`<path d="M3 23l5-10 5 6"/><path d="M15 6h10M15 11h10M15 16h10" stroke-dasharray="2 1.6"/>${o(3, 23)}${o(8, 13)}${o(13, 19)}`) },
  fibchannel: { label: 'Fib Channel', group: 'fibs', create: 'n', count: 3, fill: true, svg: I(`<path d="M3 17L15 6M7 21L19 10M11 25L23 14"/>${o(3, 17)}${o(15, 6)}${o(23, 14)}`) },
  fibtimezone: { label: 'Fib Time Zone', group: 'fibs', create: 'n', count: 2, svg: I('<path d="M4 4v20M7 4v20M10 4v20M15 4v20M23 4v20"/>') },
  fibfan: { label: 'Fib Speed Resistance Fan', group: 'fibs', create: 'n', count: 2, fill: true, svg: I(`<path d="M5 23L24 5M5 23L24 10M5 23L24 15M5 23L24 20M5 23L15 5"/>${o(5, 23)}`) },

  // Gann
  gannbox: { label: 'Gann Box', group: 'fibs', create: 'n', count: 2, shift: 'square', fill: true, svg: I('<rect x="4" y="6" width="20" height="16"/><path d="M9 6v16M14 6v16M19 6v16M4 10h20M4 14h20M4 18h20" stroke-width="0.8"/>') },
  gannfan: { label: 'Gann Fan', group: 'fibs', create: 'n', count: 2, fill: true, svg: I(`<path d="M5 23L9 4M5 23L15 4M5 23L24 4M5 23L24 11M5 23L24 17"/>${o(5, 23)}`) },

  // Patterns
  xabcd: { label: 'XABCD Pattern', group: 'patterns', create: 'n', count: 5, shift: 'angle', fill: true, pointNames: ['X', 'A', 'B', 'C', 'D'], svg: I(`<path d="M3 20L8 7l5 9 6-7 6 13"/><path d="M3 20l10-4M13 16l12 6" stroke-dasharray="2 1.6"/>`) },
  abcd: { label: 'ABCD Pattern', group: 'patterns', create: 'n', count: 4, shift: 'angle', pointNames: ['A', 'B', 'C', 'D'], svg: I(`<path d="M4 21l6-13 7 8 7-11"/><path d="M4 21l13-5M10 8l14-3" stroke-dasharray="2 1.6"/>`) },
  trianglepattern: { label: 'Triangle Pattern', group: 'patterns', create: 'n', count: 4, shift: 'angle', fill: true, pointNames: ['A', 'B', 'C', 'D'], svg: I('<path d="M3 5l22 8M3 23l22-8"/><path d="M4 6l5 15 6-12 5 9"/>') },
  hs: { label: 'Head and Shoulders', group: 'patterns', create: 'n', count: 7, shift: 'angle', fill: true, pointNames: ['Start', 'Left shoulder', 'Neckline 1', 'Head', 'Neckline 2', 'Right shoulder', 'End'], svg: I('<path d="M2 21l4-8 3 4 5-12 5 12 3-4 4 8"/><path d="M5 17h18" stroke-dasharray="2 1.6"/>') },
  elliott5: { label: 'Elliott Impulse Wave (12345)', group: 'patterns', create: 'n', count: 6, shift: 'angle', pointNames: ['0', '1', '2', '3', '4', '5'], svg: I('<path d="M3 23l4-9 3 4 7-13 3 6 5-8"/>') },
  elliott3: { label: 'Elliott Correction Wave (ABC)', group: 'patterns', create: 'n', count: 4, shift: 'angle', pointNames: ['0', 'A', 'B', 'C'], svg: I('<path d="M4 5l7 14 5-7 8 12"/>') },

  // Forecasting & measurers
  longpos: { label: 'Long Position', group: 'positions', create: 'rr', key: { code: 'KeyL', alt: true, shift: true }, svg: I('<rect x="5" y="5" width="18" height="9" fill="rgba(8,153,129,0.3)" stroke="none"/><rect x="5" y="14" width="18" height="8" fill="rgba(242,54,69,0.3)" stroke="none"/><path d="M4 14h20"/>') },
  shortpos: { label: 'Short Position', group: 'positions', create: 'rr', key: { code: 'KeyS', alt: true, shift: true }, svg: I('<rect x="5" y="5" width="18" height="8" fill="rgba(242,54,69,0.3)" stroke="none"/><rect x="5" y="13" width="18" height="9" fill="rgba(8,153,129,0.3)" stroke="none"/><path d="M4 13h20"/>') },
  daterange: { label: 'Date Range', group: 'positions', create: 'n', count: 2, fill: true, defaultColor: '#2962ff', svg: I('<path d="M5 5v18M23 5v18M8 14h12M17 11l3 3-3 3"/>') },
  pricerange: { label: 'Price Range', group: 'positions', create: 'n', count: 2, fill: true, defaultColor: '#2962ff', svg: I('<path d="M5 5h18M5 23h18M14 8v12M11 17l3 3 3-3"/>') },
  datepricerange: { label: 'Date and Price Range', group: 'positions', create: 'n', count: 2, fill: true, svg: I('<rect x="5" y="6" width="18" height="16" rx="1"/><path d="M14 9v10M9 14h10M11.5 11.5L14 9l2.5 2.5M16.5 11.5L19 14l-2.5 2.5"/>') },
  /** the ruler: a temporary date & price measurement that the next click clears (not saved) */
  measure: { label: 'Measure', group: 'positions', create: 'n', count: 2, svg: I('<rect x="5" y="6" width="18" height="16" rx="1"/><path d="M14 9v10M9 14h10M11.5 11.5L14 9l2.5 2.5M16.5 11.5L19 14l-2.5 2.5"/>') },

  // Brushes, arrows, shapes
  brush: { label: 'Brush', group: 'shapes', create: 'free', key: { code: 'KeyB', alt: true, shift: true }, svg: I('<path d="M19 4l5 5-9 9-5 1 1-5z"/><path d="M5 20c2-2 4-1.5 5 .2.8 1.5-.5 3.6-3 3.6-2 0-3-1.5-2-3.8z"/>') },
  highlighter: { label: 'Highlighter', group: 'shapes', create: 'free', defaultColor: '#f2b94b', svg: I('<path d="M16 5l6 6-8 8H8v-6z"/><path d="M5 23h11" stroke-width="2.4"/>') },
  arrowMarker: { label: 'Arrow', group: 'shapes', create: 'n', count: 2, shift: 'angle', svg: I('<path d="M5 23L22 6M14 6h8v8"/>') },
  arrowup: { label: 'Arrow Mark Up', group: 'shapes', create: 'one', defaultColor: '#089981', svg: I('<path d="M14 5l7 8h-4v9h-6v-9H7z"/>') },
  arrowdown: { label: 'Arrow Mark Down', group: 'shapes', create: 'one', defaultColor: '#f23645', svg: I('<path d="M14 23l7-8h-4V6h-6v9H7z"/>') },
  rect: { label: 'Rectangle', group: 'shapes', create: 'n', count: 2, shift: 'square', fill: true, key: { code: 'KeyR', alt: true, shift: true }, svg: I(`<rect x="5" y="7" width="18" height="14"/>${o(5, 7)}${o(23, 21)}`) },
  circle: { label: 'Circle', group: 'shapes', create: 'n', count: 2, fill: true, svg: I(`<circle cx="14" cy="14" r="9"/>${o(14, 14)}${o(23, 14)}`) },
  ellipse: { label: 'Ellipse', group: 'shapes', create: 'n', count: 2, shift: 'square', fill: true, key: { code: 'KeyO', alt: true, shift: true }, svg: I('<ellipse cx="14" cy="14" rx="10" ry="6.5"/>') },
  triangle: { label: 'Triangle', group: 'shapes', create: 'n', count: 3, shift: 'angle', fill: true, svg: I(`<path d="M14 5l10 17H4z"/>${o(14, 5)}${o(24, 22)}${o(4, 22)}`) },
  arc: { label: 'Arc', group: 'shapes', create: 'n', count: 3, fill: true, svg: I(`<path d="M4 21Q14 1 24 21z"/>${o(4, 21)}${o(24, 21)}${o(14, 11)}`) },
  curve: { label: 'Curve', group: 'shapes', create: 'n', count: 3, svg: I(`<path d="M4 21Q12 1 24 16"/>${o(4, 21)}${o(24, 16)}`) },
  path: { label: 'Path', group: 'shapes', create: 'multi', shift: 'angle', key: { code: 'KeyP', alt: true, shift: true }, svg: I(`<path d="M3 19l6-8 5 5 7-10"/><path d="M17 6h4v4"/>${o(3, 19)}${o(9, 11)}${o(14, 16)}`) },
  polyline: { label: 'Polyline', group: 'shapes', create: 'multi', shift: 'angle', fill: true, svg: I(`<path d="M4 18l4-12 10 3 5 11z"/>${o(4, 18)}${o(8, 6)}${o(18, 9)}${o(23, 20)}`) },

  // Annotations
  text: { label: 'Text', group: 'annos', create: 'text', text: true, key: { code: 'KeyT', alt: true, shift: true }, svg: I('<path d="M7 7h14M14 7v15M11 22h6"/>') },
  callout: { label: 'Callout', group: 'annos', create: 'text', text: true, svg: I('<path d="M5 5h18v12H12l-5 5v-5H5z"/>') },
  pricelabel: { label: 'Price Label', group: 'annos', create: 'one', svg: I('<path d="M4 14l5-6h15v12H9z"/><circle cx="9.5" cy="14" r="1.3"/>') },
  pricenote: { label: 'Price Note', group: 'annos', create: 'n', count: 2, svg: I(`<path d="M5 22l7-8"/><rect x="11" y="7" width="13" height="7" rx="1"/>${o(5, 22)}`) },
  flag: { label: 'Flag Mark', group: 'annos', create: 'one', defaultColor: '#f23645', svg: I('<path d="M8 24V4M8 5h12l-3 4 3 4H8"/>') },
};

export interface ToolGroup {
  title: string;
  defaultTool: string;
  sections: { title: string; items: string[] }[];
}

/** Left-toolbar groups and their flyout sections (TradingView order) */
export const TOOL_GROUPS: Record<string, ToolGroup> = {
  cursors: { title: 'Cursors', defaultTool: 'cursor', sections: [{ title: 'Cursors', items: ['cursor', 'dot', 'arrowCursor', 'eraser'] }] },
  lines: {
    title: 'Trend Line Tools',
    defaultTool: 'trend',
    sections: [
      { title: 'Lines', items: ['trend', 'ray', 'infoline', 'extline', 'trendangle', 'hline', 'hray', 'vline', 'crossline'] },
      { title: 'Channels', items: ['channel', 'flatchannel', 'disjoint'] },
      { title: 'Pitchforks', items: ['pitchfork', 'schiff', 'modschiff'] },
    ],
  },
  fibs: {
    title: 'Gann and Fibonacci Tools',
    defaultTool: 'fib',
    sections: [
      { title: 'Fibonacci', items: ['fib', 'fibext', 'fibchannel', 'fibtimezone', 'fibfan'] },
      { title: 'Gann', items: ['gannbox', 'gannfan'] },
    ],
  },
  patterns: {
    title: 'Patterns',
    defaultTool: 'xabcd',
    sections: [
      { title: 'Chart Patterns', items: ['xabcd', 'abcd', 'trianglepattern', 'hs'] },
      { title: 'Elliott Waves', items: ['elliott5', 'elliott3'] },
    ],
  },
  positions: {
    title: 'Forecasting and Measurement Tools',
    defaultTool: 'longpos',
    sections: [
      { title: 'Forecasting', items: ['longpos', 'shortpos'] },
      { title: 'Measurers', items: ['daterange', 'pricerange', 'datepricerange'] },
    ],
  },
  shapes: {
    title: 'Geometric Shapes',
    defaultTool: 'brush',
    sections: [
      { title: 'Brushes', items: ['brush', 'highlighter'] },
      { title: 'Arrows', items: ['arrowMarker', 'arrowup', 'arrowdown'] },
      { title: 'Shapes', items: ['rect', 'circle', 'ellipse', 'triangle', 'arc', 'curve', 'path', 'polyline'] },
    ],
  },
  annos: {
    title: 'Annotation Tools',
    defaultTool: 'text',
    sections: [{ title: 'Text & Notes', items: ['text', 'callout', 'pricelabel', 'pricenote', 'flag'] }],
  },
};

export const groupItems = (g: ToolGroup) => g.sections.flatMap(s => s.items);

/** Channel-style tools stored as [p1, p2, p1 shifted by the width] */
export const CHANNEL_TOOLS = new Set(['channel', 'fibchannel']);
/** Rectangle-like tools edited with 8 box handles */
export const BOX_TOOLS = new Set(['rect', 'ellipse']);

/** Lines and shapes you can write on, and how the text is placed */
export const SHAPE_TEXT: Record<string, 'line' | 'box'> = {
  trend: 'line',
  ray: 'line',
  infoline: 'line',
  extline: 'line',
  trendangle: 'line',
  hline: 'line',
  hray: 'line',
  vline: 'line',
  arrowMarker: 'line',
  rect: 'box',
  ellipse: 'box',
  circle: 'box',
  triangle: 'box',
};

/** Where text goes on a tool until the user aligns it */
export function defaultTextAlign(type: string): { hAlign: TextHAlign; vAlign: TextVAlign } {
  if (SHAPE_TEXT[type] === 'box') return { hAlign: 'center', vAlign: 'middle' };
  if (type === 'vline') return { hAlign: 'right', vAlign: 'top' };
  // The info line's own stats already sit above it
  return { hAlign: 'center', vAlign: type === 'infoline' ? 'bottom' : 'top' };
}

/** Human-readable shortcut, e.g. "Alt+Shift+R" */
export function shortcutLabel(tool: string): string {
  const k = TOOL_DEFS[tool]?.key;
  if (!k) return tool === 'measure' ? 'Shift+Click' : tool === 'cursor' ? 'Esc' : '';
  return `${k.alt ? 'Alt+' : ''}${k.shift ? 'Shift+' : ''}${k.code.replace(/^Key|^Digit/, '')}`;
}

/** Tool matching a keydown, if any */
export function toolForShortcut(e: {
  code: string;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): string | null {
  if (e.ctrlKey || e.metaKey) return null;
  for (const [tool, def] of Object.entries(TOOL_DEFS)) {
    const k = def.key;
    if (k && k.code === e.code && !!k.alt === e.altKey && !!k.shift === e.shiftKey) return tool;
  }
  return null;
}
