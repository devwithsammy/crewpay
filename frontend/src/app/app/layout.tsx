import type { Metadata } from 'next';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = { title: 'Workspace' };
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
