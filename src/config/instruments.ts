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
