'use client';

import React, { useState } from 'react';
import { PasswordField, fmtDate, postJson } from './ui';
import { SessionUser, initials, signOut } from '../UserMenu';
import { fmtMoney } from '../PaperTradingDock';
import AppShell from './AppShell';

export default function AccountSettings({
  user,
  memberSince,
  stats,
}: {
  user: SessionUser;
  memberSince: string;
  stats: { count: number; winRate: number; net: number };
}) {
  const forced = user.mustChangePassword;
  const [name, setName] = useState(user.name);
  const [nameMsg, setNameMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sessMsg, setSessMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('name');
    try {
      await postJson('/api/account', 'PATCH', { name });
      setNameMsg({ ok: true, text: 'Profile saved.' });
    } catch (err) {
      setNameMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(null);
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      setPwMsg({ ok: false, text: 'The new passwords do not match.' });
      return;
    }
    setBusy('pw');
    try {
      await postJson('/api/account/password', 'POST', { current, next });
      if (forced) {
        window.location.href = '/';
        return;
      }
      setPwMsg({ ok: true, text: 'Password changed. Other devices have been signed out.' });
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      setPwMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(null);
  };

  const signOutOthers = async () => {
    setBusy('sess');
    try {
      await postJson('/api/account/sessions', 'DELETE');
      setSessMsg('Signed out on all other devices.');
    } catch (err) {
      setSessMsg((err as Error).message);
    }
    setBusy(null);
  };

  return (
    <AppShell user={user} active="account" hideNav={forced}>
      <div className="page-head">
        <div className="avatar-lg">{initials(name || user.name)}</div>
        <div>
          <h1>{user.name}</h1>
          <p className="muted">
            {user.email} · Member since {fmtDate(memberSince, false)}
            {user.role === 'admin' && <em className="role-chip admin">Admin</em>}
          </p>
        </div>
      </div>

      {forced && (
        <div className="notice warn">
          Your password was set by an administrator. Choose your own password to continue.
        </div>
      )}

      {!forced && (
        <div className="stat-row">
          <div className="stat-tile">
            <span>Closed trades</span>
            <strong>{stats.count}</strong>
          </div>
          <div className="stat-tile">
            <span>Win rate</span>
            <strong>{stats.winRate.toFixed(1)}%</strong>
          </div>
          <div className="stat-tile">
            <span>Net P&amp;L</span>
            <strong className={stats.net > 0 ? 'up' : stats.net < 0 ? 'down' : ''}>
              {fmtMoney(stats.net)}
            </strong>
          </div>
        </div>
      )}

      <div className="card-grid">
        {!forced && (
          <form className="panel" onSubmit={saveName}>
            <h2>Profile</h2>
            <label className="field">
              <span>Full name</span>
              <input value={name} onChange={e => setName(e.target.value)} maxLength={80} required />
            </label>
            <label className="field">
              <span>Email</span>
              <input value={user.email} disabled />
              <small>Ask an administrator to change your email.</small>
            </label>
            {nameMsg && <div className={nameMsg.ok ? 'form-ok' : 'form-error'}>{nameMsg.text}</div>}
            <button type="submit" className="btn-primary" disabled={busy === 'name' || name.trim() === user.name}>
              Save profile
            </button>
          </form>
        )}

        <form className="panel" onSubmit={savePassword}>
          <h2>{forced ? 'Choose your password' : 'Change password'}</h2>
          <PasswordField
            label={forced ? 'Temporary password' : 'Current password'}
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
          />
          <PasswordField
            label="New password"
            value={next}
            onChange={setNext}
            autoComplete="new-password"
            hint="At least 8 characters, with letters and numbers."
          />
          <PasswordField
            label="Confirm new password"
            value={confirm}
            onChange={setConfirm}
            autoComplete="new-password"
          />
          {pwMsg && <div className={pwMsg.ok ? 'form-ok' : 'form-error'}>{pwMsg.text}</div>}
          <button type="submit" className="btn-primary" disabled={busy === 'pw' || !current || !next}>
            {forced ? 'Save and continue' : 'Change password'}
          </button>
        </form>

        {!forced && (
          <div className="panel">
            <h2>Sessions</h2>
            <p className="muted">
              Signed in on a shared or lost device? Sign out everywhere except this browser.
            </p>
            {sessMsg && <div className="form-ok">{sessMsg}</div>}
            <div className="btn-row">
              <button type="button" className="btn-secondary" onClick={signOutOthers} disabled={busy === 'sess'}>
                Sign out other devices
              </button>
              <button type="button" className="btn-secondary" onClick={signOut}>
                Sign out
              </button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
