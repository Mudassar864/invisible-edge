'use client';

/**
 * Account-backed storage for the terminal. Reads come from memory (loaded from the server
 * with the page); writes update memory at once and are sent to the server in small batches.
 * Keys that aren't part of the account (e.g. toolbar positions) stay in localStorage.
 */

const ACCOUNT_KEY = /^(tv_[a-z0-9_]+|chart-drawings:[a-z0-9]+)$/;
const FLUSH_MS = 800;

let values = new Map<string, string>();
let pendingSet = new Map<string, string>();
let pendingDel = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let ready = false;
let listenersAdded = false;
let onError: ((message: string) => void) | null = null;
/** Admin viewing another user's chart: changes stay in this tab and are never saved */
let readOnly = false;

export function initCloudStorage(
  kv: Record<string, string>,
  errorHandler?: (m: string) => void,
  viewOnly = false
) {
  if (typeof window === 'undefined') return;
  readOnly = viewOnly;
  values = new Map(Object.entries(kv));
  pendingSet = new Map();
  pendingDel = new Set();
  ready = true;
  onError = errorHandler ?? null;
  if (!listenersAdded) {
    listenersAdded = true;
    // Don't lose the last change when the tab is closed or hidden
    window.addEventListener('pagehide', () => flush(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush(true);
    });
  }
}

const isAccountKey = (key: string) => ACCOUNT_KEY.test(key) && key !== 'tv_trade_journal_v1';

function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flush(false);
  }, FLUSH_MS);
}

export function flush(keepalive: boolean): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!pendingSet.size && !pendingDel.size) return;
  const set = Object.fromEntries(pendingSet);
  const del = [...pendingDel];
  pendingSet = new Map();
  pendingDel = new Set();
  const body = JSON.stringify({ set, del });
  fetch('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body,
    // keepalive bodies are capped at 64 KB
    keepalive: keepalive && body.length < 60_000,
    credentials: 'same-origin',
  })
    .then(async res => {
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        const msg = (await res.json().catch(() => null))?.error || 'Could not save your changes.';
        throw new Error(msg);
      }
    })
    .catch((err: Error) => {
      // Put the failed writes back (unless newer ones replaced them) and retry later
      for (const [k, v] of Object.entries(set)) if (!pendingSet.has(k) && !pendingDel.has(k)) pendingSet.set(k, v);
      for (const k of del) if (!pendingSet.has(k)) pendingDel.add(k);
      onError?.(err.message || 'Could not save your changes.');
      setTimeout(() => schedule(), 5000);
    });
}

/** Every account key currently held (e.g. to list drawings on all symbols). */
export function cloudKeys(): string[] {
  return [...values.keys()];
}

export const cloudStorage = {
  get(key: string): string | null {
    if (ready && isAccountKey(key)) return values.get(key) ?? null;
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    if (ready && isAccountKey(key)) {
      if (values.get(key) === value) return;
      values.set(key, value);
      if (readOnly) return;
      pendingDel.delete(key);
      pendingSet.set(key, value);
      schedule();
      return;
    }
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      console.warn(`Could not persist "${key}":`, err);
    }
  },
};

async function send(url: string, method: string, body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Request failed (${res.status})`);
}

/** Saves closed trades to the account, retrying a few times if the network drops. */
export function uploadTrades(trades: unknown[], attempt = 0): void {
  if (!trades.length || readOnly) return;
  send('/api/trades', 'POST', { trades }).catch((err: Error) => {
    if (attempt < 4) setTimeout(() => uploadTrades(trades, attempt + 1), 2000 * 2 ** attempt);
    else onError?.(err.message || 'Could not save a closed trade.');
  });
}

export function deleteAllTrades(): Promise<void> {
  if (readOnly) return Promise.reject(new Error("You're viewing another user's chart. Nothing can be changed."));
  return send('/api/trades', 'DELETE');
}

/**
 * Data this browser saved before accounts existed. Returned once, for the first account
 * that signs in here with nothing saved yet, so it can be moved into that account.
 */
export function takeLegacyBrowserData(): { kv: Record<string, string>; journal: string | null } | null {
  try {
    const ls = window.localStorage;
    if (ls.getItem('ie_legacy_imported')) return null;
    const kv: Record<string, string> = {};
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (key && isAccountKey(key)) kv[key] = ls.getItem(key) ?? '';
    }
    const journal = ls.getItem('tv_trade_journal_v1');
    if (!kv.tv_paper_trading_v1 && !journal) return null;
    return { kv, journal };
  } catch {
    return null;
  }
}

export function markLegacyImported(): void {
  try {
    window.localStorage.setItem('ie_legacy_imported', new Date().toISOString());
  } catch {
    // ignore
  }
}
