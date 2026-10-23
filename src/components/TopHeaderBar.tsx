'use client';

import React from 'react';
import { INSTRUMENT_LIST, TIMEFRAME_BUTTONS } from '@/config/instruments';
import { InstrumentId, TimeframeId } from '@/types/trading';

interface TopHeaderBarProps {
  instrument: InstrumentId;
  timeframe: TimeframeId;
  volumeRemoved: boolean;
  replayActive: boolean;
  liveOnline: boolean;
  bidText: string;
  askText: string;
  spreadText: string;
  timeText: string;
  bidFlashClass: string;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  onSelectInstrument: (inst: InstrumentId) => void;
  onSelectTimeframe: (tf: TimeframeId) => void;
  onToggleVolumeIndicator: () => void;
  onToggleReplay: () => void;
  onOpenOrderTicket: () => void;
  onUndo: () => void;
  onFit: () => void;
  onLatest: () => void;
}

export default function TopHeaderBar({
  instrument,
  timeframe,
  volumeRemoved,
  replayActive,
  liveOnline,
  bidText,
  askText,
  spreadText,
  timeText,
  bidFlashClass,
  theme = 'dark',
  onToggleTheme,
  onSelectInstrument,
  onSelectTimeframe,
  onToggleVolumeIndicator,
  onToggleReplay,
  onOpenOrderTicket,
  onUndo,
  onFit,
  onLatest,
}: TopHeaderBarProps) {
  return (
    <header className="top-bar">
      <a
        className="brand"
        href="https://www.invisibleskillz.com/"
        target="_blank"
        rel="noopener noreferrer"
        title="Invisible Edge by Invisible Skills — Forex Trading Academy"
      >
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 17l6-6 4 4 8-8" />
            <path d="M15 7h6v6" />
          </svg>
        </span>
        <span className="brand-name">Invisible Edge</span>
      </a>

      <div className="group group-symbol">
        <select
          value={instrument}
          onChange={e => onSelectInstrument(e.target.value as InstrumentId)}
          title="Select Instrument"
          className="instrument-select"
        >
          {INSTRUMENT_LIST.map(item => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      <div className="group group-timeframes">
        {/* Compact dropdown shown instead of the button row on phones */}
        <select
          className="tf-select"
          value={timeframe}
          onChange={e => onSelectTimeframe(e.target.value as TimeframeId)}
          title="Select Timeframe"
          aria-label="Timeframe"
        >
          {TIMEFRAME_BUTTONS.map(tf => (
            <option key={tf.id} value={tf.id}>
              {tf.label}
            </option>
          ))}
        </select>
        {TIMEFRAME_BUTTONS.map(tf => (
          <button
            key={tf.id}
            type="button"
            className={`tf-btn ${timeframe === tf.id ? 'active' : ''}`}
            onClick={() => onSelectTimeframe(tf.id)}
          >
            {tf.label}
          </button>
        ))}
      </div>

      <div className="group group-actions">
        <button
          type="button"
          className={`hdr-btn ${!volumeRemoved ? 'active' : ''}`}
          onClick={onToggleVolumeIndicator}
          title="Add or Remove Volume Indicator"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M4 19V9M10 19V5M16 19v-7M22 19v-4" />
          </svg>
          <span className="btn-text">Vol</span>
        </button>

        <button
          type="button"
          className={`hdr-btn ${replayActive ? 'active' : ''}`}
          onClick={onToggleReplay}
          title="Bar Replay"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M9 7v10l8-5z" />
            <path d="M4 12a8 8 0 1 0 2.3-5.6" />
            <path d="M4 4v4h4" />
          </svg>
          <span className="btn-text">Replay</span>
        </button>

        <button
          type="button"
          className="hdr-btn"
          onClick={onOpenOrderTicket}
          title="Open Paper Trading Order Ticket"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M12 3v18M5 8h14M5 16h14" />
          </svg>
          <span className="btn-text">Order Ticket</span>
        </button>
      </div>

      <div className="group group-view">
        <button type="button" className="hdr-btn" onClick={onUndo} title="Undo Drawing (Ctrl+Z)">
          ↶
        </button>
        <button type="button" onClick={onFit} title="Fit loaded bars" className="btn-fit">
          Fit
        </button>
        <button type="button" onClick={onLatest} title="Jump to the latest bar" className="btn-latest">
          Latest
        </button>
        <button
          type="button"
          className="hdr-btn theme-toggle-btn"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
          aria-label="Toggle theme"
        >
          {theme === 'dark' ? (
            <>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ width: 15, height: 15 }}>
                <circle cx="12" cy="12" r="5" />
                <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
              </svg>
              <span className="btn-text">Light</span>
            </>
          ) : (
            <>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ width: 15, height: 15 }}>
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
              <span className="btn-text">Dark</span>
            </>
          )}
        </button>
      </div>

      <div className="live-ticker">
        <span className={`live-badge ${liveOnline ? '' : 'offline'}`}>
          <span className="pulse-dot" />
          <span>{liveOnline ? 'LIVE' : 'OFFLINE'}</span>
        </span>
        <span className="ticker-bid">
          Bid: <strong className={bidFlashClass}>{bidText}</strong>
        </span>
        <span className="ticker-ask">
          Ask: <strong>{askText}</strong>
        </span>
        <span className="ticker-sprd" style={{ color: 'var(--text-muted)' }}>
          Sprd: <span>{spreadText}</span>
        </span>
        <span className="ticker-time" style={{ color: 'var(--text-muted)', fontSize: 11 }}>{timeText}</span>
      </div>
    </header>
  );
}
