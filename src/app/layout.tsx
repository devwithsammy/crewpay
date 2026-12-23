import type { Metadata, Viewport } from 'next';
import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'CrewPay - Your team’s finance department, powered by Stellar', template: '%s · CrewPay' },
  description: 'Run payroll, pay vendors and track spending. Tell CrewPay what you need, approve it, and settle on Stellar with a receipt for everyone.',
};
export const viewport: Viewport = { themeColor: '#0b1426', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="font-sans">{children}</body>
    </html>
  );
}
