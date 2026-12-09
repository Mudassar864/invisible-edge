'use client';

import React, { useMemo, useState } from 'react';
import AppShell from '../auth/AppShell';
import { SessionUser, initials } from '../UserMenu';
import { fmtMoney } from '../PaperTradingDock';
import { fmtDate, postJson } from '../auth/ui';
import TempPasswordDialog from './TempPasswordDialog';

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  disabled: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  trades: number;
  winRate: number;
  net: number;
  lastTradeAt: number | null;
  balance: number | null;
  openPositions: number;
}

type SortKey = 'name' | 'createdAt' | 'lastSeenAt' | 'trades' | 'net' | 'balance';

export default function AdminUsers({ me, rows }: { me: SessionUser; rows: AdminUserRow[] }) {
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<'all' | 'admin' | 'user'>('all');
  const [status, setStatus] = useState<'all' | 'active' | 'disabled'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'createdAt', dir: -1 });
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);

  const weekAgo = Date.now() - 7 * 86400_000;
  const totals = useMemo(
    () => ({
      users: rows.length,
      active7d: rows.filter(r => r.lastSeenAt && new Date(r.lastSeenAt).getTime() > weekAgo).length,
      admins: rows.filter(r => r.role === 'admin').length,
      disabled: rows.filter(r => r.disabled).length,
      trades: rows.reduce((n, r) => n + r.trades, 0),
    }),
    [rows, weekAgo]
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = rows.filter(
      r =>
        (!q || r.name.toLowerCase().includes(q) || r.email.includes(q)) &&
        (role === 'all' || r.role === role) &&
        (status === 'all' || (status === 'disabled') === r.disabled)
    );
    const val = (r: AdminUserRow): string | number => {
      switch (sort.key) {
        case 'name':
          return r.name.toLowerCase();
        case 'createdAt':
          return r.createdAt;
        case 'lastSeenAt':
          return r.lastSeenAt ?? '';
        case 'balance':
          return r.balance ?? -Infinity;
        default:
          return r[sort.key];
      }
    };
    return [...list].sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.dir);
  }, [rows, query, role, status, sort]);

  const th = (key: SortKey, label: string, cls = '') => (
    <th
      className={`sortable ${cls}`}
      onClick={() => setSort(s => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : key === 'name' ? 1 : -1 }))}
      aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
    >
      {label} {sort.key === key ? (sort.dir === 1 ? '▲' : '▼') : ''}
    </th>
  );

  return (
    <AppShell user={me} active="admin" wide>
      <div className="page-head between">
        <div>
          <h1>Users</h1>
          <p className="muted">Manage accounts and review every user&apos;s trading.</p>
        </div>
        <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
          + Add user
        </button>
      </div>

      <div className="stat-row">
        <div className="stat-tile"><span>Total users</span><strong>{totals.users}</strong></div>
        <div className="stat-tile"><span>Active last 7 days</span><strong>{totals.active7d}</strong></div>
        <div className="stat-tile"><span>Admins</span><strong>{totals.admins}</strong></div>
        <div className="stat-tile"><span>Disabled</span><strong>{totals.disabled}</strong></div>
        <div className="stat-tile"><span>Closed trades</span><strong>{totals.trades}</strong></div>
      </div>

      <div className="toolbar">
        <input
          className="search"
          type="search"
          placeholder="Search name or email…"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <select value={role} onChange={e => setRole(e.target.value as typeof role)}>
          <option value="all">All roles</option>
          <option value="admin">Admins</option>
          <option value="user">Users</option>
        </select>
        <select value={status} onChange={e => setStatus(e.target.value as typeof status)}>
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
        <span className="muted">{shown.length} shown</span>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {th('name', 'User')}
              <th>Role</th>
              <th>Status</th>
              {th('trades', 'Trades', 'num')}
              <th className="num">Win rate</th>
              {th('net', 'Net P&L', 'num')}
              {th('balance', 'Balance', 'num')}
              {th('lastSeenAt', 'Last active')}
              {th('createdAt', 'Joined')}
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.id} className="clickable" onClick={() => (window.location.href = `/admin/users/${r.id}`)}>
                <td data-label="User">
                  <a href={`/admin/users/${r.id}`} className="user-cell" onClick={e => e.stopPropagation()}>
                    <span className="avatar-sm">{initials(r.name)}</span>
                    <span>
                      <strong>{r.name}</strong>
                      {r.id === me.id && <em className="you">you</em>}
                      <small>{r.email}</small>
                    </span>
                  </a>
                </td>
                <td data-label="Role">
                  <span className={`role-chip ${r.role}`}>{r.role === 'admin' ? 'Admin' : 'User'}</span>
                </td>
                <td data-label="Status">
                  <span className={`status-dot ${r.disabled ? 'off' : 'on'}`}>{r.disabled ? 'Disabled' : 'Active'}</span>
                </td>
                <td data-label="Trades" className="num">{r.trades}</td>
                <td data-label="Win rate" className="num">{r.trades ? `${r.winRate.toFixed(1)}%` : '—'}</td>
                <td data-label="Net P&L" className={`num ${r.net > 0 ? 'up' : r.net < 0 ? 'down' : ''}`}>
                  {r.trades ? fmtMoney(r.net) : '—'}
                </td>
                <td data-label="Balance" className="num">
                  {r.balance == null ? '—' : `$${r.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  {r.openPositions > 0 && <small className="muted"> · {r.openPositions} open</small>}
                </td>
                <td data-label="Last active">{fmtDate(r.lastSeenAt)}</td>
                <td data-label="Joined">{fmtDate(r.createdAt, false)}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={9} className="empty">No users match these filters.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {adding && (
        <AddUserDialog
          onClose={() => setAdding(false)}
          onCreated={(email, password) => {
            setAdding(false);
            setCreated({ email, password });
          }}
        />
      )}
      {created && (
        <TempPasswordDialog
          title="User created"
          email={created.email}
          password={created.password}
          onClose={() => window.location.reload()}
        />
      )}
    </AppShell>
  );
}

function AddUserDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (email: string, password: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await postJson<{ password: string }>('/api/admin/users', 'POST', { name, email, role });
      onCreated(email.trim().toLowerCase(), res.password);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="dialog" onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="add-user-title">
        <h2 id="add-user-title">Add user</h2>
        <p className="muted">They get a temporary password and choose their own when they first sign in.</p>
        <label className="field">
          <span>Full name</span>
          <input value={name} onChange={e => setName(e.target.value)} required maxLength={80} autoFocus />
        </label>
        <label className="field">
          <span>Email</span>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Role</span>
          <select value={role} onChange={e => setRole(e.target.value as 'user' | 'admin')}>
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="btn-row end">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</button>
        </div>
      </form>
    </div>
  );
}
