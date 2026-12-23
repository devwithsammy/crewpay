'use client';
import { FileText, Plus, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { PayDialog, VENDOR_CATEGORIES, VendorDialog, type Vendor } from '@/components/people-forms';
import { AmountInput, Button, ButtonLink, DataTable, Dialog, Empty, Form, Input, Load, Money, Notice, PageHeader, Panel, Select, Status, TextArea, useAction } from '@/components/ui';
import { api, messageOf, type Wire } from '@/lib/api';
import { calendarDate, shortAddress } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { InvoiceExtraction } from '@/server/integrations/ai/client';
import type { getInvoice } from '@/server/services/invoices.service';
import { CURRENCIES, MAX_UPLOAD_BYTES } from '@/shared/constants';

type Invoice = Wire<Awaited<ReturnType<typeof getInvoice>>>;
const FILTERS = [['', 'All'], ['unpaid', 'Unpaid'], ['overdue', 'Overdue'], ['paid', 'Paid']] as const;

function InvoiceDialog({ invoice, vendors, onClose, onSaved, onNewVendor }: { invoice?: Invoice; vendors: Vendor[]; onClose: () => void; onSaved: () => unknown; onNewVendor: () => void }) {
  const { path, agent } = useSession();
  const picker = useRef<HTMLInputElement>(null);
  const [document, setDocument] = useState<{ id: string; filename: string } | null>(invoice?.attachmentId ? { id: invoice.attachmentId, filename: 'Attached document' } : null);
  const [note, setNote] = useState<{ tone: 'info' | 'wait' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Remounts the fields when a document fills them in.
  const [fill, setFill] = useState<{ version: number; values: Partial<Record<keyof InvoiceExtraction | 'vendorId' | 'currency', string>> }>({ version: 0, values: {} });

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) return setNote({ tone: 'bad', text: 'Files can be up to 4 MB.' });
    setBusy(true);
    setNote(null);
    try {
      const form = new FormData();
      form.set('file', file);
      const saved = await api<{ id: string; filename: string }>('POST', path('/attachments'), form);
      setDocument(saved);
      const found = await api<InvoiceExtraction>('POST', path(`/attachments/${saved.id}/extract`));
      const vendor = found.vendorName && vendors.find((row) => row.name.toLowerCase() === found.vendorName!.toLowerCase());
      const values = Object.fromEntries(Object.entries(found).filter(([, value]) => value)) as typeof fill.values;
      setFill((current) => ({ version: current.version + 1, values: { ...values, ...(vendor && { vendorId: vendor.id }) } }));
      const problems = [
        found.vendorName && !vendor && `“${found.vendorName}” is not a saved vendor yet.`,
        found.statedCurrency && !['USD', 'USDC', 'XLM'].includes(found.statedCurrency.toUpperCase()) && `The invoice is in ${found.statedCurrency}. Convert the amount yourself.`,
        vendor && found.walletAddress && vendor.walletAddress && found.walletAddress !== vendor.walletAddress && 'The wallet address printed on this invoice does not match the one saved for this vendor. Check with them before paying.',
      ].filter(Boolean);
      setNote({ tone: problems.length ? 'wait' : 'info', text: [agent.demo ? 'Demo mode filled in the sample invoice’s details.' : 'We filled in what we could read. Check every field.', ...problems].join(' ') });
    } catch (error) {
      setNote({ tone: 'bad', text: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };
  const pick = <K extends string>(key: K, saved: string | null | undefined) => (fill.values as Record<string, string>)[key] ?? saved ?? undefined;

  return (
    <Dialog wide title={invoice ? `Edit invoice ${invoice.invoiceNumber}` : 'Add an invoice'} onClose={onClose}>
      <input ref={picker} type="file" hidden accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} />
      <button type="button" disabled={busy} onClick={() => picker.current?.click()} className="mb-4 flex min-h-16 w-full items-center gap-3 rounded-xl border border-dashed border-[#aebbd0] px-4 text-left hover:border-blue hover:bg-wash disabled:opacity-60">
        {document ? <FileText className="size-5 text-soft" /> : <Upload className="size-5 text-soft" />}
        <span className="min-w-0"><span className="block truncate font-medium">{busy ? 'Reading the document…' : document?.filename ?? 'Upload the invoice'}</span><span className="text-sm text-soft">{document ? 'Choose a different file' : `PDF or photo, up to 4 MB.${agent.demo ? '' : ' We fill in the details for you.'}`}</span></span>
      </button>
      {agent.demo && !document && <p className="mb-4 text-sm text-soft">Demo mode reads only the <a className="link" href="/sample-invoice.pdf" download>sample invoice</a>. Download it, then upload it here.</p>}
      {note && <div className="mb-4"><Notice tone={note.tone}>{note.text}</Notice></div>}
      <Form key={fill.version} submit={invoice ? 'Save invoice' : 'Add invoice'} disabled={busy} onCancel={onClose} onSubmit={async (values) => {
        await api(invoice ? 'PUT' : 'POST', path(invoice ? `/invoices/${invoice.id}` : '/invoices'), { ...values, attachmentId: document?.id });
        await onSaved();
        onClose();
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Select label="Vendor" name="vendorId" defaultValue={pick('vendorId', invoice?.vendorId) ?? ''} options={[{ value: '', label: 'Choose a vendor' }, ...vendors.map((vendor) => ({ value: vendor.id, label: vendor.name }))]} /><button type="button" className="link min-h-9 text-sm" onClick={onNewVendor}>Add a new vendor</button></div>
          <Input label="Invoice number" name="invoiceNumber" defaultValue={pick('invoiceNumber', invoice?.invoiceNumber)} maxLength={60} />
          <AmountInput label="Amount due" name="amount" defaultValue={pick('amount', invoice?.amount)} />
          <Select label="Currency" name="currency" defaultValue={invoice?.currency ?? (fill.values.statedCurrency === 'XLM' ? 'XLM' : 'USDC')} options={CURRENCIES} />
          <Input label="Invoice date" name="issueDate" type="date" optional defaultValue={pick('issueDate', invoice?.issueDate?.slice(0, 10))} />
          <Input label="Due date" name="dueDate" type="date" defaultValue={pick('dueDate', invoice?.dueDate.slice(0, 10))} />
          <Select className="sm:col-span-2" label="Category" name="category" defaultValue={pick('category', invoice?.category) ?? 'Software'} options={VENDOR_CATEGORIES} />
          <TextArea className="sm:col-span-2" label="Description" name="description" optional defaultValue={pick('description', invoice?.description)} maxLength={500} />
        </div>
      </Form>
    </Dialog>
  );
}

export default function InvoicesPage() {
  const { can, path } = useSession();
  const router = useRouter();
  const { busy, run } = useAction();
  const [filter, setFilter] = useState('');
  const invoices = useOrgApi<Invoice[]>(`/invoices${filter && `?status=${filter}`}`);
  const vendors = useOrgApi<Vendor[]>('/vendors');
  const [editing, setEditing] = useState<Invoice | 'new' | null>(null);
  const [vendor, setVendor] = useState<Vendor | 'new' | null>(null);
  const [paying, setPaying] = useState<Vendor | null>(null);
  const manage = can('invoices:manage');
  const pay = (invoice: Invoice) => run(invoice.id, async () => router.push(`/app/payments/${(await api<{ id: string }>('POST', path(`/invoices/${invoice.id}/request-payment`))).id}`));
  return (
    <>
      <PageHeader title="Invoices" action={manage && <><Button variant="secondary" onClick={() => setVendor('new')}>Add vendor</Button><Button onClick={() => setEditing('new')}><Plus className="size-4" />Add invoice</Button></>}>What you owe vendors, from first draft to receipt.</PageHeader>
      <Panel flush>
        <div role="group" aria-label="Filter invoices" className="flex gap-1 overflow-x-auto border-b border-line p-2 sm:px-4">{FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className="min-h-10 rounded-lg px-3.5 text-sm font-medium text-soft hover:bg-wash aria-pressed:bg-blue-wash aria-pressed:text-blue-deep">{label}</button>)}</div>
        <Load of={invoices}>{(rows) => rows.length ? <DataTable caption="Invoices" rows={rows} columns={[
          { head: 'Invoice', lead: true, cell: (row) => <><span className="font-medium">{row.vendorName}</span><span className="block text-sm font-normal text-soft">{row.invoiceNumber}{row.attachmentId && <> · <a className="link" href={`/api/v1${path(`/attachments/${row.attachmentId}`)}`} target="_blank" rel="noreferrer">Document</a></>}</span></> },
          { head: 'Category', cell: (row) => row.category }, { head: 'Due', cell: (row) => calendarDate(row.dueDate) },
          { head: 'Status', cell: (row) => <span className="inline-flex flex-wrap justify-end gap-1 md:justify-start"><Status value={row.status} />{row.overdue && <Status value="overdue" />}</span> },
          { head: 'Amount', right: true, cell: (row) => <Money value={row.amount} currency={row.currency} className="font-medium" /> },
          { head: 'Action', right: true, cell: (row) => row.paymentRequestId && row.status !== 'rejected' ? <ButtonLink small variant="quiet" href={`/app/payments/${row.paymentRequestId}`}>View payment</ButtonLink> : manage ? <span className="inline-flex gap-1"><Button small variant="quiet" onClick={() => setEditing(row)}>Edit</Button>{row.status === 'draft' && <Button small variant="secondary" busy={busy === row.id} onClick={() => pay(row)}>Request payment</Button>}</span> : null },
        ]} /> : <Empty title={filter ? 'Nothing here' : 'No invoices yet'}>{filter ? 'No invoices match this filter.' : 'Add an invoice by hand or upload the document.'}</Empty>}</Load>
      </Panel>
      <Panel title="Vendors" flush className="mt-6"><Load of={vendors}>{(rows) => rows.length ? <DataTable caption="Vendors" rows={rows} columns={[
        { head: 'Vendor', lead: true, cell: (row) => <span className="font-medium">{row.name}</span> }, { head: 'Category', cell: (row) => row.category },
        { head: 'Wallet', cell: (row) => row.walletAddress ? <span className="font-mono text-[0.8125rem]">{shortAddress(row.walletAddress)}</span> : <span className="text-wait">Missing</span> }, { head: 'Status', cell: (row) => <Status value={row.status} /> },
        ...(manage ? [{ head: 'Action', right: true, cell: (row: Vendor) => <span className="inline-flex gap-1"><Button small variant="quiet" onClick={() => setVendor(row)}>Edit</Button>{row.walletAddress && row.status === 'active' && <Button small variant="secondary" onClick={() => setPaying(row)}>Pay</Button>}</span> }] : []),
      ]} /> : <Empty title="No vendors yet">Vendors are the businesses that send you invoices.</Empty>}</Load></Panel>
      {editing && vendors.data && <InvoiceDialog invoice={editing === 'new' ? undefined : editing} vendors={vendors.data.filter((row) => row.status === 'active')} onClose={() => setEditing(null)} onSaved={() => invoices.mutate()} onNewVendor={() => setVendor('new')} />}
      {vendor && <VendorDialog vendor={vendor === 'new' ? undefined : vendor} onClose={() => setVendor(null)} onSaved={() => vendors.mutate()} />}
      {paying && <PayDialog payee={{ type: 'vendor', id: paying.id, name: paying.name }} onClose={() => setPaying(null)} onCreated={(id) => router.push(`/app/payments/${id}`)} />}
    </>
  );
}
