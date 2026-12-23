'use client';
import { ArrowUp, FileText, Loader2, Paperclip, Plus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PaymentView } from '@/components/payment';
import { ReceiptSummary } from '@/components/receipt';
import { Confirm, Load, Money, Notice, Status, useToast } from '@/components/ui';
import { api, messageOf, type Wire } from '@/lib/api';
import { plural } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { AgentEvent, getConversation, listConversations } from '@/server/agent/agent.service';
import type { getInvoice } from '@/server/services/invoices.service';
import type { getPayroll } from '@/server/services/payroll.service';
import { MAX_UPLOAD_BYTES } from '@/shared/constants';

type Conversation = Wire<Awaited<ReturnType<typeof getConversation>>>;
type Message = Conversation['messages'][number];
type Card = Message['cards'][number];

const TOOL_TEXT: Record<string, string> = {
  get_team_members: 'Looked up the team', get_employee_payment_details: 'Checked pay details', get_organization_balance: 'Read the treasury balance', get_vendors: 'Looked up vendors',
  get_pending_invoices: 'Checked invoices', get_expense_summary: 'Added up spending', get_recent_transactions: 'Read recent transactions', get_payment_status_by_person: 'Checked who has been paid',
  list_payment_requests: 'Checked payments', calculate_payment_batch: 'Checked the batch', create_payroll_draft: 'Prepared a payroll', register_invoice: 'Saved the invoice',
  create_invoice_payment_request: 'Prepared the invoice payment', create_individual_payment_request: 'Prepared the payment', submit_payment_for_approval: 'Sent it for approval',
  get_transaction_status: 'Checked the Stellar ledger', get_receipts: 'Looked up receipts', generate_payment_receipt: 'Opened the receipt', get_my_payments: 'Looked up your payments', get_my_profile: 'Read your profile',
};
const SUGGESTIONS = {
  finance: ['Pay everyone their salaries for this month', 'Show me all unpaid invoices', 'How much have we spent this month?', 'Who has not received their payment this month?'],
  member: ['Show my payments', 'Open my latest receipt'],
};

const CardPanel = ({ children }: { children: ReactNode }) => <div className="panel animate-rise p-4 sm:p-5">{children}</div>;

function PayrollCard({ id, payments }: { id: string; payments: Set<string> }) {
  const resource = useOrgApi<Wire<Awaited<ReturnType<typeof getPayroll>>>>(`/payrolls/${id}`);
  const { mutate } = resource;
  // The draft may have been sent for approval since this card first loaded.
  useEffect(() => { void mutate(); }, [payments.size, mutate]);
  // Once sent for approval, the payment card says all of this and more.
  if (resource.data?.paymentRequestId && payments.has(resource.data.paymentRequestId)) return null;
  return <CardPanel><Load of={resource} rows={2}>{(run) => <div className="flex items-center justify-between gap-3"><div className="min-w-0"><Link href={`/app/payroll/${id}`} className="font-medium hover:underline">{run.title}</Link><p className="text-sm text-soft">{plural(run.employees, 'person', 'people')} · <Money value={run.total} currency={run.currency} /></p></div><Status value={run.status} /></div>}</Load></CardPanel>;
}
function InvoiceCard({ id }: { id: string }) {
  const resource = useOrgApi<Wire<Awaited<ReturnType<typeof getInvoice>>>>(`/invoices/${id}`);
  return <Load of={resource} rows={2}>{(invoice) => <div className="flex items-center justify-between gap-3"><div className="min-w-0"><Link href="/app/invoices" className="font-medium hover:underline">Invoice {invoice.invoiceNumber}</Link><p className="text-sm text-soft">{invoice.vendorName} · <Money value={invoice.amount} currency={invoice.currency} /></p></div><Status value={invoice.status} /></div>}</Load>;
}
function CardView({ card, payments }: { card: Card; payments: Set<string> }) {
  if (card.type === 'payroll') return <PayrollCard id={card.id} payments={payments} />;
  return <CardPanel>{card.type === 'payment' ? <PaymentView id={card.id} inChat /> : card.type === 'invoice' ? <InvoiceCard id={card.id} /> : <ReceiptSummary id={card.id} />}</CardPanel>;
}

function MessageView({ message, cards, payments }: { message: Message; cards: Card[]; payments: Set<string> }) {
  if (message.role === 'user') {
    return <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-navy px-4 py-2.5 text-white">{message.attachmentName && <p className="mb-1 flex items-center gap-1.5 text-sm text-mist"><FileText className="size-4" />{message.attachmentName}</p>}<p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</p></div>;
  }
  return (
    <div className="space-y-3">
      {message.text && <div className="prose-chat [overflow-wrap:anywhere]"><Markdown remarkPlugins={[remarkGfm]} components={{ a: (props) => <a href={props.href} target={props.href?.startsWith('/') ? undefined : '_blank'} rel="noreferrer">{props.children}</a>, img: () => null }}>{message.text}</Markdown></div>}
      {message.tools.length > 0 && <p className="text-sm text-soft">{[...new Set(message.tools)].map((tool) => TOOL_TEXT[tool] ?? tool).join(' · ')}</p>}
      {cards.map((card) => <CardView key={card.id} card={card} payments={payments} />)}
    </div>
  );
}

function Agent() {
  const { path, can, agent } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const history = useOrgApi<Wire<Awaited<ReturnType<typeof listConversations>>>>('/agent/conversations');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [working, setWorking] = useState(false);
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const [attachment, setAttachment] = useState<{ id: string; filename: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages, note]);

  const open = async (id: string) => {
    try {
      const saved = await api<Conversation>('GET', path(`/agent/conversations/${id}`));
      setConversationId(id);
      setMessages(saved.messages);
    } catch (error) { toast(messageOf(error), true); }
  };
  const reset = () => { setConversationId(null); setMessages([]); setAttachment(null); };

  const send = async (question: string) => {
    const content = question.trim();
    if (!content || working) return;
    setWorking(true);
    setNote('Thinking…');
    setText('');
    const file = attachment;
    setAttachment(null);
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', text: content, attachmentName: file?.filename ?? null, cards: [], tools: [] }]);
    const patch = (change: (last: Message) => Message) => setMessages((current) => [...current.slice(0, -1), change(current[current.length - 1])]);
    let id = conversationId;
    try {
      id ??= (await api<{ id: string }>('POST', path('/agent/conversations'))).id;
      setConversationId(id);
      const response = await fetch(`/api/v1${path(`/agent/conversations/${id}/messages`)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: content, attachmentId: file?.id }) });
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => null))?.error?.message ?? 'The agent could not respond.');
      const handle = (event: AgentEvent) => {
        if (event.type === 'step') setMessages((current) => {
          const last = current.at(-1);
          return last?.role === 'assistant' && !last.text && !last.tools.length ? current : [...current, { id: crypto.randomUUID(), role: 'assistant', text: '', attachmentName: null, cards: [], tools: [] }];
        });
        else if (event.type === 'text') { setNote(''); patch((last) => ({ ...last, text: last.text + event.delta })); }
        else if (event.type === 'tool') { setNote('Working…'); patch((last) => ({ ...last, tools: [...last.tools, event.name] })); }
        else if (event.type === 'cards') patch((last) => ({ ...last, cards: event.cards }));
        else if (event.type === 'error') throw new Error(event.message);
      };
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let buffer = ''; ;) {
        const { value, done } = await reader.read();
        buffer += value ?? '';
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) if (line) handle(JSON.parse(line) as AgentEvent);
        if (done) break;
      }
    } catch (error) {
      toast(messageOf(error), true);
      setMessages((current) => current.filter((message) => message.role === 'user' || message.text || message.cards.length || message.tools.length));
    } finally {
      setWorking(false);
      setNote('');
      void history.mutate();
    }
  };

  // A question typed on the overview arrives in the address bar; send it once, then clean up.
  const ask = params.get('ask');
  useEffect(() => {
    if (!ask) return;
    const timer = setTimeout(() => {
      router.replace('/app/agent');
      void send(ask);
    });
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  const upload = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > MAX_UPLOAD_BYTES) return toast('Files can be up to 4 MB.', true);
    setUploading(true);
    try {
      const form = new FormData();
      form.set('file', chosen);
      setAttachment(await api('POST', path('/attachments'), form));
    } catch (error) { toast(messageOf(error), true); } finally { setUploading(false); }
  };

  // The same payment can surface several times in a chat. Show its live card once, below the last
  // words of the latest turn that mentions it.
  const place = new Map<string, { card: Card; messageId: string }>();
  messages.forEach((message, index) => {
    const next = messages.findIndex((later, position) => position > index && later.role === 'user');
    const messageId = messages[(next === -1 ? messages.length : next) - 1].id;
    message.cards.forEach((card) => place.set(card.id, { card, messageId }));
  });
  const payments = new Set([...place.values()].flatMap(({ card }) => (card.type === 'payment' ? [card.id] : [])));
  const finance = can('finance:view');

  return (
    <div className="mx-auto flex h-[calc(100dvh-3.5rem-3.75rem-env(safe-area-inset-bottom))] max-w-3xl flex-col px-4 sm:px-6 lg:h-dvh">
      <div className="flex items-center gap-2 border-b border-line py-3">
        <h1 className="mr-auto text-lg">AI Agent</h1>
        {Boolean(history.data?.length) && <select aria-label="Past conversations" className="input !min-h-11 !w-40 !text-sm sm:!w-56" value={conversationId ?? ''} disabled={working} onChange={(event) => (event.target.value ? open(event.target.value) : reset())}><option value="">New conversation</option>{history.data?.map((row) => <option key={row.id} value={row.id}>{row.title}</option>)}</select>}
        {conversationId && <><button type="button" onClick={reset} disabled={working} aria-label="New conversation" title="New conversation" className="grid size-11 place-items-center rounded-lg text-soft hover:bg-[#e8edf5]"><Plus className="size-5" /></button><button type="button" onClick={() => setDeleting(true)} disabled={working} aria-label="Delete conversation" title="Delete conversation" className="grid size-11 place-items-center rounded-lg text-soft hover:bg-[#e8edf5]"><Trash2 className="size-[18px]" /></button></>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-6">
        {agent.demo && <div className="mb-6"><Notice><b>Demo mode.</b> A script is answering, not an AI model. It understands the example requests. Payments, approvals and Stellar work as normal. To use a real model, run <code className="font-mono">npm run setup</code> and add an OpenRouter key.{can('invoices:manage') && <> You can also attach the <a className="underline" href="/sample-invoice.pdf" download>sample invoice</a>.</>}</Notice></div>}
        {messages.length === 0 ? (
          <div className="flex min-h-[70%] flex-col justify-center">
            <h2 className="text-3xl sm:text-4xl">What do you need done?</h2>
            <p className="mt-2 max-w-md text-soft">{finance ? `${agent.demo ? 'Choose a request, or type one like it.' : 'Ask in your own words.'} I prepare payments and answer questions about your money. Nothing is sent until you approve and sign it.` : 'Ask about your payments and receipts.'}</p>
            <ul className="mt-6 divide-y divide-line border-y border-line">{SUGGESTIONS[finance ? 'finance' : 'member'].map((question) => <li key={question}><button type="button" onClick={() => send(question)} className="flex min-h-13 w-full items-center justify-between gap-3 text-left font-medium hover:text-blue">{question}<ArrowUp className="size-4 rotate-45 text-soft" /></button></li>)}</ul>
          </div>
        ) : <div className="space-y-6">{messages.map((message) => <MessageView key={message.id} message={message} payments={payments} cards={[...place.values()].flatMap((row) => (row.messageId === message.id ? [row.card] : []))} />)}</div>}
        {note && <p role="status" className="mt-4 flex items-center gap-2 text-soft"><Loader2 className="size-4 animate-spin" />{note}</p>}
        <div ref={end} />
      </div>
      <form className="border-t border-line py-3" onSubmit={(event) => { event.preventDefault(); void send(text); }}>
        {attachment && <p className="mb-2 flex items-center gap-2 text-sm"><FileText className="size-4 text-soft" /><span className="truncate">{attachment.filename}</span><button type="button" aria-label="Remove attachment" onClick={() => setAttachment(null)} className="grid size-8 place-items-center"><X className="size-4" /></button></p>}
        <div className="flex items-end gap-2">
          {can('invoices:manage') && <><input ref={file} type="file" hidden accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ''; }} /><button type="button" aria-label="Attach an invoice" title="Attach an invoice" disabled={uploading} onClick={() => file.current?.click()} className="grid size-12 shrink-0 place-items-center rounded-lg text-soft hover:bg-[#e8edf5] disabled:opacity-50">{uploading ? <Loader2 className="size-5 animate-spin" /> : <Paperclip className="size-5" />}</button></>}
          <textarea aria-label="Message" rows={1} value={text} maxLength={4000} placeholder={finance ? 'Pay John $800 for his December work' : 'Ask about your payments'} className="input field-sizing-content !min-h-12 max-h-40 resize-none !py-3" onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(text); } }} />
          <button aria-label="Send" disabled={!text.trim() || working} className="grid size-12 shrink-0 place-items-center rounded-[9px] bg-blue text-white hover:bg-blue-deep disabled:bg-[#9db6ee]"><ArrowUp className="size-5" /></button>
        </div>
      </form>
      {deleting && conversationId && <Confirm danger title="Delete this conversation?" action="Delete conversation" onClose={() => setDeleting(false)} onConfirm={async () => { await api('DELETE', path(`/agent/conversations/${conversationId}`)); reset(); await history.mutate(); }}>Payments you made here are not affected. They stay in your records.</Confirm>}
    </div>
  );
}

export default function AgentPage() {
  return <Suspense><Agent /></Suspense>;
}
