'use client';
import { Plus, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { InviteLink } from '@/components/invite-link';
import type { Treasury } from '@/components/payment';
import { ConnectWallet } from '@/components/wallet';
import { Address, Button, Confirm, DataTable, Dialog, Empty, Form, Input, Load, Money, Notice, PageHeader, Panel, Select, Status, useAction, useToast } from '@/components/ui';
import { api, type Wire } from '@/lib/api';
import { date, dateTime, titleCase } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { listAudit } from '@/server/services/audit.service';
import type { listMembers } from '@/server/services/members.service';
import { APPROVAL_MODES, ROLES, type Role } from '@/shared/constants';
import { APPROVAL_LABELS } from '@/shared/permissions';

const ROLE_HELP: Record<Role, string> = { owner: 'Full control', admin: 'Prepares payments, manages the team', approver: 'Approves and sends payments', member: 'Sees their own payments only' };

function Organization() {
  const { org, path, reload } = useSession();
  const toast = useToast();
  const [mode, setMode] = useState(org.approvalPolicy.mode);
  return (
    <Panel title="Organization"><Form submit="Save changes" onSubmit={async (values) => {
      await api('PATCH', path(''), { name: values.name, approvalPolicy: { mode, allowOwnerSelfApproval: values.self === 'on' } });
      await reload();
      toast('Settings saved');
    }}>
      <Input label="Name" name="name" defaultValue={org.name} maxLength={120} />
      <Select label="Payments need" name="mode" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)} options={APPROVAL_MODES.map((value) => ({ value, label: APPROVAL_LABELS[value] }))} hint="Applies to payments submitted from now on." />
      <label className="flex min-h-11 items-start gap-3"><input type="checkbox" name="self" defaultChecked={org.approvalPolicy.allowOwnerSelfApproval} className="mt-0.5 size-5 accent-blue" /><span>Owners can approve payments they created<span className="block text-sm text-soft">Turn this off once you have a second approver.</span></span></label>
    </Form></Panel>
  );
}

function Wallets() {
  const { can, path } = useSession();
  const { busy, run } = useAction();
  const treasury = useOrgApi<Treasury>('/wallets');
  const [connecting, setConnecting] = useState(false);
  const [removing, setRemoving] = useState<Treasury['wallets'][number] | null>(null);
  const manage = can('wallets:manage');
  return (
    <div id="wallets" className="scroll-mt-20"><Panel title="Treasury wallets" flush action={manage && <Button small variant="secondary" onClick={() => setConnecting(true)}><Plus className="size-4" />Connect</Button>}>
      <Load of={treasury} rows={2}>{(data) => data.wallets.length ? <ul className="divide-y divide-line">{data.wallets.map((wallet) => (
        <li key={wallet.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
          <div><p className="flex flex-wrap items-center gap-2 font-medium">{wallet.label}{wallet.isPrimary && <span className="text-sm font-normal text-soft">Primary</span>}<Status value={wallet.state} /></p><Address value={wallet.address} />
            {wallet.state === 'live' && wallet.hasUsdcTrustline === false && <p className="text-sm text-wait">Add the USDC asset in this wallet before paying in USDC.</p>}</div>
          <div className="text-right">{wallet.balances && <><Money value={wallet.balances.USDC} currency="USDC" className="block font-medium" /><Money value={wallet.balances.XLM} currency="XLM" className="block text-sm text-soft" /></>}</div>
          {manage && <div className="flex w-full gap-1">{!wallet.isPrimary && <Button small variant="quiet" busy={busy === wallet.id} onClick={() => run(wallet.id, async () => { await api('POST', path(`/wallets/${wallet.id}/primary`)); await treasury.mutate(); })}>Make primary</Button>}<Button small variant="quiet" onClick={() => setRemoving(wallet)}>Disconnect</Button></div>}
        </li>
      ))}</ul> : <Empty title="No wallet connected" action={manage && <Button onClick={() => setConnecting(true)}>Connect wallet</Button>}>The treasury wallet pays your team and vendors. You sign every payment yourself.</Empty>}</Load>
      {treasury.data?.network.usdcIssuer && <p className="flex flex-wrap items-center gap-x-1 border-t border-line px-4 py-3 text-sm text-soft sm:px-5">On {treasury.data.network.label}, CrewPay accepts USDC only from issuer <Address value={treasury.data.network.usdcIssuer} /></p>}
    </Panel>
      {connecting && <ConnectWallet purpose="treasury" onClose={() => setConnecting(false)} onConnected={() => treasury.mutate()} />}
      {removing && <Confirm danger title={`Disconnect ${removing.label}?`} action="Disconnect wallet" onClose={() => setRemoving(null)} onConfirm={async () => { await api('DELETE', path(`/wallets/${removing.id}`)); await treasury.mutate(); }}>CrewPay will stop using it. The wallet and its funds are not affected.</Confirm>}
    </div>
  );
}

function Members() {
  const { can, path, user, reload } = useSession();
  const { run } = useAction();
  const data = useOrgApi<Wire<Awaited<ReturnType<typeof listMembers>>>>('/members');
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<{ url: string; email?: string } | null>(null);
  const [removing, setRemoving] = useState<{ userId: string; name: string } | null>(null);
  const roles = can('roles:assign') ? ROLES : (['member'] as const);
  return (
    <Panel title="People with access" flush action={can('members:manage') && <Button small variant="secondary" onClick={() => setInviting(true)}><UserPlus className="size-4" />Invite</Button>}>
      <Load of={data} rows={3}>{({ members, invitations }) => <ul className="divide-y divide-line">
        {members.map((member) => <li key={member.userId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1 basis-48"><p className="truncate font-medium">{member.name}{member.userId === user.id && ' (you)'}</p><p className="truncate text-sm text-soft">{member.email}</p></div>
          {can('roles:assign') ? <select aria-label={`Role for ${member.name}`} className="input !w-36" value={member.role} onChange={(event) => run(member.userId, async () => { await api('PATCH', path(`/members/${member.userId}`), { role: event.target.value }); await Promise.all([data.mutate(), reload()]); }, 'Role changed')}>{ROLES.map((role) => <option key={role} value={role}>{titleCase(role)}</option>)}</select> : <span className="text-soft">{titleCase(member.role)}</span>}
          {member.userId !== user.id && (can('roles:assign') || (can('members:manage') && member.role === 'member')) && <Button small variant="quiet" onClick={() => setRemoving(member)}>Remove</Button>}
        </li>)}
        {invitations.map((row) => <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5"><div className="min-w-0 flex-1"><p className="truncate">{row.email ?? 'Open invitation link'}</p><p className="text-sm text-soft">Invited as {row.role}, expires {date(row.expiresAt)}</p></div><Button small variant="quiet" onClick={() => run(row.id, async () => { await api('DELETE', path(`/invitations/${row.id}`)); await data.mutate(); }, 'Invitation revoked')}>Revoke</Button></li>)}
      </ul>}</Load>
      {inviting && <Dialog title="Invite someone" onClose={() => setInviting(false)}><Form submit="Create invitation link" onCancel={() => setInviting(false)} onSubmit={async (values) => {
        const invitation = await api<{ url: string; email?: string }>('POST', path('/invitations'), values);
        await data.mutate();
        setInviting(false);
        setLink(invitation);
      }}>
        <Input label="Email" name="email" type="email" optional hint="If you fill this in, only that person can use the link." />
        <Select label="Role" name="role" defaultValue="member" options={roles.map((role) => ({ value: role, label: `${titleCase(role)} - ${ROLE_HELP[role]}` }))} />
      </Form></Dialog>}
      {link && <InviteLink {...link} onClose={() => setLink(null)} />}
      {removing && <Confirm danger title={`Remove ${removing.name}?`} action="Remove access" onClose={() => setRemoving(null)} onConfirm={async () => { await api('DELETE', path(`/members/${removing.userId}`)); await data.mutate(); }}>They lose access right away. Their payment history stays.</Confirm>}
    </Panel>
  );
}

function Activity() {
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const log = useOrgApi<Wire<Awaited<ReturnType<typeof listAudit>>>>(`/audit-logs?page=${page}&resourceType=${type}`);
  return (
    <div id="activity" className="scroll-mt-20"><Panel title="Activity log" flush action={<select aria-label="Filter activity" className="input !min-h-10 !w-40 !text-sm" value={type} onChange={(event) => { setType(event.target.value); setPage(1); }}><option value="">Everything</option>{['payment', 'payroll', 'invoice', 'employee', 'vendor', 'member', 'wallet', 'receipt', 'expense', 'organization'].map((value) => <option key={value} value={value}>{titleCase(value)}</option>)}</select>}>
      <Load of={log}>{(data) => data.entries.length ? <><DataTable caption="Activity" rows={data.entries.map((entry) => ({ ...entry, id: String(entry._id) }))} columns={[
        { head: 'What happened', lead: true, cell: (entry) => <span className="font-medium">{entry.summary}</span> }, { head: 'Who', cell: (entry) => <>{entry.actorName}{entry.origin === 'agent' && <span className="text-soft"> using the agent</span>}</> }, { head: 'When', right: true, cell: (entry) => <span className="whitespace-nowrap text-soft">{dateTime(String(entry.createdAt))}</span> },
      ]} />{data.pages > 1 && <div className="flex items-center justify-between border-t border-line p-3"><Button small variant="quiet" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</Button><span className="text-sm text-soft">Page {page} of {data.pages}</span><Button small variant="quiet" disabled={page === data.pages} onClick={() => setPage(page + 1)}>Older</Button></div>}</> : <Empty title="No activity yet">Changes and payments are recorded here and cannot be edited.</Empty>}</Load>
    </Panel></div>
  );
}

function Profile() {
  const { user, reload } = useSession();
  const toast = useToast();
  const { busy, run } = useAction();
  return (
    <Panel title="Your account"><Form submit="Save name" onSubmit={async (values) => { await api('PATCH', '/me', values); await reload(); toast('Name saved'); }}><Input label="Name" name="name" defaultValue={user.name} maxLength={100} /></Form>
      <div className="mt-5 border-t border-line pt-4"><Button small variant="secondary" busy={busy === 'out'} onClick={() => run('out', async () => { await api('POST', '/auth/logout-everywhere'); location.assign('/login'); })}>Sign out on all devices</Button></div>
    </Panel>
  );
}

export default function SettingsPage() {
  const { can, org, network } = useSession();
  // The section can render after the browser has already tried to jump to #wallets.
  useEffect(() => { if (location.hash) document.querySelector(location.hash)?.scrollIntoView(); }, []);
  return (
    <>
      <PageHeader title="Settings">{org.name}</PageHeader>
      {network.id === 'public' && <div className="mb-5"><Notice tone="wait">This workspace is on Stellar Mainnet. Payments use real money.</Notice></div>}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">{can('finance:view') && <Wallets key={org.id} />}{can('finance:view') && <Members key={`${org.id}m`} />}</div>
        <div className="space-y-5">{can('org:manage') && <Organization key={org.id} />}<Profile /></div>
        {can('audit:view') && <div className="lg:col-span-2"><Activity key={org.id} /></div>}
      </div>
    </>
  );
}
