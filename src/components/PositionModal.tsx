'use client';

import React, { useEffect, useState } from 'react';
import { PRECISION_MAP } from '@/config/instruments';
import { InstrumentId, PaperPosition } from '@/types/trading';
import { calcPositionPnl, fmtMoney } from './PaperTradingDock';

interface PositionModalProps {
  open: boolean;
  position: PaperPosition | null;
  currentPrice: number;
  formatPrice: (val: number | null | undefined, inst?: InstrumentId) => string;
  initialTab?: 'tpsl' | 'partial';
  onClose: () => void;
  /** Returns false when the levels were rejected, so the panel stays open with the input */
  onUpdateTpSl: (posId: string, tp: number | null, sl: number | null) => boolean | void;
  onClosePosition: (posId: string, reason?: string, lotsToClose?: number) => void;
}

const lotsText = (n: number) => `${n} lot${n === 1 ? '' : 's'}`;

export default function PositionModal({
  open,
  position,
  currentPrice,
  formatPrice,
  initialTab = 'tpsl',
  onClose,
  onUpdateTpSl,
  onClosePosition,
}: PositionModalProps) {
  const [activeTab, setActiveTab] = useState<'tpsl' | 'partial'>('tpsl');
  const [tpEnabled, setTpEnabled] = useState(false);
  const [tpPrice, setTpPrice] = useState<string>('');
  const [slEnabled, setSlEnabled] = useState(false);
  const [slPrice, setSlPrice] = useState<string>('');
  const [lotsToClose, setLotsToClose] = useState<string>('0.5');

  useEffect(() => {
    if (!open || !position) return;
    setActiveTab(initialTab);
    setTpEnabled(position.tp != null && position.tp > 0);
    setTpPrice(position.tp != null ? String(position.tp) : '');
    setSlEnabled(position.sl != null && position.sl > 0);
    setSlPrice(position.sl != null ? String(position.sl) : '');

    // Default partial close to 50% of open lots
    const half = Math.max(0.01, Number((position.lots * 0.5).toFixed(2)));
    setLotsToClose(String(half));
    // Only reset the form when a different position is opened — the position object
    // is replaced on every live tick and must not wipe what the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, position?.id, initialTab]);

  if (!open || !position) return null;

  const inst = position.instrument;
  const meta = PRECISION_MAP[inst];
  const p = meta?.precision ?? 5;
  const minMove = meta?.minMove || 0.0001;
  // One pip (FX/gold) or point (indices/crypto) in price terms
  const pip = meta?.pipSize || minMove * 10;
  const pipLabel = meta?.pipLabel || 'pips';
  const isBuy = position.side === 'buy';

  const mark = currentPrice || position.lastPrice || position.entryPrice;
  const openPnl = calcPositionPnl(position, mark);

  // Quick pip offsets
  const applyPipOffset = (type: 'tp' | 'sl', pips: number) => {
    const pipDist = pips * pip;
    if (type === 'tp') {
      const target = isBuy ? position.entryPrice + pipDist : position.entryPrice - pipDist;
      setTpEnabled(true);
      setTpPrice(target.toFixed(p));
    } else {
      const target = isBuy ? position.entryPrice - pipDist : position.entryPrice + pipDist;
      setSlEnabled(true);
      setSlPrice(target.toFixed(p));
    }
  };

  // Calculations for TP preview
  const numTp = Number(tpPrice);
  const validTp = tpEnabled && Number.isFinite(numTp) && numTp > 0;
  let tpPnl = 0;
  let tpPips = 0;
  if (validTp) {
    tpPnl = calcPositionPnl({ ...position, lots: position.lots }, numTp);
    const diff = Math.abs(numTp - position.entryPrice);
    tpPips = Number((diff / pip).toFixed(1));
  }

  // Calculations for SL preview
  const numSl = Number(slPrice);
  const validSl = slEnabled && Number.isFinite(numSl) && numSl > 0;
  let slPnl = 0;
  let slPips = 0;
  if (validSl) {
    slPnl = calcPositionPnl({ ...position, lots: position.lots }, numSl);
    const diff = Math.abs(numSl - position.entryPrice);
    slPips = Number((diff / pip).toFixed(1));
  }

  // Calculations for partial close
  const numCloseLots = Math.max(0.01, Math.min(position.lots, Number(lotsToClose) || 0.01));
  const partialPnl = calcPositionPnl({ ...position, lots: numCloseLots }, mark);
  const isFullClose = numCloseLots >= position.lots;

  const handleSaveTpSl = (e: React.FormEvent) => {
    e.preventDefault();
    const finalTp = validTp ? Number(Number(tpPrice).toFixed(p)) : null;
    const finalSl = validSl ? Number(Number(slPrice).toFixed(p)) : null;
    if (onUpdateTpSl(position.id, finalTp, finalSl) !== false) onClose();
  };

  const handleExecuteClose = () => {
    onClosePosition(
      position.id,
      isFullClose ? 'Manual Close' : `Partial Close (${lotsText(numCloseLots)})`,
      numCloseLots
    );
    onClose();
  };

  return (
    <div className="position-modal-backdrop" onClick={onClose}>
      <div className="position-modal-card" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="pos-modal-header">
          <div className="pos-modal-title">
            <span className={`badge-side ${position.side}`}>{position.side.toUpperCase()}</span>
            <span>{inst.toUpperCase()}</span>
            <span style={{ color: 'var(--text-muted)', fontSize: 13, fontWeight: 500 }}>
              · {lotsText(position.lots)} @ {formatPrice(position.entryPrice, inst)}
            </span>
          </div>
          <button type="button" className="pos-modal-close" onClick={onClose} title="Close">
            ✕
          </button>
        </div>

        {/* Live P&L Summary Strip */}
        <div className="pos-modal-strip">
          <div className="pos-strip-col">
            <span className="strip-lbl">Current Price</span>
            <span className="strip-val">{formatPrice(mark, inst)}</span>
          </div>
          <div className="pos-strip-col">
            <span className="strip-lbl">Unrealized P&amp;L</span>
            <span className={`strip-val ${openPnl >= 0 ? 'up' : 'down'}`}>
              {fmtMoney(openPnl)}
            </span>
          </div>
        </div>

        {/* Navigation Tabs: TP & SL vs Partial Close */}
        <div className="pos-modal-tabs">
          <button
            type="button"
            className={`pos-tab ${activeTab === 'tpsl' ? 'active' : ''}`}
            onClick={() => setActiveTab('tpsl')}
          >
            Take Profit &amp; Stop Loss
          </button>
          <button
            type="button"
            className={`pos-tab ${activeTab === 'partial' ? 'active' : ''}`}
            onClick={() => setActiveTab('partial')}
          >
            Partial Close
          </button>
        </div>

        {/* TAB 1: Take Profit & Stop Loss */}
        {activeTab === 'tpsl' && (
          <form onSubmit={handleSaveTpSl} className="pos-modal-form">
            {/* Take Profit Section */}
            <div className="pos-field-box">
              <div className="pos-field-header">
                <label className="pos-checkbox-label">
                  <input
                    type="checkbox"
                    checked={tpEnabled}
                    onChange={e => {
                      setTpEnabled(e.target.checked);
                      if (e.target.checked && !tpPrice) {
                        applyPipOffset('tp', 25);
                      }
                    }}
                  />
                  <strong style={{ color: '#089981' }}>Take Profit (TP)</strong>
                </label>
                {tpEnabled && (
                  <button
                    type="button"
                    className="pos-clear-btn"
                    onClick={() => {
                      setTpEnabled(false);
                      setTpPrice('');
                    }}
                  >
                    Clear TP
                  </button>
                )}
              </div>

              {tpEnabled && (
                <>
                  <div className="pos-input-row">
                    <input
                      type="number"
                      step="any"
                      className="pos-price-input"
                      placeholder={`Target Price (e.g. ${formatPrice(
                        isBuy ? position.entryPrice + minMove * 50 : position.entryPrice - minMove * 50,
                        inst
                      )})`}
                      value={tpPrice}
                      onChange={e => setTpPrice(e.target.value)}
                      required
                    />
                  </div>

                  {/* Pip Presets */}
                  <div className="pos-presets-row">
                    <span className="preset-lbl">Quick Presets:</span>
                    {[15, 30, 50, 100].map(pips => (
                      <button
                        key={pips}
                        type="button"
                        className="pos-preset-btn"
                        onClick={() => applyPipOffset('tp', pips)}
                      >
                        +{pips} {pipLabel}
                      </button>
                    ))}
                  </div>

                  {validTp && (
                    <div className="pos-calc-card tp">
                      <span>Est. Profit:</span>
                      <strong>
                        +{tpPips} {pipLabel} · {fmtMoney(tpPnl)}
                      </strong>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Stop Loss Section */}
            <div className="pos-field-box">
              <div className="pos-field-header">
                <label className="pos-checkbox-label">
                  <input
                    type="checkbox"
                    checked={slEnabled}
                    onChange={e => {
                      setSlEnabled(e.target.checked);
                      if (e.target.checked && !slPrice) {
                        applyPipOffset('sl', 20);
                      }
                    }}
                  />
                  <strong style={{ color: '#f23645' }}>Stop Loss (SL)</strong>
                </label>
                {slEnabled && (
                  <button
                    type="button"
                    className="pos-clear-btn"
                    onClick={() => {
                      setSlEnabled(false);
                      setSlPrice('');
                    }}
                  >
                    Clear SL
                  </button>
                )}
              </div>

              {slEnabled && (
                <>
                  <div className="pos-input-row">
                    <input
                      type="number"
                      step="any"
                      className="pos-price-input"
                      placeholder={`Stop Price (e.g. ${formatPrice(
                        isBuy ? position.entryPrice - minMove * 40 : position.entryPrice + minMove * 40,
                        inst
                      )})`}
                      value={slPrice}
                      onChange={e => setSlPrice(e.target.value)}
                      required
                    />
                  </div>

                  {/* Pip Presets */}
                  <div className="pos-presets-row">
                    <span className="preset-lbl">Quick Presets:</span>
                    {[10, 20, 40, 80].map(pips => (
                      <button
                        key={pips}
                        type="button"
                        className="pos-preset-btn"
                        onClick={() => applyPipOffset('sl', pips)}
                      >
                        -{pips} {pipLabel}
                      </button>
                    ))}
                  </div>

                  {validSl && (
                    <div className="pos-calc-card sl">
                      <span>Est. Risk:</span>
                      <strong>
                        -{slPips} {pipLabel} · {fmtMoney(slPnl)}
                      </strong>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Action Buttons */}
            <div className="pos-modal-actions">
              <button type="button" className="pos-btn-cancel" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="pos-btn-apply">
                Save Take Profit &amp; Stop Loss
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: Partial Close Position */}
        {activeTab === 'partial' && (
          <div className="pos-modal-form">
            <div className="pos-field-box">
              <div className="pos-partial-desc">
                Select or enter the exact amount of lots you want to close. The closed portion will
                be realized into your account balance, and the remaining lots will stay open.
              </div>

              <div className="pos-lots-header">
                <span>Lots to Close:</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  Max: <strong>{lotsText(position.lots)}</strong>
                </span>
              </div>

              <div className="pos-input-row">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={position.lots}
                  className="pos-price-input"
                  value={lotsToClose}
                  onChange={e => setLotsToClose(e.target.value)}
                />
              </div>

              {/* Percentage Buttons */}
              <div className="pos-pct-grid">
                {[
                  { lbl: '25%', ratio: 0.25 },
                  { lbl: '50%', ratio: 0.5 },
                  { lbl: '75%', ratio: 0.75 },
                  { lbl: '100% (All)', ratio: 1.0 },
                ].map(item => (
                  <button
                    key={item.lbl}
                    type="button"
                    className="pos-pct-btn"
                    onClick={() => {
                      const val = Number((position.lots * item.ratio).toFixed(2));
                      setLotsToClose(String(Math.max(0.01, val)));
                    }}
                  >
                    {item.lbl}
                  </button>
                ))}
              </div>

              {/* Impact Card */}
              <div className="pos-impact-card">
                <div className="impact-row">
                  <span>Portion to Close:</span>
                  <strong>
                    {lotsText(numCloseLots)} ({((numCloseLots / position.lots) * 100).toFixed(0)}%)
                  </strong>
                </div>
                <div className="impact-row">
                  <span>Remaining Open:</span>
                  <strong>{lotsText(Number((position.lots - numCloseLots).toFixed(2)))}</strong>
                </div>
                <div className="impact-row">
                  <span>Realized P&amp;L Now:</span>
                  <strong className={partialPnl >= 0 ? 'up' : 'down'}>
                    {fmtMoney(partialPnl)}
                  </strong>
                </div>
              </div>
            </div>

            {/* Close Execution Button */}
            <div className="pos-modal-actions">
              <button type="button" className="pos-btn-cancel" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className={`pos-btn-close-exec ${isFullClose ? 'full' : 'part'}`}
                onClick={handleExecuteClose}
              >
                {isFullClose
                  ? `Close Entire Position (${lotsText(position.lots)})`
                  : `Close Part: ${lotsText(numCloseLots)} (${fmtMoney(partialPnl)})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
