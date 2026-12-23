'use client';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { api, messageOf } from '@/lib/api';
import { useSession } from '@/lib/session';
import { requestAddress, signWithWallet, WALLET_NAMES, type SignRequest, type WalletProvider } from '@/lib/wallet';
import { CopyButton, Dialog, Form, Input, Notice, TextArea } from './ui';

/** Sign anywhere: copy the unsigned transaction out, paste the signed one back. */
export function ManualSigning({ request, submit, onSigned, onCancel }: { request: SignRequest; submit: string; onSigned: (xdr: string) => Promise<unknown>; onCancel: () => void }) {
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-soft">
        <li>Copy the transaction below.</li>
        <li>Sign it in any Stellar wallet or in <a className="link inline-flex items-center gap-1" href="https://lab.stellar.org/transaction/sign" target="_blank" rel="noreferrer">Stellar Lab <ExternalLink className="size-3.5" /></a>. Do not submit it there.</li>
        <li>Paste the signed version here.</li>
      </ol>
      <div className="flex items-start gap-1 rounded-lg border border-line bg-wash p-3"><code className="max-h-24 min-w-0 flex-1 overflow-y-auto font-mono text-xs break-all">{request.xdr}</code><CopyButton value={request.xdr} label="Copy transaction" /></div>
      <Form submit={submit} onCancel={onCancel} onSubmit={({ signedXdr }) => onSigned(signedXdr)}>
        <TextArea label="Signed transaction" name="signedXdr" className="[&_textarea]:font-mono [&_textarea]:text-xs" spellCheck={false} />
      </Form>
    </div>
  );
}

/** Links a wallet after it signs a harmless message-like transaction, proving who controls it. */
export function ConnectWallet({ purpose, onClose, onConnected }: { purpose: 'treasury' | 'personal'; onClose: () => void; onConnected: () => void }) {
  const { path, network } = useSession();
  const [busy, setBusy] = useState<WalletProvider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState<'address' | { request: SignRequest; label: string } | null>(null);

  const challenge = async (address: string) => {
    const { xdr, networkPassphrase } = await api<{ xdr: string; networkPassphrase: string }>('POST', path('/wallets/challenge'), { address });
    return { xdr, networkPassphrase, address };
  };
  const finish = async (provider: WalletProvider, address: string, signedXdr: string, label?: string) => {
    await api('POST', path(purpose === 'treasury' ? '/wallets' : '/me/wallet'), { provider, address, signedXdr, ...(label && { label }) });
    onConnected();
    onClose();
  };
  const connect = async (provider: 'freighter' | 'albedo') => {
    setBusy(provider);
    setError(null);
    try {
      const { network: details } = purpose === 'treasury'
        ? await api<{ network: { passphrase: string } }>('GET', path('/wallets'))
        : { network: { passphrase: PASSPHRASES[network.id] } };
      const address = await requestAddress(provider, details.passphrase);
      const request = await challenge(address);
      await finish(provider, address, await signWithWallet(provider, request));
    } catch (thrown) {
      setError(messageOf(thrown));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog title={purpose === 'treasury' ? 'Connect treasury wallet' : 'Connect your wallet'} onClose={onClose}>
      {manual === 'address' ? (
        <Form submit="Continue" onCancel={() => setManual(null)} onSubmit={async ({ address, label }) => setManual({ request: await challenge(address.trim()), label })}>
          {purpose === 'treasury' && <Input label="Wallet name" name="label" defaultValue="Treasury" maxLength={60} />}
          <Input label="Public address" name="address" placeholder="G…" autoComplete="off" spellCheck={false} hint="Starts with G. Never enter a secret key." />
        </Form>
      ) : manual ? (
        <ManualSigning request={manual.request} submit="Connect wallet" onCancel={() => setManual('address')} onSigned={(xdr) => finish('manual', manual.request.address, xdr, manual.label)} />
      ) : (
        <div className="space-y-4">
          <p className="text-soft">Your wallet will ask you to sign a small check that proves the wallet is yours. It moves no money, and CrewPay never sees your secret key.</p>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="grid gap-2">
            {([['freighter', 'Browser extension for desktop'], ['albedo', 'Works in any browser, including phones']] as const).map(([provider, note]) => (
              <button key={provider} type="button" disabled={Boolean(busy)} onClick={() => connect(provider)} className="flex min-h-16 items-center justify-between gap-3 rounded-xl border border-line px-4 text-left hover:border-blue hover:bg-wash disabled:opacity-60">
                <span><span className="block font-medium">{WALLET_NAMES[provider]}</span><span className="text-sm text-soft">{note}</span></span>
                {busy === provider && <span className="text-sm text-soft">Check your wallet…</span>}
              </button>
            ))}
            <button type="button" disabled={Boolean(busy)} onClick={() => setManual('address')} className="flex min-h-16 items-center rounded-xl border border-line px-4 py-2.5 text-left hover:border-blue hover:bg-wash disabled:opacity-60">
              <span><span className="block font-medium">{WALLET_NAMES.manual}</span><span className="text-sm text-soft">Copy and paste a transaction to sign anywhere</span></span>
            </button>
          </div>
          <p className="text-sm text-soft">Connected to {network.label}. No wallet yet? Get one at <a className="link" href="https://www.freighter.app" target="_blank" rel="noreferrer">freighter.app</a>.</p>
        </div>
      )}
    </Dialog>
  );
}

const PASSPHRASES = {
  testnet: 'Test SDF Network ; September 2015',
  public: 'Public Global Stellar Network ; September 2015',
  local: 'Standalone Network ; February 2017',
};
