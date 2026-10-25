'use client';

import React from 'react';
import type { Candle } from '@/types/trading';

interface ChartLegendProps {
  instrument: string;
  timeframe: string;
  rangeLabel: string;
  /** bar under the crosshair (or the latest bar) */
  bar: Candle | null;
  /** the bar's time, already formatted */
  barTimeText: string;
  formatPrice: (p: number) => string;
  bidText: string;
  askText: string;
  quickLots: string;
  onQuickLotsChange: (value: string) => void;
  onMarketOrder: (side: 'buy' | 'sell') => void;
  volumeRemoved: boolean;
  volumeVisible: boolean;
  onToggleVolume: () => void;
  onRemoveVolume: () => void;
}

/** Top-left legend: symbol, OHLC of the hovered bar, quick buy / sell, volume row */
export default function ChartLegend({
  instrument,
  timeframe,
  rangeLabel,
  bar,
  barTimeText,
  formatPrice,
  bidText,
  askText,
  quickLots,
  onQuickLotsChange,
  onMarketOrder,
  volumeRemoved,
  volumeVisible,
  onToggleVolume,
  onRemoveVolume,
}: ChartLegendProps) {
  const up = bar ? bar.close >= bar.open : true;
  const change = bar ? bar.close - bar.open : 0;
  const pctNum = bar && bar.open ? (change / bar.open) * 100 : 0;
  const pct = pctNum.toFixed(2) === '-0.00' ? '0.00' : pctNum.toFixed(2);
  const cls = up ? 'up' : 'down';

  return (
    <div className="legend">
      <div className="legend-card">
        <div className="legend-title">
          <span>
            {instrument.toUpperCase()} · {timeframe.toUpperCase()}
          </span>
          <span className="legend-meta">{rangeLabel}</span>
        </div>
        <div className="ohlc-row">
          {bar ? (
            <>
              <span className="ohlc-time" style={{ color: '#9ba0ab' }}>
                {barTimeText} UTC
              </span>
              {(['open', 'high', 'low'] as const).map(k => (
                <span key={k}>
                  <span className="ohlc-label">{k[0].toUpperCase()}</span>{' '}
                  <span className={cls}>{formatPrice(bar[k])}</span>
                </span>
              ))}
              <span>
                <span className="ohlc-label">C</span>{' '}
                <span className={cls}>
                  {formatPrice(bar.close)}{' '}
                  <span className="ohlc-pct">
                    ({pctNum > 0 ? '+' : ''}
                    {pct}%)
                  </span>
                </span>
              </span>
            </>
          ) : (
            <span>Loading OHLC...</span>
          )}
        </div>
      </div>

      <div className="tv-quick-trade">
        <button type="button" className="tv-trade-btn sell" title="Instant Market Sell" onClick={() => onMarketOrder('sell')}>
          <span className="lbl">Sell Mkt</span>
          <span className="prc">{bidText}</span>
        </button>
        <input
          type="number"
          className="tv-lot-input"
          value={quickLots}
          min="0.01"
          step="0.1"
          onChange={e => onQuickLotsChange(e.target.value)}
          title="Order Quantity (Lots)"
        />
        <button type="button" className="tv-trade-btn buy" title="Instant Market Buy" onClick={() => onMarketOrder('buy')}>
          <span className="lbl">Buy Mkt</span>
          <span className="prc">{askText}</span>
        </button>
      </div>

      {!volumeRemoved && (
        <div className={`tv-indicator-row ${!volumeVisible ? 'hidden-ind' : ''}`}>
          <span className="tv-ind-name">Vol</span>
          <span className="tv-ind-val" style={{ color: up ? '#089981' : '#f23645' }}>
            {bar ? Number(bar.volume || 0).toLocaleString() : '-'}
          </span>
          <span className="tv-ind-actions">
            <button type="button" className="tv-ind-btn" title="Hide / Show Volume" onClick={onToggleVolume}>
              {volumeVisible ? '👁' : '🚫'}
            </button>
            <button type="button" className="tv-ind-btn del" title="Remove Volume Indicator" onClick={onRemoveVolume}>
              ✕
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
