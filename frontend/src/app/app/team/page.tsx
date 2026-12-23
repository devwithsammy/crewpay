'use client';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { EmployeeDialog, type Employee } from '@/components/people-forms';
import { Button, DataTable, Empty, Load, Money, PageHeader, Panel, Status, useToast } from '@/components/ui';
import { FREQUENCY_LABEL, shortAddress, titleCase } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';

export default function TeamPage() {
  const { can } = useSession();
  const toast = useToast();
  const team = useOrgApi<Employee[]>('/employees');
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const add = can('employees:manage') && <Button onClick={() => setAdding(true)}><Plus className="size-4" />Add person</Button>;
  return (
    <>
      <PageHeader title="Team" action={add}>Employees and contractors, what they earn and where they are paid.</PageHeader>
      <Panel flush>
        <Load of={team}>{(people) => {
          const shown = people.filter((person) => `${person.fullName} ${person.jobTitle} ${person.department ?? ''}`.toLowerCase().includes(search.toLowerCase()));
          return people.length === 0 ? <Empty title="Nobody here yet" action={add}>Add the people you pay. You can invite them later to view their own receipts.</Empty> : (
            <>
              <div className="border-b border-line p-3 sm:px-5"><input type="search" aria-label="Search the team" placeholder="Search by name, role or department" className="input sm:max-w-sm" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
              {shown.length ? <DataTable caption="Team members" rows={shown} href={(person) => `/app/team/${person.id}`} columns={[
                { head: 'Name', lead: true, cell: (person) => person.fullName },
                { head: 'Role', cell: (person) => <>{person.jobTitle}<span className="block text-sm text-soft">{titleCase(person.employmentType)}{person.department && `, ${person.department}`}</span></> },
                { head: 'Pay', cell: (person) => <><Money value={person.amount} currency={person.currency} className="font-medium" /><span className="block text-sm text-soft">{FREQUENCY_LABEL[person.frequency]}</span></> },
                { head: 'Wallet', cell: (person) => person.walletAddress ? <span className="font-mono text-[0.8125rem]">{shortAddress(person.walletAddress)}</span> : <span className="text-wait">Missing</span> },
                { head: 'Status', cell: (person) => <Status value={person.status} /> },
              ]} /> : <Empty title="No matches">Try a different name or role.</Empty>}
            </>
          );
        }}</Load>
      </Panel>
      {adding && <EmployeeDialog onClose={() => setAdding(false)} onSaved={async () => { await team.mutate(); toast('Added to the team'); }} />}
    </>
  );
}
