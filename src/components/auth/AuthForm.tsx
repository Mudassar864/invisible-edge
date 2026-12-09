'use client';

import React, { useState } from 'react';
import { BrandMark, PasswordField, postJson } from './ui';

export default function AuthForm({
  setup,
  initialMode,
}: {
  /** No admin exists yet: this form creates the administrator account */
  setup: boolean;
  initialMode: 'signin' | 'signup';
}) {
  const [mode, setMode] = useState<'signin' | 'signup'>(setup ? 'signup' : initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await postJson(signup ? '/api/auth/signup' : '/api/auth/login', 'POST', {
        name,
        email,
        password,
      });
      window.location.href = '/';
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-hero" aria-hidden="true">
        <BrandMark />
        <h2>Find your edge before you risk real money.</h2>
        <ul>
          <li>Live forex, gold, index and crypto charts</li>
          <li>Bar Replay to practise on any day in history</li>
          <li>Paper trading with a full trade journal</li>
          <li>Your symbols, drawings and trades saved to your account</li>
        </ul>
      </section>

      <section className="auth-card">
        <div className="auth-card-brand">
          <BrandMark />
        </div>
        <h1>{setup ? 'Set up Invisible Edge' : signup ? 'Create your account' : 'Welcome back'}</h1>
        <p className="auth-sub">
          {setup
            ? 'No administrator exists yet. The account you create now will be the administrator.'
            : signup
            ? 'Start paper trading in under a minute.'
            : 'Sign in to continue to your charts.'}
        </p>

        <form onSubmit={submit} noValidate>
          {signup && (
            <label className="field">
              <span>Full name</span>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                autoComplete="name"
                required
                maxLength={80}
                autoFocus
              />
            </label>
          )}
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              autoComplete="email"
              required
              autoFocus={!signup}
            />
          </label>
          <PasswordField
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete={signup ? 'new-password' : 'current-password'}
            hint={signup ? 'At least 8 characters, with letters and numbers.' : undefined}
          />

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn-primary btn-block" disabled={busy}>
            {busy
              ? 'Please wait…'
              : setup
              ? 'Create administrator account'
              : signup
              ? 'Create account'
              : 'Sign in'}
          </button>
        </form>

        {!setup && (
          <p className="auth-switch">
            {signup ? 'Already have an account?' : 'New to Invisible Edge?'}{' '}
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setMode(signup ? 'signin' : 'signup');
                setError(null);
              }}
            >
              {signup ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        )}
        {!signup && (
          <p className="auth-foot">Forgot your password? Ask your administrator to reset it.</p>
        )}
      </section>
    </main>
  );
}
