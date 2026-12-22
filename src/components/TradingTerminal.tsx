'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ColorType,
  createChart,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  Logical,
  Time,
} from 'lightweight-charts';
import { PRECISION_MAP, TIMEFRAME_SECONDS } from '@/config/instruments';
import {
  CHANNEL_TOOLS,
  constrainPoint,
  dragHandleTo,
  DRAWING_FONT,
  finalizePoints,
  hitHandle,
  hitLayout,
  hitText,
  shapeTextPrim,
  SHAPE_TEXT,
  labelBox,
  layoutDrawing,
  paintLayout,
  toolForShortcut,
  TOOL_DEFS,
  translatePoints,
  type HandleRole,
  type Layout,
  type Projector,
} from '@/lib/drawing';
import {
  Candle,
  DrawingItem,
  DrawingPoint,
  InstrumentId,
  LiveTick,
  OrderSide,
  OrderType,
  PaperAccountState,
  PaperPosition,
  TimeframeId,
} from '@/types/trading';
import TopHeaderBar from './TopHeaderBar';
import DrawingToolbar from './drawing/DrawingToolbar';
import DrawingPropertiesBar, { type DrawingStyle } from './drawing/DrawingPropertiesBar';
import DrawingContextMenu from './drawing/DrawingContextMenu';
import DrawingSettingsDialog from './drawing/DrawingSettingsDialog';
import DrawingOverlay, { type DrawingCreationApi } from './drawing/DrawingOverlay';
import ChartLegend from './chart/ChartLegend';
import ChartContextMenu from './chart/ChartContextMenu';
import ScaleControls from './chart/ScaleControls';
import ReplayBar from './chart/ReplayBar';
import PaperTradingDock, { calcPositionPnl, fmtMoney } from './PaperTradingDock';
import OrderTicketModal from './OrderTicketModal';
import BalanceModal from './BalanceModal';
import PositionModal from './PositionModal';
import {
  JOURNAL_MAX,
  JournalTrade,
  calcPips,
  fromLegacyHistory,
  parseJournal,
} from '@/lib/tradeJournal';
import DrawingsListPanel from './drawing/DrawingsListPanel';
import { DRAWINGS_KEY_PREFIX, DrawingSummary, summarizeDrawings } from '@/lib/drawing/summary';
import {
  cloudKeys,
  cloudStorage,
  deleteAllTrades,
  initCloudStorage,
  markLegacyImported,
  takeLegacyBrowserData,
  uploadTrades,
} from '@/lib/cloudStorage';
import type { SessionUser } from './UserMenu';

const PAGE = 500;
const PAPER_STORAGE_KEY = 'tv_paper_trading_v1';
const RR_TOOLS = new Set(['longpos', 'shortpos']);
const FAV_STORAGE_KEY = 'tv_favorite_tools';

/**
 * When false, trades ignore the bid/ask spread: buys and sells both fill, close and
 * trigger at the chart (bid) price, so a new trade starts at exactly $0.00 P&L.
 * The header still shows the live market bid / ask / spread for information.
 */
const TRADE_WITH_SPREAD = false;

/**
 * Bar Replay state. `cutoff` is the replay clock: the instant (unix sec, exclusive) up to
 * which market data has been "revealed". It survives timeframe switches, so every timeframe
 * shows exactly the same history; a higher-timeframe candle that is still forming at the
 * cutoff is shown as `partial` (built from 1-minute data) instead of its final values.
 */
interface ReplayState {
  mode: 'off' | 'pick' | 'play' | 'pause';
  source: Candle[] | null;
  index: number;
  origin: number;
  cutoff: number | null;
  originTime: number | null;
  timer: ReturnType<typeof setInterval> | null;
  partial: Candle | null;
  partialIndex: number;
}

/** The candle Bar Replay currently shows at its index (the in-progress one if partial). */
function replayBar(r: ReplayState): Candle | null {
  if (r.mode === 'off' || !r.source || r.index < 0) return null;
  if (r.partial && r.partialIndex === r.index) return r.partial;
  return r.source[r.index] ?? null;
}

/** OHLCV of a list of bars merged into one candle starting at `time`. */
function mergeBars(time: number, bars: Candle[]): Candle {
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  for (const b of bars) {
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
    volume += b.volume;
  }
  return {
    time,
    open: bars[0].open,
    high,
    low,
    close: bars[bars.length - 1].close,
    volume: Number(volume.toFixed(5)),
  };
}

/** True on touch-first devices (phones/tablets): hit areas for lines and handles get bigger. */
let coarsePointerCache: boolean | null = null;
function isCoarsePointer(): boolean {
  if (coarsePointerCache == null) {
    coarsePointerCache =
      typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
  }
  return coarsePointerCache;
}
/** Pointer tolerance in px: a fingertip needs a lot more room than a mouse cursor. */
const touchSlop = (mousePx: number) => (isCoarsePointer() ? Math.max(mousePx, 14) : mousePx);

// Interactive pieces of paper-trading lines on the chart
type TradeOwner = 'pos' | 'ord';
type TradeTagKind =
  | 'entry'
  | 'order'
  | 'tp'
  | 'sl'
  | 'add-tp'
  | 'add-sl'
  | 'remove-tp'
  | 'remove-sl'
  | 'edit';
interface TradeHit {
  kind: TradeTagKind;
  owner: TradeOwner;
  id: string;
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${rand}`;
}

// Settings, symbols, drawings and the paper account are saved to the signed-in user's account
const storage = cloudStorage;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPrice = (v: unknown): v is number | null => v == null || (isNum(v) && v > 0);

/** Validates persisted paper-account JSON, dropping malformed entries instead of crashing on them. */
function sanitizePaper(raw: unknown): PaperAccountState | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!p.initialized || !isNum(p.balance)) return null;
  const arr = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
  const validSide = (v: unknown) => v === 'buy' || v === 'sell';
  const validInst = (v: unknown) => typeof v === 'string' && !!PRECISION_MAP[v as InstrumentId];
  return {
    initialized: true,
    accountId: typeof p.accountId === 'string' ? p.accountId : undefined,
    initialBalance: isNum(p.initialBalance) ? p.initialBalance : undefined,
    balance: p.balance,
    realizedPnl: isNum(p.realizedPnl) ? p.realizedPnl : 0,
    positions: arr(p.positions).filter(
      x =>
        typeof x.id === 'string' &&
        validInst(x.instrument) &&
        validSide(x.side) &&
        isNum(x.lots) &&
        isNum(x.entryPrice) &&
        isPrice(x.tp) &&
        isPrice(x.sl)
    ) as unknown as PaperAccountState['positions'],
    orders: arr(p.orders).filter(
      x =>
        typeof x.id === 'string' &&
        validInst(x.instrument) &&
        validSide(x.side) &&
        (x.type === 'limit' || x.type === 'stop') &&
        isNum(x.lots) &&
        isNum(x.price)
    ) as unknown as PaperAccountState['orders'],
    history: arr(p.history).filter(
      x => typeof x.id === 'string' && validInst(x.instrument) && isNum(x.pnl)
    ) as unknown as PaperAccountState['history'],
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Time-axis label like TradingView's: "Fri 23 Oct '26  19:44" */
function fmtAxisTime(sec: number): string {
  const d = new Date(sec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} '${String(d.getUTCFullYear()).slice(2)}  ${hh}:${mm}`;
}

/** Style a tool remembers from its last use */
type ToolStyle = Partial<DrawingStyle> & { fontSize?: number };

function fmtUtc(sec: number): string {
  return new Date(sec * 1000).toISOString().replace('T', ' ').slice(0, 16);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(41, 98, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function indexAtTime(list: Candle[], time: number): number {
  if (!list.length) return 0;
  let lo = 0;
  let hi = list.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].time <= time) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

interface RRHandle {
  role: 'tp' | 'sl' | 'entry' | 'width';
  x: number;
  y: number;
  cursor: string;
  color: string;
}

/** Bars a jump may load: 3 pages of 5000, so going back to an old drawing stays quick */
const MAX_JUMP_BARS = 15000;

/** The timeframe to use to reach back to `start`: the current one, or the smallest that's quick. */
function timeframeToReach(start: number, current: TimeframeId): TimeframeId {
  const ladder: TimeframeId[] = ['m1', 'm3', 'm5', 'm15', 'm30', 'h1', 'h2', 'h4', 'd1'];
  const back = Date.now() / 1000 - start;
  if (back / (TIMEFRAME_SECONDS[current] || 60) <= MAX_JUMP_BARS) return current;
  return ladder.find(t => back / TIMEFRAME_SECONDS[t] <= MAX_JUMP_BARS) ?? 'd1';
}

interface TradingTerminalProps {
  user: SessionUser;
  /** The user's saved settings, symbols, drawings and paper account */
  initialKv: Record<string, string>;
  /** The user's closed trades, newest first */
  initialTrades: JournalTrade[];
  /** Admin viewing another user's chart read-only: whose it is and where "back" goes */
  viewing?: { name: string; email: string; backHref: string };
  /** Open scrolled to this time (and select this drawing), e.g. from the admin drawings list */
  initialFocus?: { time: number; end?: number; drawingId?: string };
}

export default function TradingTerminal({
  user,
  initialKv,
  initialTrades,
  viewing,
  initialFocus,
}: TradingTerminalProps) {
  // Load the account's saved state into storage before anything reads it
  const [saveError, setSaveError] = useState<string | null>(null);
  useState(() => initCloudStorage(initialKv, msg => setSaveError(msg), !!viewing));
  const [mounted, setMounted] = useState(false);
  const [instrument, setInstrument] = useState<InstrumentId>('xauusd');
  const [timeframe, setTimeframe] = useState<TimeframeId>('m1');

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const themeRef = useRef<'dark' | 'light'>('dark');
  themeRef.current = theme;

  const [magnetOn, setMagnetOn] = useState(false);
  // Weak magnet snaps only near a candle's O/H/L/C; strong magnet always snaps (TradingView)
  const [magnetStrong, setMagnetStrong] = useState(false);
  const magnetStrongRef = useRef(magnetStrong);
  magnetStrongRef.current = magnetStrong;
  const [favoriteTools, setFavoriteTools] = useState<string[]>([]);
  const [favoritesVisible, setFavoritesVisible] = useState(true);
  /** drawing whose settings dialog is open */
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
  const [, setToolStylesTick] = useState(0);
  const [drawingsLocked, setDrawingsLocked] = useState(false);
  const [drawingsHidden, setDrawingsHidden] = useState(false);
  const [autoScale, setAutoScale] = useState(true);

  const [activeTool, setActiveTool] = useState('cursor');
  const [defaultColor, setDefaultColor] = useState('#2962ff');
  const [defaultWidth, setDefaultWidth] = useState(2);
  const [defaultDash, setDefaultDash] = useState<'solid' | 'dashed' | 'dotted'>('solid');
  const [defaultFillOpacity, setDefaultFillOpacity] = useState(0.18);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawingsCount, setDrawingsCount] = useState(0);
  // Drawings list: every drawing on every symbol, click one to go to it
  const [drawingsPanelOpen, setDrawingsPanelOpen] = useState(false);
  const [drawingsPanelItems, setDrawingsPanelItems] = useState<DrawingSummary[]>([]);
  const [focusBusyId, setFocusBusyId] = useState<string | null>(null);
  /** A time to scroll to once the chart (re)loads */
  const pendingFocusRef = useRef<{ time: number; end?: number; drawingId?: string } | null>(
    initialFocus ?? null
  );
  const focusTimeRef = useRef<
    ((time: number, end?: number, drawingId?: string) => Promise<void>) | null
  >(null);
  const [, setDrawingsTick] = useState(0);
  const [hoverCursor, setHoverCursor] = useState<string>('');
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    drawingId?: string;
    price?: number;
    time?: number;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [liveOnline, setLiveOnline] = useState(true);
  const lastLiveReloadRef = useRef(0);
  const [bidPrice, setBidPrice] = useState<number | null>(null);
  const [askPrice, setAskPrice] = useState<number | null>(null);
  const [tickTimeText, setTickTimeText] = useState('-');
  const [bidFlashClass, setBidFlashClass] = useState('');
  const [quickLots, setQuickLots] = useState('1');
  const quickLotsRef = useRef(quickLots);
  quickLotsRef.current = quickLots;

  const [legendBar, setLegendBar] = useState<Candle | null>(null);
  const [rangeLabel, setRangeLabel] = useState('Loading...');

  const [replayMode, setReplayMode] = useState<'off' | 'pick' | 'play' | 'pause'>('off');
  const [replayStatus, setReplayStatus] = useState('Click a bar on the chart to start replay');
  const [replaySpeed, setReplaySpeed] = useState(400);

  const [paper, setPaper] = useState<PaperAccountState>({
    initialized: false,
    initialBalance: 10000,
    balance: 10000,
    realizedPnl: 0,
    positions: [],
    orders: [],
    history: [],
  });
  // Every closed trade ever taken, kept across balance resets
  const [journal, setJournal] = useState<JournalTrade[]>([]);
  const journalRef = useRef<JournalTrade[]>([]);
  // Draw closed trades from the journal on the chart
  const [showTradeHistory, setShowTradeHistory] = useState(true);
  const showTradeHistoryRef = useRef(true);
  const drawAllRef = useRef<(() => void) | null>(null);
  const [balanceModalOpen, setBalanceModalOpen] = useState(false);
  const [isFirstTimeVisitor, setIsFirstTimeVisitor] = useState(false);

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  // Position being edited in the TP/SL + partial close panel
  const [positionModal, setPositionModal] = useState<{ id: string; tab: 'tpsl' | 'partial' } | null>(
    null
  );
  const [orderPrefill, setOrderPrefill] = useState<
    | {
        side?: OrderSide;
        type?: OrderType;
        price?: string;
        tp?: string;
        sl?: string;
      }
    | undefined
  >(undefined);

  // Refs for imperative chart + canvas operations
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const drawOverlayRef = useRef<HTMLDivElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  const candlesRef = useRef<Candle[]>([]);
  const hasMoreRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const pendingLoadOlderRef = useRef(false);
  const isChartPointerDownRef = useRef(false);
  const adjustingRangeRef = useRef(false);
  const edgeLoadsRef = useRef(0);
  const viewReadyRef = useRef(false);
  const loadGenRef = useRef(0);
  const olderFailedAtRef = useRef(0);
  const latestBarRef = useRef<Candle | null>(null);
  const isHoveringCrosshairRef = useRef(false);
  const liveStopRef = useRef<(() => void) | null>(null);
  const lastBidValueRef = useRef<number | null>(null);
  const currentBidRef = useRef<number | null>(null);
  const currentAskRef = useRef<number | null>(null);

  const instrumentRef = useRef<InstrumentId>(instrument);
  instrumentRef.current = instrument;
  const timeframeRef = useRef<TimeframeId>(timeframe);
  timeframeRef.current = timeframe;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const defaultColorRef = useRef(defaultColor);
  defaultColorRef.current = defaultColor;
  const defaultWidthRef = useRef(defaultWidth);
  defaultWidthRef.current = defaultWidth;
  const defaultDashRef = useRef(defaultDash);
  defaultDashRef.current = defaultDash;
  const defaultFillOpacityRef = useRef(defaultFillOpacity);
  defaultFillOpacityRef.current = defaultFillOpacity;

  const magnetOnRef = useRef(magnetOn);
  magnetOnRef.current = magnetOn;
  const stayInDrawingModeRef = useRef(stayInDrawingMode);
  stayInDrawingModeRef.current = stayInDrawingMode;
  const drawingsLockedRef = useRef(drawingsLocked);
  drawingsLockedRef.current = drawingsLocked;
  const drawingsHiddenRef = useRef(drawingsHidden);
  drawingsHiddenRef.current = drawingsHidden;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const drawingsRef = useRef<DrawingItem[]>([]);
  // Screen layout of each drawing from the last paint (used for exact hit-testing)
  const layoutsRef = useRef<Map<string, Layout>>(new Map());  const redoStackRef = useRef<string[]>([]);
  const clipboardRef = useRef<DrawingItem | null>(null);
  const undoStackRef = useRef<string[]>([]);
  const draftRef = useRef<DrawingItem | null>(null);
  const hoverRef = useRef<DrawingPoint | null>(null);
  /** drawing under the pointer and the anchor under it (anchors show on hover, like TradingView) */
  const hoverDrawRef = useRef<{ id: string; role: HandleRole | null } | null>(null);
  /** TradingView's measure (Shift+click / ruler): shown until the next click, never saved */
  const measureRef = useRef<DrawingItem | null>(null);
  /** last press on a drawing, to spot double-clicks (pointer events carry no click count) */
  const lastPressRef = useRef<{ id: string; at: number; x: number; y: number } | null>(null);
  /** text drawing being typed into on the chart (its own text is hidden meanwhile) */
  const editingTextIdRef = useRef<string | null>(null);
  /** Text being typed on a line / box, and the field's placement while the chart moves */
  const shapeEditRef = useRef<{ text: string; place: () => void } | null>(null);
  const viewOnly = !!viewing;
  const lastTextEditEndRef = useRef(0);
  /** each tool remembers the style it was last given */
  const toolStylesRef = useRef<Record<string, ToolStyle>>({});

  const paperTagRectsRef = useRef<Array<TradeHit & { x: number; y: number; w: number; h: number }>>(
    []
  );
  // Position / pending order selected on the chart (shows TP, SL and edit buttons on its line)
  const selectedTradeRef = useRef<{ owner: TradeOwner; id: string } | null>(null);
  // TP/SL level being dragged: drawn at this price until dropped
  const levelGhostRef = useRef<{
    owner: TradeOwner;
    id: string;
    kind: 'tp' | 'sl';
    price: number;
  } | null>(null);

  const dragRef = useRef<{
    id?: string;
    /** engine handle being dragged (point index, box edge or channel width); none = move */
    role?: HandleRole;
    rrRole?: RRHandle['role'];
    anchor?: DrawingPoint;
    points?: DrawingPoint[];
    /** all drawings before the drag, pushed to undo only if something actually moved */
    before?: string;
    /** Ctrl+drag: the dragged drawing is a fresh copy */
    clone?: boolean;
    /** pressed on the selected drawing's text: a click (no drag) edits it */
    textPress?: { x: number; y: number };
    paperLine?: TradeHit & { pressY: number; moved: boolean };
  } | null>(null);

  const replayRef = useRef<ReplayState>({
    mode: 'off',
    source: null,
    index: -1,
    origin: 0,
    cutoff: null,
    originTime: null,
    timer: null,
    partial: null,
    partialIndex: -1,
  });

  const paperRef = useRef<PaperAccountState>(paper);
  paperRef.current = paper;

  const formatPrice = useCallback(
    (val: number | null | undefined, inst: InstrumentId = instrumentRef.current) => {
      if (val === undefined || val === null || Number.isNaN(Number(val))) return '-';
      return Number(val).toFixed(PRECISION_MAP[inst]?.precision ?? 5);
    },
    []
  );

  // Hydrate persistent settings from the account BEFORE rendering chart UI
  useEffect(() => {
    let importedTrades: JournalTrade[] = [];
    // First sign-in on a browser that was used before accounts existed: move its data in
    if (!viewing && !initialKv[PAPER_STORAGE_KEY] && initialTrades.length === 0) {
      const legacy = takeLegacyBrowserData();
      if (legacy) {
        for (const [k, v] of Object.entries(legacy.kv)) storage.set(k, v);
        importedTrades = parseJournal(legacy.journal);
        for (let i = 0; i < importedTrades.length; i += 500) {
          uploadTrades(importedTrades.slice(i, i + 500));
        }
      }
      markLegacyImported();
    }

    const savedInst = storage.get('tv_selected_instrument') as InstrumentId | null;
    const savedTf = storage.get('tv_selected_timeframe') as TimeframeId | null;
    if (savedInst && PRECISION_MAP[savedInst]) {
      setInstrument(savedInst);
      instrumentRef.current = savedInst;
    }
    if (savedTf && TIMEFRAME_SECONDS[savedTf]) {
      setTimeframe(savedTf);
      timeframeRef.current = savedTf;
    }
    if (pendingFocusRef.current) {
      const tf = timeframeToReach(pendingFocusRef.current.time, timeframeRef.current);
      setTimeframe(tf);
      timeframeRef.current = tf;
    }
    setMagnetOn(storage.get('tv_magnet_on') === 'true');
    setMagnetStrong(storage.get('tv_magnet_strong') === 'true');
    setFavoritesVisible(storage.get('tv_fav_bar_visible') !== 'false');
    try {
      const favs = JSON.parse(storage.get(FAV_STORAGE_KEY) || '[]');
      if (Array.isArray(favs)) setFavoriteTools(favs.filter(t => typeof t === 'string' && TOOL_DEFS[t]));
    } catch {
      // ignore malformed favourites
    }
    // After drawing, the tool goes back to the Cross cursor unless 'Stay in drawing mode' is on
    setStayInDrawingMode(storage.get('tv_stay_drawing_v3') === 'true');
    try {
      const styles = JSON.parse(storage.get('tv_tool_styles') || '{}');
      if (styles && typeof styles === 'object') toolStylesRef.current = styles;
    } catch {
      // ignore malformed styles
    }
    setDrawingsLocked(storage.get('tv_drawings_locked') === 'true');
    setDrawingsHidden(storage.get('tv_drawings_hidden') === 'true');

    const savedTheme: 'dark' | 'light' = storage.get('tv_theme') === 'light' ? 'light' : 'dark';
    setTheme(savedTheme);
    themeRef.current = savedTheme;
    document.documentElement.setAttribute('data-theme', savedTheme);

    try {
      let rawPaper = sanitizePaper(JSON.parse(storage.get(PAPER_STORAGE_KEY) || 'null'));
      if (rawPaper && !rawPaper.accountId) {
        rawPaper = { ...rawPaper, accountId: newId('acct') };
        storage.set(PAPER_STORAGE_KEY, JSON.stringify(rawPaper));
      }
      let savedJournal = initialTrades.length ? initialTrades : importedTrades;
      if (rawPaper && savedJournal.length === 0 && rawPaper.history.length > 0) {
        // Paper account from before the journal existed: keep its closed trades
        savedJournal = fromLegacyHistory(rawPaper.history, rawPaper.accountId!);
        uploadTrades(savedJournal);
      }
      journalRef.current = savedJournal;
      setJournal(savedJournal);
      const showHist = storage.get('tv_show_trade_history') !== 'false';
      showTradeHistoryRef.current = showHist;
      setShowTradeHistory(showHist);
      if (rawPaper) {
        setPaper(rawPaper);
        paperRef.current = rawPaper;
      } else if (!viewing) {
        setIsFirstTimeVisitor(true);
        setBalanceModalOpen(true);
      }
    } catch {
      if (!viewing) {
        setIsFirstTimeVisitor(true);
        setBalanceModalOpen(true);
      }
    }

    setMounted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark';
      themeRef.current = next;
      storage.set('tv_theme', next);
      document.documentElement.setAttribute('data-theme', next);
      return next;
    });
  }, []);


  const savePaper = useCallback((next: PaperAccountState) => {
    const withInit: PaperAccountState = { ...next, initialized: true };
    paperRef.current = withInit;
    setPaper({ ...withInit });
    storage.set(PAPER_STORAGE_KEY, JSON.stringify(withInit));
  }, []);

  /** Adds closed trades (newest first) to the persistent trade journal. */
  const recordTrades = useCallback((trades: JournalTrade[]) => {
    if (trades.length === 0) return;
    const next = [...trades, ...journalRef.current].slice(0, JOURNAL_MAX);
    journalRef.current = next;
    setJournal(next);
    uploadTrades(trades);
    drawAllRef.current?.();
  }, []);

  const clearJournal = useCallback(() => {
    deleteAllTrades()
      .then(() => {
        journalRef.current = [];
        setJournal([]);
        drawAllRef.current?.();
      })
      .catch((err: Error) => alert(err.message || 'Could not clear your trade history.'));
  }, []);

  /** Reads every saved drawing on every symbol (the current chart's from memory). */
  const refreshDrawingsList = useCallback(() => {
    const items: DrawingSummary[] = [];
    const current = instrumentRef.current;
    items.push(...summarizeDrawings(current, drawingsRef.current));
    for (const key of cloudKeys()) {
      if (!key.startsWith(DRAWINGS_KEY_PREFIX)) continue;
      const sym = key.slice(DRAWINGS_KEY_PREFIX.length) as InstrumentId;
      if (sym === current || !PRECISION_MAP[sym]) continue;
      items.push(...summarizeDrawings(sym, storage.get(key)));
    }
    setDrawingsPanelItems(items);
  }, []);

  /**
   * Goes to a drawing: switches symbol if needed and, when the drawing is far back, a
   * timeframe that can reach it in a few requests, then scrolls to it and selects it.
   */
  const goToDrawing = useCallback(
    (item: DrawingSummary) => {
      if (replayRef.current.mode !== 'off') {
        alert('Exit Bar Replay first to jump to a drawing.');
        return;
      }
      const focus = { time: item.start, end: item.end, drawingId: item.id };
      setFocusBusyId(item.id);
      // Never leave the list locked if loading history fails
      setTimeout(() => setFocusBusyId(id => (id === item.id ? null : id)), 30000);
      const tf = timeframeToReach(item.start, timeframeRef.current);
      const symbolChanges = item.symbol !== instrumentRef.current;
      const tfChanges = tf !== timeframeRef.current;
      if (!symbolChanges && !tfChanges && viewReadyRef.current) {
        const run = focusTimeRef.current;
        if (run) run(focus.time, focus.end, focus.drawingId).finally(() => setFocusBusyId(null));
        else setFocusBusyId(null);
        return;
      }
      pendingFocusRef.current = focus;
      if (symbolChanges) {
        setSelectedId(null);
        selectedIdRef.current = null;
        setInstrument(item.symbol);
        storage.set('tv_selected_instrument', item.symbol);
      }
      if (tfChanges) {
        setTimeframe(tf);
        storage.set('tv_selected_timeframe', tf);
      }
    },
    []
  );

  useEffect(() => {
    if (drawingsPanelOpen) refreshDrawingsList();
  }, [drawingsPanelOpen, drawingsCount, instrument, refreshDrawingsList]);

  const toggleTradeHistory = useCallback((show: boolean) => {
    showTradeHistoryRef.current = show;
    setShowTradeHistory(show);
    storage.set('tv_show_trade_history', String(show));
    drawAllRef.current?.();
  }, []);

  /** Journal row for a position (or part of one) closed at exitPrice. */
  const journalRow = useCallback(
    (
      pos: PaperPosition,
      exitPrice: number,
      pnl: number,
      reason: string,
      closeTime: number,
      closedAt: string
    ): JournalTrade => ({
      id: newId('trd'),
      positionId: pos.id,
      accountId: paperRef.current.accountId || 'legacy',
      instrument: pos.instrument,
      side: pos.side,
      lots: pos.lots,
      entryPrice: pos.entryPrice,
      exitPrice,
      tp: pos.tp,
      sl: pos.sl,
      pnl: Number(pnl.toFixed(2)),
      pips: calcPips(pos.instrument, pos.side, pos.entryPrice, exitPrice),
      reason,
      openTime: pos.openTime,
      closeTime,
      closedAt,
      mode: replayBar(replayRef.current) ? 'replay' : 'live',
    }),
    []
  );

  // Simulation clock: the replay bar during Bar Replay, otherwise the live bar / wall clock
  const simClock = useCallback((): { time: number; label: string } => {
    const bar = replayBar(replayRef.current);
    if (bar) {
      return { time: bar.time, label: `${fmtUtc(bar.time)} UTC (replay)` };
    }
    const now = Date.now();
    return {
      time: latestBarRef.current ? latestBarRef.current.time : Math.floor(now / 1000),
      label: new Date(now).toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
    };
  }, []);

  // Current executable quotes: in Bar Replay both sides are the replay bar close (bid-only data)
  const currentQuotes = useCallback((): { bid: number | null; ask: number | null } => {
    const bar = replayBar(replayRef.current);
    if (bar) return { bid: bar.close, ask: bar.close };
    const fallback = latestBarRef.current?.close ?? null;
    return {
      bid: currentBidRef.current ?? fallback,
      ask: TRADE_WITH_SPREAD
        ? currentAskRef.current ?? currentBidRef.current ?? fallback
        : currentBidRef.current ?? fallback,
    };
  }, []);

  /**
   * A TP/SL may only sit where it has not already been crossed — otherwise it would
   * "fill" instantly at a price better than the market. Only enforced for the charted
   * instrument, since that's the only one we have live quotes for.
   */
  const isValidExitLevel = useCallback(
    (pos: PaperPosition, kind: 'tp' | 'sl', price: number | null): boolean => {
      if (price == null) return true;
      if (!(price > 0)) return false;
      if (pos.instrument !== instrumentRef.current) return true;
      const { bid, ask } = currentQuotes();
      const mark = pos.side === 'buy' ? bid : ask;
      if (mark == null) return true;
      const isLong = pos.side === 'buy';
      return kind === 'tp' ? (isLong ? price > mark : price < mark) : isLong ? price < mark : price > mark;
    },
    [currentQuotes]
  );

  /** Pending limit/stop orders must rest on the side of the market where they won't fill immediately. */
  const isValidPendingPrice = useCallback(
    (side: OrderSide, type: 'limit' | 'stop', price: number): boolean => {
      const { bid, ask } = currentQuotes();
      const ref = side === 'buy' ? ask : bid;
      if (ref == null) return true;
      return type === 'limit'
        ? side === 'buy'
          ? price < ref
          : price > ref
        : side === 'buy'
        ? price > ref
        : price < ref;
    },
    [currentQuotes]
  );

  /** Whether a TP/SL price is acceptable for a position (vs market) or pending order (vs its price). */
  const isValidTradeLevel = useCallback(
    (owner: TradeOwner, id: string, kind: 'tp' | 'sl', price: number): boolean => {
      const cur = paperRef.current;
      if (owner === 'pos') {
        const pos = cur.positions.find(p => p.id === id);
        return !!pos && isValidExitLevel(pos, kind, price);
      }
      const ord = cur.orders.find(o => o.id === id);
      if (!ord || !(price > 0)) return false;
      const isLong = ord.side === 'buy';
      return kind === 'tp'
        ? isLong
          ? price > ord.price
          : price < ord.price
        : isLong
        ? price < ord.price
        : price > ord.price;
    },
    [isValidExitLevel]
  );

  /** Sets (or clears with null) the TP/SL of a position or pending order. */
  const commitTradeLevel = useCallback(
    (owner: TradeOwner, id: string, kind: 'tp' | 'sl', price: number | null) => {
      const cur = paperRef.current;
      savePaper(
        owner === 'pos'
          ? { ...cur, positions: cur.positions.map(p => (p.id === id ? { ...p, [kind]: price } : p)) }
          : { ...cur, orders: cur.orders.map(o => (o.id === id ? { ...o, [kind]: price } : o)) }
      );
    },
    [savePaper]
  );

  const activeBars = useCallback(() => {
    const r = replayRef.current;
    const shown = replayBar(r);
    if (shown && r.source) {
      return r.source.slice(0, r.index).concat(shown);
    }
    return candlesRef.current;
  }, []);

  const syncTradeMarkers = useCallback(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const list = activeBars();
    // On narrow screens the trade line already carries this info; keep just the arrow
    const showText = (chartContainerRef.current?.clientWidth ?? 1000) >= 640;
    const markers = paperRef.current.positions
      .filter(p => p.instrument === instrumentRef.current && p.openTime)
      .map(p => {
        const snapTime = list.length ? list[indexAtTime(list, p.openTime)].time : p.openTime;
        return {
          time: snapTime as Time,
          position: (p.side === 'buy' ? 'belowBar' : 'aboveBar') as 'belowBar' | 'aboveBar',
          color: p.side === 'buy' ? '#089981' : '#f23645',
          shape: (p.side === 'buy' ? 'arrowUp' : 'arrowDown') as 'arrowUp' | 'arrowDown',
          text: showText
            ? `${p.side.toUpperCase()} ${p.lots} @ ${formatPrice(p.entryPrice, p.instrument)}`
            : '',
        };
      })
      .sort((a, b) => Number(a.time) - Number(b.time));
    try {
      series.setMarkers(markers);
    } catch {}
  }, [activeBars, formatPrice]);

  const paneSize = useCallback(() => {
    const chart = chartRef.current;
    const container = chartContainerRef.current;
    if (!chart || !container) return { w: 0, h: 0 };
    const width =
      typeof chart.timeScale().width === 'function'
        ? chart.timeScale().width()
        : container.clientWidth;
    const axis =
      typeof chart.timeScale().height === 'function' ? chart.timeScale().height() : 28;
    return {
      w: width || container.clientWidth,
      h: Math.max(0, container.clientHeight - axis),
    };
  }, []);

  // Maps any Unix timestamp (even from a 1m drawing when viewing 1h/4h/1D) to a continuous logical bar index
  const logicalForTime = useCallback(
    (time: number): number | null => {
      const list = activeBars();
      if (!list.length) return null;
      const step = TIMEFRAME_SECONDS[timeframeRef.current] || 60;
      const first = list[0].time;
      const last = list[list.length - 1].time;

      if (time <= first) {
        return (time - first) / step;
      }
      if (time >= last) {
        return list.length - 1 + (time - last) / step;
      }

      let lo = 0;
      let hi = list.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const t = list[mid].time;
        if (t === time) return mid;
        if (t < time) lo = mid + 1;
        else hi = mid - 1;
      }
      const idx0 = Math.max(0, hi);
      const idx1 = Math.min(list.length - 1, idx0 + 1);
      if (idx0 === idx1) return idx0;
      const t0 = list[idx0].time;
      const t1 = list[idx1].time;
      return t1 > t0 ? idx0 + (time - t0) / (t1 - t0) : idx0;
    },
    [activeBars]
  );

  const timeForLogical = useCallback(
    (logical: number): number | null => {
      const list = activeBars();
      if (!list.length) return null;
      const step = TIMEFRAME_SECONDS[timeframeRef.current] || 60;
      const idx0 = Math.floor(logical);
      const frac = logical - idx0;

      if (idx0 < 0) {
        return Math.round(list[0].time + logical * step);
      }
      if (idx0 >= list.length - 1) {
        return Math.round(list[list.length - 1].time + (logical - (list.length - 1)) * step);
      }
      const t0 = list[idx0].time;
      const t1 = list[idx0 + 1].time;
      return Math.round(t0 + frac * (t1 - t0));
    },
    [activeBars]
  );

  // CRITICAL FIX: lightweight-charts logicalToCoordinate() returns 0 if logical is NOT an integer!
  // We interpolate between integer logical indices i0 and i0 + 1 so 1m drawings NEVER collapse to x=0 on higher timeframes!
  const xForTime = useCallback(
    (time: number): number | null => {
      const chart = chartRef.current;
      if (!chart) return null;
      const logical = logicalForTime(time);
      if (logical == null) return null;
      const i0 = Math.floor(logical);
      const frac = logical - i0;
      const x0 = chart.timeScale().logicalToCoordinate(i0 as Logical);
      if (x0 == null) return null;
      if (Math.abs(frac) < 1e-6) return Number(x0);
      const x1 = chart.timeScale().logicalToCoordinate((i0 + 1) as Logical);
      if (x1 == null) return Number(x0);
      return Number(x0) + frac * (Number(x1) - Number(x0));
    },
    [logicalForTime]
  );

  const yForPrice = useCallback(
    (price: number): number | null => {
      const series = candleSeriesRef.current;
      if (!series) return null;
      const y = series.priceToCoordinate(price);
      if (y != null) return Number(y);
      const mid = paneSize().h / 2;
      const p1 = series.coordinateToPrice(mid);
      const p2 = series.coordinateToPrice(mid + 40);
      if (p1 == null || p2 == null || p1 === p2) return null;
      return mid + ((price - Number(p1)) * 40) / (Number(p2) - Number(p1));
    },
    [paneSize]
  );

  // Chart <-> screen mapping handed to the drawing engine. Points snap to whole bars, like TradingView.
  const getProjector = useCallback((): Projector | null => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    if (!chart || !series) return null;
    const pane = paneSize();
    return {
      x: xForTime,
      y: yForPrice,
      toPoint: (x: number, y: number) => {
        const l = chart.timeScale().coordinateToLogical(x);
        const time = l != null ? timeForLogical(Math.round(Number(l))) : null;
        const price = series.coordinateToPrice(y);
        return time != null && price != null ? { time, price: Number(price) } : null;
      },
      logical: logicalForTime,
      timeAt: timeForLogical,
      w: pane.w,
      h: pane.h,
      formatPrice: (v: number) => formatPrice(v),
      barSeconds: TIMEFRAME_SECONDS[timeframeRef.current] || 60,
      isDark: themeRef.current === 'dark',
      minMove: PRECISION_MAP[instrumentRef.current]?.minMove,
      volumeBetween: (t1: number, t2: number) => {
        const lo = Math.min(t1, t2);
        const hi = Math.max(t1, t2);
        let sum = 0;
        let any = false;
        for (const bar of activeBars()) {
          if (bar.time < lo) continue;
          if (bar.time > hi) break;
          sum += bar.volume || 0;
          any = true;
        }
        return any ? sum : null;
      },
    };
  }, [activeBars, formatPrice, logicalForTime, paneSize, timeForLogical, xForTime, yForPrice]);

  // Computes exact screen geometry and 4 dedicated handles for Long/Short R:R Position boxes
  const getRRGeometry = useCallback(
    (d: DrawingItem) => {
      if (!RR_TOOLS.has(d.type) || d.points.length < 2) return null;
      const isLong = d.type === 'longpos';
      const inst = instrumentRef.current;
      const minGap = (PRECISION_MAP[inst]?.minMove || 0.0001) * 5;

      const entryPrice = d.points[0].price;
      const rawTp = d.points[1].price;
      const rawSl =
        d.points[2]?.price ??
        (isLong
          ? entryPrice - Math.max(minGap, Math.abs(rawTp - entryPrice) * 0.5)
          : entryPrice + Math.max(minGap, Math.abs(rawTp - entryPrice) * 0.5));

      const targetPrice = isLong
        ? Math.max(entryPrice + minGap, rawTp)
        : Math.min(entryPrice - minGap, rawTp);
      const stopPrice = isLong
        ? Math.min(entryPrice - minGap, rawSl)
        : Math.max(entryPrice + minGap, rawSl);

      const ax = xForTime(d.points[0].time);
      const bx = xForTime(d.points[1].time);
      const entryY = yForPrice(entryPrice);
      const rawTpY = yForPrice(targetPrice);
      const rawSlY = yForPrice(stopPrice);
      if (ax == null || bx == null || entryY == null || rawTpY == null || rawSlY == null)
        return null;

      const x1 = Math.min(ax, bx);
      // Keep a usable minimum width, but draw prices exactly where they are (no pixel padding)
      const x2 = Math.max(x1 + 36, Math.max(ax, bx));
      const tpY = rawTpY;
      const slY = rawSlY;

      // TradingView-style handles: TP / entry / SL on the left edge, width on the right
      const handles: RRHandle[] = [
        { role: 'tp', x: x1, y: tpY, cursor: 'ns-resize', color: '#089981' },
        { role: 'sl', x: x1, y: slY, cursor: 'ns-resize', color: '#f23645' },
        { role: 'entry', x: x1, y: entryY, cursor: 'move', color: '#787b86' },
        { role: 'width', x: x2, y: entryY, cursor: 'ew-resize', color: '#787b86' },
      ];

      return {
        isLong,
        entryPrice,
        targetPrice,
        stopPrice,
        x1,
        x2,
        rw: x2 - x1,
        entryY,
        tpY,
        slY,
        handles,
      };
    },
    [xForTime, yForPrice]
  );

  // Create default well-proportioned R:R points at a clicked point (works on any timeframe & instrument!)
  const createDefaultRRPoints = useCallback(
    (type: 'longpos' | 'shortpos', pt: DrawingPoint): DrawingPoint[] => {
      const isLong = type === 'longpos';
      const series = candleSeriesRef.current;
      const pane = paneSize();
      const inst = instrumentRef.current;
      const minMove = PRECISION_MAP[inst]?.minMove || 0.0001;

      let riskDist = minMove * 100;
      if (series && pane.h > 80) {
        const topP = series.coordinateToPrice(pane.h * 0.2);
        const botP = series.coordinateToPrice(pane.h * 0.8);
        if (topP != null && botP != null) {
          const visibleSpan = Math.abs(Number(topP) - Number(botP));
          if (visibleSpan > minMove * 10) {
            riskDist = visibleSpan * 0.09;
          }
        }
      }

      const stepSec = TIMEFRAME_SECONDS[timeframeRef.current] || 60;
      const endTime = pt.time + stepSec * 18;
      const tpPrice = isLong ? pt.price + riskDist * 2 : pt.price - riskDist * 2;
      const slPrice = isLong ? pt.price - riskDist : pt.price + riskDist;

      return [
        { time: pt.time, price: pt.price },
        { time: endTime, price: tpPrice },
        { time: endTime, price: slPrice },
      ];
    },
    [paneSize]
  );

  // Render overlay canvas (drawings + Paper Trading lines)
  const drawAll = useCallback(() => {
    const canvas = drawCanvasRef.current;
    const container = chartContainerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = container.clientWidth;
    const h = container.clientHeight;
    ctx.clearRect(0, 0, w, h);

    const pane = paneSize();
    if (pane.w <= 0 || pane.h <= 0) return;

    paperTagRectsRef.current = [];
    const isDark = themeRef.current === 'dark';

    // 1. Paper Trading Position, TP, SL, and Working Order lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, pane.w, pane.h);
    ctx.clip();

    // 1a. Closed trades from the trade journal: dotted entry -> exit line, coloured by result
    if (showTradeHistoryRef.current && journalRef.current.length) {
      const histInst = instrumentRef.current;
      const replayNow = replayBar(replayRef.current);
      ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      for (const t of journalRef.current) {
        if (t.instrument !== histInst || !t.closeTime) continue;
        // During Bar Replay don't show trades that close after the replay bar
        if (replayNow && t.closeTime > replayNow.time) continue;
        const xExit = xForTime(t.closeTime);
        const yExit = yForPrice(t.exitPrice);
        if (xExit == null || yExit == null) continue;
        const xEntry = t.openTime ? xForTime(t.openTime) : null;
        const yEntry = yForPrice(t.entryPrice);
        const left = xEntry ?? xExit;
        if (Math.max(left, xExit) < -20 || Math.min(left, xExit) > pane.w + 20) continue;

        const win = t.pnl >= 0;
        const col = win ? '#089981' : '#f23645';
        const sideCol = t.side === 'buy' ? '#2962ff' : '#f7a21b';

        if (xEntry != null && yEntry != null) {
          ctx.save();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(xEntry, yEntry);
          ctx.lineTo(xExit, yExit);
          ctx.stroke();
          ctx.restore();

          // Entry: triangle pointing in the trade direction
          const up = t.side === 'buy';
          ctx.fillStyle = sideCol;
          ctx.beginPath();
          ctx.moveTo(xEntry, yEntry + (up ? -6 : 6));
          ctx.lineTo(xEntry - 5, yEntry + (up ? 3 : -3));
          ctx.lineTo(xEntry + 5, yEntry + (up ? 3 : -3));
          ctx.closePath();
          ctx.fill();
        }

        // Exit: ring in the result colour
        ctx.fillStyle = isDark ? '#131722' : '#ffffff';
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(xExit, yExit, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // P&L tag beside the exit
        const label = `${t.side === 'buy' ? 'B' : 'S'} ${t.lots} ${fmtMoney(t.pnl)}`;
        const tw = ctx.measureText(label).width + 8;
        const tx = xExit + 7 + tw > pane.w ? xExit - 7 - tw : xExit + 7;
        const ty = yExit - 8;
        ctx.fillStyle = col;
        ctx.fillRect(tx, ty, tw, 16);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, tx + 4, ty + 8);
      }
      ctx.textBaseline = 'alphabetic';
    }

    ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';

    const tagFont = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';

    /** Horizontal level line with a price tag at the right edge; returns the tag's left x and line y. */
    const drawTagLine = (
      price: number,
      color: string,
      text: string,
      opts: { dashed?: boolean; width?: number; icon?: string } = {},
      hit?: TradeHit
    ): { left: number; y: number } | null => {
      const y = yForPrice(price);
      if (y == null || y < 0 || y > pane.h) return null;
      ctx.save();
      ctx.font = tagFont;
      ctx.strokeStyle = color;
      ctx.lineWidth = opts.width ?? 1.4;
      ctx.setLineDash(opts.dashed ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pane.w, y);
      ctx.stroke();

      const labelText = opts.icon ? `${opts.icon} ${text}` : text;
      const tw = ctx.measureText(labelText).width + 14;
      const tx = Math.max(12, pane.w - tw - 8);
      const ty = y - 10;
      ctx.fillStyle = isDark ? '#131722' : '#ffffff';
      ctx.fillRect(tx, ty, tw, 20);
      ctx.strokeStyle = color;
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.strokeRect(tx + 0.5, ty + 0.5, tw - 1, 19);
      ctx.fillStyle = color;
      ctx.fillText(labelText, tx + 7, y + 4);
      ctx.restore();
      if (hit) paperTagRectsRef.current.push({ ...hit, x: tx, y: ty, w: tw, h: 20 });
      return { left: tx, y };
    };

    // Finger-sized buttons on touch screens
    const btnH = isCoarsePointer() ? 28 : 20;

    // HTML overlays drawn above this canvas (legend card, quick Buy/Sell, indicator row).
    // Buttons underneath them can't be tapped, so rows that would land there get moved.
    const containerRect = container.getBoundingClientRect();
    const blockers = Array.from(
      container.parentElement?.querySelectorAll(
        '.legend .legend-card, .legend .tv-quick-trade, .legend .tv-indicator-row'
      ) ?? []
    )
      .map(el => el.getBoundingClientRect())
      .filter(r => r.width > 0 && r.height > 0)
      .map(r => ({
        left: r.left - containerRect.left,
        right: r.right - containerRect.left,
        top: r.top - containerRect.top,
        bottom: r.bottom - containerRect.top,
      }));
    /** y for a row of buttons spanning [left, right] on a line at lineY, clear of the overlays. */
    const clearRowY = (lineY: number, left: number, right: number) => {
      const hits = (y: number) =>
        blockers.filter(
          b => left < b.right && right > b.left && y - btnH / 2 < b.bottom && y + btnH / 2 > b.top
        );
      let y = lineY;
      for (let i = 0; i < 4; i++) {
        const over = hits(y);
        if (!over.length) break;
        y = Math.max(...over.map(b => b.bottom)) + btnH / 2 + 4;
      }
      return y + btnH / 2 > pane.h ? lineY : y;
    };

    /** Small solid button drawn on a line, ending at rightX; returns its left x. */
    const lineButton = (
      label: string,
      rightX: number,
      y: number,
      bg: string,
      hit: TradeHit,
      lineY: number = y
    ) => {
      ctx.save();
      ctx.font = tagFont;
      const h = btnH;
      const w = Math.max(isCoarsePointer() ? 34 : 24, ctx.measureText(label).width + 14);
      const left = rightX - w;
      if (lineY !== y) {
        // Moved clear of an overlay: connect the button back to its line
        ctx.strokeStyle = bg;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(left + w / 2, lineY);
        ctx.lineTo(left + w / 2, y - h / 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(left, y - h / 2, w, h, 3);
      else ctx.rect(left, y - h / 2, w, h);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(label, left + w / 2, y + 4);
      ctx.restore();
      paperTagRectsRef.current.push({ ...hit, x: left, y: y - h / 2, w, h });
      return left;
    };

    const inst = instrumentRef.current;
    const curReplayBar = replayBar(replayRef.current);

    const currentPrice = curReplayBar
      ? curReplayBar.close
      : (currentBidRef.current ?? latestBarRef.current?.close ?? 0);

    const meta = PRECISION_MAP[inst];
    const pip = meta?.pipSize || 0.0001;
    const pipLabel = meta?.pipLabel || 'pips';
    const sel = selectedTradeRef.current;
    const ghost = levelGhostRef.current;
    const TP_COLOR = '#26de81';
    const SL_COLOR = '#ff6b78';
    const INVALID_COLOR = '#787b86';
    // Narrow charts (phones): shorter labels so tags and their buttons fit on screen
    const compact = pane.w < 560;
    const buttonRoom = (count: number) => count * ((isCoarsePointer() ? 34 : 30) + 4);
    /** Right edge for a row of `count` buttons left of a tag; falls back to the chart's left edge. */
    const buttonsRight = (tagLeft: number, count: number) =>
      tagLeft - 4 - buttonRoom(count) < 6 ? 6 + buttonRoom(count) : tagLeft - 4;

    /** Draws the TP and SL lines of a position/order (or the level being dragged) and their remove buttons. */
    const drawLevels = (
      owner: TradeOwner,
      id: string,
      side: OrderSide,
      lots: number,
      refPrice: number,
      levels: { tp: number | null; sl: number | null },
      selected: boolean
    ) => {
      const isLong = side === 'buy';
      for (const kind of ['tp', 'sl'] as const) {
        const g = ghost && ghost.owner === owner && ghost.id === id && ghost.kind === kind ? ghost : null;
        const price = g ? g.price : levels[kind];
        if (price == null) continue;
        const valid = g ? isValidTradeLevel(owner, id, kind, price) : true;
        const pnl = calcPositionPnl(
          {
            id,
            instrument: inst,
            side,
            lots,
            entryPrice: refPrice,
            lastPrice: refPrice,
            tp: null,
            sl: null,
            openTime: 0,
          },
          price
        );
        const pips = ((price - refPrice) * (isLong ? 1 : -1)) / pip;
        const pipsText = compact ? '' : ` · ${pips >= 0 ? '+' : ''}${pips.toFixed(1)} ${pipLabel}`;
        const text = `${kind.toUpperCase()} ${formatPrice(price)}${pipsText} · ${fmtMoney(pnl)}${valid ? '' : ' · invalid'}`;
        const color = valid ? (kind === 'tp' ? TP_COLOR : SL_COLOR) : INVALID_COLOR;
        const drawn = drawTagLine(
          price,
          color,
          text,
          { dashed: true, width: g ? 1.6 : 1.2, icon: '⇅' },
          { kind, owner, id }
        );
        if (drawn && selected && !g) {
          const right = buttonsRight(drawn.left, 1);
          const rowY = clearRowY(drawn.y, right - buttonRoom(1), right);
          lineButton(
            '×',
            right,
            rowY,
            kind === 'tp' ? '#089981' : '#f23645',
            { kind: kind === 'tp' ? 'remove-tp' : 'remove-sl', owner, id },
            drawn.y
          );
        }
      }
    };

    /** TP / SL "drag me" buttons on a selected line for levels that aren't set yet. */
    const drawAddButtons = (
      owner: TradeOwner,
      id: string,
      levels: { tp: number | null; sl: number | null },
      rightX: number,
      y: number,
      lineY: number = y
    ) => {
      let x = rightX;
      for (const kind of ['sl', 'tp'] as const) {
        const dragging = ghost && ghost.owner === owner && ghost.id === id && ghost.kind === kind;
        if (levels[kind] != null || dragging) continue;
        x =
          lineButton(
            kind.toUpperCase(),
            x,
            y,
            kind === 'tp' ? '#089981' : '#f23645',
            { kind: kind === 'tp' ? 'add-tp' : 'add-sl', owner, id },
            lineY
          ) - 4;
      }
    };

    for (const pos of paperRef.current.positions) {
      if (pos.instrument !== inst) continue;
      const isSel = sel?.owner === 'pos' && sel.id === pos.id;
      const pnl = calcPositionPnl(pos, currentPrice);
      const col = pos.side === 'buy' ? '#089981' : '#f23645';
      drawLevels('pos', pos.id, pos.side, pos.lots, pos.entryPrice, pos, isSel);
      const entry = drawTagLine(
        pos.entryPrice,
        col,
        compact
          ? `${pos.side.toUpperCase()} ${pos.lots} · ${fmtMoney(pnl)}`
          : `${pos.side.toUpperCase()} ${pos.lots} @ ${formatPrice(pos.entryPrice)} | ${fmtMoney(pnl)}`,
        { width: isSel ? 2.2 : 1.4 },
        { kind: 'entry', owner: 'pos', id: pos.id }
      );
      if (entry && isSel) {
        const count = 1 + (pos.tp == null ? 1 : 0) + (pos.sl == null ? 1 : 0);
        const right = buttonsRight(entry.left, count);
        const rowY = clearRowY(entry.y, right - buttonRoom(count), right);
        const editLeft = lineButton(
          '✎',
          right,
          rowY,
          '#434651',
          { kind: 'edit', owner: 'pos', id: pos.id },
          entry.y
        );
        drawAddButtons('pos', pos.id, pos, editLeft - 4, rowY, entry.y);
      }
    }

    for (const ord of paperRef.current.orders) {
      if (ord.instrument !== inst) continue;
      const isSel = sel?.owner === 'ord' && sel.id === ord.id;
      drawLevels('ord', ord.id, ord.side, ord.lots, ord.price, ord, isSel);
      const line = drawTagLine(
        ord.price,
        '#f2b94b',
        compact
          ? `${ord.side.toUpperCase()} ${ord.type.toUpperCase()} ${ord.lots}`
          : `${ord.side.toUpperCase()} ${ord.type.toUpperCase()} ${ord.lots} @ ${formatPrice(ord.price)}`,
        { dashed: true, width: isSel ? 2.2 : 1.4, icon: '⇅' },
        { kind: 'order', owner: 'ord', id: ord.id }
      );
      if (line && isSel) {
        const count = (ord.tp == null ? 1 : 0) + (ord.sl == null ? 1 : 0);
        const right = buttonsRight(line.left, count);
        const rowY = clearRowY(line.y, right - buttonRoom(count), right);
        drawAddButtons('ord', ord.id, ord, right, rowY, line.y);
      }
    }
    ctx.restore();

    // 2. User Drawings
    const proj = getProjector();
    if (!proj) return;
    layoutsRef.current = new Map();
    const renderOne = (d: DrawingItem, selected: boolean, hovered = false) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, pane.w, pane.h);
      ctx.clip();

      if (!RR_TOOLS.has(d.type)) {
        // All regular tools: one layout drives both painting and hit-testing
        const editing = editingTextIdRef.current === d.id;
        const canAddText = selected && !d.locked && !drawingsLockedRef.current && !viewOnly;
        const layout = layoutDrawing(
          editing ? { ...d, text: shapeEditRef.current ? shapeEditRef.current.text : ' ' } : d,
          proj,
          !!d.preview,
          editing ? 'editing' : canAddText ? 'add' : undefined
        );
        if (editing) shapeEditRef.current?.place();
        if (!d.preview) layoutsRef.current.set(d.id, layout);
        paintLayout(ctx, layout, {
          color: d.color || (d.type === 'highlighter' ? '#f2b94b' : '#2962ff'),
          width: d.width || 1.8,
          dash: d.dash,
          preview: d.preview,
          selected: (!!d.preview || selected || hovered) && editingTextIdRef.current !== d.id,
          hotRole: hoverDrawRef.current?.id === d.id ? hoverDrawRef.current.role : null,
          isDark,
        });
        // A selected note gets a frame around its text, as in TradingView
        if (selected && !d.preview && TOOL_DEFS[d.type]?.text && editingTextIdRef.current !== d.id) {
          const lbl = layout.prims.find(p => p.k === 'label');
          if (lbl && lbl.k === 'label') {
            const box = labelBox(ctx, lbl);
            ctx.save();
            ctx.setLineDash([]);
            ctx.strokeStyle = '#2962ff';
            ctx.lineWidth = 1;
            ctx.strokeRect(
              Math.round(box.x - 4) + 0.5,
              Math.round(box.y - 3) + 0.5,
              Math.round(box.w + 8),
              Math.round(box.h + 6)
            );
            ctx.restore();
          }
        }
        ctx.restore();
        return;
      }

      // Long / Short position (R:R) tool
      ctx.lineWidth = d.width || (selected ? 2.2 : 1.8);
      ctx.setLineDash(d.preview ? [5, 4] : []);
      {
        const rr = getRRGeometry(d);
        if (rr) {
          const { isLong, entryPrice, targetPrice, stopPrice, x1, rw, entryY, tpY, slY } = rr;
          const x2 = x1 + rw;
          const zoneAlpha = selected ? 0.22 : 0.15;

          // Zones: soft fills, no heavy outlines
          ctx.fillStyle = `rgba(8, 153, 129, ${zoneAlpha})`;
          ctx.fillRect(x1, Math.min(entryY, tpY), rw, Math.abs(tpY - entryY));
          ctx.fillStyle = `rgba(242, 54, 69, ${zoneAlpha})`;
          ctx.fillRect(x1, Math.min(entryY, slY), rw, Math.abs(slY - entryY));

          // Thin level lines at target, stop and entry
          const hLine = (y: number, color: string) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x1, Math.round(y) + 0.5);
            ctx.lineTo(x2, Math.round(y) + 0.5);
            ctx.stroke();
          };
          hLine(tpY, 'rgba(8, 153, 129, 0.9)');
          hLine(slY, 'rgba(242, 54, 69, 0.9)');
          hLine(entryY, isDark ? '#9598a1' : '#6a6d78');

          // Stats
          const meta = PRECISION_MAP[instrumentRef.current];
          const pip = meta?.pipSize || 0.0001;
          const pipLabel = meta?.pipLabel || 'pips';
          const contract = meta?.contractSize || 1;
          const lotsNum = Math.max(0.01, Number(quickLotsRef.current) || 1);
          const reward = Math.abs(targetPrice - entryPrice);
          const risk = Math.max(1e-9, Math.abs(entryPrice - stopPrice));
          const money = (v: number) =>
            `$${(v * lotsNum * contract).toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}`;
          const pct = (v: number) => (entryPrice ? ((v / entryPrice) * 100).toFixed(2) : '0.00');
          const pips = (v: number) => (v / pip).toFixed(1);

          const targetTxt = `Target ${formatPrice(targetPrice)} · ${pips(reward)} ${pipLabel} (${pct(reward)}%) · +${money(reward)}`;
          const stopTxt = `Stop ${formatPrice(stopPrice)} · ${pips(risk)} ${pipLabel} (${pct(risk)}%) · −${money(risk)}`;
          const centerTxt = `${isLong ? 'Long' : 'Short'} ${lotsNum} lot${lotsNum === 1 ? '' : 's'} · R:R ${(reward / risk).toFixed(2)}`;

          // Rounded label pills, centred on the box and kept inside the chart pane
          ctx.font = '600 11px -apple-system, "Segoe UI", Roboto, sans-serif';
          ctx.textBaseline = 'middle';
          const pillH = 18;
          const midX = (x1 + x2) / 2;
          const pill = (text: string, top: number, bg: string, fg: string, border?: string) => {
            const w = ctx.measureText(text).width + 14;
            const cx = Math.min(Math.max(midX, w / 2 + 4), pane.w - w / 2 - 4);
            const left = cx - w / 2;
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') ctx.roundRect(left, top, w, pillH, 4);
            else ctx.rect(left, top, w, pillH);
            ctx.fillStyle = bg;
            ctx.fill();
            if (border) {
              ctx.strokeStyle = border;
              ctx.lineWidth = 1;
              ctx.stroke();
            }
            ctx.fillStyle = fg;
            ctx.fillText(text, left + 7, top + pillH / 2 + 0.5);
          };

          // Target / stop labels sit just outside their edge so the zones stay readable
          pill(targetTxt, isLong ? tpY - pillH - 4 : tpY + 4, '#089981', '#ffffff');
          pill(stopTxt, isLong ? slY + 4 : slY - pillH - 4, '#f23645', '#ffffff');
          pill(
            centerTxt,
            entryY - pillH / 2,
            isDark ? 'rgba(19, 23, 34, 0.92)' : 'rgba(255, 255, 255, 0.95)',
            isDark ? '#d1d4dc' : '#131722',
            isDark ? '#434651' : '#c8cdd7'
          );
          ctx.textBaseline = 'alphabetic';
        }
      }
      if (selected || hovered) {
        ctx.setLineDash([]);
        {
          const rr = getRRGeometry(d);
          if (rr) {
            // Small square handles, TradingView style
            for (const hdl of rr.handles) {
              ctx.fillStyle = isDark ? '#131722' : '#ffffff';
              ctx.strokeStyle = hdl.color;
              ctx.lineWidth = 1.5;
              ctx.fillRect(hdl.x - 4, hdl.y - 4, 8, 8);
              ctx.strokeRect(hdl.x - 4, hdl.y - 4, 8, 8);
            }
          }
        }
      }
      ctx.restore();
    };

    if (!drawingsHiddenRef.current) {
      for (const d of drawingsRef.current) {
        renderOne(d, d.id === selectedIdRef.current, hoverDrawRef.current?.id === d.id);
      }
      if (measureRef.current) renderOne(measureRef.current, false);
      if (draftRef.current) {
        const draft = draftRef.current;
        renderOne(
          {
            ...draft,
            points: finalizePoints(draft.type, draft.points),
            preview: true,
          },
          true
        );
      }

      // Edit mode, as in TradingView: the points of the selected (or new) drawing are
      // marked on the price and time axes, with the range between them shaded
      const focus = draftRef.current ?? drawingsRef.current.find(d => d.id === selectedIdRef.current);
      if (focus && TOOL_DEFS[focus.type]?.create !== 'free') {
        const axisW = w - pane.w;
        const axisH = h - pane.h;
        const ys =
          focus.type === 'vline'
            ? []
            : focus.points
                .map(p => ({ y: yForPrice(p.price), price: p.price }))
                .filter((v): v is { y: number; price: number } => v.y != null);
        const xs =
          focus.type === 'hline'
            ? []
            : focus.points
                .map(p => ({ x: xForTime(p.time), time: p.time }))
                .filter((v): v is { x: number; time: number } => v.x != null);
        ctx.save();
        ctx.font = '11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif';
        ctx.textBaseline = 'middle';
        if (ys.length && axisW > 0) {
          const top = Math.max(0, Math.min(...ys.map(v => v.y)));
          const bottom = Math.min(pane.h, Math.max(...ys.map(v => v.y)));
          ctx.fillStyle = 'rgba(41, 98, 255, 0.2)';
          if (bottom > top) ctx.fillRect(pane.w, top, axisW, bottom - top);
          for (const v of ys) {
            if (v.y < 0 || v.y > pane.h) continue;
            ctx.fillStyle = '#2962ff';
            ctx.fillRect(pane.w, v.y - 9, axisW, 18);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(formatPrice(v.price), pane.w + 6, v.y + 0.5);
          }
        }
        if (xs.length && axisH > 0) {
          const left = Math.max(0, Math.min(...xs.map(v => v.x)));
          const right = Math.min(pane.w, Math.max(...xs.map(v => v.x)));
          ctx.fillStyle = 'rgba(41, 98, 255, 0.2)';
          if (right > left) ctx.fillRect(left, pane.h, right - left, axisH);
          // Left to right; a label that would overlap the previous one is skipped
          let lastRight = -Infinity;
          for (const v of [...xs].sort((p, q) => p.x - q.x)) {
            if (v.x < 0 || v.x > pane.w) continue;
            const text = fmtAxisTime(v.time);
            const tw = ctx.measureText(text).width + 12;
            const lx = Math.min(Math.max(v.x - tw / 2, 0), pane.w - tw);
            if (lx < lastRight + 2) continue;
            lastRight = lx + tw;
            ctx.fillStyle = '#2962ff';
            ctx.fillRect(lx, pane.h, tw, axisH);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(text, lx + 6, pane.h + axisH / 2 + 0.5);
          }
        }
        ctx.restore();
      }
    }

    if (
      hoverRef.current &&
      hoverRef.current.x != null &&
      hoverRef.current.y != null &&
      !['cursor', 'dot', 'arrowCursor', 'eraser'].includes(activeToolRef.current)
    ) {
      ctx.save();
      ctx.strokeStyle = 'rgba(209,212,220,0.35)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hoverRef.current.x, 0);
      ctx.lineTo(hoverRef.current.x, pane.h);
      ctx.moveTo(0, hoverRef.current.y);
      ctx.lineTo(pane.w, hoverRef.current.y);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    formatPrice,
    getProjector,
    getRRGeometry,
    isValidTradeLevel,
    logicalForTime,
    paneSize,
    xForTime,
    yForPrice,
  ]);
  drawAllRef.current = drawAll;

  // R:R labels show $ amounts for the chosen lot size, so redraw when it changes
  useEffect(() => {
    drawAll();
  }, [quickLots, drawAll]);

  // Synchronize lightweight-charts theme with current application theme
  useEffect(() => {
    if (!mounted || !chartRef.current) return;
    const isDark = theme === 'dark';
    chartRef.current.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0b0e14' : '#ffffff' },
        textColor: isDark ? '#d1d4dc' : '#131722',
      },
      rightPriceScale: {
        borderColor: isDark ? '#2a2e39' : '#e0e3eb',
      },
      timeScale: {
        borderColor: isDark ? '#2a2e39' : '#e0e3eb',
      },
    });
    drawAll();
  }, [theme, mounted, drawAll]);

  // Evaluate Paper Trading stops and working orders on live ticks or replay steps.
  // Price data is BID-based: buys fill / shorts exit on the ASK, sells fill / longs exit on the BID.
  // When a single bar spans both TP and SL we assume the stop was hit first (conservative backtest).
  const evaluatePaperOrdersAndStops = useCallback(
    (
      inst: InstrumentId,
      bidHigh: number,
      bidLow: number,
      bidVal: number,
      askVal: number
    ) => {
      const cur = paperRef.current;
      const spread = Math.max(0, askVal - bidVal);
      const askHigh = bidHigh + spread;
      const askLow = bidLow + spread;
      const { time: eventTime, label: eventLabel } = simClock();
      let changed = false;
      const nextPositions = [...cur.positions];
      const nextOrders = [...cur.orders];
      const nextHistory = [...cur.history];
      const closedTrades: JournalTrade[] = [];
      let nextBalance = cur.balance;
      let nextRealized = cur.realizedPnl;

      // 1. Check Working Limit / Stop Orders
      for (let i = nextOrders.length - 1; i >= 0; i--) {
        const ord = nextOrders[i];
        if (ord.instrument !== inst) continue;
        let triggered = false;
        if (ord.type === 'limit') {
          triggered = ord.side === 'buy' ? askLow <= ord.price : bidHigh >= ord.price;
        } else if (ord.type === 'stop') {
          triggered = ord.side === 'buy' ? askHigh >= ord.price : bidLow <= ord.price;
        }
        if (triggered) {
          nextOrders.splice(i, 1);
          nextPositions.push({
            id: newId('pos'),
            instrument: ord.instrument,
            side: ord.side,
            lots: ord.lots,
            entryPrice: ord.price,
            lastPrice: ord.price,
            tp: ord.tp,
            sl: ord.sl,
            openTime: eventTime,
          });
          changed = true;
        }
      }

      // 2. Check Open Positions for TP / SL hits
      for (let i = nextPositions.length - 1; i >= 0; i--) {
        const pos = { ...nextPositions[i] };
        if (pos.instrument !== inst) continue;
        const isLong = pos.side === 'buy';
        pos.lastPrice = isLong ? bidVal : askVal;
        nextPositions[i] = pos;

        // Longs close by selling at the bid, shorts close by buying at the ask
        const exitHigh = isLong ? bidHigh : askHigh;
        const exitLow = isLong ? bidLow : askLow;
        const slHit = pos.sl != null && (isLong ? exitLow <= pos.sl : exitHigh >= pos.sl);
        const tpHit = pos.tp != null && (isLong ? exitHigh >= pos.tp : exitLow <= pos.tp);

        let exitReason: string | null = null;
        let exitPrc: number | null = null;
        if (slHit) {
          exitReason = 'Stop Loss';
          exitPrc = pos.sl;
        } else if (tpHit) {
          exitReason = 'Take Profit';
          exitPrc = pos.tp;
        }

        if (exitReason && exitPrc != null) {
          const pnl = calcPositionPnl(pos, exitPrc);
          nextPositions.splice(i, 1);
          nextBalance = Number((nextBalance + pnl).toFixed(2));
          nextRealized = Number((nextRealized + pnl).toFixed(2));
          nextHistory.unshift({
            id: pos.id,
            instrument: pos.instrument,
            side: pos.side,
            lots: pos.lots,
            entryPrice: pos.entryPrice,
            exitPrice: exitPrc,
            pnl: Number(pnl.toFixed(2)),
            reason: exitReason,
            closedAt: eventLabel,
            closeBarTime: eventTime,
          });
          closedTrades.push(journalRow(pos, exitPrc, pnl, exitReason, eventTime, eventLabel));
          changed = true;
        }
      }

      if (changed) {
        savePaper({
          ...cur,
          balance: nextBalance,
          realizedPnl: nextRealized,
          positions: nextPositions,
          orders: nextOrders,
          history: nextHistory.slice(0, 200),
        });
        recordTrades(closedTrades);
        syncTradeMarkers();
      } else {
        setPaper({ ...cur, positions: nextPositions });
      }
    },
    [journalRow, recordTrades, savePaper, simClock, syncTradeMarkers]
  );

  // Initialize lightweight-charts instance once on mount (NO BACKGROUND GRID)
  useEffect(() => {
    if (!mounted || !chartContainerRef.current) return;
    const container = chartContainerRef.current;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e14' },
        textColor: '#d1d4dc',
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { visible: false },
      },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
      rightPriceScale: {
        borderColor: '#2a2e39',
        autoScale: true,
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      localization: {
        timeFormatter: (time: number) =>
          typeof time === 'number'
            ? new Date(time * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
            : '',
      },
      timeScale: {
        borderColor: '#2a2e39',
        timeVisible: true,
        secondsVisible: false,
        barSpacing: 8,
        rightOffset: 8,
        tickMarkFormatter: (time: number, tickMarkType: number) => {
          if (typeof time !== 'number') return '';
          const d = new Date(time * 1000);
          const months = [
            'Jan',
            'Feb',
            'Mar',
            'Apr',
            'May',
            'Jun',
            'Jul',
            'Aug',
            'Sep',
            'Oct',
            'Nov',
            'Dec',
          ];
          if (tickMarkType <= 2) return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
          return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(
            2,
            '0'
          )}`;
        },
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#089981',
      downColor: '#f23645',
      borderVisible: false,
      wickUpColor: '#089981',
      wickDownColor: '#f23645',
    });

    // Candles use the full height (no volume pane)
    chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.06 } });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;

    chart.subscribeCrosshairMove(param => {
      drawAll();
      const r = replayRef.current;
      if (r.mode !== 'off' && r.mode !== 'pick' && (!param || !param.time)) {
        setLegendBar(replayBar(r) || latestBarRef.current);
        return;
      }
      if (!param || !param.time) {
        isHoveringCrosshairRef.current = false;
        setLegendBar(latestBarRef.current);
        return;
      }
      isHoveringCrosshairRef.current = true;
      const c = param.seriesData.get(candleSeries) as Candle | undefined;
      if (c) setLegendBar(c);
    });

    const ro = new ResizeObserver(() => {
      const canvas = drawCanvasRef.current;
      if (!canvas || !chartContainerRef.current) return;
      const dpr = window.devicePixelRatio || 1;
      const w = chartContainerRef.current.clientWidth;
      const h = chartContainerRef.current.clientHeight;
      chart.applyOptions({ width: w, height: h });
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawAll();
      // Marker labels depend on width (hidden on phones), e.g. after rotating the device
      syncTradeMarkers();
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [mounted, drawAll, syncTradeMarkers]);

  const updateViewLabel = useCallback(() => {
    const r = replayRef.current;
    if (r.mode === 'pick') {
      setRangeLabel('Replay · click a bar to start');
      return;
    }
    if (r.mode !== 'off') {
      setRangeLabel('Bar replay · free chart pan enabled');
      return;
    }
    const chart = chartRef.current;
    if (!chart) return;
    const logical = chart.timeScale().getVisibleLogicalRange();
    if (!logical || !candlesRef.current.length) {
      setRangeLabel(hasMoreRef.current ? 'Scroll left to load history' : '');
      return;
    }
    const tFrom = timeForLogical(logical.from);
    const tTo = timeForLogical(logical.to);
    if (tFrom && tTo) {
      setRangeLabel(
        `${fmtUtc(tFrom)} → ${fmtUtc(tTo)} UTC · ${candlesRef.current.length.toLocaleString()} bars`
      );
    }
  }, [timeForLogical]);

  const applySeries = useCallback(
    (data: Candle[]) => {
      const cs = candleSeriesRef.current;
      if (!cs) return;
      cs.setData(data.map(b => ({ ...b, time: b.time as Time })));
      latestBarRef.current = data[data.length - 1] || null;
      if (!isHoveringCrosshairRef.current) {
        setLegendBar(latestBarRef.current);
      }
      syncTradeMarkers();
      drawAll();
    },
    [drawAll, syncTradeMarkers]
  );

  // Bar Replay functions — FREE CHART MOVEMENT & MULTI-TIMEFRAME SUPPORT
  const showReplayIndex = useCallback(
    (index: number, isInitialPick = false, advanceClock = true) => {
      const r = replayRef.current;
      if (!r.source?.length) return;
      const prevIndex = r.index;
      const prevWasPartial = r.partial != null && r.partialIndex === prevIndex;
      // Stepping forward from a forming candle first finishes that candle (like TradingView)
      // instead of jumping past the rest of it
      const finishing = !isInitialPick && advanceClock && prevWasPartial && index === prevIndex + 1;
      const clamped = finishing ? prevIndex : Math.max(0, Math.min(r.source.length - 1, index));
      const stepped =
        !isInitialPick && prevIndex >= 0 && (finishing || clamped === prevIndex + 1);
      r.index = clamped;
      const full = r.source[clamped];

      // Moving to a bar (step / play / back / jump) sets the replay clock to that bar's close.
      // A timeframe switch passes advanceClock=false to keep the clock where it was.
      if (advanceClock) {
        r.cutoff = full.time + (TIMEFRAME_SECONDS[timeframeRef.current] || 60);
        r.partial = null;
        r.partialIndex = -1;
      }
      // What's on screen: the in-progress candle when the clock is inside this bar
      const bar = r.partial && r.partialIndex === clamped ? r.partial : full;

      const chart = chartRef.current;
      const prevLogical = chart?.timeScale().getVisibleLogicalRange();

      if (stepped) {
        if (prevWasPartial && !finishing) {
          // The in-progress candle we were showing has now finished: draw its final values
          const done = r.source[prevIndex];
          candleSeriesRef.current?.update({ ...done, time: done.time as Time });
        }
        candleSeriesRef.current?.update({ ...bar, time: bar.time as Time });
      } else {
        const slice = r.source.slice(0, clamped).concat(bar);
        adjustingRangeRef.current = true;
        candleSeriesRef.current?.setData(slice.map(b => ({ ...b, time: b.time as Time })));
        if (chart) {
          const span =
            prevLogical && prevLogical.to > prevLogical.from
              ? Math.max(30, prevLogical.to - prevLogical.from)
              : 100;
          if (isInitialPick) {
            chart.timeScale().setVisibleLogicalRange({
              from: clamped - span * 0.72,
              to: clamped + span * 0.28,
            });
          } else if (prevLogical) {
            chart.timeScale().setVisibleLogicalRange(prevLogical);
          }
        }
        adjustingRangeRef.current = false;
      }

      latestBarRef.current = bar;
      currentBidRef.current = bar.close;
      currentAskRef.current = bar.close;
      setBidPrice(bar.close);
      setAskPrice(bar.close);
      if (stepped && prevWasPartial && !finishing) {
        // Check stops/orders against the rest of the bar that was only partly revealed
        const done = r.source[prevIndex];
        evaluatePaperOrdersAndStops(instrumentRef.current, done.high, done.low, done.close, done.close);
      }
      evaluatePaperOrdersAndStops(instrumentRef.current, bar.high, bar.low, bar.close, bar.close);
      if (!isHoveringCrosshairRef.current) setLegendBar(bar);
      const forming =
        bar === r.partial && r.cutoff != null ? ` · forming until ${fmtUtc(r.cutoff).slice(11)}` : '';
      setReplayStatus(
        `${timeframeRef.current.toUpperCase()} · ${fmtUtc(bar.time)} UTC${forming} · bar ${clamped + 1} / ${
          r.source.length
        }`
      );
      syncTradeMarkers();
      updateViewLabel();
      drawAll();
      requestAnimationFrame(drawAll);
    },
    [drawAll, evaluatePaperOrdersAndStops, syncTradeMarkers, updateViewLabel]
  );

  /**
   * Scrolls the chart to a time (or a time span), loading older bars first when it is further
   * back than what is loaded, and selects a drawing there if one is given.
   */
  const focusTime = useCallback(
    async (time: number, end?: number, drawingId?: string) => {
      const chart = chartRef.current;
      const cs = candleSeriesRef.current;
      if (!chart || !cs || !candlesRef.current.length) return;
      const gen = loadGenRef.current;
      const tfSec = TIMEFRAME_SECONDS[timeframeRef.current] || 60;
      const margin = tfSec * 60;
      // Pages of up to 5000 bars; the timeframe was chosen so this stays a few requests
      for (let guard = 0; guard < 8; guard++) {
        const first = candlesRef.current[0]?.time;
        if (first == null || first <= time - margin || !hasMoreRef.current) break;
        setRangeLabel('Loading history for this drawing...');
        try {
          const params = new URLSearchParams({
            instrument: instrumentRef.current,
            timeframe: timeframeRef.current,
            limit: '5000',
            before: String(first),
          });
          const res = await fetch('/api/candles?' + params, { cache: 'no-store' });
          const data = await res.json();
          if (gen !== loadGenRef.current) return;
          if (!res.ok || data.error) break;
          const fresh = ((data.candles || []) as Candle[]).filter(b => b.time < first);
          if (!fresh.length) {
            hasMoreRef.current = false;
            break;
          }
          hasMoreRef.current = !!data.hasMore;
          candlesRef.current = fresh.concat(candlesRef.current);
        } catch {
          break;
        }
      }
      if (gen !== loadGenRef.current) return;

      const list = candlesRef.current;
      const i0 = indexAtTime(list, time);
      const i1 = indexAtTime(list, end ?? time);
      const minHalf = Math.min(120, Math.max(40, Math.floor((paneSize().w || 900) / 16)));
      const pad = Math.max(minHalf, Math.ceil((i1 - i0) * 0.6));
      const mid = (i0 + i1) / 2;
      adjustingRangeRef.current = true;
      cs.setData(list.map(b => ({ ...b, time: b.time as Time })));
      chart.priceScale('right').applyOptions({ autoScale: true });
      setAutoScale(true);
      chart.timeScale().setVisibleLogicalRange({ from: mid - pad, to: mid + pad });
      adjustingRangeRef.current = false;
      if (drawingId && drawingsRef.current.some(d => d.id === drawingId)) {
        setSelectedId(drawingId);
        selectedIdRef.current = drawingId;
      }
      syncTradeMarkers();
      drawAll();
      requestAnimationFrame(drawAll);
      updateViewLabel();
    },
    [drawAll, paneSize, syncTradeMarkers, updateViewLabel]
  );
  focusTimeRef.current = focusTime;

  // Load older candles when scrolling left — NEVER prepend mid-drag so the chart never jumps!
  const loadOlder = useCallback(async () => {
    if (isChartPointerDownRef.current) {
      pendingLoadOlderRef.current = true;
      return;
    }
    if (
      loadingOlderRef.current ||
      !hasMoreRef.current ||
      !candlesRef.current.length ||
      replayRef.current.mode !== 'off'
    )
      return;
    if (Date.now() - olderFailedAtRef.current < 2000) return;

    loadingOlderRef.current = true;
    pendingLoadOlderRef.current = false;
    edgeLoadsRef.current += 1;
    const gen = loadGenRef.current;
    const before = candlesRef.current[0].time;
    setRangeLabel('Loading earlier bars...');

    try {
      const params = new URLSearchParams({
        instrument: instrumentRef.current,
        timeframe: timeframeRef.current,
        limit: String(PAGE),
        before: String(before),
      });
      const res = await fetch('/api/candles?' + params, { cache: 'no-store' });
      const data = await res.json();
      if (gen !== loadGenRef.current) return;

      if (isChartPointerDownRef.current) {
        pendingLoadOlderRef.current = true;
        return;
      }

      const have = new Set(candlesRef.current.map(b => b.time));
      const fresh = ((data.candles || []) as Candle[]).filter(
        b => !have.has(b.time) && b.time < before
      );
      hasMoreRef.current = !!data.hasMore && fresh.length > 0;
      if (!fresh.length) {
        hasMoreRef.current = false;
        updateViewLabel();
        return;
      }

      const chart = chartRef.current;
      const cs = candleSeriesRef.current;
      const currentRange = chart?.timeScale().getVisibleLogicalRange();

      candlesRef.current = fresh.concat(candlesRef.current);
      adjustingRangeRef.current = true;
      if (cs) {
        cs.setData(candlesRef.current.map(b => ({ ...b, time: b.time as Time })));
      }
      if (currentRange && chart) {
        chart.timeScale().setVisibleLogicalRange({
          from: currentRange.from + fresh.length,
          to: currentRange.to + fresh.length,
        });
      }
      adjustingRangeRef.current = false;
      syncTradeMarkers();
      drawAll();
      updateViewLabel();
    } catch (err) {
      olderFailedAtRef.current = Date.now();
      setRangeLabel((err as Error).message);
    } finally {
      loadingOlderRef.current = false;
    }
  }, [drawAll, syncTradeMarkers, updateViewLabel]);

  // Subscribe to visible logical range changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!mounted || !chart) return;
    const handler = (range: { from: number; to: number } | null) => {
      drawAll();
      if (adjustingRangeRef.current || !viewReadyRef.current) return;
      updateViewLabel();
      if (
        !range ||
        replayRef.current.mode !== 'off' ||
        loadingOlderRef.current ||
        !hasMoreRef.current
      )
        return;
      const span = range.to - range.from;
      if (range.from >= 80) edgeLoadsRef.current = 0;
      if (range.from < 35 && range.from > -50 && span < 800 && edgeLoadsRef.current < 6) {
        loadOlder();
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
  }, [mounted, drawAll, loadOlder, updateViewLabel]);

  // Load chart data & start 1s SSE live stream whenever instrument or timeframe changes
  useEffect(() => {
    if (!mounted || !chartRef.current || !candleSeriesRef.current) return;
    const gen = ++loadGenRef.current;
    setLoading(true);

    undoStackRef.current = [];
    draftRef.current = null;
    measureRef.current = null;
    try {
      const raw = JSON.parse(storage.get('chart-drawings:' + instrument) || '[]');
      drawingsRef.current = Array.isArray(raw)
        ? raw
            .filter(d => d && Array.isArray(d.points))
            // Saved 'measure' boxes are now the Date and Price Range drawing
            .map(d => (d.type === 'measure' ? { ...d, type: 'datepricerange' } : d))
        : [];
    } catch {
      drawingsRef.current = [];
    }
    setDrawingsCount(drawingsRef.current.length);

    if (liveStopRef.current) {
      liveStopRef.current();
      liveStopRef.current = null;
    }

    // If user is in Replay mode and changes timeframe, pause timer & fetch enough bars to cover the replay timestamp!
    const r = replayRef.current;
    const isReplaying = r.mode === 'pause' || r.mode === 'play';
    if (isReplaying && r.timer) {
      clearInterval(r.timer);
      r.timer = null;
      r.mode = 'pause';
      setReplayMode('pause');
    }

    (async () => {
      try {
        const fetchLimit = isReplaying ? 3000 : PAGE;
        const params = new URLSearchParams({
          instrument,
          timeframe,
          limit: String(fetchLimit),
        });
        if (isReplaying && r.cutoff != null) {
          params.set('around', String(r.cutoff));
        }
        const res = await fetch('/api/candles?' + params, { cache: 'no-store' });
        const data = await res.json();
        if (gen !== loadGenRef.current) return;
        if (!res.ok || data.error) throw new Error(data.error || 'Failed to load candles');

        candlesRef.current = data.candles || [];
        hasMoreRef.current = !!data.hasMore;
        const pf = PRECISION_MAP[instrument] || { precision: 5, minMove: 0.00001 };
        candleSeriesRef.current?.applyOptions({
          priceFormat: { type: 'price', precision: pf.precision, minMove: pf.minMove },
        });

        edgeLoadsRef.current = 0;
        viewReadyRef.current = false;
        adjustingRangeRef.current = true;
        chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
        setAutoScale(true);

        // If Bar Replay is active, seamlessly transition Replay to the new timeframe at the exact replay timestamp!
        if (isReplaying && r.cutoff != null && candlesRef.current.length > 0) {
          const cutoff = r.cutoff;
          const tfSec = TIMEFRAME_SECONDS[timeframe] || 60;
          const source = candlesRef.current.map(b => ({ ...b }));
          // The bar of the new timeframe that contains the replay clock
          let targetIdx = indexAtTime(source, cutoff - 1);
          let partial: Candle | null = null;
          const cur = source[targetIdx];
          if (cur && cur.time + tfSec > cutoff) {
            // Still forming at the replay clock: rebuild it from 1-minute bars up to the
            // cutoff only, so a higher timeframe never reveals price action from the future
            try {
              const minutes = Math.ceil((cutoff - cur.time) / 60) + 5;
              const p = new URLSearchParams({
                instrument,
                timeframe: 'm1',
                limit: String(Math.min(5000, minutes)),
                before: String(cutoff),
              });
              const m1Res = await fetch('/api/candles?' + p, { cache: 'no-store' });
              const m1Data = await m1Res.json();
              if (gen !== loadGenRef.current) return;
              const inside = ((m1Data.candles || []) as Candle[]).filter(
                b => b.time >= cur.time && b.time < cutoff
              );
              if (inside.length) partial = mergeBars(cur.time, inside);
              else targetIdx = Math.max(0, targetIdx - 1); // nothing traded yet in that bar
            } catch {
              targetIdx = Math.max(0, targetIdx - 1); // fall back to the last completed bar
            }
          }
          r.source = source;
          r.partial = partial;
          r.partialIndex = partial ? targetIdx : -1;
          r.origin = indexAtTime(source, r.originTime ?? cutoff - 1);
          r.index = -1;
          adjustingRangeRef.current = false;
          viewReadyRef.current = true;
          // Keep current replay time exactly unchanged when switching timeframes
          showReplayIndex(targetIdx, true, false);
          setTimeout(drawAll, 40);
        } else {
          applySeries(candlesRef.current);
          const total = candlesRef.current.length;
          const visibleBars = Math.min(120, Math.max(40, Math.floor((paneSize().w || 900) / 8)));
          chartRef.current?.timeScale().applyOptions({ barSpacing: 8, rightOffset: 8 });
          if (total > 0) {
            chartRef.current?.timeScale().setVisibleLogicalRange({
              from: Math.max(0, total - visibleBars),
              to: total + 6,
            });
          }

          requestAnimationFrame(() => {
            if (gen !== loadGenRef.current) return;
            adjustingRangeRef.current = false;
            viewReadyRef.current = true;
            updateViewLabel();
            drawAll();
            setTimeout(drawAll, 50);
            const focus = pendingFocusRef.current;
            if (focus) {
              pendingFocusRef.current = null;
              focusTimeRef.current?.(focus.time, focus.end, focus.drawingId).finally(() =>
                setFocusBusyId(null)
              );
            }
          });

          const latest = latestBarRef.current;
          if (latest) {
            const sprd = (pf.minMove || 0.0001) * 2;
            const ask = Number((latest.close + sprd).toFixed(pf.precision));
            currentBidRef.current = latest.close;
            currentAskRef.current = ask;
            lastBidValueRef.current = latest.close;
            setBidPrice(latest.close);
            setAskPrice(ask);
          }
        }

        // Start the 1-second live poll (unless this effect was torn down while we were fetching)
        if (gen !== loadGenRef.current) return;
        const bucketSec = TIMEFRAME_SECONDS[timeframe];
        // Resume exactly where the loaded candles end so no tick is missed or counted twice
        let lastTickMs: number | null =
          typeof data.liveFrom === 'number' && Number.isFinite(data.liveFrom)
            ? data.liveFrom - 1
            : null;
        let failures = 0;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let stopped = false;
        const controller = new AbortController();

        // Folds ticks into the forming candle of the current timeframe
        const applyTicks = (ticks: LiveTick[]): Candle | null => {
          const list = candlesRef.current;
          let touched: Candle | null = null;
          for (const t of ticks) {
            const bucket = Math.floor(t.timestamp / 1000 / bucketSec) * bucketSec;
            const last = list[list.length - 1];
            if (!last || bucket > last.time) {
              touched = { time: bucket, open: t.bid, high: t.bid, low: t.bid, close: t.bid, volume: t.bidVolume };
              list.push(touched);
            } else if (bucket === last.time) {
              touched = {
                ...last,
                high: Math.max(last.high, t.bid),
                low: Math.min(last.low, t.bid),
                close: t.bid,
                volume: Number((last.volume + t.bidVolume).toFixed(5)),
              };
              list[list.length - 1] = touched;
            }
          }
          return touched;
        };

        const schedule = (ms: number) => {
          if (!stopped) timer = setTimeout(poll, ms);
        };

        /** Re-reads the newest bars and splices them onto the loaded ones, keeping the view */
        const backfillLatest = async () => {
          try {
            const qs = new URLSearchParams({ instrument, timeframe, limit: String(PAGE) });
            const res = await fetch('/api/candles?' + qs, { cache: 'no-store', signal: controller.signal });
            const fresh = await res.json();
            if (stopped || gen !== loadGenRef.current || !res.ok || fresh.error) return;
            const bars = (fresh.candles || []) as Candle[];
            if (!bars.length) return;
            const from = bars[0].time;
            const list = candlesRef.current;
            let keep = list.length;
            while (keep > 0 && list[keep - 1].time >= from) keep--;
            candlesRef.current = list.slice(0, keep).concat(bars);
            if (typeof fresh.liveFrom === 'number' && Number.isFinite(fresh.liveFrom)) {
              lastTickMs = fresh.liveFrom - 1;
            }
            // In Bar Replay the chart shows the replay's own bars: leave them alone
            const live = replayRef.current.mode === 'off' || replayRef.current.mode === 'pick';
            const chart = chartRef.current;
            const cs = candleSeriesRef.current;
            if (!live || !chart || !cs) return;
            const ts = chart.timeScale();
            const range = ts.getVisibleLogicalRange();
            const atLatest = !range || range.to >= list.length - 2;
            adjustingRangeRef.current = true;
            cs.setData(candlesRef.current.map(b => ({ ...b, time: b.time as Time })));
            // Existing bars keep their indices, so the same range shows the same candles
            if (range) ts.setVisibleLogicalRange(range);
            if (atLatest) ts.scrollToRealTime();
            adjustingRangeRef.current = false;
            const last = candlesRef.current[candlesRef.current.length - 1];
            latestBarRef.current = last;
            if (!isHoveringCrosshairRef.current) setLegendBar(last);
            syncTradeMarkers();
            drawAll();
          } catch {
            // the next gap report retries
          }
        };

        const poll = async () => {
          if (stopped) return;
          if (document.visibilityState === 'hidden') {
            schedule(1000);
            return;
          }
          try {
            const qs = new URLSearchParams({ instrument });
            if (lastTickMs != null) qs.set('since', String(lastTickMs));
            const res = await fetch(`/api/live?${qs}`, { cache: 'no-store', signal: controller.signal });
            if (!res.ok) throw new Error(`Live feed ${res.status}`);
            const data = (await res.json()) as { ticks?: LiveTick[]; gap?: boolean };
            if (stopped || gen !== loadGenRef.current) return;
            failures = 0;
            setLiveOnline(true);

            // Ticks were skipped (e.g. the tab slept for minutes): patch just the newest bars in
            // place. Never reload the chart: that threw away history the user had scrolled back
            // to, cancelled drawings in progress and pulled Bar Replay back to the latest bars.
            // Rate-limited so a quiet or lagging feed can't cause a loop.
            if (data.gap && data.ticks?.length && Date.now() - lastLiveReloadRef.current > 60_000) {
              lastLiveReloadRef.current = Date.now();
              await backfillLatest();
              schedule(1000);
              return;
            }

            const ticks = (data.ticks || []).filter(t => lastTickMs == null || t.timestamp > lastTickMs);
            if (ticks.length) {
              lastTickMs = ticks[ticks.length - 1].timestamp;
              const candle = applyTicks(ticks);
              const live = replayRef.current.mode === 'off' || replayRef.current.mode === 'pick';
              if (live) {
                if (candle) {
                  candleSeriesRef.current?.update({ ...candle, time: candle.time as Time });
                  latestBarRef.current = candle;
                  if (!isHoveringCrosshairRef.current) setLegendBar(candle);
                }
                const { bid, ask, timestamp } = ticks[ticks.length - 1];
                currentBidRef.current = bid;
                currentAskRef.current = ask;
                setBidPrice(bid);
                setAskPrice(ask);
                setTickTimeText(new Date(timestamp).toISOString().slice(11, 23) + ' UTC');
                if (lastBidValueRef.current !== null && bid !== lastBidValueRef.current) {
                  setBidFlashClass(bid > lastBidValueRef.current ? 'tick-flash-up' : 'tick-flash-down');
                  setTimeout(() => setBidFlashClass(''), 350);
                }
                lastBidValueRef.current = bid;
                // Check stops against every price seen since the last poll, not just the final one
                let hi = -Infinity;
                let lo = Infinity;
                for (const t of ticks) {
                  if (t.bid > hi) hi = t.bid;
                  if (t.bid < lo) lo = t.bid;
                }
                evaluatePaperOrdersAndStops(instrumentRef.current, hi, lo, bid, TRADE_WITH_SPREAD ? ask : bid);
                drawAll();
              }
            }
            schedule(1000);
          } catch (err) {
            if (stopped || (err as Error).name === 'AbortError') return;
            failures++;
            setLiveOnline(false);
            // Back off up to 15s while the provider is unreachable
            schedule(Math.min(15_000, 1000 * 2 ** Math.min(failures, 4)));
          }
        };

        liveStopRef.current = () => {
          stopped = true;
          controller.abort();
          if (timer) clearTimeout(timer);
        };
        poll();
      } catch (err) {
        if (gen === loadGenRef.current) setRangeLabel((err as Error).message);
      } finally {
        if (gen === loadGenRef.current) setLoading(false);
      }
    })();

    return () => {
      // Invalidate this load so a still-pending fetch never starts polling after teardown
      if (loadGenRef.current === gen) loadGenRef.current++;
      if (liveStopRef.current) {
        liveStopRef.current();
        liveStopRef.current = null;
      }
      setLiveOnline(false);
    };
  }, [
    mounted,
    instrument,
    timeframe,
    applySeries,
    drawAll,
    evaluatePaperOrdersAndStops,
    paneSize,
    showReplayIndex,
    syncTradeMarkers,
    updateViewLabel,
  ]);

  // Drawing persistence helpers
  const snapshot = useCallback(() => {
    undoStackRef.current.push(JSON.stringify(drawingsRef.current));
    if (undoStackRef.current.length > 50) undoStackRef.current.shift();
    redoStackRef.current = [];
  }, []);

  /** Style a new drawing of this tool starts with: what the tool was last set to, else the defaults */
  const styleFor = useCallback((tool: string) => {
    const st = toolStylesRef.current[tool] || {};
    return {
      color: st.color || TOOL_DEFS[tool]?.defaultColor || defaultColorRef.current,
      width: st.width ?? defaultWidthRef.current,
      dash: st.dash ?? defaultDashRef.current,
      fillOpacity: st.fillOpacity ?? defaultFillOpacityRef.current,
      fontSize: st.fontSize,
      textColor: st.textColor,
      bold: st.bold,
      italic: st.italic,
      hAlign: st.hAlign,
      vAlign: st.vAlign,
    };
  }, []);

  const rememberToolStyle = useCallback((tool: string, patch: ToolStyle) => {
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v != null && v !== ''));
    if (!Object.keys(clean).length || TOOL_DEFS[tool]?.group === 'cursors') return;
    toolStylesRef.current = { ...toolStylesRef.current, [tool]: { ...toolStylesRef.current[tool], ...clean } };
    storage.set('tv_tool_styles', JSON.stringify(toolStylesRef.current));
    setToolStylesTick(t => t + 1);
  }, []);

  const saveDrawings = useCallback(() => {
    storage.set(
      'chart-drawings:' + instrumentRef.current,
      JSON.stringify(drawingsRef.current)
    );
    setDrawingsCount(drawingsRef.current.length);
    setDrawingsTick(t => t + 1);
    drawAll();
  }, [drawAll]);

  const selectTool = useCallback(
    (tool: string) => {
      setActiveTool(tool);
      activeToolRef.current = tool;
      draftRef.current = null;
      if (TOOL_DEFS[tool] && TOOL_DEFS[tool].group !== 'cursors' && selectedIdRef.current) {
        setSelectedId(null);
        selectedIdRef.current = null;
      }
      chartRef.current?.applyOptions({
        crosshair: {
          mode: tool === 'arrowCursor' ? CrosshairMode.Hidden : CrosshairMode.Normal,
        },
      });
      drawAll();
    },
    [drawAll]
  );

  const commitDrawing = useCallback(
    (partial: Partial<DrawingItem> & { type: string; points: DrawingPoint[] }) => {
      if (partial.type === 'measure') {
        measureRef.current = {
          id: 'measure',
          type: 'measure',
          points: partial.points.map(p => ({ time: p.time, price: p.price })),
        };
        draftRef.current = null;
        selectTool('cursor');
        return;
      }
      snapshot();
      const pts = partial.points.map(p => ({ time: p.time, price: p.price }));
      const inst = instrumentRef.current;
      const style = styleFor(partial.type);

      if (CHANNEL_TOOLS.has(partial.type) && pts.length >= 3) {
        pts.splice(0, pts.length, ...finalizePoints(partial.type, pts));
      } else if (CHANNEL_TOOLS.has(partial.type) && pts.length === 2) {
        const offset =
          (pts[1].price - pts[0].price) * 0.4 ||
          (PRECISION_MAP[inst]?.minMove || 0.001) * 40;
        pts.push({
          time: pts[0].time,
          price: pts[0].price + offset,
        });
      }

      const d: DrawingItem = {
        id: Math.random().toString(36).slice(2, 9),
        type: partial.type,
        points: pts,
        text: partial.text || '',
        color: partial.color || style.color,
        width: partial.width || style.width,
        dash: partial.dash || style.dash,
        fillOpacity: partial.fillOpacity ?? style.fillOpacity,
        ...(partial.fontSize || style.fontSize ? { fontSize: partial.fontSize || style.fontSize } : {}),
        ...(SHAPE_TEXT[partial.type]
          ? {
              textColor: partial.textColor || style.textColor,
              bold: partial.bold ?? style.bold,
              italic: partial.italic ?? style.italic,
              hAlign: partial.hAlign || style.hAlign,
              vAlign: partial.vAlign || style.vAlign,
            }
          : {}),
        locked: false,
      };
      drawingsRef.current.push(d);
      setSelectedId(d.id);
      selectedIdRef.current = d.id;
      saveDrawings();
      if (!stayInDrawingModeRef.current) {
        selectTool('cursor');
      }
    },
    [saveDrawings, selectTool, snapshot, styleFor]
  );

  const deleteDrawingById = useCallback(
    (id: string | null) => {
      if (!id) return;
      snapshot();
      drawingsRef.current = drawingsRef.current.filter(d => d.id !== id);
      if (selectedIdRef.current === id) {
        setSelectedId(null);
        selectedIdRef.current = null;
      }
      setContextMenu(null);
      saveDrawings();
    },
    [saveDrawings, snapshot]
  );

  const deleteSelected = useCallback(() => {
    if (draftRef.current) {
      draftRef.current = null;
      drawAll();
      return;
    }
    deleteDrawingById(selectedIdRef.current);
  }, [deleteDrawingById, drawAll]);

  const clearDrawings = useCallback(() => {
    if (!drawingsRef.current.length) return;
    snapshot();
    drawingsRef.current = [];
    setSelectedId(null);
    selectedIdRef.current = null;
    setContextMenu(null);
    saveDrawings();
  }, [saveDrawings, snapshot]);

  const undoDrawings = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push(JSON.stringify(drawingsRef.current));
    drawingsRef.current = JSON.parse(prev);
    setSelectedId(null);
    selectedIdRef.current = null;
    saveDrawings();
  }, [saveDrawings]);

  const redoDrawings = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(JSON.stringify(drawingsRef.current));
    drawingsRef.current = JSON.parse(next);
    setSelectedId(null);
    selectedIdRef.current = null;
    saveDrawings();
  }, [saveDrawings]);

  /** Copy of a drawing nudged a few bars right and slightly down, selected afterwards */
  const cloneDrawing = useCallback(
    (src: DrawingItem | null | undefined) => {
      if (!src) return;
      const step = TIMEFRAME_SECONDS[timeframeRef.current] || 60;
      const shift = (PRECISION_MAP[instrumentRef.current]?.minMove || 0.001) * 20;
      const keepStay = stayInDrawingModeRef.current;
      stayInDrawingModeRef.current = true; // cloning must not change the active tool
      commitDrawing({
        ...src,
        points: src.points.map(p => ({ time: p.time + step * 5, price: p.price - shift })),
      });
      stayInDrawingModeRef.current = keepStay;
      setContextMenu(null);
    },
    [commitDrawing]
  );

  /** Ends a path / polyline draft; the last point is the live hover point and is dropped */
  const finishMultiDraft = useCallback(() => {
    const d = draftRef.current;
    if (!d || TOOL_DEFS[d.type]?.create !== 'multi') return false;
    const pts = d.points.slice(0, -1);
    draftRef.current = null;
    if (pts.length >= 2) commitDrawing({ ...d, points: pts });
    else drawAll();
    return true;
  }, [commitDrawing, drawAll]);

  /** Inline text box on the chart, used to create and to edit text / callout notes */
  /**
   * Edits a text / callout drawing right on the chart, TradingView style: a borderless
   * field in the drawing's own font, colour and position. Enter finishes (Shift+Enter
   * adds a line), Esc cancels, clicking elsewhere finishes.
   */
  const editDrawingText = useCallback(
    (d: DrawingItem | null | undefined, isNew = false) => {
      const overlay = drawOverlayRef.current;
      const onShape = !!d && !!SHAPE_TEXT[d.type];
      if (!overlay || !d || !(TOOL_DEFS[d.type]?.text || onShape) || d.locked || drawingsLockedRef.current) return;
      if (onShape && viewOnly) return;
      overlay.querySelector('.draw-text-inline')?.remove();
      if (onShape) shapeEditRef.current = { text: d.text || '', place: () => {} };

      // Hide the drawing's own text while the field sits on top of it
      editingTextIdRef.current = d.id;
      drawAll();
      const label = layoutsRef.current.get(d.id)?.prims.find(p => p.k === 'label');
      const proj = onShape ? getProjector() : null;
      if (onShape ? !proj || !shapeTextPrim(d, proj) : !label || label.k !== 'label') {
        editingTextIdRef.current = null;
        shapeEditRef.current = null;
        drawAll();
        return;
      }

      const callout = d.type === 'callout';
      const fontPx = d.fontSize || (callout ? 13 : 14);
      const lineH = Math.round(fontPx * 1.35);
      const pad = label?.k === 'label' ? label.pad ?? 0 : 0;
      const field = document.createElement('textarea');
      field.className = `draw-text-inline${callout ? ' callout' : ''}${onShape ? ' on-shape' : ''}`;
      field.value = d.text || '';
      field.placeholder = onShape ? 'Add text' : 'Text';
      field.rows = 1;
      field.spellcheck = false;
      // On a line or box the field sits exactly where the text will, turned with the line
      const placeOnShape = () => {
        const pr = getProjector();
        const t = pr && shapeTextPrim(d, pr);
        if (!t) return;
        Object.assign(field.style, {
          left: `${t.x}px`,
          top: `${t.y}px`,
          transform: `rotate(${t.angle}rad) translate(${-t.ax * 100}%, ${-t.ay * 100}%)`,
          textAlign: t.ax === 0 ? 'left' : t.ax === 1 ? 'right' : 'center',
          font: t.font,
          lineHeight: `${lineH}px`,
          color: t.fg,
        });
      };
      if (onShape) {
        shapeEditRef.current = { text: d.text || '', place: placeOnShape };
        placeOnShape();
      } else if (label?.k === 'label') Object.assign(field.style, {
        left: `${label.x}px`,
        top: `${label.y}px`,
        font: `600 ${fontPx}px ${DRAWING_FONT}`,
        lineHeight: `${lineH}px`,
        padding: callout ? `3px ${pad}px 1px` : `0 ${pad}px`,
        color: callout ? '#ffffff' : d.color || '#2962ff',
        background: callout ? d.color || '#2962ff' : 'transparent',
      });
      const fit = () => {
        field.style.width = '0px';
        field.style.height = '0px';
        const least = onShape ? (field.value ? 4 : fontPx * 4.4) : fontPx * 2.4;
        field.style.width = `${Math.max(field.scrollWidth, least) + 2}px`;
        field.style.height = `${field.scrollHeight}px`;
      };

      let done = false;
      const finish = (cancel: boolean, byClickAway = false) => {
        if (done) return;
        done = true;
        if (byClickAway) lastTextEditEndRef.current = Date.now();
        window.removeEventListener('pointerdown', onPressAway, true);
        const text = field.value.replace(/\s+$/, '');
        field.remove();
        editingTextIdRef.current = null;
        if (onShape) {
          // Emptying the text just removes it; the line or box stays
          shapeEditRef.current = null;
          const next = text.trim() ? text : '';
          if (!cancel && next !== (d.text || '')) {
            snapshot();
            d.text = next;
            saveDrawings();
          } else drawAll();
          return;
        }
        const drop = cancel ? isNew : !text.trim();
        if (drop) {
          // A new note left empty disappears without leaving an undo step behind
          if (isNew) undoStackRef.current.pop();
          else snapshot();
          drawingsRef.current = drawingsRef.current.filter(o => o.id !== d.id);
          if (selectedIdRef.current === d.id) {
            setSelectedId(null);
            selectedIdRef.current = null;
          }
        } else if (!cancel && text !== d.text) {
          if (!isNew) snapshot();
          d.text = text;
        }
        saveDrawings();
      };
      field.addEventListener('input', () => {
        fit();
        if (shapeEditRef.current && onShape) {
          shapeEditRef.current.text = field.value;
          drawAll();
        }
      });
      field.addEventListener('keydown', ev => {
        ev.stopPropagation();
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          finish(false);
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          finish(true);
        }
      });
      field.addEventListener('pointerdown', ev => ev.stopPropagation());
      const openedAt = Date.now();
      field.addEventListener('blur', () => {
        if (Date.now() - openedAt < 300) {
          // Focus jumped away while the opening click finished: take it back
          setTimeout(() => field.isConnected && field.focus(), 0);
          return;
        }
        finish(false, true);
      });
      // A press anywhere else finishes too (also when the window had no keyboard focus)
      function onPressAway(ev: PointerEvent) {
        if (ev.target !== field) finish(false, true);
      }
      window.addEventListener('pointerdown', onPressAway, true);
      overlay.appendChild(field);
      fit();
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    },
    [drawAll, getProjector, saveDrawings, snapshot, viewOnly]
  );

  /** Whether the pointer is on the text (or "+ Add text") of a line or box */
  const onShapeText = useCallback((d: DrawingItem, x: number, y: number) => {
    const ctx = drawCanvasRef.current?.getContext('2d');
    const t = layoutsRef.current.get(d.id)?.prims.find(p => p.k === 'text');
    return !!ctx && t?.k === 'text' && hitText(ctx, t, x, y);
  }, []);

  /** Text / callout tool: the note appears where you click and you type straight onto the chart */
  const placeTextAt = useCallback(
    (tool: string, pt: DrawingPoint) => {
      // The click that ends an edit must not start another note
      if (Date.now() - lastTextEditEndRef.current < 350) return;
      const proj = getProjector();
      const box =
        tool === 'callout' && proj && pt.x != null && pt.y != null ? proj.toPoint(pt.x + 40, pt.y - 50) : null;
      commitDrawing({ type: tool, points: box ? [pt, box] : [pt], text: '' });
      const d = drawingsRef.current[drawingsRef.current.length - 1];
      if (d) editDrawingText(d, true);
    },
    [commitDrawing, editDrawingText, getProjector]
  );

  const lastStyleEditRef = useRef<{ id: string; at: number } | null>(null);
  /** Colour / width / style / fill from the properties bar: the selection and the defaults */
  const updateDrawingStyle = useCallback(
    (patch: Partial<DrawingStyle>) => {
      const sel = drawingsRef.current.find(d => d.id === selectedIdRef.current);
      if (sel?.locked) return;
      // The tool keeps this style, so its next drawing looks the same (TradingView)
      rememberToolStyle(sel ? sel.type : activeToolRef.current, patch);
      if (sel) {
        // One undo step per burst of edits (e.g. dragging the opacity slider)
        const last = lastStyleEditRef.current;
        if (!last || last.id !== sel.id || Date.now() - last.at > 1000) snapshot();
        lastStyleEditRef.current = { id: sel.id, at: Date.now() };
        Object.assign(sel, patch);
        saveDrawings();
      } else if (draftRef.current) {
        Object.assign(draftRef.current, patch);
        drawAll();
      }
    },
    [drawAll, rememberToolStyle, saveDrawings, snapshot]
  );

  const reorderDrawing = useCallback(
    (id: string, front: boolean) => {
      const i = drawingsRef.current.findIndex(d => d.id === id);
      if (i < 0) return;
      snapshot();
      const [d] = drawingsRef.current.splice(i, 1);
      if (front) drawingsRef.current.push(d);
      else drawingsRef.current.unshift(d);
      saveDrawings();
    },
    [saveDrawings, snapshot]
  );

  const toggleDrawingLock = useCallback(
    (id: string) => {
      const d = drawingsRef.current.find(o => o.id === id);
      if (!d) return;
      snapshot();
      d.locked = !d.locked;
      saveDrawings();
    },
    [saveDrawings, snapshot]
  );

  /** Settings dialog "Ok": style, text and exact coordinates (times snap to a bar) */
  const applyDrawingSettings = useCallback(
    (id: string, patch: Partial<DrawingItem>) => {
      const d = drawingsRef.current.find(o => o.id === id);
      if (!d) return;
      snapshot();
      const points = patch.points?.map(p => {
        const l = logicalForTime(p.time);
        const t = l != null ? timeForLogical(Math.round(l)) : null;
        return { time: t ?? p.time, price: p.price };
      });
      Object.assign(d, patch, points ? { points: finalizePoints(d.type, points) } : {});
      rememberToolStyle(d.type, {
        color: patch.color || undefined,
        width: patch.width,
        dash: patch.dash,
        fillOpacity: patch.fillOpacity,
        fontSize: patch.fontSize,
        ...(SHAPE_TEXT[d.type]
          ? {
              textColor: patch.textColor,
              bold: patch.bold,
              italic: patch.italic,
              hAlign: patch.hAlign,
              vAlign: patch.vAlign,
            }
          : {}),
      });
      saveDrawings();
    },
    [logicalForTime, rememberToolStyle, saveDrawings, snapshot, timeForLogical]
  );

  // Event point conversion & hit testing
  const eventPoint = useCallback(
    (
      e: React.PointerEvent | PointerEvent | React.MouseEvent,
      snap = true,
      snapToBar = true
    ): DrawingPoint | null => {
      const container = chartContainerRef.current;
      const chart = chartRef.current;
      const series = candleSeriesRef.current;
      if (!container || !chart || !series) return null;
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      let time: number | null = null;
      const logical = chart.timeScale().coordinateToLogical(x);
      if (logical != null) {
        // Like TradingView, points sit exactly on a bar (freehand tools pass snapToBar=false)
        time = timeForLogical(snapToBar ? Math.round(Number(logical)) : Number(logical));
      }
      if (typeof time !== 'number') {
        const direct = chart.timeScale().coordinateToTime(x);
        if (typeof direct === 'number') time = direct;
      }

      const rawPrice = series.coordinateToPrice(y);
      if (typeof time !== 'number' || rawPrice == null) return null;
      let price: number = Number(rawPrice);
      // Magnet: Ctrl/Cmd forces a strong snap; weak mode only snaps within 30 px of a level
      const strong = e.ctrlKey || e.metaKey || magnetStrongRef.current;
      if (snap && (magnetOnRef.current || e.ctrlKey || e.metaKey)) {
        const list = activeBars();
        if (list.length) {
          const bar = list[indexAtTime(list, time)];
          const nearest = [bar.open, bar.high, bar.low, bar.close].reduce((best, val) =>
            Math.abs(val - price) < Math.abs(best - price) ? val : best
          );
          const ny = series.priceToCoordinate(nearest);
          if (strong || (ny != null && Math.abs(Number(ny) - y) <= 30)) price = nearest;
        }
      }
      return { time, price, x, y };
    },
    [activeBars, timeForLogical]
  );

  const hitRRHandle = useCallback(
    (d: DrawingItem, x: number, y: number): RRHandle | null => {
      if (!RR_TOOLS.has(d.type)) return null;
      const rr = getRRGeometry(d);
      if (!rr) return null;
      for (const h of rr.handles) {
        if (Math.hypot(x - h.x, y - h.y) <= touchSlop(9)) return h;
      }
      return null;
    },
    [getRRGeometry]
  );

  /** Edit handle of a (non R:R) drawing under the pointer, from its last painted layout */
  const hitDrawingHandle = useCallback((d: DrawingItem, x: number, y: number) => {
    const layout = layoutsRef.current.get(d.id);
    return layout ? hitHandle(layout, x, y, touchSlop(8)) : null;
  }, []);

  /** Topmost drawing under the pointer: exactly what was painted, handles first */
  const hitTest = useCallback(
    (x: number, y: number): DrawingItem | null => {
      if (drawingsHiddenRef.current) return null;
      const ctx = drawCanvasRef.current?.getContext('2d');
      for (let i = drawingsRef.current.length - 1; i >= 0; i--) {
        const d = drawingsRef.current[i];
        if (RR_TOOLS.has(d.type)) {
          if (hitRRHandle(d, x, y)) return d;
          const rr = getRRGeometry(d);
          if (rr) {
            // Generous vertical margin so the price labels outside the box are clickable too
            const top = Math.min(rr.entryY, rr.tpY, rr.slY) - 24;
            const bottom = Math.max(rr.entryY, rr.tpY, rr.slY) + 24;
            if (x >= rr.x1 - 6 && x <= rr.x2 + 6 && y >= top && y <= bottom) return d;
          }
          continue;
        }
        const layout = layoutsRef.current.get(d.id);
        if (!layout || !ctx) continue;
        if (hitHandle(layout, x, y, touchSlop(8)) || hitLayout(ctx, layout, x, y, touchSlop(6))) {
          return d;
        }
      }
      return null;
    },
    [getRRGeometry, hitRRHandle]
  );

  /** Finds the paper-trading button, price tag, or line (within a few px) under the pointer. */
  const hitPaperLine = useCallback(
    (x: number, y: number): TradeHit | null => {
      // Buttons are registered after tags, so check newest first
      const tags = paperTagRectsRef.current;
      const pad = isCoarsePointer() ? 6 : 0;
      for (let i = tags.length - 1; i >= 0; i--) {
        const tag = tags[i];
        if (
          x >= tag.x - pad &&
          x <= tag.x + tag.w + pad &&
          y >= tag.y - pad &&
          y <= tag.y + tag.h + pad
        ) {
          return { kind: tag.kind, owner: tag.owner, id: tag.id };
        }
      }
      const pane = paneSize();
      if (x < 0 || x > pane.w || y < 0 || y > pane.h) return null;
      const near = (price: number | null | undefined) => {
        if (price == null) return false;
        const ly = yForPrice(price);
        return ly != null && Math.abs(ly - y) <= touchSlop(4);
      };
      const inst = instrumentRef.current;
      for (const pos of paperRef.current.positions) {
        if (pos.instrument !== inst) continue;
        if (near(pos.tp)) return { kind: 'tp', owner: 'pos', id: pos.id };
        if (near(pos.sl)) return { kind: 'sl', owner: 'pos', id: pos.id };
        if (near(pos.entryPrice)) return { kind: 'entry', owner: 'pos', id: pos.id };
      }
      for (const ord of paperRef.current.orders) {
        if (ord.instrument !== inst) continue;
        if (near(ord.tp)) return { kind: 'tp', owner: 'ord', id: ord.id };
        if (near(ord.sl)) return { kind: 'sl', owner: 'ord', id: ord.id };
        if (near(ord.price)) return { kind: 'order', owner: 'ord', id: ord.id };
      }
      return null;
    },
    [paneSize, yForPrice]
  );

  // Global pointer move / up for dragging drawings or Paper Trading TP/SL/Order lines
  useEffect(() => {
    if (!mounted) return;
    const onMove = (e: PointerEvent) => {
      if (isChartPointerDownRef.current) {
        drawAll();
      }
      if (!dragRef.current) return;
      const press = dragRef.current.textPress;
      if (press) {
        // Still a click on the text until the pointer really moves
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
        dragRef.current.textPress = undefined;
      }
      const pt = eventPoint(e, dragRef.current.clone ? false : magnetOnRef.current);
      if (!pt) return;

      if (dragRef.current.paperLine) {
        const line = dragRef.current.paperLine;
        const { kind, id, owner } = line;
        // Entry lines (filled price), remove and edit buttons are click-only
        if (kind === 'entry' || kind === 'edit' || kind === 'remove-tp' || kind === 'remove-sl') return;
        if (!line.moved) {
          if (pt.y == null || Math.abs(pt.y - line.pressY) < (isCoarsePointer() ? 6 : 3)) return;
          line.moved = true;
        }
        const p = PRECISION_MAP[instrumentRef.current]?.precision ?? 5;
        const rounded = Number(pt.price.toFixed(p));

        // TP / SL (new from a TP/SL button, or an existing line): preview until dropped
        if (kind === 'tp' || kind === 'sl' || kind === 'add-tp' || kind === 'add-sl') {
          const level = kind === 'tp' || kind === 'add-tp' ? 'tp' : 'sl';
          levelGhostRef.current = { owner, id, kind: level, price: rounded };
          drawAll();
          return;
        }

        if (kind === 'order') {
          const cur = paperRef.current;
          const ord = cur.orders.find(item => item.id === id);
          // Ignore moves past the market so the order can't be dragged into an instant fill
          if (ord && isValidPendingPrice(ord.side, ord.type, rounded)) {
            const next = {
              ...cur,
              orders: cur.orders.map(o => (o.id === id ? { ...o, price: rounded } : o)),
            };
            paperRef.current = next;
            setPaper(next);
            drawAll();
          }
        }
        return;
      }

      const d = drawingsRef.current.find(item => item.id === dragRef.current?.id);
      if (!d || !dragRef.current.points || !dragRef.current.anchor) return;

      // Dedicated Long/Short R:R handle dragging — glitch-free TP, SL, Width, or whole-box move
      if (dragRef.current.rrRole && RR_TOOLS.has(d.type) && d.points.length >= 3) {
        const isLong = d.type === 'longpos';
        const minGap = (PRECISION_MAP[instrumentRef.current]?.minMove || 0.0001) * 5;
        const entryP = d.points[0].price;
        const role = dragRef.current.rrRole;

        if (role === 'entry') {
          const dPrice = pt.price - dragRef.current.anchor.price;
          const dTime = pt.time - dragRef.current.anchor.time;
          const prec = PRECISION_MAP[instrumentRef.current]?.precision || 5;
          d.points = dragRef.current.points.map(p => ({
            time: p.time + dTime,
            price: Number((p.price + dPrice).toFixed(prec)),
          }));
          drawAll();
          return;
        }
        if (role === 'tp') {
          d.points[1].price = isLong
            ? Math.max(entryP + minGap, pt.price)
            : Math.min(entryP - minGap, pt.price);
          drawAll();
          return;
        }
        if (role === 'sl') {
          d.points[2].price = isLong
            ? Math.min(entryP - minGap, pt.price)
            : Math.max(entryP + minGap, pt.price);
          drawAll();
          return;
        }
        if (role === 'width') {
          const minTime = d.points[0].time + (TIMEFRAME_SECONDS[timeframeRef.current] || 60) * 2;
          const nextTime = Math.max(minTime, pt.time);
          d.points[1].time = nextTime;
          d.points[2].time = nextTime;
          drawAll();
          return;
        }
      }

      if (dragRef.current.role != null) {
        // A handle: move just that point / edge / channel width; Shift locks the angle
        const role = dragRef.current.role;
        const orig = dragRef.current.points;
        let target = pt;
        const proj = e.shiftKey && typeof role === 'number' && orig.length > 1 ? getProjector() : null;
        if (proj && typeof role === 'number') {
          const anchor = orig.length === 2 ? orig[1 - role] : orig[role > 0 ? role - 1 : 1];
          target = constrainPoint(d.type, anchor, pt, proj);
        }
        d.points = dragHandleTo(d, role, target, orig);
      } else {
        // The body: move the whole drawing by whole bars and by price
        const la = logicalForTime(dragRef.current.anchor.time);
        const lp = logicalForTime(pt.time);
        const dBars = la != null && lp != null ? Math.round(lp - la) : 0;
        d.points = translatePoints(
          dragRef.current.points,
          dBars,
          pt.price - dragRef.current.anchor.price,
          { logical: logicalForTime, timeAt: timeForLogical }
        );
      }
      drawAll();
    };

    const onUp = () => {
      if (isChartPointerDownRef.current) {
        isChartPointerDownRef.current = false;
        drawAll();
        if (pendingLoadOlderRef.current) {
          loadOlder();
        }
      }
      if (!dragRef.current) return;
      if (dragRef.current.paperLine) {
        const line = dragRef.current.paperLine;
        dragRef.current = null;
        const ghost = levelGhostRef.current;
        levelGhostRef.current = null;
        if (ghost && line.moved) {
          // Drop: apply the TP/SL only where it's valid; otherwise the level snaps back
          if (isValidTradeLevel(ghost.owner, ghost.id, ghost.kind, ghost.price)) {
            commitTradeLevel(ghost.owner, ghost.id, ghost.kind, ghost.price);
          }
        } else if (line.kind === 'order' && line.moved) {
          savePaper(paperRef.current);
        } else if (!line.moved) {
          if (line.kind === 'remove-tp' || line.kind === 'remove-sl') {
            commitTradeLevel(line.owner, line.id, line.kind === 'remove-tp' ? 'tp' : 'sl', null);
          } else if (line.kind === 'edit' && line.owner === 'pos') {
            setPositionModal({ id: line.id, tab: 'tpsl' });
          }
        }
        drawAll();
        return;
      }
      const drag = dragRef.current;
      dragRef.current = null;
      const moved = drawingsRef.current.find(d => d.id === drag.id);
      const changed = !!moved && JSON.stringify(moved.points) !== JSON.stringify(drag.points);
      if (drag.clone && !changed) {
        // Ctrl+click without dragging makes no copy
        drawingsRef.current = drawingsRef.current.filter(d => d.id !== drag.id);
        setSelectedId(null);
        selectedIdRef.current = null;
      }
      if (drag.before && changed) {
        undoStackRef.current.push(drag.before);
        if (undoStackRef.current.length > 50) undoStackRef.current.shift();
        redoStackRef.current = [];
      }
      saveDrawings();
      if (drag.textPress && moved) editDrawingText(moved);
    };

    // The OS interrupted the gesture (incoming call, system swipe…): drop TP/SL previews
    // instead of applying them, and keep whatever a drawing drag had reached.
    const onCancel = () => {
      isChartPointerDownRef.current = false;
      if (!dragRef.current) return;
      if (dragRef.current.paperLine) {
        dragRef.current = null;
        levelGhostRef.current = null;
        // An order line may have been moved live; persist where it ended up
        savePaper(paperRef.current);
        drawAll();
        return;
      }
      dragRef.current = null;
      saveDrawings();
    };

    // The chart library pans on raw touch events, which preventDefault on pointer events
    // doesn't stop (unlike mouse events). While we own a drag (TP/SL, order, drawing
    // handle), keep its touches away from the chart so it doesn't scroll under the finger.
    const wrapper = document.getElementById('chart-wrapper');
    const blockChartTouch = (e: TouchEvent) => {
      if (!dragRef.current) return;
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
    const touchOpts: AddEventListenerOptions = { capture: true, passive: false };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    wrapper?.addEventListener('touchstart', blockChartTouch, touchOpts);
    wrapper?.addEventListener('touchmove', blockChartTouch, touchOpts);
    wrapper?.addEventListener('touchend', blockChartTouch, touchOpts);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      wrapper?.removeEventListener('touchstart', blockChartTouch, touchOpts);
      wrapper?.removeEventListener('touchmove', blockChartTouch, touchOpts);
      wrapper?.removeEventListener('touchend', blockChartTouch, touchOpts);
    };
  }, [
    mounted,
    commitTradeLevel,
    drawAll,
    editDrawingText,
    eventPoint,
    getProjector,
    isValidPendingPrice,
    isValidTradeLevel,
    loadOlder,
    saveDrawings,
    savePaper,
  ]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!mounted) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing =
        tag === 'INPUT' ||
        tag === 'SELECT' ||
        tag === 'TEXTAREA' ||
        !!(e.target as HTMLElement)?.isContentEditable;
      if (typing && e.key !== 'Escape') return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Drawing tool shortcuts (Alt+T trend line, Alt+H horizontal line, ... as in TradingView)
      const shortcutTool = toolForShortcut(e);
      if (shortcutTool) {
        e.preventDefault();
        selectTool(shortcutTool);
        return;
      }
      if (mod && ((key === 'z' && e.shiftKey) || key === 'y')) {
        e.preventDefault();
        redoDrawings();
        return;
      }
      if (mod && key === 'z') {
        e.preventDefault();
        undoDrawings();
        return;
      }
      if (mod && key === 'c') {
        const sel = drawingsRef.current.find(d => d.id === selectedIdRef.current);
        if (sel && !window.getSelection()?.toString()) {
          clipboardRef.current = JSON.parse(JSON.stringify(sel));
        }
        return;
      }
      if (mod && key === 'v' && clipboardRef.current) {
        e.preventDefault();
        cloneDrawing(clipboardRef.current);
        // Pasting again keeps stepping the copy along
        const last = drawingsRef.current[drawingsRef.current.length - 1];
        if (last) clipboardRef.current = JSON.parse(JSON.stringify(last));
        return;
      }
      if (mod && key === 'd' && selectedIdRef.current) {
        e.preventDefault();
        cloneDrawing(drawingsRef.current.find(d => d.id === selectedIdRef.current));
        return;
      }
      if (e.key === 'Enter' && finishMultiDraft()) {
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      }
      if (e.key === 'Escape') {
        if (measureRef.current) {
          measureRef.current = null;
          drawAll();
        }
        setOrderModalOpen(false);
        setContextMenu(null);
        selectedTradeRef.current = null;
        if (draftRef.current) {
          draftRef.current = null;
          drawAll();
          return;
        }
        if (activeToolRef.current !== 'cursor') {
          selectTool('cursor');
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mounted,
    cloneDrawing,
    deleteSelected,
    drawAll,
    finishMultiDraft,
    redoDrawings,
    selectTool,
    undoDrawings,
  ]);

  const exitReplay = useCallback(() => {
    const r = replayRef.current;
    if (r.timer) clearInterval(r.timer);
    r.mode = 'off';
    r.source = null;
    r.index = -1;
    r.cutoff = null;
    r.partial = null;
    r.partialIndex = -1;
    r.originTime = null;
    setReplayMode('off');
    // Stay where the replay was: the replay bars are the loaded bars up to the replay point,
    // so they keep their positions and the same range shows the same candles
    const ts = chartRef.current?.timeScale();
    const range = ts?.getVisibleLogicalRange();
    adjustingRangeRef.current = true;
    ts?.applyOptions({ rightOffset: 8 });
    if (candlesRef.current.length) {
      applySeries(candlesRef.current);
      if (range) {
        ts?.setVisibleLogicalRange(range);
      } else {
        const total = candlesRef.current.length;
        const visibleBars = Math.min(120, Math.max(40, Math.floor((paneSize().w || 900) / 8)));
        ts?.setVisibleLogicalRange({ from: Math.max(0, total - visibleBars), to: total + 6 });
      }
    }
    adjustingRangeRef.current = false;
    updateViewLabel();
    drawAll();
  }, [applySeries, drawAll, paneSize, updateViewLabel]);

  const enterReplay = useCallback(() => {
    if (!candlesRef.current.length) return;
    const r = replayRef.current;
    if (r.timer) clearInterval(r.timer);
    r.mode = 'pick';
    r.source = null;
    r.index = -1;
    r.cutoff = null;
    r.partial = null;
    r.partialIndex = -1;
    r.originTime = null;
    setReplayMode('pick');
    setReplayStatus('Click a bar on the chart to start replay');
    selectTool('cursor');
    // Keep the bars being looked at: changing rightOffset alone scrolls to the latest bar,
    // which threw a backtest in old history (e.g. 2023) back to the present
    const ts = chartRef.current?.timeScale();
    const range = ts?.getVisibleLogicalRange();
    adjustingRangeRef.current = true;
    ts?.applyOptions({ rightOffset: 14 });
    if (range) ts?.setVisibleLogicalRange(range);
    adjustingRangeRef.current = false;
    updateViewLabel();
  }, [selectTool, updateViewLabel]);

  // Subscribe to chart click for Replay bar picking
  useEffect(() => {
    const chart = chartRef.current;
    if (!mounted || !chart) return;
    const handler = (param: { time?: Time; point?: { x: number; y: number } }) => {
      if (replayRef.current.mode !== 'pick') return;
      let targetTime: number | null = typeof param.time === 'number' ? param.time : null;
      if (targetTime == null && param.point) {
        const logical = chart.timeScale().coordinateToLogical(param.point.x);
        if (logical != null) targetTime = timeForLogical(Number(logical));
      }
      if (targetTime == null) return;
      const r = replayRef.current;
      r.source = candlesRef.current.map(b => ({ ...b }));
      r.origin = indexAtTime(r.source, targetTime);
      const pickedBar = r.source[r.origin];
      r.originTime = pickedBar.time;
      r.partial = null;
      r.partialIndex = -1;
      r.mode = 'pause';
      r.index = -1;
      setReplayMode('pause');
      // Starts the replay clock at the close of the picked bar
      showReplayIndex(r.origin, true, true);
    };
    chart.subscribeClick(handler);
    return () => chart.unsubscribeClick(handler);
  }, [mounted, showReplayIndex, timeForLogical]);

  useEffect(() => {
    const r = replayRef.current;
    if (r.timer) clearInterval(r.timer);
    if (replayMode !== 'play') return;
    r.timer = setInterval(() => {
      if (!r.source || r.index >= r.source.length - 1) {
        r.mode = 'pause';
        setReplayMode('pause');
        if (r.timer) clearInterval(r.timer);
        return;
      }
      showReplayIndex(r.index + 1, false, true);
    }, replaySpeed);
    return () => {
      if (r.timer) clearInterval(r.timer);
    };
  }, [replayMode, replaySpeed, showReplayIndex]);

  // Paper Trading Actions
  const handlePlaceOrder = useCallback(
    ({
      side,
      type,
      lots,
      price,
      tp,
      sl,
    }: {
      side: OrderSide;
      type: OrderType;
      lots: number;
      price?: string | number;
      tp?: string | number | null;
      sl?: string | number | null;
    }): boolean => {
      const lotsNum = Number(lots);
      if (!Number.isFinite(lotsNum) || lotsNum <= 0) {
        alert('Please enter a valid lot size greater than 0.');
        return false;
      }
      const qty = Math.round(Math.max(0.01, lotsNum) * 100) / 100;
      const inst = instrumentRef.current;
      const { bid, ask } = currentQuotes();
      const precision = PRECISION_MAP[inst]?.precision ?? 5;
      const toPrice = (v: unknown) =>
        v != null && v !== '' && Number.isFinite(Number(v)) && Number(v) > 0
          ? Number(Number(v).toFixed(precision))
          : null;

      const cleanTp = toPrice(tp);
      const cleanSl = toPrice(sl);
      const explicitPrice = toPrice(price);
      const cur = paperRef.current;
      const { time: orderTime } = simClock();

      // Market buys fill at the ask, market sells at the bid
      const marketPrice = side === 'buy' ? ask : bid;
      const entryRef = type === 'market' ? marketPrice : explicitPrice;
      if (!entryRef) {
        alert(
          type === 'market'
            ? 'No market price available yet — wait for the chart to load.'
            : 'Please enter a valid Limit/Stop price.'
        );
        return false;
      }

      // Pending orders must sit on the correct side of the market, otherwise they would fill instantly
      if (type !== 'market' && bid != null && ask != null) {
        const refPx = side === 'buy' ? ask : bid;
        const ok =
          type === 'limit'
            ? side === 'buy'
              ? entryRef < refPx
              : entryRef > refPx
            : side === 'buy'
            ? entryRef > refPx
            : entryRef < refPx;
        if (!ok) {
          const where = (type === 'limit') === (side === 'buy') ? 'below' : 'above';
          alert(
            `A ${side} ${type} order must be placed ${where} the current ${
              side === 'buy' ? 'ask' : 'bid'
            } (${formatPrice(refPx, inst)}). Use a market order to trade now.`
          );
          return false;
        }
      }

      // TP / SL must be on the profitable / losing side of the entry
      const isLong = side === 'buy';
      if (cleanTp != null && (isLong ? cleanTp <= entryRef : cleanTp >= entryRef)) {
        alert(`Take Profit must be ${isLong ? 'above' : 'below'} the entry price for a ${side}.`);
        return false;
      }
      if (cleanSl != null && (isLong ? cleanSl >= entryRef : cleanSl <= entryRef)) {
        alert(`Stop Loss must be ${isLong ? 'below' : 'above'} the entry price for a ${side}.`);
        return false;
      }

      // Select the new trade so its TP / SL buttons are ready to drag out
      const tradeId = newId(type === 'market' ? 'pos' : 'ord');
      selectedTradeRef.current = { owner: type === 'market' ? 'pos' : 'ord', id: tradeId };

      if (type === 'market') {
        savePaper({
          ...cur,
          positions: [
            ...cur.positions,
            {
              id: tradeId,
              instrument: inst,
              side,
              lots: qty,
              entryPrice: entryRef,
              lastPrice: entryRef,
              tp: cleanTp,
              sl: cleanSl,
              openTime: orderTime,
            },
          ],
        });
      } else {
        savePaper({
          ...cur,
          orders: [
            ...cur.orders,
            {
              id: tradeId,
              instrument: inst,
              side,
              type,
              lots: qty,
              price: entryRef,
              tp: cleanTp,
              sl: cleanSl,
              createdAt: Date.now(),
            },
          ],
        });
      }
      syncTradeMarkers();
      drawAll();
      return true;
    },
    [currentQuotes, drawAll, formatPrice, savePaper, simClock, syncTradeMarkers]
  );

  const handleClosePosition = useCallback(
    (posId: string, reason = 'Manual', lotsToClose?: number) => {
      const cur = paperRef.current;
      const idx = cur.positions.findIndex(p => p.id === posId);
      if (idx === -1) return;
      const fullPos = cur.positions[idx];
      // Partial close: realize only part of the lots and keep the rest open
      const closeLots =
        lotsToClose != null && Number.isFinite(lotsToClose) && lotsToClose > 0
          ? Math.min(fullPos.lots, Math.round(lotsToClose * 100) / 100)
          : fullPos.lots;
      const isPartial = closeLots < fullPos.lots - 1e-9;
      const pos = isPartial ? { ...fullPos, lots: closeLots } : fullPos;
      const { bid, ask } = currentQuotes();
      // Longs close by selling at the bid, shorts by buying back at the ask
      const livePx = pos.side === 'buy' ? bid : ask;
      const exitPrice =
        pos.instrument === instrumentRef.current && livePx != null
          ? livePx
          : pos.lastPrice || pos.entryPrice;
      const pnl = calcPositionPnl(pos, exitPrice);
      const { time, label } = simClock();

      const nextPositions = [...cur.positions];
      if (isPartial) {
        nextPositions[idx] = {
          ...fullPos,
          lots: Math.round((fullPos.lots - closeLots) * 100) / 100,
        };
      } else {
        nextPositions.splice(idx, 1);
      }

      savePaper({
        ...cur,
        balance: Number((cur.balance + pnl).toFixed(2)),
        realizedPnl: Number((cur.realizedPnl + pnl).toFixed(2)),
        positions: nextPositions,
        orders: cur.orders,
        history: [
          {
            id: pos.id,
            instrument: pos.instrument,
            side: pos.side,
            lots: pos.lots,
            entryPrice: pos.entryPrice,
            exitPrice,
            pnl: Number(pnl.toFixed(2)),
            reason,
            closedAt: label,
            closeBarTime: time,
          },
          ...cur.history,
        ].slice(0, 200),
      });
      recordTrades([journalRow(pos, exitPrice, pnl, reason, time, label)]);
      syncTradeMarkers();
      drawAll();
    },
    [currentQuotes, drawAll, journalRow, recordTrades, savePaper, simClock, syncTradeMarkers]
  );

  /** Sets both TP and SL on a position after checking each is on the valid side of the market. */
  const updatePositionTpSl = useCallback(
    (posId: string, tp: number | null, sl: number | null): boolean => {
      const cur = paperRef.current;
      const pos = cur.positions.find(p => p.id === posId);
      if (!pos) return false;
      const isLong = pos.side === 'buy';
      const quote = isLong ? 'bid' : 'ask';
      if (!isValidExitLevel(pos, 'tp', tp)) {
        alert(`Take Profit must be ${isLong ? 'above' : 'below'} the current ${quote} for a ${pos.side} position.`);
        return false;
      }
      if (!isValidExitLevel(pos, 'sl', sl)) {
        alert(`Stop Loss must be ${isLong ? 'below' : 'above'} the current ${quote} for a ${pos.side} position.`);
        return false;
      }
      savePaper({
        ...cur,
        positions: cur.positions.map(p => (p.id === posId ? { ...p, tp, sl } : p)),
      });
      drawAll();
      return true;
    },
    [drawAll, isValidExitLevel, savePaper]
  );

  // Prevent split-second flash of default 1m / XAUUSD before localStorage is read on mount
  if (!mounted) {
    return <div id="app-shell" data-theme={theme} style={{ background: theme === 'dark' ? '#0b0e14' : '#f0f3fa' }} />;
  }

  const selectedDrawing = drawingsRef.current.find(d => d.id === selectedId);
  const precision = PRECISION_MAP[instrument]?.precision ?? 5;
  const bidText = bidPrice != null ? bidPrice.toFixed(precision) : '-';
  const askText = askPrice != null ? askPrice.toFixed(precision) : '-';
  // Price a buy actually executes at (the ask only when spread is applied)
  const buyText = TRADE_WITH_SPREAD ? askText : bidText;
  const tradeAsk = TRADE_WITH_SPREAD ? askPrice : bidPrice;
  const spreadText =
    bidPrice != null && askPrice != null ? (askPrice - bidPrice).toFixed(precision) : '-';

  const isCursorMode = ['cursor', 'dot', 'arrowCursor', 'eraser'].includes(activeTool);
  const showFloatingBar = !!selectedDrawing || !isCursorMode;
  const toolStyle = styleFor(selectedDrawing?.type ?? activeTool);
  const currentBarColor = selectedDrawing?.color || toolStyle.color;
  const currentBarWidth = selectedDrawing?.width || toolStyle.width;
  const currentBarDash = selectedDrawing?.dash || toolStyle.dash;
  const currentBarOpacity = selectedDrawing?.fillOpacity ?? toolStyle.fillOpacity;

  let hintText = '';
  if (replayMode === 'pick') hintText = 'Click a bar to start replay. Esc cancels.';
  else if (TOOL_DEFS[activeTool]?.group === 'cursors' && activeTool !== 'eraser') hintText = '';
  else if (activeTool === 'eraser')
    hintText = 'Eraser Mode: Click any drawing on the chart to delete it.';
  else if (RR_TOOLS.has(activeTool))
    hintText = `${
      TOOL_DEFS[activeTool]?.label || activeTool
    }: Click on the chart to place R:R Position (then drag green TP / red SL handles to adjust).`;
  else {
    const label = TOOL_DEFS[activeTool]?.label || activeTool;
    const def = TOOL_DEFS[activeTool];
    const mode = def?.create;
    const draftPts = draftRef.current?.points.length ?? 0;
    if (mode === 'multi')
      hintText = draftPts
        ? 'Click to add points · double-click or Enter to finish · Shift locks the angle · Esc cancels'
        : `${label}: click to place the first point`;
    else if (mode === 'n') {
      const count = def.count ?? 2;
      const placed = draftPts ? draftPts - 1 : 0;
      const what = def.pointNames
        ? `point ${def.pointNames[placed]}`
        : placed === 0
          ? 'the first point'
          : `point ${placed + 1} of ${count}`;
      hintText = !draftPts
        ? `${label}: click ${what}${count === 2 ? ' (or click & drag)' : ''}`
        : `Click ${what} · Shift locks the angle · Esc cancels`;
    }
    else if (mode === 'one') hintText = `${label}: click on the chart to place it`;
    else if (mode === 'text') hintText = `${label}: click where the text should go`;
    else if (mode === 'free') hintText = 'Click and drag to draw freehand.';
  }

  /** Repaints only when the hovered drawing / anchor changes */
  const setDrawingHover = (next: { id: string; role: HandleRole | null } | null) => {
    const cur = hoverDrawRef.current;
    if (cur?.id === next?.id && cur?.role === next?.role) return;
    hoverDrawRef.current = next;
    drawAll();
  };

  const contextMenuDrawing = contextMenu?.drawingId
    ? drawingsRef.current.find(d => d.id === contextMenu.drawingId)
    : undefined;
  const settingsDrawing = settingsId ? drawingsRef.current.find(d => d.id === settingsId) ?? null : null;

  const creationApi: DrawingCreationApi = {
    activeTool: () => activeToolRef.current,
    eventPoint,
    projector: getProjector,
    draftRef,
    newDraft: (tool, points) => {
      const { fontSize, ...style } = styleFor(tool);
      return { id: 'draft', type: tool, ...style, ...(fontSize ? { fontSize } : {}), points };
    },
    commit: commitDrawing,
    placePosition: (tool, pt) => commitDrawing({ type: tool, points: createDefaultRRPoints(tool, pt) }),
    finishMulti: finishMultiDraft,
    placeText: placeTextAt,
    setHover: pt => {
      hoverRef.current = pt;
    },
    redraw: drawAll,
    bumpTick: () => setDrawingsTick(t => t + 1),
    touchSlop,
  };

  return (
    <div id="app-shell" data-theme={theme} onClick={() => setContextMenu(null)}>
      {viewing && (
        <div className="view-banner" role="status">
          <span>
            Viewing <strong>{viewing.name}</strong>&apos;s chart ({viewing.email}): their symbols,
            drawings, open positions and closed trades. Read-only — nothing you change is saved.
          </span>
          <span className="view-banner-actions">
            <button type="button" onClick={() => setDrawingsPanelOpen(o => !o)}>
              {drawingsPanelOpen ? 'Hide drawings list' : 'Drawings list'}
            </button>
            <a href={viewing.backHref}>← Back to user</a>
          </span>
        </div>
      )}
      {saveError && (
        <div className="save-error" role="alert">
          {saveError} Retrying…
          <button type="button" onClick={() => setSaveError(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
      <TopHeaderBar
        user={user}
        instrument={instrument}
        timeframe={timeframe}
        replayActive={replayMode !== 'off'}
        liveOnline={liveOnline}
        bidText={bidText}
        askText={askText}
        spreadText={spreadText}
        timeText={tickTimeText}
        bidFlashClass={bidFlashClass}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSelectInstrument={inst => {
          if (replayMode !== 'off') exitReplay();
          setSelectedId(null);
          selectedIdRef.current = null;
          setInstrument(inst);
          storage.set('tv_selected_instrument', inst);
        }}
        onSelectTimeframe={tf => {
          setTimeframe(tf);
          storage.set('tv_selected_timeframe', tf);
        }}
        onToggleReplay={() => {
          if (replayMode === 'off') enterReplay();
          else exitReplay();
        }}
        onOpenOrderTicket={() => {
          setOrderPrefill(undefined);
          setOrderModalOpen(true);
        }}
        onUndo={undoDrawings}
        onFit={() => {
          chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
          setAutoScale(true);
          chartRef.current?.timeScale().fitContent();
          drawAll();
        }}
        onLatest={() => {
          chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
          setAutoScale(true);
          chartRef.current?.timeScale().scrollToRealTime();
          drawAll();
        }}
      />

      <div id="workspace">
        <DrawingToolbar
          activeTool={activeTool}
          magnetOn={magnetOn}
          stayInDrawingMode={stayInDrawingMode}
          drawingsLocked={drawingsLocked}
          drawingsHidden={drawingsHidden}
          drawingsCount={drawingsCount}
          hasSelectedDrawing={!!selectedId}
          drawingsListOpen={drawingsPanelOpen}
          onToggleDrawingsList={() => setDrawingsPanelOpen(o => !o)}
          onSelectTool={selectTool}
          onZoomIn={() => {
            const r = chartRef.current?.timeScale().getVisibleLogicalRange();
            if (!r) return;
            const mid = (r.from + r.to) / 2;
            const half = Math.max(10, (r.to - r.from) * 0.35);
            chartRef.current?.timeScale().setVisibleLogicalRange({ from: mid - half, to: mid + half });
          }}
          onZoomOut={() => {
            const r = chartRef.current?.timeScale().getVisibleLogicalRange();
            if (!r) return;
            const mid = (r.from + r.to) / 2;
            const half = (r.to - r.from) * 0.7;
            chartRef.current?.timeScale().setVisibleLogicalRange({ from: mid - half, to: mid + half });
          }}
          magnetStrong={magnetStrong}
          onToggleMagnet={() => {
            setMagnetOn(!magnetOn);
            storage.set('tv_magnet_on', String(!magnetOn));
          }}
          onSetMagnetMode={strong => {
            setMagnetOn(true);
            setMagnetStrong(strong);
            storage.set('tv_magnet_on', 'true');
            storage.set('tv_magnet_strong', String(strong));
          }}
          favoriteTools={favoriteTools}
          favoritesVisible={favoritesVisible}
          onToggleFavoritesBar={() => {
            setFavoritesVisible(v => {
              storage.set('tv_fav_bar_visible', String(!v));
              return !v;
            });
          }}
          onToggleFavorite={tool => {
            setFavoriteTools(prev => {
              const next = prev.includes(tool) ? prev.filter(t => t !== tool) : [...prev, tool];
              storage.set(FAV_STORAGE_KEY, JSON.stringify(next));
              return next;
            });
            setFavoritesVisible(true);
            storage.set('tv_fav_bar_visible', 'true');
          }}
          onToggleStayInDrawing={() => {
            setStayInDrawingMode(s => {
              storage.set('tv_stay_drawing_v3', String(!s));
              return !s;
            });
          }}
          onToggleLockDrawings={() => {
            setDrawingsLocked(l => {
              storage.set('tv_drawings_locked', String(!l));
              return !l;
            });
          }}
          onToggleHideDrawings={() => {
            setDrawingsHidden(h => {
              const next = !h;
              drawingsHiddenRef.current = next;
              storage.set('tv_drawings_hidden', String(next));
              drawAll();
              return next;
            });
          }}
          onDeleteSelected={deleteSelected}
          onClearDrawings={clearDrawings}
        />

        <div id="center-col">
          <div
            id="chart-wrapper"
            className={`${replayMode === 'pick' ? 'replay-pick' : ''} ${
              !isCursorMode ? 'drawing' : ''
            }`}
            style={hoverCursor && isCursorMode ? { cursor: hoverCursor } : undefined}
            onWheel={() => {
              requestAnimationFrame(drawAll);
            }}
            onContextMenu={e => {
              e.preventDefault();
              e.stopPropagation();
              const container = chartContainerRef.current;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              const hit = hitTest(x, y);
              if (hit) {
                setSelectedId(hit.id);
                selectedIdRef.current = hit.id;
                setContextMenu({
                  x: Math.min(rect.width - 200, Math.max(10, x)),
                  y: Math.min(rect.height - 180, Math.max(10, y)),
                  drawingId: hit.id,
                });
                drawAll();
              } else {
                const pt = eventPoint(e, false);
                if (pt) {
                  setContextMenu({
                    x: Math.min(rect.width - 230, Math.max(10, x)),
                    y: Math.min(rect.height - 230, Math.max(10, y)),
                    price: pt.price,
                    time: pt.time,
                  });
                }
              }
            }}
            onPointerLeave={() => setDrawingHover(null)}
            onPointerMoveCapture={e => {
              if (dragRef.current || isChartPointerDownRef.current) return;
              const container = chartContainerRef.current;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;

              if (!isCursorMode) {
                // While drawing, only the selected drawing's anchors react
                const sel = !draftRef.current
                  ? drawingsRef.current.find(d => d.id === selectedIdRef.current)
                  : undefined;
                const h = sel && !sel.locked ? hitDrawingHandle(sel, x, y) : null;
                setDrawingHover(sel && h ? { id: sel.id, role: h.role } : null);
                return;
              }

              const target = e.target as HTMLElement;
              if (
                target.closest(
                  '#drawing-floating-bar, #drawing-context-menu, .legend, .chart-scale-controls, button, input, select, textarea'
                )
              ) {
                if (hoverCursor) setHoverCursor('');
                setDrawingHover(null);
                return;
              }

              const lineHover = hitPaperLine(x, y);
              if (lineHover) {
                const k = lineHover.kind;
                setHoverCursor(
                  k === 'tp' || k === 'sl' || k === 'order' || k === 'add-tp' || k === 'add-sl'
                    ? 'ns-resize'
                    : 'pointer'
                );
                setDrawingHover(null);
                return;
              }

              const hit = hitTest(x, y);
              if (!hit) {
                if (hoverCursor) setHoverCursor('');
                setDrawingHover(null);
                return;
              }
              const handle = hitDrawingHandle(hit, x, y);
              setDrawingHover({ id: hit.id, role: handle?.role ?? null });
              if (handle) {
                setHoverCursor(handle.cursor);
                return;
              }
              const rrH = hitRRHandle(hit, x, y);
              if (rrH) {
                setHoverCursor(rrH.cursor);
                return;
              }
              if (
                hit.id === selectedIdRef.current &&
                activeToolRef.current !== 'eraser' &&
                !hit.locked &&
                !viewOnly &&
                onShapeText(hit, x, y)
              ) {
                setHoverCursor('text');
                return;
              }
              setHoverCursor(
                activeToolRef.current === 'eraser' ? 'pointer' : e.ctrlKey || e.metaKey ? 'copy' : 'move'
              );
            }}
            onPointerDownCapture={e => {
              const target = e.target as HTMLElement;
              if (
                target.closest(
                  '#drawing-floating-bar, #drawing-context-menu, .legend, .chart-scale-controls, button, input, select, textarea'
                )
              ) {
                return;
              }

              setContextMenu(null);
              if (measureRef.current && !draftRef.current) {
                measureRef.current = null;
                e.preventDefault();
                e.stopPropagation();
                lastTextEditEndRef.current = Date.now(); // the click must not place a note either
                drawAll();
                return;
              }
              if (e.button !== 0 || replayMode === 'pick') return;
              const container = chartContainerRef.current;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;

              // A drawing tool is armed: the selected drawing's anchors stay editable
              let armedSel: DrawingItem | undefined;
              if (!isCursorMode) {
                const sel = !draftRef.current
                  ? drawingsRef.current.find(d => d.id === selectedIdRef.current)
                  : undefined;
                if (sel && (hitDrawingHandle(sel, x, y) || hitRRHandle(sel, x, y))) armedSel = sel;
                else if (!draftRef.current && TOOL_DEFS[activeToolRef.current]?.text) {
                  // Text tool armed: clicking an existing note selects it instead of adding another
                  const note = hitTest(x, y);
                  if (note && TOOL_DEFS[note.type]?.text) {
                    armedSel = note;
                    lastTextEditEndRef.current = Date.now();
                  }
                }
                if (!armedSel) return;
              }

              // Click a trade line to select it (shows TP / SL buttons to drag out);
              // drag TP / SL / order lines to move them
              const lineHit = armedSel ? null : hitPaperLine(x, y);
              if (lineHit) {
                e.preventDefault();
                e.stopPropagation();
                if (['entry', 'order', 'tp', 'sl'].includes(lineHit.kind)) {
                  selectedTradeRef.current = { owner: lineHit.owner, id: lineHit.id };
                }
                dragRef.current = { paperLine: { ...lineHit, pressY: y, moved: false } };
                drawAll();
                return;
              }
              if (selectedTradeRef.current) {
                selectedTradeRef.current = null;
                drawAll();
              }

              // 2. Check if clicking a drawing or its resize handles
              let hit = armedSel ?? hitTest(x, y);
              if (!hit && e.shiftKey && activeToolRef.current === 'cursor') {
                // Shift+click: quick measure, like TradingView
                const pt = eventPoint(e);
                if (pt) {
                  e.preventDefault();
                  e.stopPropagation();
                  selectTool('measure');
                  draftRef.current = {
                    id: 'draft',
                    type: 'measure',
                    color: styleFor('measure').color,
                    width: styleFor('measure').width,
                    points: [pt, { ...pt }],
                  };
                  drawAll();
                  return;
                }
              }
              if (!hit) {
                if (selectedIdRef.current) {
                  setSelectedId(null);
                  selectedIdRef.current = null;
                  drawAll();
                }
                isChartPointerDownRef.current = true;
                const pane = paneSize();
                if (x < pane.w && y < pane.h) {
                  chartRef.current?.priceScale('right').applyOptions({ autoScale: false });
                  setAutoScale(false);
                }
                return;
              }

              e.preventDefault();
              e.stopPropagation();

              if (activeToolRef.current === 'eraser') {
                deleteDrawingById(hit.id);
                return;
              }

              const wasSelected = selectedIdRef.current === hit.id;
              setSelectedId(hit.id);
              selectedIdRef.current = hit.id;
              const prevPress = lastPressRef.current;
              const now = Date.now();
              const isDouble =
                !!prevPress &&
                prevPress.id === hit.id &&
                now - prevPress.at < 450 &&
                Math.hypot(x - prevPress.x, y - prevPress.y) < 8;
              lastPressRef.current = isDouble ? null : { id: hit.id, at: now, x, y };
              if (
                (isDouble || (e.detail >= 2 && TOOL_DEFS[hit.type]?.text)) &&
                (TOOL_DEFS[hit.type]?.text || (SHAPE_TEXT[hit.type] && !hitDrawingHandle(hit, x, y))) &&
                !drawingsLockedRef.current
              ) {
                const note = hit;
                drawAll();
                // Open after the browser's own mouse-down focus change, or it would blur the field at once
                setTimeout(() => editDrawingText(note), 0);
                return;
              }
              if (drawingsLockedRef.current || hit.locked) {
                drawAll();
                return;
              }
              const before = JSON.stringify(drawingsRef.current);
              const pt = eventPoint(e, false);
              if (!pt) return;

              // Ctrl / Cmd + drag the body: drag out a copy, the original stays (TradingView)
              let clone = false;
              if ((e.ctrlKey || e.metaKey) && !hitDrawingHandle(hit, x, y) && !hitRRHandle(hit, x, y)) {
                const copy: DrawingItem = {
                  ...JSON.parse(JSON.stringify(hit)),
                  id: Math.random().toString(36).slice(2, 9),
                  locked: false,
                };
                drawingsRef.current.push(copy);
                setSelectedId(copy.id);
                selectedIdRef.current = copy.id;
                hit = copy;
                clone = true;
              }

              const rrH = hitRRHandle(hit, x, y);
              if (rrH) {
                dragRef.current = {
                  id: hit.id,
                  rrRole: rrH.role,
                  anchor: pt,
                  points: hit.points.map(p => ({ ...p })),
                  before,
                };
                drawAll();
                return;
              }

              // A handle edits that point / edge; anywhere else on the drawing moves it
              const handle = hitDrawingHandle(hit, x, y);
              dragRef.current = {
                id: hit.id,
                role: handle?.role,
                anchor: pt,
                points: hit.points.map(p => ({ ...p })),
                before,
                clone,
                textPress:
                  wasSelected && !handle && !clone && !viewOnly && onShapeText(hit, x, y)
                    ? { x: e.clientX, y: e.clientY }
                    : undefined,
              };
              drawAll();
            }}
          >
            {/* Floating Drawing Properties Bar */}
            {showFloatingBar && (
              <DrawingPropertiesBar
                drawing={selectedDrawing ?? null}
                activeTool={activeTool}
                style={{
                  color: currentBarColor,
                  width: currentBarWidth,
                  dash: currentBarDash,
                  fillOpacity: currentBarOpacity,
                  fontSize:
                    selectedDrawing?.fontSize ||
                    toolStyle.fontSize ||
                    ((selectedDrawing?.type ?? activeTool) === 'callout' ? 13 : 14),
                  textColor: (selectedDrawing ?? toolStyle).textColor || currentBarColor,
                  bold: !!(selectedDrawing ?? toolStyle).bold,
                  italic: !!(selectedDrawing ?? toolStyle).italic,
                  hAlign: (selectedDrawing ?? toolStyle).hAlign,
                  vAlign: (selectedDrawing ?? toolStyle).vAlign,
                }}
                onStyleChange={updateDrawingStyle}
                onEditText={() => editDrawingText(selectedDrawing)}
                onSettings={() => selectedDrawing && setSettingsId(selectedDrawing.id)}
                onClone={() => cloneDrawing(selectedDrawing)}
                onToggleLock={() => selectedDrawing && toggleDrawingLock(selectedDrawing.id)}
                onBringToFront={() => selectedDrawing && reorderDrawing(selectedDrawing.id, true)}
                onSendToBack={() => selectedDrawing && reorderDrawing(selectedDrawing.id, false)}
                onDelete={() => selectedDrawing && deleteDrawingById(selectedDrawing.id)}
              >
                  {selectedDrawing &&
                    RR_TOOLS.has(selectedDrawing.type) &&
                    selectedDrawing.points[0] &&
                    selectedDrawing.points[1] && (
                      <>
                        <button
                          type="button"
                          style={{
                            padding: '3px 8px',
                            fontSize: 11,
                            fontWeight: 700,
                            background: selectedDrawing.type === 'longpos' ? '#089981' : '#f23645',
                            borderColor: selectedDrawing.type === 'longpos' ? '#089981' : '#f23645',
                            color: '#fff',
                          }}
                          title={`Instantly open paper position at exact entry ${formatPrice(selectedDrawing.points[0]?.price)}`}
                          onClick={() => {
                            const rr = getRRGeometry(selectedDrawing);
                            if (!rr) return;
                            handlePlaceOrder({
                              side: rr.isLong ? 'buy' : 'sell',
                              type: 'market',
                              lots: Number(quickLots) || 1,
                              price: rr.entryPrice,
                              tp: rr.targetPrice,
                              sl: rr.stopPrice,
                            });
                          }}
                        >
                          ⚡ Execute {selectedDrawing.type === 'longpos' ? 'Buy' : 'Sell'}
                        </button>
                        <button
                          type="button"
                          style={{
                            padding: '3px 7px',
                            fontSize: 11,
                            background: '#2a2e39',
                            borderColor: '#434651',
                            color: '#d1d4dc',
                          }}
                          title="Open detailed order ticket for this position"
                          onClick={() => {
                            const rr = getRRGeometry(selectedDrawing);
                            if (!rr) return;
                            setOrderPrefill({
                              side: rr.isLong ? 'buy' : 'sell',
                              type: 'market',
                              price: formatPrice(rr.entryPrice),
                              tp: formatPrice(rr.targetPrice),
                              sl: formatPrice(rr.stopPrice),
                            });
                            setOrderModalOpen(true);
                          }}
                        >
                          Order Ticket
                        </button>
                      </>
                    )}
              </DrawingPropertiesBar>
            )}

            {/* Right-click menus: on a drawing, or trade at a price */}
            {contextMenu && contextMenuDrawing && (
              <DrawingContextMenu
                x={contextMenu.x}
                y={contextMenu.y}
                drawing={contextMenuDrawing}
                onSettings={() => {
                  setSettingsId(contextMenuDrawing.id);
                  setContextMenu(null);
                }}
                onEditText={() => {
                  setContextMenu(null);
                  editDrawingText(contextMenuDrawing);
                }}
                onClone={() => cloneDrawing(contextMenuDrawing)}
                onCopy={() => {
                  clipboardRef.current = JSON.parse(JSON.stringify(contextMenuDrawing));
                  setContextMenu(null);
                }}
                onBringToFront={() => {
                  reorderDrawing(contextMenuDrawing.id, true);
                  setContextMenu(null);
                }}
                onSendToBack={() => {
                  reorderDrawing(contextMenuDrawing.id, false);
                  setContextMenu(null);
                }}
                onToggleLock={() => {
                  toggleDrawingLock(contextMenuDrawing.id);
                  setContextMenu(null);
                }}
                onDelete={() => {
                  deleteDrawingById(contextMenuDrawing.id);
                  setContextMenu(null);
                }}
              />
            )}
            {contextMenu && !contextMenu.drawingId && contextMenu.price != null && (
              <ChartContextMenu
                x={contextMenu.x}
                y={contextMenu.y}
                price={contextMenu.price}
                quickLots={quickLots}
                formatPrice={formatPrice}
                onMarketOrder={side => {
                  handlePlaceOrder({ side, type: 'market', lots: Number(quickLots) || 1, price: contextMenu.price });
                  setContextMenu(null);
                }}
                onPlacePosition={type => {
                  if (contextMenu.time != null && contextMenu.price != null) {
                    commitDrawing({
                      type,
                      points: createDefaultRRPoints(type, { time: contextMenu.time, price: contextMenu.price }),
                    });
                  }
                  setContextMenu(null);
                }}
                onOrderTicket={() => {
                  setOrderPrefill({ side: 'buy', type: 'limit', price: formatPrice(contextMenu.price) });
                  setOrderModalOpen(true);
                  setContextMenu(null);
                }}
              />
            )}

            <ChartLegend
              instrument={instrument}
              timeframe={timeframe}
              rangeLabel={rangeLabel}
              bar={legendBar}
              barTimeText={legendBar ? fmtUtc(legendBar.time) : ''}
              formatPrice={formatPrice}
              bidText={bidText}
              askText={buyText}
              quickLots={quickLots}
              onQuickLotsChange={setQuickLots}
              onMarketOrder={side => handlePlaceOrder({ side, type: 'market', lots: Number(quickLots) || 1 })}
            />

            {hintText && <div id="draw-hint">{hintText}</div>}

            <ScaleControls
              autoScale={autoScale}
              onToggleAutoScale={() => {
                const next = !autoScale;
                setAutoScale(next);
                chartRef.current?.priceScale('right').applyOptions({ autoScale: next });
                drawAll();
              }}
              onResetView={() => {
                setAutoScale(true);
                chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
                chartRef.current?.timeScale().scrollToRealTime();
                drawAll();
              }}
            />

            {loading && <div id="loading-overlay">Loading visible bars...</div>}
            <div id="chart" ref={chartContainerRef} />

            {drawingsPanelOpen && (
              <DrawingsListPanel
                items={drawingsPanelItems}
                currentSymbol={instrument}
                ownerName={viewing?.name}
                busyId={focusBusyId}
                onGo={goToDrawing}
                onClose={() => setDrawingsPanelOpen(false)}
              />
            )}

            <DrawingOverlay
              armed={!isCursorMode}
              api={creationApi}
              overlayRef={drawOverlayRef}
              canvasRef={drawCanvasRef}
            />
          </div>

          <ReplayBar
            mode={replayMode}
            status={replayStatus}
            speed={replaySpeed}
            onJumpToStart={() => {
              replayRef.current.mode = 'pause';
              setReplayMode('pause');
              showReplayIndex(replayRef.current.origin || 0, true, true);
            }}
            onStepBack={() => {
              replayRef.current.mode = 'pause';
              setReplayMode('pause');
              showReplayIndex(replayRef.current.index - 1, false, true);
            }}
            onPlayPause={() => {
              if (replayMode === 'play') {
                replayRef.current.mode = 'pause';
                setReplayMode('pause');
              } else {
                if (replayRef.current.source && replayRef.current.index >= replayRef.current.source.length - 1) {
                  showReplayIndex(replayRef.current.origin || 0, true, true);
                }
                replayRef.current.mode = 'play';
                setReplayMode('play');
              }
            }}
            onStepForward={() => {
              replayRef.current.mode = 'pause';
              setReplayMode('pause');
              showReplayIndex(replayRef.current.index + 1, false, true);
            }}
            onCenter={() => {
              chartRef.current?.timeScale().scrollToRealTime();
              drawAll();
            }}
            onSpeedChange={setReplaySpeed}
            onExit={exitReplay}
          />

          {/* Paper Trading Dock */}
          <PaperTradingDock
            paper={paper}
            journal={journal}
            onClearJournal={clearJournal}
            showOnChart={showTradeHistory}
            onToggleShowOnChart={toggleTradeHistory}
            currentInstrument={instrument}
            currentBid={bidPrice}
            currentAsk={tradeAsk}
            formatPrice={formatPrice}
            onOpenNewOrder={() => {
              setOrderPrefill(undefined);
              setOrderModalOpen(true);
            }}
            onClosePosition={posId => handleClosePosition(posId, 'Manual')}
            onReversePosition={posId => {
              const pos = paperRef.current.positions.find(p => p.id === posId);
              if (!pos) return;
              if (pos.instrument !== instrumentRef.current) {
                alert(
                  `Switch the chart to ${pos.instrument.toUpperCase()} to reverse this position.`
                );
                return;
              }
              const { side, lots } = pos;
              handleClosePosition(posId, 'Reversed');
              handlePlaceOrder({
                side: side === 'buy' ? 'sell' : 'buy',
                type: 'market',
                lots,
              });
            }}
            onUpdatePositionTpSl={(posId, field, value) => {
              const cur = paperRef.current;
              const pos = cur.positions.find(p => p.id === posId);
              if (!pos) return;
              if (!isValidExitLevel(pos, field, value)) {
                const isLong = pos.side === 'buy';
                const above = field === 'tp' ? isLong : !isLong;
                alert(
                  `${field === 'tp' ? 'Take Profit' : 'Stop Loss'} must be ${
                    above ? 'above' : 'below'
                  } the current ${isLong ? 'bid' : 'ask'} for a ${pos.side} position.`
                );
                // Re-render so the input snaps back to the stored value
                setPaper({ ...cur });
                return;
              }
              savePaper({
                ...cur,
                positions: cur.positions.map(p => (p.id === posId ? { ...p, [field]: value } : p)),
              });
              drawAll();
            }}
            onCancelOrder={ordId => {
              const cur = paperRef.current;
              savePaper({
                ...cur,
                orders: cur.orders.filter(o => o.id !== ordId),
              });
              drawAll();
            }}
            onCloseAll={() => {
              for (const p of [...paperRef.current.positions]) {
                handleClosePosition(p.id, 'Close All');
              }
            }}
            onEditPosition={posId => setPositionModal({ id: posId, tab: 'tpsl' })}
            onResetAccount={() => {
              setIsFirstTimeVisitor(false);
              setBalanceModalOpen(true);
            }}
          />
        </div>
      </div>

      <PositionModal
        open={!!positionModal && paper.positions.some(p => p.id === positionModal.id)}
        position={paper.positions.find(p => p.id === positionModal?.id) ?? null}
        currentPrice={(() => {
          const pos = paper.positions.find(p => p.id === positionModal?.id);
          if (!pos) return 0;
          if (pos.instrument !== instrument) return pos.lastPrice || pos.entryPrice;
          return (pos.side === 'buy' ? bidPrice : tradeAsk) ?? pos.lastPrice ?? pos.entryPrice;
        })()}
        formatPrice={formatPrice}
        initialTab={positionModal?.tab}
        onClose={() => setPositionModal(null)}
        onUpdateTpSl={updatePositionTpSl}
        onClosePosition={(posId, reason, lots) => handleClosePosition(posId, reason, lots)}
      />

      <DrawingSettingsDialog
        drawing={settingsDrawing}
        precision={precision}
        onApply={patch => settingsId && applyDrawingSettings(settingsId, patch)}
        onClose={() => setSettingsId(null)}
      />

      <OrderTicketModal
        open={orderModalOpen}
        instrument={instrument}
        bidText={bidText}
        askText={buyText}
        prefill={orderPrefill}
        onClose={() => setOrderModalOpen(false)}
        onSubmit={order => handlePlaceOrder(order)}
      />

      <BalanceModal
        open={balanceModalOpen}
        isFirstTime={isFirstTimeVisitor}
        currentBalance={paper.balance}
        onClose={() => setBalanceModalOpen(false)}
        onConfirm={newBalance => {
          savePaper({
            initialized: true,
            accountId: newId('acct'),
            initialBalance: newBalance,
            balance: newBalance,
            realizedPnl: 0,
            positions: [],
            orders: [],
            history: [],
          });
          setIsFirstTimeVisitor(false);
          setBalanceModalOpen(false);
          syncTradeMarkers();
          drawAll();
        }}
      />
    </div>
  );
}
