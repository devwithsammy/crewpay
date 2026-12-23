'use client';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSWRConfig } from 'swr';
import type { ApprovalMode, Role } from '@crewpay/shared/constants';
import { can, type Permission } from '@crewpay/shared/permissions';
import { api, useApi } from './api';

export interface OrgSummary { id: string; name: string; isDemo: boolean; role: Role; approvalPolicy: { mode: ApprovalMode; allowOwnerSelfApproval: boolean } }
interface Me {
  user: { id: string; name: string; email: string };
  organizations: OrgSummary[];
  /** demo: no AI key is set, so a scripted stand-in answers. */
  agent: { demo: boolean };
  network: { id: 'testnet' | 'public' | 'local'; label: string };
}
interface Session extends Me {
  org: OrgSummary;
  can(permission: Permission): boolean;
  /** Path of an API resource in the current organization. */
  path(resource: string): string;
  switchOrg(id: string): void;
  reload(): Promise<unknown>;
  signOut(): Promise<void>;
}

const Context = createContext<Session | null>(null);
const KEY = 'crewpay:org';

export function SessionProvider({ children, loading, setup }: {
  children: ReactNode; loading: (error?: string) => ReactNode; setup: (me: Me, done: (id: string) => Promise<void>) => ReactNode;
}) {
  const router = useRouter();
  const { mutate: mutateAll } = useSWRConfig();
  const { data: me, error, mutate } = useApi<Me>('/me', { revalidateOnFocus: false });
  const [orgId, setOrgId] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage exists only after hydration
  useEffect(() => setOrgId(localStorage.getItem(KEY)), []);
  useEffect(() => {
    if (error?.status === 401) router.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  }, [error, router]);

  const switchOrg = useCallback((id: string) => {
    localStorage.setItem(KEY, id);
    setOrgId(id);
  }, []);

  const org = me?.organizations.find((candidate) => candidate.id === orgId) ?? me?.organizations[0];
  const session = useMemo<Session | null>(() => me && org ? {
    ...me, org, switchOrg,
    can: (permission) => can(org.role, permission),
    path: (resource) => `/organizations/${org.id}${resource}`,
    reload: () => mutate(),
    signOut: async () => {
      await api('POST', '/auth/logout');
      await mutateAll(() => true, undefined, { revalidate: false });
      location.assign('/login');
    },
  } : null, [me, org, switchOrg, mutate, mutateAll]);

  if (!me) return loading(error && error.status !== 401 ? error.message : undefined);
  if (!session) return setup(me, async (id) => { switchOrg(id); await mutate(); });
  return <Context.Provider value={session}>{children}</Context.Provider>;
}

export function useSession() {
  const session = useContext(Context);
  if (!session) throw new Error('useSession must be used inside SessionProvider');
  return session;
}
export const useOrgApi = <T,>(resource: string | null) => {
  const { path } = useSession();
  return useApi<T>(resource && path(resource));
};
