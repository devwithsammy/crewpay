'use client';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import type { Wire } from '@/lib/api';
import type { employeeDto } from '@/server/services/employees.service';
import type { vendorDto } from '@/server/services/vendors.service';
import { CATEGORIES, CURRENCIES, PAYROLL_CATEGORY } from '@/shared/constants';
import { useState } from 'react';
import { AmountInput, Dialog, Form, Input, Notice, Select, TextArea } from './ui';

export type Employee = Wire<ReturnType<typeof employeeDto>>;
export type Vendor = Wire<ReturnType<typeof vendorDto>>;
const STATUSES = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }];
export const VENDOR_CATEGORIES = CATEGORIES.filter((category) => category !== PAYROLL_CATEGORY && category !== 'Bonuses');

export function EmployeeDialog({ employee, onClose, onSaved }: { employee?: Employee; onClose: () => void; onSaved: () => unknown }) {
  const { path } = useSession();
  return (
    <Dialog wide title={employee ? `Edit ${employee.fullName}` : 'Add a team member'} onClose={onClose}>
      <Form submit={employee ? 'Save changes' : 'Add to team'} onCancel={onClose} onSubmit={async (values) => {
        await api(employee ? 'PUT' : 'POST', path(employee ? `/employees/${employee.id}` : '/employees'), values);
        await onSaved();
        onClose();
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Full name" name="fullName" defaultValue={employee?.fullName} maxLength={120} autoComplete="off" />
          <Input label="Email" name="email" type="email" defaultValue={employee?.email} autoComplete="off" />
          <Input label="Job title" name="jobTitle" defaultValue={employee?.jobTitle} maxLength={120} />
          <Input label="Department" name="department" optional defaultValue={employee?.department ?? ''} maxLength={80} />
          <Select label="Employment type" name="employmentType" defaultValue={employee?.employmentType} options={[{ value: 'employee', label: 'Employee' }, { value: 'contractor', label: 'Contractor' }]} />
          <Select label="Paid" name="frequency" defaultValue={employee?.frequency} options={[{ value: 'monthly', label: 'Monthly' }, { value: 'weekly', label: 'Weekly' }, { value: 'one_time', label: 'One-time' }]} />
          <AmountInput label="Pay per period" name="amount" defaultValue={employee?.amount} />
          <Select label="Currency" name="currency" defaultValue={employee?.currency} options={CURRENCIES} />
          <Input className="sm:col-span-2" label="Stellar wallet address" name="walletAddress" optional placeholder="G…" defaultValue={employee?.walletAddress ?? ''} autoComplete="off" spellCheck={false} hint="The public address, starting with G. They can also add it themselves after you invite them." />
          {employee && <Select label="Status" name="status" defaultValue={employee.status} options={STATUSES} />}
          <Input className={employee ? '' : 'sm:col-span-2'} label="Payment description" name="paymentDescription" optional defaultValue={employee?.paymentDescription ?? ''} maxLength={200} />
          <TextArea className="sm:col-span-2" label="Notes" name="notes" optional defaultValue={employee?.notes ?? ''} maxLength={1000} hint="Only your finance team sees these." />
        </div>
      </Form>
    </Dialog>
  );
}

export function VendorDialog({ vendor, onClose, onSaved }: { vendor?: Vendor; onClose: () => void; onSaved: (vendor: Vendor) => unknown }) {
  const { path } = useSession();
  return (
    <Dialog title={vendor ? `Edit ${vendor.name}` : 'Add a vendor'} onClose={onClose}>
      <Form submit={vendor ? 'Save changes' : 'Add vendor'} onCancel={onClose} onSubmit={async (values) => {
        await onSaved(await api<Vendor>(vendor ? 'PUT' : 'POST', path(vendor ? `/vendors/${vendor.id}` : '/vendors'), values));
        onClose();
      }}>
        <Input label="Vendor name" name="name" defaultValue={vendor?.name} maxLength={120} />
        <Input label="Email" name="email" type="email" optional defaultValue={vendor?.email ?? ''} />
        <Select label="Category" name="category" defaultValue={vendor?.category ?? 'Software'} options={VENDOR_CATEGORIES} />
        <Input label="Stellar wallet address" name="walletAddress" optional placeholder="G…" defaultValue={vendor?.walletAddress ?? ''} autoComplete="off" spellCheck={false} hint="Confirm this with the vendor directly, not from an email or an invoice alone." />
        {vendor && <Select label="Status" name="status" defaultValue={vendor.status} options={STATUSES} />}
        <TextArea label="Notes" name="notes" optional defaultValue={vendor?.notes ?? ''} maxLength={1000} />
      </Form>
    </Dialog>
  );
}

/** Pay one person or vendor outside payroll and invoices. */
export function PayDialog({ payee, onClose, onCreated }: { payee: { type: 'employee' | 'vendor'; id: string; name: string; amount?: string; currency?: string; description?: string | null }; onClose: () => void; onCreated: (id: string) => void }) {
  const { path } = useSession();
  const [warning, setWarning] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  return (
    <Dialog title={`Pay ${payee.name}`} onClose={onClose}>
      <Form submit={warning ? 'Pay again anyway' : 'Prepare payment'} onCancel={onClose} onSubmit={async (values) => {
        try {
          const { id } = await api<{ id: string }>('POST', path('/payment-requests'), { ...values, payeeType: payee.type, payeeId: payee.id, confirmDuplicate: Boolean(warning) }, { 'idempotency-key': key });
          await api('POST', path(`/payment-requests/${id}/submit`));
          onCreated(id);
        } catch (error) {
          if ((error as { code?: string }).code !== 'possible_duplicate') throw error;
          setWarning((error as Error).message);
        }
      }}>
        <div className="grid grid-cols-[1fr_7.5rem] gap-3">
          <AmountInput label="Amount" name="amount" defaultValue={payee.amount} onChange={() => setWarning(null)} />
          <Select label="Currency" name="currency" defaultValue={payee.currency ?? 'USDC'} options={CURRENCIES} />
        </div>
        <Input label="What is this for?" name="purpose" defaultValue={payee.description ?? ''} placeholder="December bonus" maxLength={200} hint="Shown on the receipt." />
        <Select label="Category" name="category" defaultValue={payee.type === 'employee' ? 'Contractors' : 'Operations'} options={CATEGORIES} />
        {warning && <Notice tone="wait">{warning}</Notice>}
      </Form>
    </Dialog>
  );
}
