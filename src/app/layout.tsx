import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Invisible Skills — Trading Terminal',
  description:
    'Invisible Skills Trading Terminal: live forex, gold, index and crypto charts with bar replay and paper trading for practising your strategy.',
  applicationName: 'Invisible Skills Trading Terminal',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
