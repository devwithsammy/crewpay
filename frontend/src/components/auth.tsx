'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { Logo } from './logo';
import { Form, Input } from './ui';

export const PublicCard = ({ title, children, intro }: { title: string; intro?: ReactNode; children?: ReactNode }) => (
  <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
    <Link href="/" className="mb-8"><Logo /></Link>
    <div className="panel w-full max-w-md p-6 sm:p-8"><h1 className="text-2xl">{title}</h1>{intro && <div className="mt-1.5 text-soft">{intro}</div>}<div className="mt-6">{children}</div></div>
  </main>
);

/** Only paths on this site, so a crafted link cannot send someone elsewhere after signing in. */
export function safeNext(next: string | null) {
  if (!next) return '/app';
  try {
    const url = new URL(next, location.origin);
    return url.origin === location.origin && next.startsWith('/') ? url.pathname + url.search + url.hash : '/app';
  } catch {
    return '/app';
  }
}

function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const next = useSearchParams().get('next');
  const joining = mode === 'register';
  const query = next ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <PublicCard title={joining ? 'Create your account' : 'Sign in'}>
      <Form submit={joining ? 'Create account' : 'Sign in'} onSubmit={async (values) => {
        await api('POST', `/auth/${mode}`, values);
        // A full load, so nothing cached for a previous account survives.
        location.assign(safeNext(next));
      }}>
        {joining && <Input label="Your name" name="name" autoComplete="name" maxLength={100} />}
        <Input label="Email" name="email" type="email" autoComplete="email" />
        <Input label="Password" name="password" type="password" autoComplete={joining ? 'new-password' : 'current-password'} hint={joining ? 'At least 10 characters' : undefined} />
      </Form>
      <p className="mt-6 text-center text-soft">{joining ? 'Already have an account?' : 'New to CrewPay?'} <Link className="link" href={`${joining ? '/login' : '/register'}${query}`}>{joining ? 'Sign in' : 'Create an account'}</Link></p>
    </PublicCard>
  );
}
export const AuthPage = ({ mode }: { mode: 'login' | 'register' }) => <Suspense><AuthForm mode={mode} /></Suspense>;
