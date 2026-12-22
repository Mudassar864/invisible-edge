export type InstrumentId =
  | 'xauusd'
  | 'eurusd'
  | 'gbpusd'
  | 'usdjpy'
  | 'audusd'
  | 'usdcad'
  | 'usatechidxusd'
  | 'usa500idxusd'
  | 'btcusd'
  | 'ethusd';

export type TimeframeId =
  | 'm1'
  | 'm3'
  | 'm5'
  | 'm15'
  | 'm30'
  | 'h1'
  | 'h2'
  | 'h4'
  | 'd1';

export interface InstrumentConfig {
  id: InstrumentId;
  label: string;
  precision: number;
  minMove: number;
  contractSize: number;
  unitName: string;
  /** Price distance of one pip (FX/gold) or point (indices/crypto) */
  pipSize: number;
  pipLabel: 'pips' | 'pts';
}

export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface LiveTick {
  timestamp: number; // Unix ms
  ask: number;
  bid: number;
  bidVolume: number;
}

export interface DrawingPoint {
  time: number;
  price: number;
  x?: number | null;
  y?: number | null;
}

export type TextHAlign = 'left' | 'center' | 'right';
/** above / below sit outside a box; lines only use top / middle / bottom */
export type TextVAlign = 'above' | 'top' | 'middle' | 'bottom' | 'below';

export interface DrawingItem {
  id: string;
  type: string;
  points: DrawingPoint[];
  text?: string;
  color?: string | null;
  width?: number;
  dash?: 'solid' | 'dashed' | 'dotted';
  fillOpacity?: number;
  /** text size in px */
  fontSize?: number;
  /** text written on a line or box: its own colour (else the drawing's), style and place */
  textColor?: string;
  bold?: boolean;
  italic?: boolean;
  hAlign?: TextHAlign;
  vAlign?: TextVAlign;
  locked?: boolean;
  preview?: boolean;
}

export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit' | 'stop';

export interface PaperPosition {
  id: string;
  instrument: InstrumentId;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  lastPrice: number;
  tp: number | null;
  sl: number | null;
  openTime: number;
}

export interface PaperOrder {
  id: string;
  instrument: InstrumentId;
  side: OrderSide;
  type: 'limit' | 'stop';
  lots: number;
  price: number;
  tp: number | null;
  sl: number | null;
  createdAt: number;
}

export interface PaperTradeRecord {
  id: string;
  instrument: InstrumentId;
  side: OrderSide;
  lots: number;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  reason: string;
  closedAt: string;
  closeBarTime: number;
}

export interface PaperAccountState {
  initialized?: boolean;
  /** Changes on every balance reset, so the trade journal can tell accounts apart */
  accountId?: string;
  initialBalance?: number;
  balance: number;
  realizedPnl: number;
  positions: PaperPosition[];
  orders: PaperOrder[];
  history: PaperTradeRecord[];
}
