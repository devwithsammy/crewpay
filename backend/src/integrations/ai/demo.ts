/**
 * The demo model: a script, not an AI. It recognises a few requests by keyword and calls the same tools a real
 * model would, so the data, permissions, approvals and Stellar checks behind it are all real. When it does not
 * recognise something it says so. It never guesses at a payment.
 */
import { randomUUID } from 'node:crypto';
import { currentPeriod, periodLabel } from '@crewpay/shared/period';
import { AppError } from '../../http/errors';
import type { InvoiceExtraction } from './extraction';
import type { ModelClient, ModelRequest } from './types';

/** frontend/public/sample-invoice.pdf ends with this marker, which is how the demo knows it. */
const SAMPLE_MARKER = 'crewpay-sample-invoice';
export const SAMPLE_INVOICE: InvoiceExtraction = {
  vendorName: 'Northwind Hosting', invoiceNumber: 'NW-2042', amount: '2.40', statedCurrency: 'USDC', issueDate: '2026-12-20', dueDate: '2027-01-20',
  description: 'Cloud hosting, January 2027', category: 'Infrastructure', walletAddress: null,
};

export function readSampleInvoice(data: Buffer): InvoiceExtraction {
  if (data.includes(SAMPLE_MARKER)) return SAMPLE_INVOICE;
  throw new AppError(422, 'demo_only_sample', 'Demo mode can only read the sample invoice. Enter the details by hand, or add an OpenRouter key to read any document.');
}

// Tool results are read back from saved JSON, so their types are gone by the time they get here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = any;
interface Done { name: string; result: Result; failed: boolean }
interface Move { say?: string; call?: [name: string, input: unknown] }
interface Turn { question: string; words: string; file?: Buffer; attachmentId?: string; done: Done[]; has(tool: string): boolean }

const HELP = `This is demo mode, so I follow a script and only understand a few requests:

- Pay everyone their salaries for this month
- Pay John 1.50 for a design review
- Pay invoice NW-2041
- Show me all unpaid invoices
- How much have we spent this month?
- Who has not received their payment this month?
- What is our balance?
- Show my payments, or open my latest receipt

With an OpenRouter key, a real AI model answers instead and you can ask in your own words.`;

const thisMonth = () => {
  const now = new Date();
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return { from: day(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to: day(now) };
};
const cell = (value: unknown) => String(value).replace(/[|\n]/g, ' ');
const table = (headings: string[], rows: unknown[][]) => [headings, headings.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n');
const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

/** Runs a fixed list of tools one after another. Stops and explains as soon as one of them fails. */
function steps({ done, has }: Turn, plan: ((previous: Result[]) => Move['call'] | string)[], finish: (results: Result[]) => string): Move {
  const last = done.at(-1);
  if (last?.failed) {
    const excluded = last.result.details?.excluded as { name: string; reason: string }[] | undefined;
    return { say: [last.result.error, ...(excluded ?? []).map(({ name, reason }) => `- ${name}: ${reason}`)].join('\n') };
  }
  const results = done.map((step) => step.result);
  const next = plan[done.length];
  if (!next) return { say: finish(results) };
  const move = next(results);
  if (!move || typeof move === 'string') return { say: move || HELP };
  return has(move[0]) ? { call: move } : { say: 'Your role does not allow this. An owner or admin of this organization can do it.' };
}

const submit = (kind: 'payroll' | 'payment') => (results: Result[]): Move['call'] => ['submit_payment_for_approval', { kind, id: results.at(-1).id }];
function awaitingApproval(request: Result, leftOut: { name: string; reason: string }[] = []) {
  const readiness = request.readiness;
  const problems: string[] = readiness
    ? [...readiness.funds.problems, ...readiness.recipients.filter((line: Result) => !line.ok).map((line: Result) => `${line.name}: ${line.problem}`)]
    : ['The Stellar network could not be reached, so wallets and funds have not been checked yet.'];
  return [
    `**${request.title}** is ready to review: ${request.total} ${request.currency} to ${people(request.lines.length)}.`,
    leftOut.length ? `Left out:\n${leftOut.map(({ name, reason }) => `- ${name}: ${reason}`).join('\n')}` : '',
    problems.length ? `Before it can be paid:\n${problems.map((problem) => `- ${problem}`).join('\n')}` : '',
    'Nothing has been sent. Check it on the card, approve it, then sign it with the treasury wallet.',
  ].filter(Boolean).join('\n\n');
}

function payroll(turn: Turn): Move {
  const now = new Date();
  const month = now.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long' }).toLowerCase();
  const otherMonth = turn.words.match(/\b(january|february|march|april|june|july|august|september|october|november|december|(?:last|next) month)\b/)?.[0];
  // Anything beyond the plain request would be ignored by a script, and ignoring part of a payment request is not safe.
  if ((otherMonth && otherMonth !== month) || /\b(except|exclud\w*|without|not|but|only|just|bonus\w*|deduct\w*|weekly|half|extra|plus)\b|\d/.test(turn.words.replace(String(now.getUTCFullYear()), ''))) {
    return { say: 'In demo mode I can only prepare the full regular payroll for this month. For anything else, use **Payroll → New payroll**, where you can change each person.' };
  }
  return steps(turn, [() => ['create_payroll_draft', { frequency: 'monthly', period: currentPeriod('monthly') }], submit('payroll')], ([draft, request]) => awaitingApproval(request, draft.excluded));
}

function payInvoice(turn: Turn): Move {
  return steps(turn, [
    () => ['get_pending_invoices', { status: 'draft' }],
    ([found]) => {
      const matches = found.invoices.filter((invoice: Result) => turn.words.includes(invoice.invoiceNumber.toLowerCase()) || turn.words.includes(invoice.vendorName.toLowerCase()));
      if (matches.length === 1) return ['create_invoice_payment_request', { invoiceId: matches[0].id }];
      return found.count ? `Which invoice should I prepare? Say "Pay invoice" and its number.\n\n${invoiceTable(found.invoices)}` : 'There are no invoices waiting for a payment request.';
    },
    submit('payment'),
  ], (results) => awaitingApproval(results.at(-1)));
}
const invoiceTable = (rows: Result[]) => table(['Invoice', 'Vendor', 'Amount', 'Due'], rows.map((row) => [row.invoiceNumber, row.vendorName, `${row.amount} ${row.currency}`, `${row.dueDate.slice(0, 10)}${row.overdue ? ' (overdue)' : ''}`]));

const PAY_PERSON = /^(?:please )?(?:pay|send)\s+(.+?)\s+\$?(\d[\d,]*(?:\.\d+)?)\s*(usdc|xlm|dollars)?(?:\s+(?:for|as)\s+(.+?))?[.!]?$/i;
function payPerson(turn: Turn, [, name, amount, unit, purpose]: RegExpMatchArray): Move {
  const matchedTeam = (results: Result[]) => results[0].people.filter((person: Result) => person.status === 'active');
  return steps(turn, [
    () => ['get_team_members', { name }],
    (results) => {
      const found = matchedTeam(results);
      if (!found.length) return `I could not find an active team member called ${name}.`;
      if (found.length > 1) return `More than one person matches ${name}: ${found.map((person: Result) => person.fullName).join(', ')}. Use the full name.`;
      return ['create_individual_payment_request', {
        payeeType: 'employee', payeeId: found[0].id, amount: amount.replaceAll(',', ''), currency: unit?.toLowerCase() === 'xlm' ? 'XLM' : 'USDC', purpose: (purpose ?? 'One-off payment').slice(0, 200),
      }];
    },
    submit('payment'),
  ], (results) => awaitingApproval(results.at(-1)));
}

function saveSampleInvoice(turn: Turn): Move {
  try {
    const { vendorName, invoiceNumber, amount, issueDate, dueDate, description, category } = readSampleInvoice(turn.file!);
    return steps(turn, [
      () => ['get_vendors', { name: vendorName }],
      ([vendors]) => vendors.length
        ? ['register_invoice', { vendorId: vendors[0].id, invoiceNumber, amount, currency: 'USDC', issueDate, dueDate, description, category, attachmentId: turn.attachmentId }]
        : `This invoice is from ${vendorName}, which is not a saved vendor. Add the vendor first, so that a person checks the wallet address.`,
    ], ([, invoice]) => `Saved invoice **${invoice.invoiceNumber}** from ${invoice.vendorName} for ${invoice.amount} ${invoice.currency}, due ${invoice.dueDate.slice(0, 10)}. To pay it, say "Pay invoice ${invoice.invoiceNumber}".`);
  } catch (error) {
    return { say: (error as Error).message };
  }
}

function decide(turn: Turn): Move {
  const { words } = turn;
  if (turn.file) return saveSampleInvoice(turn);
  const pays = /^(please )?(pay|send|run|prepare)\b/.test(words);
  const person = turn.question.match(PAY_PERSON);

  if (pays && /\binvoice\b/.test(words)) return payInvoice(turn);
  if (pays && /\b(everyone|everybody|payroll|salaries|the team)\b/.test(words)) return payroll(turn);
  if (person) return payPerson(turn, person);
  if (pays) return { say: HELP };

  if (/\breceipts?\b/.test(words)) {
    return steps(turn, [
      () => ['get_receipts', { limit: 1 }],
      ([receipts]) => receipts.length ? ['generate_payment_receipt', { receipt: receipts[0].id }] : 'There are no receipts yet. One is issued for each payment confirmed on Stellar.',
    ], ([, receipt]) => `Here is the latest receipt, ${receipt.number}.`);
  }
  if (/\bmy (payments?|pay)\b/.test(words)) {
    return steps(turn, [() => ['get_my_payments', {}]], ([rows]) => rows.length
      ? table(['Date', 'For', 'Amount'], rows.slice(0, 20).map((row: Result) => [row.date.slice(0, 10), row.description, `${row.amount} ${row.currency}`]))
      : 'You have no confirmed payments yet.');
  }
  if (/\binvoices?\b/.test(words)) {
    const overdue = /\boverdue\b/.test(words);
    return steps(turn, [() => ['get_pending_invoices', { status: overdue ? 'overdue' : 'unpaid' }]], ([found]) => found.count
      ? `${found.count} ${overdue ? 'overdue' : 'unpaid'}, ${found.totals.USDC} USDC${found.totals.XLM === '0.00' ? '' : ` and ${found.totals.XLM} XLM`} in total.\n\n${invoiceTable(found.invoices)}`
      : `There are no ${overdue ? 'overdue' : 'unpaid'} invoices.`);
  }
  if (/\b(who|anyone)\b.*\b(paid|payment|received)\b/.test(words)) {
    const { from, to } = thisMonth();
    return steps(turn, [() => ['get_payment_status_by_person', { from, to }]], ([rows]) => {
      const waiting = rows.filter((row: Result) => !row.paid);
      return waiting.length
        ? `${people(waiting.length)} of ${rows.length} received no confirmed payment in ${periodLabel('monthly', currentPeriod('monthly'))}:\n\n${table(['Name', 'Regular pay'], waiting.map((row: Result) => [row.name, row.expected]))}`
        : 'Everyone on the active team has received a confirmed payment this month.';
    });
  }
  if (/\b(spen[dt]|spending|expenses?)\b/.test(words)) {
    return steps(turn, [() => ['get_expense_summary', thisMonth()]], ([report]) => `Spending so far in ${periodLabel('monthly', currentPeriod('monthly'))} is **${report.total} USDC**: ${report.payroll} on payroll, ${report.vendors} on vendors and ${report.other} on other things.\n\nConfirmed on Stellar: ${report.verified}. Entered by hand: ${report.manual}. Sample data: ${report.sample}.`);
  }
  if (/\b(balance|treasury|funds)\b/.test(words)) {
    return steps(turn, [() => ['get_organization_balance', {}]], ([treasury]) => !treasury.wallets.length
      ? 'No treasury wallet is connected yet. An owner can connect one in **Settings**.'
      : treasury.totals ? `The treasury holds **${treasury.totals.USDC} USDC** and **${treasury.totals.XLM} XLM** on ${treasury.network.label}.` : 'The Stellar network could not be reached, so I cannot read the balance right now.');
  }
  return { say: HELP };
}

/** Everything since the person last spoke: their words, any file, and the tools already run for them. */
function readTurn({ messages, tools }: ModelRequest): Turn {
  const start = messages.findLastIndex((message) => message.role === 'user' && message.content.some((block) => block.type === 'text'));
  const spoken = messages[start].content;
  const texts = spoken.flatMap((block) => (block.type === 'text' ? [block.text] : []));
  const question = texts.at(-1)!.trim();
  const file = spoken.find((block) => block.type === 'file');
  const names = new Map<string, string>();
  const done: Done[] = [];
  for (const block of messages.slice(start + 1).flatMap((message) => [...message.content])) {
    if (block.type === 'tool_use') names.set(block.id, block.name);
    if (block.type === 'tool_result') done.push({ name: names.get(block.tool_use_id) ?? '', result: JSON.parse(block.content), failed: Boolean(block.is_error) });
  }
  return {
    question, words: question.toLowerCase(), done, file: file && Buffer.from(file.data, 'base64'),
    attachmentId: texts.length > 1 ? texts[0].match(/\(attachmentId ([a-f0-9]{24})\)/)?.[1] : undefined,
    has: (name) => tools.some((tool) => tool.name === name),
  };
}

export const demoModel: ModelClient = {
  async complete(request) {
    const { say, call } = decide(readTurn(request));
    if (call) return { content: [{ type: 'tool_use', id: `demo_${randomUUID()}`, name: call[0], input: call[1] }], stopReason: 'tool_use' };
    request.onText?.(say!);
    return { content: [{ type: 'text', text: say! }], stopReason: 'end_turn' };
  },
};
