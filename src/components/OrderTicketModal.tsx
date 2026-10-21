'use client';

import React, { useEffect, useState } from 'react';
import { PRECISION_MAP } from '@/config/instruments';
import { InstrumentId, OrderSide, OrderType } from '@/types/trading';

interface OrderTicketModalProps {
  open: boolean;
  instrument: InstrumentId;
  bidText: string;
  askText: string;
  prefill?: {
    side?: OrderSide;
    type?: OrderType;
    price?: string;
    tp?: string;
    sl?: string;
  };
  onClose: () => void;
  onSubmit: (order: {
    side: OrderSide;
    type: OrderType;
    lots: number;
    price: string;
    tp: string;
    sl: string;
  }) => boolean | void;
}

export default function OrderTicketModal({
  open,
  instrument,
  bidText,
  askText,
  prefill,
  onClose,
  onSubmit,
}: OrderTicketModalProps) {
  const [side, setSide] = useState<OrderSide>('buy');
  const [type, setType] = useState<OrderType>('market');
  const [lots, setLots] = useState('1');
  const [price, setPrice] = useState('');
  const [tp, setTp] = useState('');
  const [sl, setSl] = useState('');

  useEffect(() => {
    if (!open) return;
    if (prefill?.side) setSide(prefill.side);
    if (prefill?.type) setType(prefill.type);
    setPrice(prefill?.price || '');
    setTp(prefill?.tp || '');
    setSl(prefill?.sl || '');
  }, [open, prefill]);

  if (!open) return null;

  const meta = PRECISION_MAP[instrument];

  return (
    <div id="order-modal">
      <div className="om-header">
        <span>Order Ticket · {instrument.toUpperCase()}</span>
        <button
          type="button"
          onClick={onClose}
          style={{
            background: 'transparent',
            border: 'none',
            color: 'var(--text-muted)',
            fontSize: 15,
          }}
        >
          ✕
        </button>
      </div>

      <div className="om-sides">
        <button
          type="button"
          className={`om-side-btn sell ${side === 'sell' ? 'active' : ''}`}
          onClick={() => setSide('sell')}
        >
          SELL <div style={{ fontSize: 11, marginTop: 2 }}>{bidText}</div>
        </button>
        <button
          type="button"
          className={`om-side-btn buy ${side === 'buy' ? 'active' : ''}`}
          onClick={() => setSide('buy')}
        >
          BUY <div style={{ fontSize: 11, marginTop: 2 }}>{askText}</div>
        </button>
      </div>

      <div className="om-types">
        {(['market', 'limit', 'stop'] as OrderType[]).map(t => (
          <button
            key={t}
            type="button"
            className={`om-type-btn ${type === t ? 'active' : ''}`}
            onClick={() => {
              setType(t);
              if (t !== 'market' && !price) {
                const ref = side === 'buy' ? askText : bidText;
                if (ref !== '-') setPrice(ref);
              }
            }}
          >
            {t.toUpperCase()}
          </button>
        ))}
      </div>

      <div className="om-row-2">
        <div className="om-field">
          <label>Quantity (Lots)</label>
          <input
            type="number"
            value={lots}
            min="0.01"
            step="0.1"
            onChange={e => setLots(e.target.value)}
          />
        </div>
        <div
          className="om-field"
          style={{
            opacity: type === 'market' ? 0.45 : 1,
            pointerEvents: type === 'market' ? 'none' : 'auto',
          }}
        >
          <label>Entry Price</label>
          <input
            type="number"
            step="any"
            value={price}
            onChange={e => setPrice(e.target.value)}
          />
        </div>
      </div>

      <div className="om-row-2">
        <div className="om-field">
          <label>Take Profit (Price)</label>
          <input
            type="number"
            step="any"
            placeholder="Optional"
            value={tp}
            onChange={e => setTp(e.target.value)}
          />
        </div>
        <div className="om-field">
          <label>Stop Loss (Price)</label>
          <input
            type="number"
            step="any"
            placeholder="Optional"
            value={sl}
            onChange={e => setSl(e.target.value)}
          />
        </div>
      </div>

      <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', textAlign: 'center' }}>
        Contract Value: 1 Lot = {meta?.contractSize || 1} {meta?.unitName || 'units'}
      </div>

      <button
        type="button"
        className={`om-submit ${side}`}
        onClick={() => {
          // Keep the ticket open (with the user's input) when the order is rejected
          const accepted = onSubmit({
            side,
            type,
            lots: Number(lots),
            price,
            tp,
            sl,
          });
          if (accepted !== false) onClose();
        }}
      >
        Place {side.toUpperCase()} {type.toUpperCase()} Order
      </button>
    </div>
  );
}
