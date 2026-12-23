import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Payment receipt', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function SharedReceiptLayout({ children }: { children: React.ReactNode }) { return children; }
