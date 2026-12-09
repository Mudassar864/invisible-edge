'use client';

import React, { useMemo, useState } from 'react';
import AppShell from '../auth/AppShell';
import { SessionUser, initials } from '../UserMenu';
import { fmtMoney } from '../PaperTradingDock';
import { fmtDate, postJson } from '../auth/ui';
import TempPasswordDialog from './TempPasswordDialog';
import { PRECISION_MAP } from '@/config/instruments';
import { InstrumentId, PaperOrder, PaperPosition } from '@/types/trading';
import { JournalTrade, fmtDuration, journalStats, journalToCsv } from '@/lib/tradeJournal';
import { DrawingSummary, fmtAgo, fmtDrawingTime } from '@/lib/drawing/summary';

interface DetailUser extends SessionUser {
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
}

interface PaperSummary {
  balance: number;
  initialBalance: number | null;
  realizedPnl: number;
  accountId: string | null;
  positions: PaperPosition[];
  orders: PaperOrder[];
}

const px = (v: number | null | undefined, inst: InstrumentId) =>
  v == null ? '—' : Number(v).toFixed(PRECISION_MAP[inst]?.precision ?? 5);
const money = (v: number) =>
  `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function AdminUserDetail({
  me,
  user,
  trades,
  drawings,
  paper,
}: {
  me: SessionUser;
  user: DetailUser;
  trades: JournalTrade[];
  /** Every drawing the user has, newest first */
  drawings: DrawingSummary[];
  paper: PaperSummary | null;
}) {
  const isMe = user.id === me.id;
  const chartHref = (sym?: string) =>
    `/admin/users/${user.id}/chart${sym ? `?symbol=${encodeURIComponent(sym)}` : ''}`;
  const [drawSymbol, setDrawSymbol] = useState<'all' | InstrumentId>('all');
  const drawingSymbols = useMemo(() => {
    const m = new Map<InstrumentId, number>();
    for (const d of drawings) m.set(d.symbol, (m.get(d.symbol) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [drawings]);
  const shownDrawings = drawings.filter(d => drawSymbol === 'all' || d.symbol === drawSymbol);
  const drawingHref = (d: DrawingSummary) =>
    `/admin/users/${user.id}/chart?symbol=${d.symbol}&t=${d.start}&end=${d.end}&d=${encodeURIComponent(d.id)}`;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tempPw, setTempPw] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [symbol, setSymbol] = useState<'all' | InstrumentId>('all');
  const [mode, setMode] = useState<'all' | 'live' | 'replay'>('all');
  const [result, setResult] = useState<'all' | 'win' | 'loss'>('all');

  const symbols = useMemo(() => Array.from(new Set(trades.map(t => t.instrument))).sort(), [trades]);
  const shown = useMemo(
    () =>
      trades.filter(
        t =>
          (symbol === 'all' || t.instrument === symbol) &&
          (mode === 'all' || t.mode === mode) &&
          (result === 'all' || (result === 'win' ? t.pnl > 0 : t.pnl < 0))
      ),
    [trades, symbol, mode, result]
  );
  const stats = useMemo(() => journalStats(shown), [shown]);
  const bySymbol = useMemo(() => {
    const m = new Map<string, { count: number; net: number; wins: number }>();
    for (const t of trades) {
      const e = m.get(t.instrument) ?? { count: 0, net: 0, wins: 0 };
      e.count++;
      e.net += t.pnl;
      if (t.pnl > 0) e.wins++;
      m.set(t.instrument, e);
    }
    return [...m.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [trades]);

  const act = async (key: string, fn: () => Promise<unknown>, okText: string, reload = true) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      if (reload) {
        window.location.reload();
        return;
      }
      setMsg({ ok: true, text: okText });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(null);
  };

  const base = `/api/admin/users/${user.id}`;

  const exportCsv = () => {
    const blob = new Blob([journalToCsv(shown)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${user.email.replace(/[^a-z0-9]+/gi, '-')}-trades.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AppShell user={me} active="admin" wide>
      <a href="/admin" className="back-link">← All users</a>

      <div className="page-head between">
        <div className="page-head">
          <div className="avatar-lg">{initials(user.name)}</div>
          <div>
            <h1>
              {user.name} {isMe && <em className="you">you</em>}
            </h1>
            <p className="muted">
              {user.email}
              <span className={`role-chip ${user.role}`}>{user.role === 'admin' ? 'Admin' : 'User'}</span>
              <span className={`status-dot ${user.disabled ? 'off' : 'on'}`}>{user.disabled ? 'Disabled' : 'Active'}</span>
              {user.mustChangePassword && <span className="role-chip warn">Temporary password</span>}
            </p>
            <p className="muted small">
              Joined {fmtDate(user.createdAt, false)} · Last sign-in {fmtDate(user.lastLoginAt)} · Last active{' '}
              {fmtDate(user.lastSeenAt)}
            </p>
          </div>
        </div>
        <a className="btn-primary" href={chartHref()}>
          View chart &amp; drawings
        </a>
      </div>

      {msg && <div className={msg.ok ? 'notice ok' : 'notice error'}>{msg.text}</div>}

      <div className="panel actions-panel">
        <h2>Manage account</h2>
        <div className="btn-row wrap">
          <button
            type="button"
            className="btn-secondary"
            disabled={!!busy}
            onClick={() =>
              act('role', () => postJson(base, 'PATCH', { role: user.role === 'admin' ? 'user' : 'admin' }), '')
            }
          >
            {user.role === 'admin' ? 'Remove admin role' : 'Make admin'}
          </button>
          {!isMe && (
            <button
              type="button"
              className="btn-secondary"
              disabled={!!busy}
              onClick={() => act('status', () => postJson(base, 'PATCH', { disabled: !user.disabled }), '')}
            >
              {user.disabled ? 'Enable account' : 'Disable account'}
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            disabled={!!busy}
            onClick={async () => {
              if (!window.confirm(`Reset ${user.email}'s password? They will be signed out everywhere.`)) return;
              setBusy('reset');
              try {
                const res = await postJson<{ password: string }>(`${base}/reset-password`, 'POST');
                setTempPw(res.password);
              } catch (err) {
                setMsg({ ok: false, text: (err as Error).message });
              }
              setBusy(null);
            }}
          >
            Reset password
          </button>
          {!isMe && (
            <button
              type="button"
              className="btn-secondary"
              disabled={!!busy}
              onClick={() =>
                act('sessions', () => postJson(`${base}/sessions`, 'DELETE'), 'Signed out on all devices.', false)
              }
            >
              Sign out all devices
            </button>
          )}
          {!isMe && (
            <button type="button" className="btn-danger" disabled={!!busy} onClick={() => setConfirmDelete(true)}>
              Delete user
            </button>
          )}
        </div>
      </div>

      <h2 className="section-title">
        Drawings <span className="muted small">({drawings.length})</span>
      </h2>
      {drawings.length ? (
        <>
          <div className="symbol-chips">
            {drawingSymbols.map(([sym, n]) => (
              <button
                type="button"
                key={sym}
                className={`symbol-chip ${drawSymbol === sym ? 'active' : ''}`}
                onClick={() => setDrawSymbol(drawSymbol === sym ? 'all' : sym)}
              >
                <strong>{sym.toUpperCase()}</strong>
                <span>
                  {n} drawing{n === 1 ? '' : 's'}
                </span>
              </button>
            ))}
          </div>
          <div className="table-wrap drawings-table">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Drawn at</th>
                  <th>Symbol</th>
                  <th>Tool</th>
                  <th>Text</th>
                  <th className="num">Price</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shownDrawings.map(d => (
                  <tr
                    key={`${d.symbol}:${d.id}`}
                    className="clickable"
                    title="Go to this drawing on the chart"
                    onClick={() => (window.location.href = drawingHref(d))}
                  >
                    <td data-label="Drawn at">
                      {fmtDrawingTime(d.start)} <small className="muted">· {fmtAgo(d.start)}</small>
                    </td>
                    <td data-label="Symbol"><strong>{d.symbol.toUpperCase()}</strong></td>
                    <td data-label="Tool">
                      <span className="tool-dot" style={{ background: d.color ?? 'var(--text-muted)' }} />
                      {d.label}
                    </td>
                    <td data-label="Text" className="muted">{d.text || '—'}</td>
                    <td data-label="Price" className="num">{px(d.price, d.symbol)}</td>
                    <td className="cell-go">
                      <a href={drawingHref(d)} onClick={e => e.stopPropagation()}>Go to drawing →</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="muted">No drawings saved yet.</p>
      )}

      <h2 className="section-title">Paper account</h2>
      {paper ? (
        <>
          <div className="stat-row">
            <div className="stat-tile"><span>Balance</span><strong>{money(paper.balance)}</strong></div>
            <div className="stat-tile">
              <span>Starting balance</span>
              <strong>{paper.initialBalance != null ? money(paper.initialBalance) : '—'}</strong>
            </div>
            <div className="stat-tile">
              <span>Realized (this account)</span>
              <strong className={paper.realizedPnl > 0 ? 'up' : paper.realizedPnl < 0 ? 'down' : ''}>
                {fmtMoney(paper.realizedPnl)}
              </strong>
            </div>
            <div className="stat-tile"><span>Open positions</span><strong>{paper.positions.length}</strong></div>
            <div className="stat-tile"><span>Working orders</span><strong>{paper.orders.length}</strong></div>
          </div>
          {paper.positions.length > 0 && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Opened</th><th>Symbol</th><th>Side</th><th className="num">Lots</th>
                    <th className="num">Entry</th><th className="num">TP</th><th className="num">SL</th>
                  </tr>
                </thead>
                <tbody>
                  {paper.positions.map(p => (
                    <tr
                      key={p.id}
                      className="clickable"
                      title="Open on the chart"
                      onClick={() => (window.location.href = chartHref(p.instrument))}
                    >
                      <td data-label="Opened">{fmtDate(p.openTime * 1000)}</td>
                      <td data-label="Symbol"><strong>{p.instrument.toUpperCase()}</strong></td>
                      <td data-label="Side"><span className={`badge-side ${p.side}`}>{p.side.toUpperCase()}</span></td>
                      <td data-label="Lots" className="num">{p.lots}</td>
                      <td data-label="Entry" className="num">{px(p.entryPrice, p.instrument)}</td>
                      <td data-label="TP" className="num">{px(p.tp, p.instrument)}</td>
                      <td data-label="SL" className="num">{px(p.sl, p.instrument)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <p className="muted">This user hasn&apos;t set up a paper account yet.</p>
      )}

      <div className="section-head">
        <h2 className="section-title">Trade history</h2>
        <div className="toolbar">
          <select value={symbol} onChange={e => setSymbol(e.target.value as typeof symbol)}>
            <option value="all">All symbols</option>
            {symbols.map(s => <option key={s} value={s}>{s.toUpperCase()}</option>)}
          </select>
          <select value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
            <option value="all">Live &amp; replay</option>
            <option value="live">Live only</option>
            <option value="replay">Replay only</option>
          </select>
          <select value={result} onChange={e => setResult(e.target.value as typeof result)}>
            <option value="all">Wins &amp; losses</option>
            <option value="win">Wins</option>
            <option value="loss">Losses</option>
          </select>
          <button type="button" className="btn-secondary" onClick={exportCsv} disabled={!shown.length}>
            Export CSV
          </button>
        </div>
      </div>

      <div className="stat-row">
        <div className="stat-tile"><span>Trades</span><strong>{stats.count}</strong></div>
        <div className="stat-tile"><span>Win rate</span><strong>{stats.winRate.toFixed(1)}%</strong></div>
        <div className="stat-tile">
          <span>Net P&amp;L</span>
          <strong className={stats.net > 0 ? 'up' : stats.net < 0 ? 'down' : ''}>{fmtMoney(stats.net)}</strong>
        </div>
        <div className="stat-tile">
          <span>Profit factor</span>
          <strong>{stats.profitFactor == null ? (stats.wins ? '∞' : '—') : stats.profitFactor.toFixed(2)}</strong>
        </div>
        <div className="stat-tile"><span>Avg win</span><strong className="up">{fmtMoney(stats.avgWin)}</strong></div>
        <div className="stat-tile"><span>Avg loss</span><strong className="down">{fmtMoney(-stats.avgLoss)}</strong></div>
        <div className="stat-tile"><span>Best</span><strong className="up">{fmtMoney(stats.best)}</strong></div>
        <div className="stat-tile"><span>Worst</span><strong className="down">{fmtMoney(stats.worst)}</strong></div>
      </div>

      {bySymbol.length > 0 && (
        <div className="symbol-chips">
          {bySymbol.map(([sym, e]) => (
            <button
              type="button"
              key={sym}
              className={`symbol-chip ${symbol === sym ? 'active' : ''}`}
              onClick={() => setSymbol(symbol === sym ? 'all' : (sym as InstrumentId))}
            >
              <strong>{sym.toUpperCase()}</strong>
              <span>{e.count} trades</span>
              <span className={e.net >= 0 ? 'up' : 'down'}>{fmtMoney(e.net)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Closed</th><th>Symbol</th><th>Side</th><th className="num">Lots</th>
              <th className="num">Entry</th><th className="num">Exit</th><th className="num">TP</th>
              <th className="num">SL</th><th>Duration</th><th className="num">Pips/Pts</th>
              <th>Reason</th><th>Mode</th><th className="num">P&amp;L</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(t => (
              <tr
                key={t.id}
                className="clickable"
                title="Open on the chart"
                onClick={() => (window.location.href = chartHref(t.instrument))}
              >
                <td data-label="Closed">{t.closeTime ? fmtDate(t.closeTime * 1000) : t.closedAt}</td>
                <td data-label="Symbol"><strong>{t.instrument.toUpperCase()}</strong></td>
                <td data-label="Side"><span className={`badge-side ${t.side}`}>{t.side.toUpperCase()}</span></td>
                <td data-label="Lots" className="num">{t.lots}</td>
                <td data-label="Entry" className="num">{px(t.entryPrice, t.instrument)}</td>
                <td data-label="Exit" className="num">{px(t.exitPrice, t.instrument)}</td>
                <td data-label="TP" className="num">{px(t.tp, t.instrument)}</td>
                <td data-label="SL" className="num">{px(t.sl, t.instrument)}</td>
                <td data-label="Duration">{fmtDuration(t.openTime, t.closeTime) || '—'}</td>
                <td data-label="Pips/Pts" className={`num ${t.pips >= 0 ? 'up' : 'down'}`}>
                  {t.pips > 0 ? '+' : ''}{t.pips}
                </td>
                <td data-label="Reason">{t.reason}</td>
                <td data-label="Mode">{t.mode === 'replay' ? 'Replay' : 'Live'}</td>
                <td data-label="P&L" className={`num ${t.pnl >= 0 ? 'up' : 'down'}`}><strong>{fmtMoney(t.pnl)}</strong></td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={13} className="empty">
                  {trades.length ? 'No trades match these filters.' : 'This user has no closed trades yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {tempPw && (
        <TempPasswordDialog
          title="Password reset"
          email={user.email}
          password={tempPw}
          onClose={() => window.location.reload()}
        />
      )}
      {confirmDelete && (
        <DeleteDialog
          email={user.email}
          busy={busy === 'delete'}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            setBusy('delete');
            try {
              await postJson(base, 'DELETE');
              window.location.href = '/admin';
            } catch (err) {
              setMsg({ ok: false, text: (err as Error).message });
              setConfirmDelete(false);
              setBusy(null);
            }
          }}
        />
      )}
    </AppShell>
  );
}

function DeleteDialog({
  email,
  busy,
  onCancel,
  onConfirm,
}: {
  email: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState('');
  return (
    <div className="dialog-backdrop" onMouseDown={e => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="del-title">
        <h2 id="del-title">Delete user?</h2>
        <p className="muted">
          This permanently deletes <strong>{email}</strong>, their settings, drawings, paper account and
          trade history. It cannot be undone.
        </p>
        <label className="field">
          <span>Type the email to confirm</span>
          <input value={typed} onChange={e => setTyped(e.target.value)} autoFocus />
        </label>
        <div className="btn-row end">
          <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className="btn-danger"
            disabled={busy || typed.trim().toLowerCase() !== email}
            onClick={onConfirm}
          >
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
        </div>
      </div>
    </div>
  );
}
