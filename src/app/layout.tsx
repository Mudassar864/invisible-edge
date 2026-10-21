import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dukascopy Live & Paper Trading — Next.js TradingView Terminal',
  description: 'Scalable Next.js TradingView Lightweight Charts & Paper Trading Terminal powered by Dukascopy historical and real-time tick data.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
