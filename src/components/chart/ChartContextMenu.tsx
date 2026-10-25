'use client';

import React from 'react';

interface ChartContextMenuProps {
  x: number;
  y: number;
  price: number;
  quickLots: string;
  formatPrice: (p: number) => string;
  onMarketOrder: (side: 'buy' | 'sell') => void;
  onPlacePosition: (type: 'longpos' | 'shortpos') => void;
  onOrderTicket: () => void;
}

/** Right-click menu on an empty part of the chart: trade at the clicked price */
export default function ChartContextMenu({
  x,
  y,
  price,
  quickLots,
  formatPrice,
  onMarketOrder,
  onPlacePosition,
  onOrderTicket,
}: ChartContextMenuProps) {
  const p = formatPrice(price);
  return (
    <div
      id="drawing-context-menu"
      style={{ left: x, top: y }}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      <div className="ctx-title">Trade @ {p}</div>
      <button type="button" className="ctx-item" style={{ color: '#089981', fontWeight: 600 }} onClick={() => onMarketOrder('buy')}>
        <span>
          Buy {quickLots} Lot @ {p}
        </span>
        <span>BUY</span>
      </button>
      <button type="button" className="ctx-item" style={{ color: '#f23645', fontWeight: 600 }} onClick={() => onMarketOrder('sell')}>
        <span>
          Sell {quickLots} Lot @ {p}
        </span>
        <span>SELL</span>
      </button>
      <div className="ctx-sep" />
      <button type="button" className="ctx-item" onClick={() => onPlacePosition('longpos')}>
        <span>Place Long Position</span>
        <span className="ctx-key">Alt+Shift+L</span>
      </button>
      <button type="button" className="ctx-item" onClick={() => onPlacePosition('shortpos')}>
        <span>Place Short Position</span>
        <span className="ctx-key">Alt+Shift+S</span>
      </button>
      <button type="button" className="ctx-item" onClick={onOrderTicket}>
        <span>Order Ticket at this price…</span>
      </button>
    </div>
  );
}
