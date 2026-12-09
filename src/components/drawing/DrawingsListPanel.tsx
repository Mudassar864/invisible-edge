'use client';

import React, { useMemo, useState } from 'react';
import { DrawingSummary, fmtAgo, fmtDrawingTime } from '@/lib/drawing/summary';
import { TOOL_DEFS } from '@/lib/drawing/tools';
import { PRECISION_MAP } from '@/config/instruments';
import { InstrumentId } from '@/types/trading';

/**
 * Every drawing on every symbol. Clicking one opens its symbol and scrolls the chart to it,
 * loading older history first when the drawing is far in the past.
 */
export default function DrawingsListPanel({
  items,
  currentSymbol,
  ownerName,
  busyId,
  onGo,
  onClose,
}: {
  items: DrawingSummary[];
  currentSymbol: InstrumentId;
  /** Shown in the title when an admin is viewing someone else's chart */
  ownerName?: string;
  busyId: string | null;
  onGo: (item: DrawingSummary) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [symbol, setSymbol] = useState<'all' | InstrumentId>('all');

  const symbols = useMemo(() => Array.from(new Set(items.map(i => i.symbol))).sort(), [items]);
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = items.filter(
      i =>
        (symbol === 'all' || i.symbol === symbol) &&
        (!q || i.label.toLowerCase().includes(q) || i.text.toLowerCase().includes(q) || i.symbol.includes(q))
    );
    const map = new Map<InstrumentId, DrawingSummary[]>();
    for (const i of shown) map.set(i.symbol, [...(map.get(i.symbol) ?? []), i]);
    return [...map.entries()]
      .map(([sym, list]) => [sym, list.sort((a, b) => b.start - a.start)] as const)
      // The symbol on screen first, then alphabetical
      .sort((a, b) => (a[0] === currentSymbol ? -1 : b[0] === currentSymbol ? 1 : a[0].localeCompare(b[0])));
  }, [items, query, symbol, currentSymbol]);

  const total = groups.reduce((n, [, l]) => n + l.length, 0);

  return (
    <aside className="drawings-panel" role="dialog" aria-label="Drawings list">
      <div className="dp-head">
        <strong>{ownerName ? `${ownerName}'s drawings` : 'Drawings'}</strong>
        <span className="dp-count">{items.length}</span>
        <button type="button" className="dp-close" onClick={onClose} aria-label="Close drawings list">
          ✕
        </button>
      </div>
      <div className="dp-filters">
        <input
          type="search"
          placeholder="Search tool or text…"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <select value={symbol} onChange={e => setSymbol(e.target.value as 'all' | InstrumentId)}>
          <option value="all">All symbols</option>
          {symbols.map(s => (
            <option key={s} value={s}>
              {s.toUpperCase()}
            </option>
          ))}
        </select>
      </div>
      <div className="dp-body">
        {items.length === 0 && <p className="dp-empty">No drawings yet.</p>}
        {items.length > 0 && total === 0 && <p className="dp-empty">No drawings match.</p>}
        {groups.map(([sym, list]) => (
          <section key={sym}>
            <h4>
              {sym.toUpperCase()}
              {sym === currentSymbol && <em>on chart</em>}
              <span>{list.length}</span>
            </h4>
            <ul>
              {list.map(item => {
                const def = TOOL_DEFS[item.type];
                const precision = PRECISION_MAP[item.symbol]?.precision ?? 5;
                return (
                  <li key={`${sym}:${item.id}`}>
                    <button
                      type="button"
                      onClick={() => onGo(item)}
                      disabled={busyId != null}
                      title={`Go to this ${item.label.toLowerCase()} on the ${sym.toUpperCase()} chart`}
                    >
                      <span
                        className="dp-icon"
                        style={{ color: item.color ?? undefined }}
                        dangerouslySetInnerHTML={def?.svg ? { __html: def.svg } : undefined}
                      />
                      <span className="dp-main">
                        <span className="dp-label">
                          {item.label}
                          {item.text && <span className="dp-text">“{item.text}”</span>}
                        </span>
                        <span className="dp-meta">
                          {fmtDrawingTime(item.start)} · {fmtAgo(item.start)}
                          {Number.isFinite(item.price) && <> · {item.price.toFixed(precision)}</>}
                        </span>
                      </span>
                      <span className="dp-go">{busyId === item.id ? 'Loading…' : 'Go →'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
