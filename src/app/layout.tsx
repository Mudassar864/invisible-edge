import type { Metadata, Viewport } from 'next';
import './globals.css';
import './app-pages.css';

export const metadata: Metadata = {
  title: 'Invisible Edge — Backtest & Paper Trade',
  description:
    'Invisible Edge by Invisible Skills: find your edge before you risk real money. Live forex, gold, index and crypto charts with bar replay and paper trading.',
  applicationName: 'Invisible Edge',
  appleWebApp: { capable: true, title: 'Invisible Edge', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // The chart handles its own pinch-zoom; stop the page from zooming (incl. iOS zoom on input focus)
  maximumScale: 1,
  // Lay out under notches / home indicator; CSS pads with safe-area insets
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#131722' },
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
