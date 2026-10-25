import { InstrumentConfig, InstrumentId, TimeframeId } from '@/types/trading';

export const INSTRUMENT_LIST: InstrumentConfig[] = [
  { id: 'xauusd', label: 'XAU/USD (Gold)', precision: 3, minMove: 0.001, contractSize: 100, unitName: 'oz', pipSize: 0.1, pipLabel: 'pips' },
  { id: 'eurusd', label: 'EUR/USD', precision: 5, minMove: 0.00001, contractSize: 100000, unitName: 'EUR', pipSize: 0.0001, pipLabel: 'pips' },
  { id: 'gbpusd', label: 'GBP/USD', precision: 5, minMove: 0.00001, contractSize: 100000, unitName: 'GBP', pipSize: 0.0001, pipLabel: 'pips' },
  { id: 'usdjpy', label: 'USD/JPY', precision: 3, minMove: 0.001, contractSize: 1000, unitName: 'USD', pipSize: 0.01, pipLabel: 'pips' },
  { id: 'audusd', label: 'AUD/USD', precision: 5, minMove: 0.00001, contractSize: 100000, unitName: 'AUD', pipSize: 0.0001, pipLabel: 'pips' },
  { id: 'usdcad', label: 'USD/CAD', precision: 5, minMove: 0.00001, contractSize: 100000, unitName: 'USD', pipSize: 0.0001, pipLabel: 'pips' },
  { id: 'usatechidxusd', label: 'US Tech 100 (NAS100)', precision: 2, minMove: 0.01, contractSize: 10, unitName: 'idx', pipSize: 1, pipLabel: 'pts' },
  { id: 'usa500idxusd', label: 'US SPX 500 (S&P 500)', precision: 2, minMove: 0.01, contractSize: 10, unitName: 'idx', pipSize: 1, pipLabel: 'pts' },
  { id: 'btcusd', label: 'BTC/USD (Bitcoin)', precision: 2, minMove: 0.01, contractSize: 1, unitName: 'BTC', pipSize: 1, pipLabel: 'pts' },
  { id: 'ethusd', label: 'ETH/USD (Ethereum)', precision: 2, minMove: 0.01, contractSize: 10, unitName: 'ETH', pipSize: 0.1, pipLabel: 'pts' },
];

export const PRECISION_MAP: Record<InstrumentId, InstrumentConfig> = INSTRUMENT_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<InstrumentId, InstrumentConfig>
);

export const TIMEFRAME_SECONDS: Record<TimeframeId, number> = {
  m1: 60,
  m3: 180,
  m5: 300,
  m15: 900,
  m30: 1800,
  h1: 3600,
  h2: 7200,
  h4: 14400,
  d1: 86400,
};

export function isInstrumentId(value: unknown): value is InstrumentId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PRECISION_MAP, value);
}

export function isTimeframeId(value: unknown): value is TimeframeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, value);
}

export const TIMEFRAME_BUTTONS: { id: TimeframeId; label: string }[] = [
  { id: 'm1', label: '1m' },
  { id: 'm3', label: '3m' },
  { id: 'm5', label: '5m' },
  { id: 'm15', label: '15m' },
  { id: 'm30', label: '30m' },
  { id: 'h1', label: '1H' },
  { id: 'h2', label: '2H' },
  { id: 'h4', label: '4H' },
  { id: 'd1', label: '1D' },
];

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export interface ToolDef {
  group: string;
  label: string;
  shortcut: string;
  svg: string;
}

export const TOOL_DEFS: Record<string, ToolDef> = {
  cursor: {
    group: 'cursors',
    label: 'Crosshair',
    shortcut: 'Esc',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3v7M12 14v7M3 12h7M14 12h7"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
  },
  dot: {
    group: 'cursors',
    label: 'Dot Cursor',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="3.2"/></svg>',
  },
  arrowCursor: {
    group: 'cursors',
    label: 'Arrow',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 3l5.2 16.2 2.4-6 6-2.2z"/></svg>',
  },
  eraser: {
    group: 'cursors',
    label: 'Eraser (Click drawing to delete)',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M16 4l4 4-9 9H7l-3-3 12-10zM7 17h13"/></svg>',
  },

  trend: {
    group: 'lines',
    label: 'Trend Line',
    shortcut: 'Alt+T',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 18L20 6"/><circle cx="4" cy="18" r="2" fill="currentColor"/><circle cx="20" cy="6" r="2" fill="currentColor"/></svg>',
  },
  ray: {
    group: 'lines',
    label: 'Ray',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 18L20 6"/><circle cx="4" cy="18" r="2" fill="currentColor"/><path d="M15 5h5v5"/></svg>',
  },
  extline: {
    group: 'lines',
    label: 'Extended Line',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 19.5L22 4.5"/><circle cx="8" cy="15" r="2" fill="currentColor"/><circle cx="16" cy="9" r="2" fill="currentColor"/></svg>',
  },
  infoline: {
    group: 'lines',
    label: 'Info Line',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 18L20 6"/><rect x="9" y="4" width="6" height="4" rx="1"/><circle cx="4" cy="18" r="2" fill="currentColor"/></svg>',
  },
  hline: {
    group: 'lines',
    label: 'Horizontal Line',
    shortcut: 'Alt+H',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12h18"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
  },
  hray: {
    group: 'lines',
    label: 'Horizontal Ray',
    shortcut: 'Alt+J',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 12h16"/><circle cx="5" cy="12" r="2" fill="currentColor"/></svg>',
  },
  vline: {
    group: 'lines',
    label: 'Vertical Line',
    shortcut: 'Alt+V',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v18"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
  },
  crossline: {
    group: 'lines',
    label: 'Cross Line',
    shortcut: 'Alt+C',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12h18M12 3v18"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
  },
  channel: {
    group: 'lines',
    label: 'Parallel Channel',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 16L19 5M5 20L21 9"/><circle cx="3" cy="16" r="1.8" fill="currentColor"/><circle cx="19" cy="5" r="1.8" fill="currentColor"/></svg>',
  },

  fib: {
    group: 'fibs',
    label: 'Fib Retracement',
    shortcut: 'Alt+F',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 5h18M3 9.5h18M3 14h18M3 19h18"/><circle cx="6" cy="5" r="1.6" fill="currentColor"/><circle cx="18" cy="19" r="1.6" fill="currentColor"/></svg>',
  },
  fibext: {
    group: 'fibs',
    label: 'Trend-Based Fib Extension',
    shortcut: 'Alt+Shift+E',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 20l5-9 4 5"/><path d="M13 4h8M13 8h8M13 12h8" stroke-dasharray="2 1.5"/><circle cx="3" cy="20" r="1.6" fill="currentColor"/><circle cx="8" cy="11" r="1.6" fill="currentColor"/><circle cx="12" cy="16" r="1.6" fill="currentColor"/></svg>',
  },

  brush: {
    group: 'shapes',
    label: 'Brush',
    shortcut: 'Alt+Shift+B',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M18 3l3 3-9 9-4 1 1-4 9-9z"/><path d="M4 19c1.5-2 3.5-2 5-1s1 3-1 4-4 0-4-3z"/></svg>',
  },
  highlighter: {
    group: 'shapes',
    label: 'Highlighter',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 4l5 5-8 8H7v-5l8-8z"/><path d="M4 20h8"/></svg>',
  },
  rect: {
    group: 'shapes',
    label: 'Rectangle',
    shortcut: 'Alt+Shift+R',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="6" width="16" height="12" rx="1"/><circle cx="4" cy="6" r="1.8" fill="currentColor"/><circle cx="20" cy="18" r="1.8" fill="currentColor"/></svg>',
  },
  ellipse: {
    group: 'shapes',
    label: 'Ellipse / Circle',
    shortcut: 'Alt+Shift+O',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><ellipse cx="12" cy="12" rx="8" ry="5.5"/></svg>',
  },
  path: {
    group: 'shapes',
    label: 'Path',
    shortcut: 'Alt+Shift+P',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 18l6-8 5 5 6-9"/><path d="M16 6h4v4"/><circle cx="3" cy="18" r="1.6" fill="currentColor"/><circle cx="9" cy="10" r="1.6" fill="currentColor"/><circle cx="14" cy="15" r="1.6" fill="currentColor"/></svg>',
  },
  polyline: {
    group: 'shapes',
    label: 'Polyline',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 17l4-11 9 3 3 9z"/><circle cx="4" cy="17" r="1.6" fill="currentColor"/><circle cx="8" cy="6" r="1.6" fill="currentColor"/><circle cx="17" cy="9" r="1.6" fill="currentColor"/><circle cx="20" cy="18" r="1.6" fill="currentColor"/></svg>',
  },
  arrowMarker: {
    group: 'shapes',
    label: 'Arrow',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 18L19 6M13 6h6v6"/></svg>',
  },

  text: {
    group: 'annos',
    label: 'Text',
    shortcut: 'Alt+Shift+T',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 5h14v3M12 5v14M9 19h6"/></svg>',
  },
  callout: {
    group: 'annos',
    label: 'Callout Box',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 5h16v10H9l-5 4V5z"/></svg>',
  },
  pricelabel: {
    group: 'annos',
    label: 'Price Label',
    shortcut: '',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 12l4-5h12v10H8l-4-5z"/><circle cx="8.5" cy="12" r="1.2" fill="currentColor"/></svg>',
  },

  longpos: {
    group: 'positions',
    label: 'Long Position (Buy R:R)',
    shortcut: 'Alt+Shift+L',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="16" height="8" fill="rgba(8,153,129,0.28)"/><rect x="4" y="12" width="16" height="7" fill="rgba(242,54,69,0.28)"/><path d="M3 12h18"/></svg>',
  },
  shortpos: {
    group: 'positions',
    label: 'Short Position (Sell R:R)',
    shortcut: 'Alt+Shift+S',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="16" height="7" fill="rgba(242,54,69,0.28)"/><rect x="4" y="11" width="16" height="8" fill="rgba(8,153,129,0.28)"/><path d="M3 11h18"/></svg>',
  },
  measure: {
    group: 'measure',
    label: 'Measure',
    shortcut: 'Shift+Click',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 17.2L17.2 3l3.8 3.8L6.8 21 3 17.2z"/><path d="M14 6l2 2M11 9l2 2M8 12l2 2M5 15l2 2"/></svg>',
  },
};

export const GROUP_MENUS: Record<string, { title: string; defaultTool: string; items: string[] }> = {
  cursors: { title: 'Cursors', defaultTool: 'cursor', items: ['cursor', 'dot', 'arrowCursor', 'eraser'] },
  lines: { title: 'Trend Line Tools', defaultTool: 'trend', items: ['trend', 'ray', 'infoline', 'extline', 'hline', 'hray', 'vline', 'crossline', 'channel'] },
  fibs: { title: 'Gann & Fibonacci', defaultTool: 'fib', items: ['fib', 'fibext'] },
  shapes: { title: 'Geometric Shapes', defaultTool: 'brush', items: ['brush', 'highlighter', 'rect', 'ellipse', 'path', 'polyline', 'arrowMarker'] },
  annos: { title: 'Annotation Tools', defaultTool: 'text', items: ['text', 'callout', 'pricelabel'] },
  positions: { title: 'Forecasting & Positions', defaultTool: 'longpos', items: ['longpos', 'shortpos'] },
};
