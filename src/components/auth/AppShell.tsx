'use client';

import React from 'react';
import { BrandMark } from './ui';
import UserMenu, { SessionUser } from '../UserMenu';

/** Header + content frame for the account and admin pages. */
export default function AppShell({
  user,
  active,
  hideNav,
  wide,
  children,
}: {
  user: SessionUser;
  active: 'account' | 'admin';
  hideNav?: boolean;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="shell">
      <header className="shell-bar">
        <a href="/" className="shell-brand">
          <BrandMark />
        </a>
        {!hideNav && (
          <nav className="shell-nav">
            <a href="/">Charts</a>
            <a href="/account" className={active === 'account' ? 'active' : ''}>
              Account
            </a>
            {user.role === 'admin' && (
              <a href="/admin" className={active === 'admin' ? 'active' : ''}>
                Admin
              </a>
            )}
          </nav>
        )}
        <UserMenu user={user} />
      </header>
      <main className={`shell-main ${wide ? 'wide' : ''}`}>{children}</main>
    </div>
  );
}
