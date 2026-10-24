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
import {
  FIB_LEVELS,
  ONE_CLICK_TOOLS,
  PRECISION_MAP,
  TIMEFRAME_SECONDS,
  TOOL_DEFS,
  TWO_CLICK_TOOLS,
} from '@/config/instruments';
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
import LeftDrawingToolbar from './LeftDrawingToolbar';
import PaperTradingDock, { calcPositionPnl, fmtMoney } from './PaperTradingDock';
import OrderTicketModal from './OrderTicketModal';
import BalanceModal from './BalanceModal';
import PositionModal from './PositionModal';

const PAGE = 500;
const PAPER_STORAGE_KEY = 'tv_paper_trading_v1';
const BOX_TOOLS = new Set(['rect', 'ellipse', 'measure', 'fib']);
const RR_TOOLS = new Set(['longpos', 'shortpos']);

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

// localStorage can throw (private mode, quota exceeded, blocked storage) — never let it crash the app
const storage = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      console.warn(`Could not persist "${key}":`, err);
    }
  },
};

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

function volPoint(bar: Candle) {
  return {
    time: bar.time as Time,
    value: bar.volume,
    color: bar.close >= bar.open ? 'rgba(8, 153, 129, 0.45)' : 'rgba(242, 54, 69, 0.45)',
  };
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

interface BoxHandle {
  code: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
  x: number;
  y: number;
  cursor: string;
}

interface RRHandle {
  role: 'tp' | 'sl' | 'entry' | 'width';
  x: number;
  y: number;
  cursor: string;
  color: string;
}

export default function TradingTerminal() {
  const [mounted, setMounted] = useState(false);
  const [instrument, setInstrument] = useState<InstrumentId>('xauusd');
  const [timeframe, setTimeframe] = useState<TimeframeId>('m1');

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const themeRef = useRef<'dark' | 'light'>('dark');
  themeRef.current = theme;

  const [volumeVisible, setVolumeVisible] = useState(true);
  const [volumeRemoved, setVolumeRemoved] = useState(false);
  const [magnetOn, setMagnetOn] = useState(false);
  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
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
  // Bumped to reload candles when the live feed reports a gap it can't backfill
  const [liveReloadKey, setLiveReloadKey] = useState(0);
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
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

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
  const undoStackRef = useRef<string[]>([]);
  const draftRef = useRef<DrawingItem | null>(null);
  const draftStartPxRef = useRef<{ x: number; y: number } | null>(null);
  const brushingRef = useRef(false);
  const hoverRef = useRef<DrawingPoint | null>(null);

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
    handleIdx?: number;
    boxCode?: BoxHandle['code'];
    rrRole?: RRHandle['role'];
    anchor?: DrawingPoint;
    points?: DrawingPoint[];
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

  // Hydrate persistent settings from localStorage BEFORE rendering chart UI
  useEffect(() => {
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
    setVolumeVisible(storage.get('tv_volume_visible') !== 'false');
    setVolumeRemoved(storage.get('tv_volume_removed') === 'true');
    setMagnetOn(storage.get('tv_magnet_on') === 'true');
    setStayInDrawingMode(storage.get('tv_stay_drawing') === 'true');
    setDrawingsLocked(storage.get('tv_drawings_locked') === 'true');
    setDrawingsHidden(storage.get('tv_drawings_hidden') === 'true');

    const savedTheme: 'dark' | 'light' = storage.get('tv_theme') === 'light' ? 'light' : 'dark';
    setTheme(savedTheme);
    themeRef.current = savedTheme;
    document.documentElement.setAttribute('data-theme', savedTheme);

    try {
      const rawPaper = sanitizePaper(JSON.parse(storage.get(PAPER_STORAGE_KEY) || 'null'));
      if (rawPaper) {
        setPaper(rawPaper);
        paperRef.current = rawPaper;
      } else {
        setIsFirstTimeVisitor(true);
        setBalanceModalOpen(true);
      }
    } catch {
      setIsFirstTimeVisitor(true);
      setBalanceModalOpen(true);
    }

    setMounted(true);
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

  // Computes rendered bounding box with a minimum pixel size so 1m drawings remain clearly visible on 1h/4h/1D
  const getBoxScreenRect = useCallback(
    (d: DrawingItem): { left: number; right: number; top: number; bottom: number } | null => {
      if (d.points.length < 2) return null;
      const x0 = xForTime(d.points[0].time);
      const y0 = yForPrice(d.points[0].price);
      const x1 = xForTime(d.points[1].time);
      const y1 = yForPrice(d.points[1].price);
      if (x0 == null || y0 == null || x1 == null || y1 == null) return null;

      let left = Math.min(x0, x1);
      let right = Math.max(x0, x1);
      let top = Math.min(y0, y1);
      let bottom = Math.max(y0, y1);

      // Enforce minimum visual size when viewing a small-timeframe drawing on a higher timeframe
      if (!d.preview) {
        const minW = d.type === 'fib' ? 110 : 26;
        const minH = 14;
        if (right - left < minW) {
          right = left + minW;
        }
        if (bottom - top < minH) {
          const midY = (top + bottom) / 2;
          top = midY - minH / 2;
          bottom = midY + minH / 2;
        }
      }
      return { left, right, top, bottom };
    },
    [xForTime, yForPrice]
  );

  const getBoxHandles = useCallback(
    (d: DrawingItem): BoxHandle[] => {
      if (!BOX_TOOLS.has(d.type)) return [];
      const box = getBoxScreenRect(d);
      if (!box) return [];
      const { left, right, top, bottom } = box;
      const midX = (left + right) / 2;
      const midY = (top + bottom) / 2;
      return [
        { code: 'nw', x: left, y: top, cursor: 'nwse-resize' },
        { code: 'n', x: midX, y: top, cursor: 'ns-resize' },
        { code: 'ne', x: right, y: top, cursor: 'nesw-resize' },
        { code: 'e', x: right, y: midY, cursor: 'ew-resize' },
        { code: 'se', x: right, y: bottom, cursor: 'nwse-resize' },
        { code: 's', x: midX, y: bottom, cursor: 'ns-resize' },
        { code: 'sw', x: left, y: bottom, cursor: 'nesw-resize' },
        { code: 'w', x: left, y: midY, cursor: 'ew-resize' },
      ];
    },
    [getBoxScreenRect]
  );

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
    const renderOne = (d: DrawingItem, selected: boolean) => {
      const pts = d.points.map(p => ({ ...p, x: xForTime(p.time), y: yForPrice(p.price) }));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, pane.w, pane.h);
      ctx.clip();

      const col =
        d.color ||
        (d.type === 'measure' && d.points[1]
          ? d.points[1].price >= d.points[0].price
            ? '#089981'
            : '#f23645'
          : d.type === 'highlighter'
          ? '#f2b94b'
          : '#2962ff');

      const fillAlpha = d.fillOpacity ?? 0.18;

      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = d.width || (selected ? 2.2 : 1.8);

      if (d.preview) ctx.setLineDash([5, 4]);
      else if (d.dash === 'dashed') ctx.setLineDash([7, 5]);
      else if (d.dash === 'dotted') ctx.setLineDash([2, 4]);
      else ctx.setLineDash([]);

      const a = pts[0];
      const b = pts[1];

      const strokeLine = (
        p1: { x?: number | null; y?: number | null },
        p2: { x?: number | null; y?: number | null }
      ) => {
        if (p1.x == null || p2.x == null || p1.y == null || p2.y == null) return;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      };

      const rayEnd = (p1: { x: number; y: number }, p2: { x: number; y: number }) => {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        if (!dx && !dy) return p2;
        let t = Infinity;
        if (dx > 0) t = Math.min(t, (pane.w - p1.x) / dx);
        else if (dx < 0) t = Math.min(t, (0 - p1.x) / dx);
        if (dy > 0) t = Math.min(t, (pane.h - p1.y) / dy);
        else if (dy < 0) t = Math.min(t, (0 - p1.y) / dy);
        if (!Number.isFinite(t) || t < 0) t = 1;
        return { x: p1.x + dx * t, y: p1.y + dy * t };
      };

      if (d.type === 'hline' && a?.y != null) {
        ctx.beginPath();
        ctx.moveTo(0, a.y);
        ctx.lineTo(pane.w, a.y);
        ctx.stroke();
        ctx.font = 'bold 11px monospace';
        const txt = formatPrice(a.price);
        const tw = ctx.measureText(txt).width + 10;
        ctx.fillStyle = '#131722';
        ctx.fillRect(pane.w - tw - 6, a.y - 18, tw, 16);
        ctx.fillStyle = col;
        ctx.fillText(txt, pane.w - tw - 1, a.y - 6);
      } else if (d.type === 'hray' && a?.x != null && a?.y != null) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(pane.w, a.y);
        ctx.stroke();
      } else if (d.type === 'vline' && a?.x != null) {
        ctx.beginPath();
        ctx.moveTo(a.x, 0);
        ctx.lineTo(a.x, pane.h);
        ctx.stroke();
      } else if (d.type === 'crossline' && a?.x != null && a?.y != null) {
        ctx.beginPath();
        ctx.moveTo(0, a.y);
        ctx.lineTo(pane.w, a.y);
        ctx.moveTo(a.x, 0);
        ctx.lineTo(a.x, pane.h);
        ctx.stroke();
      } else if (
        (d.type === 'trend' ||
          d.type === 'measure' ||
          d.type === 'infoline' ||
          d.type === 'arrowMarker') &&
        a?.x != null &&
        a?.y != null &&
        b?.x != null &&
        b?.y != null
      ) {
        // Ensure a minimum visible segment on higher timeframes
        let bxDraw = b.x;
        let byDraw = b.y;
        if (!d.preview && Math.hypot(bxDraw - a.x, byDraw - a.y) < 24) {
          bxDraw = a.x + 24;
        }

        if (d.type === 'measure') {
          const box = getBoxScreenRect(d);
          if (box) {
            ctx.fillStyle = hexToRgba(col, fillAlpha);
            ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
            ctx.strokeStyle = col;
            ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
          }
        }
        strokeLine(a, { x: bxDraw, y: byDraw });
        if (d.type === 'arrowMarker') {
          const ang = Math.atan2(byDraw - a.y, bxDraw - a.x);
          ctx.beginPath();
          ctx.moveTo(bxDraw, byDraw);
          ctx.lineTo(bxDraw - 11 * Math.cos(ang - 0.4), byDraw - 11 * Math.sin(ang - 0.4));
          ctx.moveTo(bxDraw, byDraw);
          ctx.lineTo(bxDraw - 11 * Math.cos(ang + 0.4), byDraw - 11 * Math.sin(ang + 0.4));
          ctx.stroke();
        }
        if (d.type === 'measure' || d.type === 'infoline') {
          const delta = b.price - a.price;
          const pctNum = a.price ? (delta / a.price) * 100 : 0;
          const bars = Math.abs(
            Math.round((logicalForTime(b.time) ?? 0) - (logicalForTime(a.time) ?? 0))
          );
          const mins = Math.round(Math.abs(b.time - a.time) / 60);
          const label = `${delta >= 0 ? '+' : ''}${formatPrice(delta)} (${
            delta >= 0 ? '+' : ''
          }${pctNum.toFixed(2)}%) · ${bars} bars · ${mins}m`;
          ctx.font = 'bold 11.5px sans-serif';
          const tw = ctx.measureText(label).width + 14;
          const lx = Math.min(pane.w - tw - 4, Math.max(4, (a.x + bxDraw) / 2 - tw / 2));
          const ly = Math.max(6, Math.min(a.y, byDraw) - 24);
          ctx.fillStyle = 'rgba(19,23,34,0.94)';
          ctx.fillRect(lx, ly, tw, 20);
          ctx.strokeStyle = col;
          ctx.setLineDash([]);
          ctx.strokeRect(lx, ly, tw, 20);
          ctx.fillStyle = col;
          ctx.fillText(label, lx + 7, ly + 14);
        }
      } else if (d.type === 'ray' && a?.x != null && a?.y != null && b?.x != null && b?.y != null) {
        const bxRay = Math.hypot(b.x - a.x, b.y - a.y) < 6 ? a.x + 20 : b.x;
        strokeLine(a, rayEnd({ x: a.x, y: a.y }, { x: bxRay, y: b.y }));
      } else if (
        d.type === 'extline' &&
        a?.x != null &&
        a?.y != null &&
        b?.x != null &&
        b?.y != null
      ) {
        const bxExt = Math.hypot(b.x - a.x, b.y - a.y) < 6 ? a.x + 20 : b.x;
        strokeLine(
          rayEnd({ x: a.x, y: a.y }, { x: bxExt, y: b.y }),
          rayEnd({ x: bxExt, y: b.y }, { x: a.x, y: a.y })
        );
      } else if (
        d.type === 'channel' &&
        a?.x != null &&
        a?.y != null &&
        b?.x != null &&
        b?.y != null
      ) {
        const bxChan = !d.preview && Math.abs(b.x - a.x) < 28 ? a.x + 28 : b.x;
        const offsetPrice = d.points[2]
          ? d.points[2].price - a.price
          : (b.price - a.price) * 0.4 || (PRECISION_MAP[inst]?.minMove || 0.001) * 40;
        const a2yRaw = yForPrice(a.price + offsetPrice);
        const b2yRaw = yForPrice(b.price + offsetPrice);
        const a2y =
          a2yRaw != null && Math.abs(a2yRaw - a.y) < 12 ? a.y - 16 : a2yRaw;
        const b2y =
          b2yRaw != null && Math.abs(b2yRaw - b.y) < 12 ? b.y - 16 : b2yRaw;
        const a2 = { x: a.x, y: a2y };
        const b2 = { x: bxChan, y: b2y };
        strokeLine(a, { x: bxChan, y: b.y });
        strokeLine(a2, b2);
        if (a2.y != null && b2.y != null) {
          ctx.fillStyle = hexToRgba(col, fillAlpha);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(bxChan, b.y);
          ctx.lineTo(b2.x!, b2.y);
          ctx.lineTo(a2.x!, a2.y);
          ctx.closePath();
          ctx.fill();
        }
      } else if (d.type === 'rect') {
        const box = getBoxScreenRect(d);
        if (box) {
          const rw = box.right - box.left;
          const rh = box.bottom - box.top;
          ctx.fillStyle = hexToRgba(col, fillAlpha);
          ctx.fillRect(box.left, box.top, rw, rh);
          ctx.strokeStyle = col;
          ctx.strokeRect(box.left, box.top, rw, rh);
        }
      } else if (d.type === 'ellipse') {
        const box = getBoxScreenRect(d);
        if (box) {
          const cx = (box.left + box.right) / 2;
          const cy = (box.top + box.bottom) / 2;
          const rx = (box.right - box.left) / 2;
          const ry = (box.bottom - box.top) / 2;
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(col, fillAlpha);
          ctx.fill();
          ctx.strokeStyle = col;
          ctx.stroke();
        }
      } else if (RR_TOOLS.has(d.type)) {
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
      } else if (d.type === 'fib') {
        const box = getBoxScreenRect(d);
        if (box && a && b) {
          ctx.font = '11px sans-serif';
          const x1 = box.left;
          const x2 = Math.max(box.left + 120, box.right);
          ctx.fillStyle = hexToRgba(col, fillAlpha * 0.6);
          ctx.fillRect(x1, box.top, x2 - x1, box.bottom - box.top);

          for (const level of FIB_LEVELS) {
            const price = a.price + (b.price - a.price) * (1 - level);
            const y = yForPrice(price);
            if (y == null) continue;
            ctx.strokeStyle = col;
            ctx.beginPath();
            ctx.moveTo(x1, y);
            ctx.lineTo(x2, y);
            ctx.stroke();
            const label = `${(level * 100).toFixed(1)}% (${formatPrice(price)})`;
            ctx.fillStyle = selected ? '#f2b94b' : '#d1d4dc';
            ctx.fillText(label, x1 + 6, y - 4);
          }
        }
      } else if (
        (d.type === 'text' || d.type === 'callout' || d.type === 'pricelabel') &&
        a?.x != null &&
        a?.y != null
      ) {
        const label = d.type === 'pricelabel' ? formatPrice(a.price) : d.text || 'Text';
        ctx.font = 'bold 12.5px sans-serif';
        const tw = ctx.measureText(label).width + 14;
        if (d.type === 'callout' || d.type === 'pricelabel') {
          ctx.fillStyle = hexToRgba(col, 0.25);
          ctx.fillRect(a.x, a.y - 22, tw, 22);
          ctx.strokeStyle = col;
          ctx.strokeRect(a.x, a.y - 22, tw, 22);
        }
        ctx.fillStyle = d.color || '#fff';
        ctx.fillText(label, a.x + 7, a.y - 6);
      } else if ((d.type === 'brush' || d.type === 'highlighter') && pts.length > 1) {
        if (d.type === 'highlighter') {
          ctx.globalAlpha = 0.35;
          ctx.lineWidth = 14;
        }
        if (pts[0].x != null && pts[0].y != null) {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) {
            if (pts[i].x == null || pts[i].y == null) continue;
            ctx.lineTo(pts[i].x!, pts[i].y!);
          }
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Draw selection handles
      if (selected) {
        ctx.setLineDash([]);
        const drawHandle = (hx: number, hy: number, hCol = '#2962ff') => {
          ctx.fillStyle = '#131722';
          ctx.strokeStyle = hCol;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        };

        if (BOX_TOOLS.has(d.type)) {
          for (const hdl of getBoxHandles(d)) {
            drawHandle(hdl.x, hdl.y, col);
          }
        } else if (RR_TOOLS.has(d.type)) {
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
        } else {
          for (let idx = 0; idx < pts.length; idx++) {
            const p = pts[idx];
            if (p.x == null || p.y == null) continue;
            drawHandle(p.x, p.y, col);
          }
        }
      }
      ctx.restore();
    };

    if (!drawingsHiddenRef.current) {
      for (const d of drawingsRef.current) {
        renderOne(d, d.id === selectedIdRef.current);
      }
      if (draftRef.current) {
        renderOne({ ...draftRef.current, preview: true }, true);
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
    getBoxHandles,
    getBoxScreenRect,
    getRRGeometry,
    isValidTradeLevel,
    logicalForTime,
    paneSize,
  ]);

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
        syncTradeMarkers();
      } else {
        setPaper({ ...cur, positions: nextPositions });
      }
    },
    [savePaper, simClock, syncTradeMarkers]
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

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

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
      const v = param.seriesData.get(volumeSeries) as { value?: number } | undefined;
      if (c) {
        setLegendBar({ ...c, volume: v?.value ?? c.volume ?? 0 });
      }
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

  // Sync volume indicator visibility
  useEffect(() => {
    if (!mounted || !volumeSeriesRef.current || !chartRef.current) return;
    const effective = !volumeRemoved && volumeVisible;
    volumeSeriesRef.current.applyOptions({ visible: effective });
    chartRef.current.priceScale('right').applyOptions({
      scaleMargins: { top: 0.08, bottom: effective ? 0.22 : 0.06 },
    });
    storage.set('tv_volume_visible', String(volumeVisible));
    storage.set('tv_volume_removed', String(volumeRemoved));
  }, [mounted, volumeVisible, volumeRemoved]);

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
      const vs = volumeSeriesRef.current;
      if (!cs || !vs) return;
      cs.setData(data.map(b => ({ ...b, time: b.time as Time })));
      vs.setData(data.map(volPoint));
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
          volumeSeriesRef.current?.update(volPoint(done));
        }
        candleSeriesRef.current?.update({ ...bar, time: bar.time as Time });
        volumeSeriesRef.current?.update(volPoint(bar));
      } else {
        const slice = r.source.slice(0, clamped).concat(bar);
        adjustingRangeRef.current = true;
        candleSeriesRef.current?.setData(slice.map(b => ({ ...b, time: b.time as Time })));
        volumeSeriesRef.current?.setData(slice.map(volPoint));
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
      const vs = volumeSeriesRef.current;
      const currentRange = chart?.timeScale().getVisibleLogicalRange();

      candlesRef.current = fresh.concat(candlesRef.current);
      adjustingRangeRef.current = true;
      if (cs && vs) {
        cs.setData(candlesRef.current.map(b => ({ ...b, time: b.time as Time })));
        vs.setData(candlesRef.current.map(volPoint));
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
    try {
      const raw = JSON.parse(storage.get('chart-drawings:' + instrument) || '[]');
      drawingsRef.current = Array.isArray(raw) ? raw.filter(d => d && Array.isArray(d.points)) : [];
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

            // Ticks were skipped (e.g. the tab slept for minutes): reload candles so no bar is wrong.
            // Rate-limited so a quiet or lagging feed can't cause a reload loop.
            if (data.gap && data.ticks?.length && Date.now() - lastLiveReloadRef.current > 60_000) {
              lastLiveReloadRef.current = Date.now();
              setLiveReloadKey(k => k + 1);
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
                  volumeSeriesRef.current?.update(volPoint(candle));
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
    liveReloadKey,
    applySeries,
    drawAll,
    evaluatePaperOrdersAndStops,
    paneSize,
    showReplayIndex,
    updateViewLabel,
  ]);

  // Drawing persistence helpers
  const snapshot = useCallback(() => {
    undoStackRef.current.push(JSON.stringify(drawingsRef.current));
    if (undoStackRef.current.length > 50) undoStackRef.current.shift();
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
      draftStartPxRef.current = null;
      brushingRef.current = false;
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
      snapshot();
      const pts = partial.points.map(p => ({ time: p.time, price: p.price }));
      const inst = instrumentRef.current;

      if (partial.type === 'channel' && pts.length === 2) {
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
        color: partial.color || defaultColorRef.current,
        width: partial.width || defaultWidthRef.current,
        dash: partial.dash || defaultDashRef.current,
        fillOpacity: partial.fillOpacity ?? defaultFillOpacityRef.current,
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
    [saveDrawings, selectTool, snapshot]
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
      draftStartPxRef.current = null;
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
    drawingsRef.current = JSON.parse(prev);
    setSelectedId(null);
    selectedIdRef.current = null;
    saveDrawings();
  }, [saveDrawings]);

  // Event point conversion & hit testing
  const eventPoint = useCallback(
    (e: React.PointerEvent | PointerEvent | React.MouseEvent, snap = true): DrawingPoint | null => {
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
        time = timeForLogical(Number(logical));
      }
      if (typeof time !== 'number') {
        const direct = chart.timeScale().coordinateToTime(x);
        if (typeof direct === 'number') time = direct;
      }

      const rawPrice = series.coordinateToPrice(y);
      if (typeof time !== 'number' || rawPrice == null) return null;
      let price: number = Number(rawPrice);
      if (snap && (magnetOnRef.current || e.ctrlKey || e.metaKey)) {
        const list = activeBars();
        if (list.length) {
          const bar = list[indexAtTime(list, time)];
          price = [bar.open, bar.high, bar.low, bar.close].reduce((best, val) =>
            Math.abs(val - price) < Math.abs(best - price) ? val : best
          );
        }
      }
      return { time, price, x, y };
    },
    [activeBars, timeForLogical]
  );

  const hitBoxHandle = useCallback(
    (d: DrawingItem, x: number, y: number): BoxHandle | null => {
      if (!BOX_TOOLS.has(d.type)) return null;
      for (const h of getBoxHandles(d)) {
        if (Math.hypot(x - h.x, y - h.y) <= touchSlop(8)) return h;
      }
      return null;
    },
    [getBoxHandles]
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

  const hitHandleIndex = useCallback(
    (d: DrawingItem, x: number, y: number): number => {
      if (BOX_TOOLS.has(d.type) || RR_TOOLS.has(d.type)) return -1;
      for (let i = 0; i < d.points.length; i++) {
        const px = xForTime(d.points[i].time);
        const py = yForPrice(d.points[i].price);
        if (px != null && py != null && Math.hypot(x - px, y - py) <= touchSlop(8)) return i;
      }
      return -1;
    },
    [xForTime, yForPrice]
  );

  const hitTest = useCallback(
    (x: number, y: number): DrawingItem | null => {
      if (drawingsHiddenRef.current) return null;
      const distToSeg = (
        px: number,
        py: number,
        a: { x: number; y: number },
        b: { x: number; y: number }
      ) => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        let t = len2 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
      };

      for (let i = drawingsRef.current.length - 1; i >= 0; i--) {
        const d = drawingsRef.current[i];
        if (hitBoxHandle(d, x, y)) return d;
        if (hitRRHandle(d, x, y)) return d;
        if (hitHandleIndex(d, x, y) !== -1) return d;

        const pts = d.points.map(p => ({ ...p, x: xForTime(p.time), y: yForPrice(p.price) }));
        const a = pts[0];
        const b = pts[1];
        if (!a || a.x == null || a.y == null) continue;

        if (d.type === 'hline' && Math.abs(y - a.y) < touchSlop(7)) return d;
        if (d.type === 'hray' && Math.abs(y - a.y) < touchSlop(7) && x >= a.x - touchSlop(7)) return d;
        if (d.type === 'vline' && Math.abs(x - a.x) < touchSlop(7)) return d;
        if (d.type === 'crossline' && (Math.abs(y - a.y) < touchSlop(7) || Math.abs(x - a.x) < touchSlop(7))) return d;

        if (
          (d.type === 'trend' ||
            d.type === 'infoline' ||
            d.type === 'arrowMarker' ||
            d.type === 'ray' ||
            d.type === 'extline') &&
          b?.x != null &&
          b?.y != null
        ) {
          const bxSeg = Math.hypot(b.x - a.x, b.y - a.y) < 24 ? a.x + 24 : b.x;
          if (distToSeg(x, y, { x: a.x, y: a.y }, { x: bxSeg, y: b.y }) < touchSlop(8)) return d;
        }

        if (BOX_TOOLS.has(d.type)) {
          const box = getBoxScreenRect(d);
          if (box) {
            const rightEdge = d.type === 'fib' ? Math.max(box.left + 120, box.right) : box.right;
            if (x >= box.left - 7 && x <= rightEdge + 7 && y >= box.top - 7 && y <= box.bottom + 7)
              return d;
          }
        }

        if (RR_TOOLS.has(d.type)) {
          const rr = getRRGeometry(d);
          if (rr) {
            // Generous vertical margin so the price labels outside the box are clickable too
            const top = Math.min(rr.entryY, rr.tpY, rr.slY) - 24;
            const bottom = Math.max(rr.entryY, rr.tpY, rr.slY) + 24;
            if (x >= rr.x1 - 6 && x <= rr.x2 + 6 && y >= top && y <= bottom) return d;
          }
        }

        if (d.type === 'channel' && b?.x != null && b?.y != null) {
          const bxChan = Math.abs(b.x - a.x) < 28 ? a.x + 28 : b.x;
          if (distToSeg(x, y, { x: a.x, y: a.y }, { x: bxChan, y: b.y }) < touchSlop(8)) return d;
          const offsetPrice = d.points[2]
            ? d.points[2].price - a.price
            : (b.price - a.price) * 0.4;
          const a2y = yForPrice(a.price + offsetPrice);
          const b2y = yForPrice(b.price + offsetPrice);
          if (
            a2y != null &&
            b2y != null &&
            distToSeg(x, y, { x: a.x, y: a2y }, { x: bxChan, y: b2y }) < 8
          )
            return d;
        }

        if (d.type === 'text' || d.type === 'callout' || d.type === 'pricelabel') {
          const width = Math.max(48, (d.text || 'Price').length * 8 + 20);
          if (x >= a.x - 6 && x <= a.x + width && y <= a.y + 6 && y >= a.y - 26) return d;
        }

        if (d.type === 'brush' || d.type === 'highlighter') {
          for (let j = 1; j < pts.length; j++) {
            if (
              pts[j].x == null ||
              pts[j].y == null ||
              pts[j - 1].x == null ||
              pts[j - 1].y == null
            )
              continue;
            if (
              distToSeg(
                x,
                y,
                { x: pts[j - 1].x!, y: pts[j - 1].y! },
                { x: pts[j].x!, y: pts[j].y! }
              ) < 8
            )
              return d;
          }
        }
      }
      return null;
    },
    [
      getBoxScreenRect,
      getRRGeometry,
      hitBoxHandle,
      hitHandleIndex,
      hitRRHandle,
      xForTime,
      yForPrice,
    ]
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
      const pt = eventPoint(e, magnetOnRef.current);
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

      // 8-handle box resize for Rectangles, Ellipses, Measure, Fibonacci
      if (dragRef.current.boxCode && d.points.length >= 2) {
        const orig = dragRef.current.points;
        const leftTime = Math.min(orig[0].time, orig[1].time);
        const rightTime = Math.max(orig[0].time, orig[1].time);
        const topPrice = Math.max(orig[0].price, orig[1].price);
        const bottomPrice = Math.min(orig[0].price, orig[1].price);

        let newLeft = leftTime;
        let newRight = rightTime;
        let newTop = topPrice;
        let newBottom = bottomPrice;

        const code = dragRef.current.boxCode;
        if (code.includes('w')) newLeft = pt.time;
        if (code.includes('e')) newRight = pt.time;
        if (code.includes('n')) newTop = pt.price;
        if (code.includes('s')) newBottom = pt.price;

        d.points[0] = { time: newLeft, price: newTop };
        d.points[1] = { time: newRight, price: newBottom };
        drawAll();
        return;
      }

      if (dragRef.current.handleIdx != null && dragRef.current.handleIdx >= 0) {
        const idx = dragRef.current.handleIdx;
        d.points[idx] = { time: pt.time, price: pt.price };
      } else {
        const dTime = pt.time - dragRef.current.anchor.time;
        const dPrice = pt.price - dragRef.current.anchor.price;
        d.points = dragRef.current.points.map(p => ({
          time: p.time + dTime,
          price: p.price + dPrice,
        }));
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
      dragRef.current = null;
      saveDrawings();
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
    eventPoint,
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
      const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        undoDrawings();
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !typing) {
        e.preventDefault();
        deleteSelected();
      }
      if (e.key === 'Escape') {
        setOrderModalOpen(false);
        setContextMenu(null);
        selectedTradeRef.current = null;
        if (draftRef.current) {
          draftRef.current = null;
          draftStartPxRef.current = null;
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
  }, [mounted, deleteSelected, drawAll, selectTool, undoDrawings]);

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
    chartRef.current?.timeScale().applyOptions({ rightOffset: 8 });
    if (candlesRef.current.length) {
      adjustingRangeRef.current = true;
      applySeries(candlesRef.current);
      const total = candlesRef.current.length;
      const visibleBars = Math.min(120, Math.max(40, Math.floor((paneSize().w || 900) / 8)));
      chartRef.current?.timeScale().setVisibleLogicalRange({
        from: Math.max(0, total - visibleBars),
        to: total + 6,
      });
      adjustingRangeRef.current = false;
    }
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
    chartRef.current?.timeScale().applyOptions({ rightOffset: 14 });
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
      syncTradeMarkers();
      drawAll();
    },
    [currentQuotes, drawAll, savePaper, simClock, syncTradeMarkers]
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
  const currentBarColor = selectedDrawing?.color || defaultColor;
  const currentBarWidth = selectedDrawing?.width || defaultWidth;
  const currentBarDash = selectedDrawing?.dash || defaultDash;
  const currentBarOpacity = selectedDrawing?.fillOpacity ?? defaultFillOpacity;

  let hintText = '';
  if (replayMode === 'pick') hintText = 'Click a bar to start replay. Esc cancels.';
  else if (activeTool === 'eraser')
    hintText = 'Eraser Mode: Click any drawing on the chart to delete it.';
  else if (RR_TOOLS.has(activeTool))
    hintText = `${
      TOOL_DEFS[activeTool]?.label || activeTool
    }: Click on the chart to place R:R Position (then drag green TP / red SL handles to adjust).`;
  else if (draftRef.current && TWO_CLICK_TOOLS.has(draftRef.current.type))
    hintText = 'Drag to size and release, or click the second point to finish. Esc cancels.';
  else if (TWO_CLICK_TOOLS.has(activeTool))
    hintText = `${
      TOOL_DEFS[activeTool]?.label || activeTool
    }: Click & drag (or click twice) on the chart.`;
  else if (ONE_CLICK_TOOLS.has(activeTool))
    hintText = `${TOOL_DEFS[activeTool]?.label || activeTool}: Click on the chart to place.`;
  else if (activeTool === 'brush' || activeTool === 'highlighter')
    hintText = 'Click and drag to draw freehand.';

  const barUp = legendBar ? legendBar.close >= legendBar.open : true;
  const barChange = legendBar ? legendBar.close - legendBar.open : 0;
  const barPctNum = legendBar && legendBar.open ? (barChange / legendBar.open) * 100 : 0;
  const barPct = barPctNum.toFixed(2) === '-0.00' ? '0.00' : barPctNum.toFixed(2);

  return (
    <div id="app-shell" data-theme={theme} onClick={() => setContextMenu(null)}>
      <TopHeaderBar
        instrument={instrument}
        timeframe={timeframe}
        volumeRemoved={volumeRemoved}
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
        onToggleVolumeIndicator={() => {
          if (volumeRemoved) {
            setVolumeRemoved(false);
            setVolumeVisible(true);
          } else {
            setVolumeRemoved(true);
          }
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
        <LeftDrawingToolbar
          activeTool={activeTool}
          magnetOn={magnetOn}
          stayInDrawingMode={stayInDrawingMode}
          drawingsLocked={drawingsLocked}
          drawingsHidden={drawingsHidden}
          drawingsCount={drawingsCount}
          hasSelectedDrawing={!!selectedId}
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
          onToggleMagnet={() => {
            setMagnetOn(m => {
              storage.set('tv_magnet_on', String(!m));
              return !m;
            });
          }}
          onToggleStayInDrawing={() => {
            setStayInDrawingMode(s => {
              storage.set('tv_stay_drawing', String(!s));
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
          onRemoveVolume={() => setVolumeRemoved(true)}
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
            onPointerMoveCapture={e => {
              if (!isCursorMode || dragRef.current || isChartPointerDownRef.current) return;
              const target = e.target as HTMLElement;
              if (
                target.closest(
                  '#drawing-floating-bar, #drawing-context-menu, .legend, .chart-scale-controls, button, input, select'
                )
              ) {
                if (hoverCursor) setHoverCursor('');
                return;
              }
              const container = chartContainerRef.current;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;

              const lineHover = hitPaperLine(x, y);
              if (lineHover) {
                const k = lineHover.kind;
                setHoverCursor(
                  k === 'tp' || k === 'sl' || k === 'order' || k === 'add-tp' || k === 'add-sl'
                    ? 'ns-resize'
                    : 'pointer'
                );
                return;
              }

              const hit = hitTest(x, y);
              if (!hit) {
                if (hoverCursor) setHoverCursor('');
                return;
              }
              const boxH = hitBoxHandle(hit, x, y);
              if (boxH) {
                setHoverCursor(boxH.cursor);
                return;
              }
              const rrH = hitRRHandle(hit, x, y);
              if (rrH) {
                setHoverCursor(rrH.cursor);
                return;
              }
              if (hitHandleIndex(hit, x, y) !== -1) {
                setHoverCursor('pointer');
                return;
              }
              setHoverCursor(activeToolRef.current === 'eraser' ? 'pointer' : 'move');
            }}
            onPointerDownCapture={e => {
              const target = e.target as HTMLElement;
              if (
                target.closest(
                  '#drawing-floating-bar, #drawing-context-menu, .legend, .chart-scale-controls, button, input, select'
                )
              ) {
                return;
              }

              setContextMenu(null);
              if (!isCursorMode || e.button !== 0 || replayMode === 'pick') return;
              const container = chartContainerRef.current;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;

              // Click a trade line to select it (shows TP / SL buttons to drag out);
              // drag TP / SL / order lines to move them
              const lineHit = hitPaperLine(x, y);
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
              const hit = hitTest(x, y);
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

              setSelectedId(hit.id);
              selectedIdRef.current = hit.id;
              if (drawingsLockedRef.current || hit.locked) {
                drawAll();
                return;
              }
              snapshot();
              const pt = eventPoint(e, false);
              if (!pt) return;

              const rrH = hitRRHandle(hit, x, y);
              if (rrH) {
                dragRef.current = {
                  id: hit.id,
                  rrRole: rrH.role,
                  anchor: pt,
                  points: hit.points.map(p => ({ ...p })),
                };
                drawAll();
                return;
              }

              const boxH = hitBoxHandle(hit, x, y);
              if (boxH) {
                dragRef.current = {
                  id: hit.id,
                  boxCode: boxH.code,
                  anchor: pt,
                  points: hit.points.map(p => ({ ...p })),
                };
                drawAll();
                return;
              }

              const handleIdx = hitHandleIndex(hit, x, y);
              dragRef.current = {
                id: hit.id,
                handleIdx,
                anchor: pt,
                points: hit.points.map(p => ({ ...p })),
              };
              drawAll();
            }}
          >
            {/* Floating Drawing Properties Bar */}
            {showFloatingBar && (
              <div
                id="drawing-floating-bar"
                onPointerDown={e => e.stopPropagation()}
                onClick={e => e.stopPropagation()}
              >
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#fff', marginRight: 4 }}>
                  {selectedDrawing
                    ? TOOL_DEFS[selectedDrawing.type]?.label || selectedDrawing.type.toUpperCase()
                    : TOOL_DEFS[activeTool]?.label || activeTool.toUpperCase()}
                </span>
                {[
                  '#2962ff',
                  '#089981',
                  '#f23645',
                  '#f2b94b',
                  '#ab47bc',
                  '#00bcd4',
                  '#ff9800',
                  '#ffffff',
                ].map(c => (
                  <button
                    key={c}
                    type="button"
                    className={`color-swatch ${currentBarColor === c ? 'active' : ''}`}
                    style={{ background: c }}
                    title={`Set color ${c}`}
                    onClick={() => {
                      setDefaultColor(c);
                      defaultColorRef.current = c;
                      if (selectedDrawing) {
                        snapshot();
                        selectedDrawing.color = c;
                        saveDrawings();
                      } else if (draftRef.current) {
                        draftRef.current.color = c;
                        drawAll();
                      }
                    }}
                  />
                ))}
                <select
                  value={currentBarWidth}
                  style={{ padding: '2px 5px', fontSize: 11 }}
                  title="Border / Line Width"
                  onChange={e => {
                    const w = Number(e.target.value);
                    setDefaultWidth(w);
                    defaultWidthRef.current = w;
                    if (selectedDrawing) {
                      snapshot();
                      selectedDrawing.width = w;
                      saveDrawings();
                    }
                  }}
                >
                  <option value={1}>1px</option>
                  <option value={2}>2px</option>
                  <option value={3}>3px</option>
                  <option value={4}>4px</option>
                </select>
                <select
                  value={currentBarDash}
                  style={{ padding: '2px 5px', fontSize: 11 }}
                  title="Line Style"
                  onChange={e => {
                    const dsh = e.target.value as 'solid' | 'dashed' | 'dotted';
                    setDefaultDash(dsh);
                    defaultDashRef.current = dsh;
                    if (selectedDrawing) {
                      snapshot();
                      selectedDrawing.dash = dsh;
                      saveDrawings();
                    }
                  }}
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </select>
                <select
                  value={currentBarOpacity}
                  style={{ padding: '2px 5px', fontSize: 11 }}
                  title="Fill Opacity"
                  onChange={e => {
                    const op = Number(e.target.value);
                    setDefaultFillOpacity(op);
                    defaultFillOpacityRef.current = op;
                    if (selectedDrawing) {
                      snapshot();
                      selectedDrawing.fillOpacity = op;
                      saveDrawings();
                    }
                  }}
                >
                  <option value={0}>Fill 0%</option>
                  <option value={0.1}>Fill 10%</option>
                  <option value={0.18}>Fill 18%</option>
                  <option value={0.3}>Fill 30%</option>
                  <option value={0.45}>Fill 45%</option>
                </select>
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
                {selectedDrawing && (
                  <>
                    <button
                      type="button"
                      style={{
                        padding: '3px 7px',
                        fontSize: 11,
                        color: selectedDrawing.locked ? '#2962ff' : 'var(--text-main)',
                      }}
                      title={selectedDrawing.locked ? 'Unlock Drawing' : 'Lock Drawing'}
                      onClick={() => {
                        snapshot();
                        selectedDrawing.locked = !selectedDrawing.locked;
                        saveDrawings();
                      }}
                    >
                      {selectedDrawing.locked ? '🔒' : '🔓'}
                    </button>
                    <button
                      type="button"
                      style={{ padding: '3px 8px', fontSize: 11, color: '#ff6b78' }}
                      onClick={() => deleteDrawingById(selectedDrawing.id)}
                      title="Delete Drawing (Del)"
                    >
                      🗑 Delete
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Right-Click Context Menu on Drawing or Chart */}
            {contextMenu && (
              <div
                id="drawing-context-menu"
                style={{ left: contextMenu.x, top: contextMenu.y }}
                onPointerDown={e => e.stopPropagation()}
                onClick={e => e.stopPropagation()}
              >
                {contextMenu.drawingId ? (
                  <>
                    <div
                      style={{
                        padding: '4px 12px 6px',
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#9ba0ab',
                        borderBottom: '1px solid #2a2e39',
                      }}
                    >
                      Drawing Options
                    </div>
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        const target = drawingsRef.current.find(d => d.id === contextMenu.drawingId);
                        if (target) {
                          const step = TIMEFRAME_SECONDS[timeframeRef.current] || 60;
                          const pStep = (PRECISION_MAP[instrument]?.minMove || 0.001) * 20;
                          commitDrawing({
                            ...target,
                            points: target.points.map(p => ({
                              time: p.time + step * 5,
                              price: p.price - pStep,
                            })),
                          });
                        }
                        setContextMenu(null);
                      }}
                    >
                      <span>Clone / Duplicate</span>
                      <span style={{ color: '#787b86' }}>⧉</span>
                    </button>
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        const target = drawingsRef.current.find(d => d.id === contextMenu.drawingId);
                        if (target) {
                          snapshot();
                          target.locked = !target.locked;
                          saveDrawings();
                        }
                        setContextMenu(null);
                      }}
                    >
                      <span>Lock / Unlock</span>
                      <span style={{ color: '#787b86' }}>🔒</span>
                    </button>
                    <button
                      type="button"
                      className="ctx-item danger"
                      onClick={() => {
                        deleteDrawingById(contextMenu.drawingId!);
                        setContextMenu(null);
                      }}
                    >
                      <span>Delete Drawing</span>
                      <span>Del</span>
                    </button>
                  </>
                ) : contextMenu.price != null ? (
                  <>
                    <div
                      style={{
                        padding: '4px 12px 6px',
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#9ba0ab',
                        borderBottom: '1px solid #2a2e39',
                      }}
                    >
                      Trade @ {formatPrice(contextMenu.price)}
                    </div>
                    <button
                      type="button"
                      className="ctx-item"
                      style={{ color: '#089981', fontWeight: 600 }}
                      onClick={() => {
                        handlePlaceOrder({
                          side: 'buy',
                          type: 'market',
                          lots: Number(quickLots) || 1,
                          price: contextMenu.price,
                        });
                        setContextMenu(null);
                      }}
                    >
                      <span>Buy {quickLots} Lot @ {formatPrice(contextMenu.price)}</span>
                      <span>BUY</span>
                    </button>
                    <button
                      type="button"
                      className="ctx-item"
                      style={{ color: '#f23645', fontWeight: 600 }}
                      onClick={() => {
                        handlePlaceOrder({
                          side: 'sell',
                          type: 'market',
                          lots: Number(quickLots) || 1,
                          price: contextMenu.price,
                        });
                        setContextMenu(null);
                      }}
                    >
                      <span>Sell {quickLots} Lot @ {formatPrice(contextMenu.price)}</span>
                      <span>SELL</span>
                    </button>
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        if (contextMenu.time != null && contextMenu.price != null) {
                          const rrPts = createDefaultRRPoints('longpos', {
                            time: contextMenu.time,
                            price: contextMenu.price,
                          });
                          commitDrawing({ type: 'longpos', points: rrPts });
                        }
                        setContextMenu(null);
                      }}
                    >
                      <span>Place Long Position (Buy R:R)</span>
                      <span>📈</span>
                    </button>
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        if (contextMenu.time != null && contextMenu.price != null) {
                          const rrPts = createDefaultRRPoints('shortpos', {
                            time: contextMenu.time,
                            price: contextMenu.price,
                          });
                          commitDrawing({ type: 'shortpos', points: rrPts });
                        }
                        setContextMenu(null);
                      }}
                    >
                      <span>Place Short Position (Sell R:R)</span>
                      <span>📉</span>
                    </button>
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        setOrderPrefill({
                          side: 'buy',
                          type: 'limit',
                          price: formatPrice(contextMenu.price),
                        });
                        setOrderModalOpen(true);
                        setContextMenu(null);
                      }}
                    >
                      <span>Order Ticket at this price...</span>
                      <span>➕</span>
                    </button>
                  </>
                ) : null}
              </div>
            )}

            {/* Top-Left Legend + Quick Buy/Sell + Deletable Volume Indicator Row */}
            <div className="legend">
              <div className="legend-card">
                <div className="legend-title">
                  <span>
                    {instrument.toUpperCase()} · {timeframe.toUpperCase()}
                  </span>
                  <span className="legend-meta">{rangeLabel}</span>
                </div>
                <div className="ohlc-row">
                  {legendBar ? (
                    <>
                      <span className="ohlc-time" style={{ color: '#9ba0ab' }}>
                        {fmtUtc(legendBar.time)} UTC
                      </span>
                      <span>
                        <span className="ohlc-label">O</span>{' '}
                        <span className={barUp ? 'up' : 'down'}>{formatPrice(legendBar.open)}</span>
                      </span>
                      <span>
                        <span className="ohlc-label">H</span>{' '}
                        <span className={barUp ? 'up' : 'down'}>{formatPrice(legendBar.high)}</span>
                      </span>
                      <span>
                        <span className="ohlc-label">L</span>{' '}
                        <span className={barUp ? 'up' : 'down'}>{formatPrice(legendBar.low)}</span>
                      </span>
                      <span>
                        <span className="ohlc-label">C</span>{' '}
                        <span className={barUp ? 'up' : 'down'}>
                          {formatPrice(legendBar.close)}{' '}
                          <span className="ohlc-pct">
                            ({barPctNum > 0 ? '+' : ''}
                            {barPct}%)
                          </span>
                        </span>
                      </span>
                    </>
                  ) : (
                    <span>Loading OHLC...</span>
                  )}
                </div>
              </div>

              {/* Quick Buy / Sell Market Bar */}
              <div className="tv-quick-trade">
                <button
                  type="button"
                  className="tv-trade-btn sell"
                  title="Instant Market Sell"
                  onClick={() =>
                    handlePlaceOrder({
                      side: 'sell',
                      type: 'market',
                      lots: Number(quickLots) || 1,
                    })
                  }
                >
                  <span className="lbl">Sell Mkt</span>
                  <span className="prc">{bidText}</span>
                </button>
                <input
                  type="number"
                  className="tv-lot-input"
                  value={quickLots}
                  min="0.01"
                  step="0.1"
                  onChange={e => setQuickLots(e.target.value)}
                  title="Order Quantity (Lots)"
                />
                <button
                  type="button"
                  className="tv-trade-btn buy"
                  title="Instant Market Buy"
                  onClick={() =>
                    handlePlaceOrder({
                      side: 'buy',
                      type: 'market',
                      lots: Number(quickLots) || 1,
                    })
                  }
                >
                  <span className="lbl">Buy Mkt</span>
                  <span className="prc">{buyText}</span>
                </button>
              </div>

              {/* Deletable & Hideable Volume Indicator Row */}
              {!volumeRemoved && (
                <div className={`tv-indicator-row ${!volumeVisible ? 'hidden-ind' : ''}`}>
                  <span className="tv-ind-name">Vol</span>
                  <span
                    className="tv-ind-val"
                    style={{ color: barUp ? '#089981' : '#f23645' }}
                  >
                    {legendBar ? Number(legendBar.volume || 0).toLocaleString() : '-'}
                  </span>
                  <span className="tv-ind-actions">
                    <button
                      type="button"
                      className="tv-ind-btn"
                      title="Hide / Show Volume"
                      onClick={() => setVolumeVisible(v => !v)}
                    >
                      {volumeVisible ? '👁' : '🚫'}
                    </button>
                    <button
                      type="button"
                      className="tv-ind-btn del"
                      title="Remove Volume Indicator"
                      onClick={() => setVolumeRemoved(true)}
                    >
                      ✕
                    </button>
                  </span>
                </div>
              )}
            </div>

            {hintText && <div id="draw-hint">{hintText}</div>}

            {/* TradingView Bottom-Right Scale & Free Pan Controls */}
            <div className="chart-scale-controls">
              <button
                type="button"
                className={`scale-pill-btn ${autoScale ? 'active' : ''}`}
                title="Toggle Auto Price Scale (When OFF, you can drag the chart UP and DOWN freely)"
                onClick={() => {
                  const next = !autoScale;
                  setAutoScale(next);
                  chartRef.current?.priceScale('right').applyOptions({ autoScale: next });
                  drawAll();
                }}
              >
                A {autoScale ? 'Auto' : 'Free 2D'}
              </button>
              <button
                type="button"
                className="scale-pill-btn"
                title="Center on Latest Bar & Auto-Fit Price"
                onClick={() => {
                  setAutoScale(true);
                  chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
                  chartRef.current?.timeScale().scrollToRealTime();
                  drawAll();
                }}
              >
                ⟳ Reset View
              </button>
            </div>

            {loading && <div id="loading-overlay">Loading visible bars...</div>}
            <div id="chart" ref={chartContainerRef} />

            {/* Interactive Drawing Overlay — 1-click R:R placement + Drag/Click-Click 2-point tools */}
            <div
              id="draw-overlay"
              ref={drawOverlayRef}
              className={!isCursorMode ? 'armed' : ''}
              onPointerDown={e => {
                if (e.button !== 0 || isCursorMode) return;
                const pt = eventPoint(e);
                if (!pt) return;

                // Long / Short R:R Position: instant 1-click placement with clean 2:1 R:R box!
                if (RR_TOOLS.has(activeToolRef.current)) {
                  const rrPts = createDefaultRRPoints(
                    activeToolRef.current as 'longpos' | 'shortpos',
                    pt
                  );
                  commitDrawing({
                    type: activeToolRef.current,
                    points: rrPts,
                  });
                  return;
                }

                if (activeToolRef.current === 'brush' || activeToolRef.current === 'highlighter') {
                  brushingRef.current = true;
                  draftRef.current = {
                    id: 'draft',
                    type: activeToolRef.current,
                    color: defaultColorRef.current,
                    width: defaultWidthRef.current,
                    points: [pt],
                  };
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  drawAll();
                  return;
                }

                if (TWO_CLICK_TOOLS.has(activeToolRef.current)) {
                  if (!draftRef.current) {
                    draftRef.current = {
                      id: 'draft',
                      type: activeToolRef.current,
                      color: defaultColorRef.current,
                      width: defaultWidthRef.current,
                      dash: defaultDashRef.current,
                      fillOpacity: defaultFillOpacityRef.current,
                      points: [pt, { ...pt }],
                    };
                    draftStartPxRef.current = { x: pt.x ?? 0, y: pt.y ?? 0 };
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    setDrawingsTick(t => t + 1);
                    drawAll();
                  } else {
                    draftRef.current.points[1] = pt;
                    const finished = draftRef.current;
                    draftRef.current = null;
                    draftStartPxRef.current = null;
                    commitDrawing(finished);
                  }
                }
              }}
              onPointerMove={e => {
                const pt = eventPoint(e);
                hoverRef.current = pt;
                if (brushingRef.current && draftRef.current && pt) {
                  const last = draftRef.current.points[draftRef.current.points.length - 1];
                  if (
                    last.x != null &&
                    last.y != null &&
                    pt.x != null &&
                    pt.y != null &&
                    Math.hypot(pt.x - last.x, pt.y - last.y) > 2
                  ) {
                    draftRef.current.points.push(pt);
                  }
                } else if (draftRef.current && TWO_CLICK_TOOLS.has(draftRef.current.type) && pt) {
                  draftRef.current.points[1] = pt;
                }
                drawAll();
              }}
              onPointerUp={e => {
                if (brushingRef.current && draftRef.current) {
                  brushingRef.current = false;
                  const finished = draftRef.current;
                  draftRef.current = null;
                  if (finished.points.length > 1) commitDrawing(finished);
                  else drawAll();
                  return;
                }

                if (
                  draftRef.current &&
                  draftStartPxRef.current &&
                  TWO_CLICK_TOOLS.has(draftRef.current.type)
                ) {
                  const pt = eventPoint(e);
                  if (pt && pt.x != null && pt.y != null) {
                    const dist = Math.hypot(
                      pt.x - draftStartPxRef.current.x,
                      pt.y - draftStartPxRef.current.y
                    );
                    if (dist > 6) {
                      draftRef.current.points[1] = pt;
                      const finished = draftRef.current;
                      draftRef.current = null;
                      draftStartPxRef.current = null;
                      commitDrawing(finished);
                    } else {
                      draftStartPxRef.current = null;
                    }
                  }
                }
              }}
              onClick={e => {
                if (
                  (e.target as HTMLElement).tagName === 'INPUT' ||
                  isCursorMode ||
                  activeToolRef.current === 'brush' ||
                  activeToolRef.current === 'highlighter' ||
                  RR_TOOLS.has(activeToolRef.current) ||
                  TWO_CLICK_TOOLS.has(activeToolRef.current)
                )
                  return;
                const pt = eventPoint(e);
                if (!pt) return;

                if (activeToolRef.current === 'text' || activeToolRef.current === 'callout') {
                  const overlay = drawOverlayRef.current;
                  if (!overlay) return;
                  const old = overlay.querySelector('input');
                  if (old) old.remove();
                  const input = document.createElement('input');
                  input.className = 'draw-text-input';
                  input.placeholder = 'Enter text & press Enter...';
                  input.style.left = `${pt.x}px`;
                  input.style.top = `${pt.y}px`;
                  const toolType = activeToolRef.current;
                  let done = false;
                  const finish = () => {
                    if (done) return;
                    done = true;
                    const text = input.value.trim();
                    input.remove();
                    if (text) commitDrawing({ type: toolType, points: [pt], text });
                    else if (!stayInDrawingModeRef.current) selectTool('cursor');
                  };
                  input.addEventListener('keydown', ev => {
                    ev.stopPropagation();
                    if (ev.key === 'Enter') {
                      ev.preventDefault();
                      finish();
                    }
                    if (ev.key === 'Escape') {
                      done = true;
                      input.remove();
                      if (!stayInDrawingModeRef.current) selectTool('cursor');
                    }
                  });
                  input.addEventListener('blur', finish);
                  overlay.appendChild(input);
                  input.focus();
                  return;
                }

                if (ONE_CLICK_TOOLS.has(activeToolRef.current)) {
                  commitDrawing({ type: activeToolRef.current, points: [pt] });
                }
              }}
            >
              <canvas id="draw-canvas" ref={drawCanvasRef} />
            </div>
          </div>

          {/* Bar Replay Controls */}
          {replayMode !== 'off' && (
            <div id="replay-bar">
              <span id="replay-status">{replayStatus}</span>
              <button
                type="button"
                disabled={replayMode === 'pick'}
                title="Jump back to picked start bar"
                onClick={() => {
                  replayRef.current.mode = 'pause';
                  setReplayMode('pause');
                  showReplayIndex(replayRef.current.origin || 0, true, true);
                }}
              >
                |&lt;
              </button>
              <button
                type="button"
                disabled={replayMode === 'pick'}
                title="Step 1 bar back"
                onClick={() => {
                  replayRef.current.mode = 'pause';
                  setReplayMode('pause');
                  showReplayIndex(replayRef.current.index - 1, false, true);
                }}
              >
                &lt;
              </button>
              <button
                type="button"
                id="replay-play"
                disabled={replayMode === 'pick'}
                onClick={() => {
                  if (replayMode === 'play') {
                    replayRef.current.mode = 'pause';
                    setReplayMode('pause');
                  } else {
                    if (
                      replayRef.current.source &&
                      replayRef.current.index >= replayRef.current.source.length - 1
                    ) {
                      showReplayIndex(replayRef.current.origin || 0, true, true);
                    }
                    replayRef.current.mode = 'play';
                    setReplayMode('play');
                  }
                }}
              >
                {replayMode === 'play' ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                disabled={replayMode === 'pick'}
                title="Step 1 bar forward"
                onClick={() => {
                  replayRef.current.mode = 'pause';
                  setReplayMode('pause');
                  showReplayIndex(replayRef.current.index + 1, false, true);
                }}
              >
                &gt;
              </button>
              <button
                type="button"
                disabled={replayMode === 'pick'}
                title="Center view on current replay bar"
                onClick={() => {
                  chartRef.current?.timeScale().scrollToRealTime();
                  drawAll();
                }}
              >
                Center Bar
              </button>
              <select
                value={replaySpeed}
                onChange={e => setReplaySpeed(Number(e.target.value))}
                title="Replay speed"
              >
                <option value={800}>0.5×</option>
                <option value={400}>1×</option>
                <option value={200}>2×</option>
                <option value={80}>5×</option>
                <option value={30}>10×</option>
              </select>
              <button type="button" onClick={exitReplay}>
                Exit replay
              </button>
            </div>
          )}

          {/* Paper Trading Dock */}
          <PaperTradingDock
            paper={paper}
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
