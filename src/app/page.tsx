import { ArrowRight, Check } from 'lucide-react';
import { Logo } from '@/components/logo';
import { ButtonLink } from '@/components/ui';

const STEPS = [
  ['Ask', 'Say what you need in plain words. The agent finds the people, amounts and invoices, and asks when something is unclear.'],
  ['Approve', 'Check every name, amount and wallet first. Your approval rules are enforced on the server, for people and for the agent.'],
  ['Sign', 'You sign in your own Stellar wallet. CrewPay never sees or stores your secret key.'],
  ['Verify', 'Each payment is looked up on the ledger. Only then do receipts, expenses and reports update.'],
];
const FEATURES = [
  ['Payroll in one signature', 'Pay up to 100 people in a single Stellar transaction. Bonuses, deductions and missing wallets are checked before you sign.'],
  ['Invoices, from upload to paid', 'Add a PDF or a photo, confirm the details, and pay the vendor in USDC or XLM.'],
  ['A receipt for everyone', 'Every person gets their own receipt with a link to the transaction. Share it, print it or save the PDF.'],
  ['Spending you can prove', 'Reports show what is confirmed on Stellar and what was entered by hand, so the two are never confused.'],
];

export default function LandingPage() {
  return (
    <>
      <div className="on-navy overflow-hidden bg-navy text-white">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8"><Logo light /><nav className="flex items-center gap-1"><a href="/login" className="inline-flex min-h-11 items-center px-3 font-medium text-mist hover:text-white">Sign in</a><ButtonLink href="/register">Get started</ButtonLink></nav></header>
        <main className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-12 pb-20 sm:px-8 lg:grid-cols-[1.15fr_1fr] lg:pt-20 lg:pb-28">
          <div>
            <h1 className="text-[clamp(2.4rem,7.5vw,3.6rem)] leading-[1.04] tracking-[-0.035em]">Your team’s finance department, powered by Stellar</h1>
            <p className="mt-6 max-w-lg text-lg text-mist">Run payroll, pay vendors and track spending by asking for it. You approve, you sign, and everyone gets a receipt they can check.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3"><ButtonLink href="/register" className="!min-h-13 !px-6 text-base">Create your workspace <ArrowRight className="size-4" /></ButtonLink></div>
          </div>
          <figure className="rounded-2xl border border-navy-3 bg-navy-2 p-5 sm:p-6">
            <figcaption className="mb-4 text-sm text-mist">Example</figcaption>
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-blue px-4 py-2.5">Pay everyone their salaries for this month</p>
            <div className="mt-4 rounded-xl bg-white p-4 text-ink sm:p-5">
              <p className="text-sm text-soft">Monthly payroll, 5 people</p><p className="text-3xl font-semibold tracking-tight">1,350.00 <span className="text-lg font-normal text-soft">USDC</span></p>
              <ol className="mt-4 space-y-2.5">{[['Prepared', 'All 5 wallets can receive USDC'], ['Approved', 'By the owner'], ['Signed', 'In your wallet'], ['Confirmed', 'Found on the Stellar ledger']].map(([title, note]) => <li key={title} className="flex items-center gap-3"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-good-wash text-good"><Check className="size-3.5" strokeWidth={3} /></span><span className="font-medium">{title}</span><span className="ml-auto text-right text-sm text-soft">{note}</span></li>)}</ol>
            </div>
          </figure>
        </main>
      </div>
      <section className="mx-auto max-w-6xl px-5 py-20 sm:px-8" aria-labelledby="how">
        <h2 id="how" className="max-w-xl text-3xl sm:text-4xl">The agent does the paperwork. You keep the keys.</h2>
        <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">{STEPS.map(([title, text], index) => <li key={title} className="border-t-2 border-blue pt-4"><h3 className="text-lg">{index + 1}. {title}</h3><p className="mt-1.5 text-soft">{text}</p></li>)}</ol>
      </section>
      <section className="border-t border-line bg-white"><div className="mx-auto max-w-6xl px-5 py-20 sm:px-8"><h2 className="text-3xl sm:text-4xl">One place for what goes out</h2><dl className="mt-10 grid gap-x-12 gap-y-9 sm:grid-cols-2">{FEATURES.map(([title, text]) => <div key={title}><dt className="text-lg font-semibold tracking-tight">{title}</dt><dd className="mt-1.5 max-w-md text-soft">{text}</dd></div>)}</dl></div></section>
      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-soft sm:px-8"><Logo /><p>Runs on Stellar Testnet by default. Test funds have no real value.</p></footer>
    </>
  );
}
