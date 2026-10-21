import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Invisible Edge — Backtest & Paper Trade',
  description:
    'Invisible Edge by Invisible Skills: find your edge before you risk real money. Live forex, gold, index and crypto charts with bar replay and paper trading.',
  applicationName: 'Invisible Edge',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
