'use client';

import React, { useState } from 'react';
import { PRECISION_MAP } from '@/config/instruments';
import { InstrumentId, PaperAccountState, PaperPosition } from '@/types/trading';

interface PaperTradingDockProps {
  paper: PaperAccountState;
  currentInstrument: InstrumentId;
  currentBid: number | null;
  currentAsk: number | null;
  formatPrice: (val: number | null | undefined, inst?: InstrumentId) => string;
  onOpenNewOrder: () => void;
  onClosePosition: (posId: string) => void;
  onEditPosition: (posId: string) => void;
  onReversePosition: (posId: string) => void;
  onUpdatePositionTpSl: (posId: string, field: 'tp' | 'sl', value: number | null) => void;
  onCancelOrder: (ordId: string) => void;
  onCloseAll: () => void;
  onResetAccount: () => void;
}

export function calcPositionPnl(pos: PaperPosition, markPrice: number): number {
  if (!markPrice) return 0;
  const contractSize = PRECISION_MAP[pos.instrument]?.contractSize || 1;
  const diff = pos.side === 'buy' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
  return diff * pos.lots * contractSize;
}

export function fmtMoney(val: number): string {
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function PaperTradingDock({
  paper,
  currentInstrument,
  currentBid,
  currentAsk,
  formatPrice,
  onOpenNewOrder,
  onClosePosition,
  onEditPosition,
  onReversePosition,
  onUpdatePositionTpSl,
  onCancelOrder,
  onCloseAll,
  onResetAccount,
}: PaperTradingDockProps) {
  const [tab, setTab] = useState<'positions' | 'orders' | 'history'>('positions');
  const [collapsed, setCollapsed] = useState(false);

  const getMark = (pos: PaperPosition) => {
    if (pos.instrument === currentInstrument && currentBid != null && currentAsk != null) {
      return pos.side === 'buy' ? currentBid : currentAsk;
    }
    return pos.lastPrice || pos.entryPrice;
  };

  let openPnl = 0;
  for (const pos of paper.positions) {
    openPnl += calcPositionPnl(pos, getMark(pos));
  }
  const equity = paper.balance + openPnl;

  return (
    <section id="paper-panel" className={collapsed ? 'collapsed' : ''}>
      <div className="paper-header">
        <div
          className="paper-brand"
          onClick={() => setCollapsed(c => !c)}
          title="Click to collapse/expand Paper Trading panel"
        >
          <span>📈 Paper Trading</span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{collapsed ? '▲' : '▼'}</span>
        </div>

        <div className="paper-tabs">
          <button
            type="button"
            className={`paper-tab ${tab === 'positions' ? 'active' : ''}`}
            onClick={() => setTab('positions')}
          >
            Positions (<span>{paper.positions.length}</span>)
          </button>
          <button
            type="button"
            className={`paper-tab ${tab === 'orders' ? 'active' : ''}`}
            onClick={() => setTab('orders')}
          >
            Working Orders (<span>{paper.orders.length}</span>)
          </button>
          <button
            type="button"
            className={`paper-tab ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            Account History (<span>{paper.history.length}</span>)
          </button>
        </div>

        <div className="paper-metrics">
          <div
            className="metric-item"
            onClick={onResetAccount}
            style={{ cursor: 'pointer' }}
            title="Click to change or reset Paper Trading balance"
          >
            <span>Balance:</span>
            <strong style={{ borderBottom: '1px dashed #434651' }}>
              $
              {paper.balance.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{' '}
              ✎
            </strong>
          </div>
          <div className="metric-item">
            <span>Equity:</span>
            <strong>
              $
              {equity.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </strong>
          </div>
          <div className="metric-item">
            <span>Open P&amp;L:</span>
            <strong
              style={{
                color: openPnl > 0 ? '#089981' : openPnl < 0 ? '#f23645' : '#d1d4dc',
              }}
            >
              {fmtMoney(openPnl)}
            </strong>
          </div>
          <div className="metric-item">
            <span>Realized:</span>
            <strong
              style={{
                color:
                  paper.realizedPnl > 0
                    ? '#089981'
                    : paper.realizedPnl < 0
                    ? '#f23645'
                    : '#d1d4dc',
              }}
            >
              {fmtMoney(paper.realizedPnl)}
            </strong>
          </div>
          <button
            type="button"
            onClick={onOpenNewOrder}
            style={{
              padding: '3px 8px',
              fontSize: '11.5px',
              background: 'var(--accent)',
              borderColor: 'var(--accent)',
              color: '#fff',
            }}
          >
            + New Order
          </button>
          <button
            type="button"
            onClick={onCloseAll}
            style={{ padding: '3px 8px', fontSize: '11.5px' }}
          >
            Close All
          </button>
          <button
            type="button"
            onClick={onResetAccount}
            style={{ padding: '3px 8px', fontSize: '11.5px', color: 'var(--text-muted)' }}
            title="Set or Reset Paper Trading Balance & History"
          >
            Set Balance / Reset
          </button>
        </div>
      </div>

      <div id="paper-body">
        {tab === 'positions' &&
          (paper.positions.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
              No open positions. Click <strong>Buy Mkt</strong> / <strong>Sell Mkt</strong> on the
              chart or open the Order Ticket to trade!
            </div>
          ) : (
            <table className="paper-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Lots</th>
                  <th>Entry Price</th>
                  <th>Current</th>
                  <th>Take Profit</th>
                  <th>Stop Loss</th>
                  <th>Unrealized P&amp;L</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paper.positions.map(pos => {
                  const mark = getMark(pos);
                  const pnl = calcPositionPnl(pos, mark);
                  return (
                    <tr key={pos.id}>
                      <td>
                        <strong>{pos.instrument.toUpperCase()}</strong>
                      </td>
                      <td>
                        <span className={`badge-side ${pos.side}`}>{pos.side.toUpperCase()}</span>
                      </td>
                      <td>{pos.lots}</td>
                      <td>{formatPrice(pos.entryPrice, pos.instrument)}</td>
                      <td>{formatPrice(mark, pos.instrument)}</td>
                      <td>
                        <input
                          className="inline-price-input"
                          type="number"
                          step="any"
                          placeholder="None"
                          defaultValue={pos.tp ?? ''}
                          key={`tp-${pos.id}-${pos.tp}`}
                          onBlur={e => {
                            const v = Number(e.target.value);
                            onUpdatePositionTpSl(
                              pos.id,
                              'tp',
                              Number.isFinite(v) && v > 0 ? v : null
                            );
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          }}
                        />
                      </td>
                      <td>
                        <input
                          className="inline-price-input"
                          type="number"
                          step="any"
                          placeholder="None"
                          defaultValue={pos.sl ?? ''}
                          key={`sl-${pos.id}-${pos.sl}`}
                          onBlur={e => {
                            const v = Number(e.target.value);
                            onUpdatePositionTpSl(
                              pos.id,
                              'sl',
                              Number.isFinite(v) && v > 0 ? v : null
                            );
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          }}
                        />
                      </td>
                      <td className={pnl >= 0 ? 'up' : 'down'}>
                        <strong>{fmtMoney(pnl)}</strong>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => onEditPosition(pos.id)}
                          style={{ padding: '2px 6px', fontSize: 11, marginRight: 4 }}
                          title="Edit TP / SL or close part of the position"
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          onClick={() => onReversePosition(pos.id)}
                          style={{ padding: '2px 6px', fontSize: 11, marginRight: 4 }}
                          title="Reverse Position"
                        >
                          ⇄
                        </button>
                        <button
                          type="button"
                          onClick={() => onClosePosition(pos.id)}
                          style={{ padding: '2px 7px', fontSize: 11, color: '#ff6b78' }}
                          title="Close Position"
                        >
                          ✕ Close
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}

        {tab === 'orders' &&
          (paper.orders.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
              No working Limit or Stop orders.
            </div>
          ) : (
            <table className="paper-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Type</th>
                  <th>Side</th>
                  <th>Lots</th>
                  <th>Order Price</th>
                  <th>TP</th>
                  <th>SL</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {paper.orders.map(ord => (
                  <tr key={ord.id}>
                    <td>
                      <strong>{ord.instrument.toUpperCase()}</strong>
                    </td>
                    <td style={{ textTransform: 'uppercase' }}>{ord.type}</td>
                    <td>
                      <span className={`badge-side ${ord.side}`}>{ord.side.toUpperCase()}</span>
                    </td>
                    <td>{ord.lots}</td>
                    <td>{formatPrice(ord.price, ord.instrument)}</td>
                    <td>{ord.tp ? formatPrice(ord.tp, ord.instrument) : '-'}</td>
                    <td>{ord.sl ? formatPrice(ord.sl, ord.instrument) : '-'}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => onCancelOrder(ord.id)}
                        style={{ padding: '2px 7px', fontSize: 11, color: '#ff6b78' }}
                      >
                        ✕ Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}

        {tab === 'history' &&
          (paper.history.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
              No closed trades yet.
            </div>
          ) : (
            <table className="paper-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th>Lots</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Reason</th>
                  <th>Realized P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {paper.history.map((h, idx) => (
                  <tr key={`${h.id}-${idx}`}>
                    <td style={{ color: 'var(--text-muted)' }}>{h.closedAt}</td>
                    <td>
                      <strong>{h.instrument.toUpperCase()}</strong>
                    </td>
                    <td>
                      <span className={`badge-side ${h.side}`}>{h.side.toUpperCase()}</span>
                    </td>
                    <td>{h.lots}</td>
                    <td>{formatPrice(h.entryPrice, h.instrument)}</td>
                    <td>{formatPrice(h.exitPrice, h.instrument)}</td>
                    <td>{h.reason}</td>
                    <td className={h.pnl >= 0 ? 'up' : 'down'}>
                      <strong>{fmtMoney(h.pnl)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
      </div>
    </section>
  );
}
