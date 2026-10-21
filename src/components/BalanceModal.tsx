'use client';

import React, { useEffect, useState } from 'react';

interface BalanceModalProps {
  open: boolean;
  isFirstTime: boolean;
  currentBalance: number;
  onConfirm: (amount: number) => void;
  onClose?: () => void;
}

const PRESETS = [500, 1000, 5000, 10000, 25000, 50000, 100000, 250000];

export default function BalanceModal({
  open,
  isFirstTime,
  currentBalance,
  onConfirm,
  onClose,
}: BalanceModalProps) {
  const [amount, setAmount] = useState<string>(String(currentBalance || 10000));

  useEffect(() => {
    if (open) {
      setAmount(String(currentBalance || 10000));
    }
  }, [open, currentBalance]);

  if (!open) return null;

  const numAmount = Number(amount);
  const valid = Number.isFinite(numAmount) && numAmount >= 10 && numAmount <= 100000000;

  return (
    <div
      className="modal-backdrop"
      onPointerDown={e => e.stopPropagation()}
      onClick={e => {
        e.stopPropagation();
        if (!isFirstTime && onClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="balance-modal" onClick={e => e.stopPropagation()}>
        <div className="bm-header">
          <div>
            <div className="bm-badge">PAPER TRADING ACCOUNT</div>
            <h3>
              {isFirstTime
                ? 'Choose Your Starting Balance'
                : 'Reset / Set Paper Trading Balance'}
            </h3>
          </div>
          {!isFirstTime && onClose && (
            <button
              type="button"
              onClick={onClose}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#9ba0ab',
                fontSize: 16,
                padding: '2px 6px',
              }}
            >
              ✕
            </button>
          )}
        </div>

        <p className="bm-desc">
          Select a preset virtual account size or enter any custom USD balance to practice real-time
          and historical replay trading.
        </p>

        <div className="bm-presets">
          {PRESETS.map(preset => {
            const active = Number(amount) === preset;
            return (
              <button
                key={preset}
                type="button"
                className={`bm-preset-btn ${active ? 'active' : ''}`}
                onClick={() => setAmount(String(preset))}
              >
                ${preset.toLocaleString('en-US')}
              </button>
            );
          })}
        </div>

        <div className="bm-custom-field">
          <label>Custom Starting Balance (USD)</label>
          <div className="bm-input-wrap">
            <span className="bm-currency">$</span>
            <input
              type="number"
              min="10"
              max="100000000"
              step="100"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && valid) {
                  onConfirm(Number(numAmount.toFixed(2)));
                }
              }}
              placeholder="Enter custom balance..."
              autoFocus
            />
          </div>
        </div>

        <button
          type="button"
          className="bm-submit-btn"
          disabled={!valid}
          onClick={() => {
            if (!valid) return;
            onConfirm(Number(numAmount.toFixed(2)));
          }}
        >
          {isFirstTime
            ? `Start Trading with $${valid ? numAmount.toLocaleString('en-US') : '0'}`
            : `Set Balance to $${valid ? numAmount.toLocaleString('en-US') : '0'}`}
        </button>
      </div>
    </div>
  );
}
