'use client';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { PublicCard } from '@/components/auth';
import { Button, ButtonLink, Notice, Skeleton } from '@/components/ui';
import { api, messageOf, useApi } from '@/lib/api';
import type { Role } from '@crewpay/shared/constants';

const CAN: Record<Role, string> = { owner: 'manage everything', admin: 'prepare payments and manage the team', approver: 'approve and send payments', member: 'see your own payments and receipts' };

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const invitation = useApi<{ organizationName: string; role: Role; email?: string }>(`/invitations/${token}`);
  const me = useApi<{ user: { email: string } }>('/me');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (invitation.error) return <PublicCard title="This invitation does not work" intro={invitation.error.message}><ButtonLink href="/" variant="secondary" className="w-full">Go to CrewPay</ButtonLink></PublicCard>;
  if (!invitation.data || (!me.data && !me.error)) return <PublicCard title="Opening your invitation"><Skeleton rows={3} /></PublicCard>;

  const { organizationName, role, email } = invitation.data;
  const next = `?next=${encodeURIComponent(`/invite/${token}`)}`;
  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const { organizationId } = await api<{ organizationId: string }>('POST', `/invitations/${token}/accept`);
      localStorage.setItem('crewpay:org', organizationId);
      location.assign('/app');
    } catch (thrown) {
      setError(messageOf(thrown));
      setBusy(false);
    }
  };
  return (
    <PublicCard title={`Join ${organizationName}`} intro={`You will be able to ${CAN[role]}.`}>
      {me.data ? (
        <div className="space-y-4">{error && <Notice tone="bad">{error}</Notice>}<Button className="w-full" busy={busy} onClick={accept}>Accept invitation</Button><p className="text-center text-sm text-soft">Signed in as {me.data.user.email}</p></div>
      ) : (
        <div className="space-y-3">{email && <p className="text-soft">Use <strong className="font-medium text-ink">{email}</strong>, the address this was sent to.</p>}<ButtonLink href={`/register${next}`} className="w-full">Create an account</ButtonLink><ButtonLink href={`/login${next}`} variant="secondary" className="w-full">I already have an account</ButtonLink></div>
      )}
    </PublicCard>
  );
}
