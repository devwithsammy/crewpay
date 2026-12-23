'use client';
import { titleCase, TYPE_LABEL } from '@/lib/format';
import { useOrgApi } from '@/lib/session';
import { CATEGORIES, CURRENCIES } from '@crewpay/shared/constants';
import type { Employee, Vendor } from './people-forms';

export type Filters = Record<string, string>;
export const toQuery = (filters: Filters) => new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();

interface Choice { value: string; label: string }
const FilterSelect = ({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Choice[] }) => (
  <label className="min-w-0 text-sm text-soft">{label}<select className="input mt-1 !text-[0.9375rem] text-ink" value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
);

/** One row of filters shared by expenses, transactions and reports. */
export function FilterBar({ filters, onChange, show }: { filters: Filters; onChange: (filters: Filters) => void; show: ('category' | 'source' | 'status' | 'payee')[] }) {
  const people = useOrgApi<Employee[]>(show.includes('payee') ? '/employees' : null).data ?? [];
  const vendors = useOrgApi<Vendor[]>(show.includes('payee') ? '/vendors' : null).data ?? [];
  const set = (key: string) => (value: string) => onChange({ ...filters, [key]: value });
  const any = (label: string, options: Choice[]) => [{ value: '', label }, ...options];
  const transactions = show.includes('status');
  const payee = filters.employeeId ? `employeeId:${filters.employeeId}` : filters.vendorId ? `vendorId:${filters.vendorId}` : filters.payeeId ? `payeeId:${filters.payeeId}` : '';
  const payees = [...people.map((row) => ({ value: `${transactions ? 'payeeId' : 'employeeId'}:${row.id}`, label: row.fullName })), ...vendors.map((row) => ({ value: `${transactions ? 'payeeId' : 'vendorId'}:${row.id}`, label: row.name }))];
  const active = Object.entries(filters).some(([key, value]) => value && key !== 'currency');
  return (
    <div className="no-print mb-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
        <label className="text-sm text-soft">From<input type="date" className="input mt-1 !text-[0.9375rem] text-ink" value={filters.from ?? ''} max={filters.to || undefined} onChange={(event) => set('from')(event.target.value)} /></label>
        <label className="text-sm text-soft">To<input type="date" className="input mt-1 !text-[0.9375rem] text-ink" value={filters.to ?? ''} min={filters.from || undefined} onChange={(event) => set('to')(event.target.value)} /></label>
        <FilterSelect label="Type" value={filters.type ?? ''} onChange={set('type')} options={any('All types', Object.entries(TYPE_LABEL).filter(([value]) => !transactions || value !== 'other').map(([value, label]) => ({ value, label })))} />
        {show.includes('payee') && <FilterSelect label="Person or vendor" value={payee} options={any('Everyone', payees)} onChange={(value) => {
          const { employeeId: _e, vendorId: _v, payeeId: _p, ...rest } = filters;
          const [key, id] = value.split(':');
          onChange(value ? { ...rest, [key]: id } : rest);
        }} />}
        {show.includes('category') && <FilterSelect label="Category" value={filters.category ?? ''} onChange={set('category')} options={any('All categories', CATEGORIES.map((value) => ({ value, label: value })))} />}
        {show.includes('source') && <FilterSelect label="Source" value={filters.source ?? ''} onChange={set('source')} options={any('All sources', [{ value: 'onchain', label: 'Confirmed on Stellar' }, { value: 'manual', label: 'Entered manually' }, { value: 'sample', label: 'Sample data' }])} />}
        {transactions && <FilterSelect label="Status" value={filters.status ?? ''} onChange={set('status')} options={any('All statuses', ['awaiting_signature', 'submitted', 'confirmed', 'failed', 'expired'].map((value) => ({ value, label: value === 'submitted' ? 'Confirming' : titleCase(value) })))} />}
        <FilterSelect label="Currency" value={filters.currency ?? ''} onChange={set('currency')} options={transactions ? any('All', CURRENCIES.map((value) => ({ value, label: value }))) : CURRENCIES.map((value) => ({ value, label: value }))} />
      </div>
      {active && <button type="button" className="link mt-1 min-h-10 text-sm" onClick={() => onChange(filters.currency ? { currency: filters.currency } : {})}>Clear filters</button>}
    </div>
  );
}
