'use client';
import { Download, Printer, Share2 } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ReceiptDocument, type ReceiptData } from '@/components/receipt';
import { Button, buttonClass, CopyButton, Dialog, Load, useAction } from '@/components/ui';
import { api } from '@/lib/api';
import { useOrgApi, useSession } from '@/lib/session';

export default function ReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const { path } = useSession();
  const { busy, run } = useAction();
  const resource = useOrgApi<ReceiptData & { sharePath: string | null }>(`/receipts/${id}`);
  const [sharing, setSharing] = useState(false);
  return (
    <div className="mx-auto max-w-2xl"><Load of={resource}>{(receipt) => (
      <>
        <div className="no-print mb-4 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" />Print</Button>
          <Button variant="secondary" busy={busy === 'share'} onClick={() => run('share', async () => { await api('POST', path(`/receipts/${id}/share`)); await resource.mutate(); setSharing(true); })}><Share2 className="size-4" />Share</Button>
          <a className={buttonClass('primary')} href={`/api/v1${path(`/receipts/${id}/pdf`)}`}><Download className="size-4" />Download PDF</a>
        </div>
        <ReceiptDocument receipt={receipt} />
        {sharing && receipt.sharePath && <Dialog title="Share this receipt" onClose={() => setSharing(false)}>
          <p className="mb-4 text-soft">Anyone with this link can see the receipt, including names, the amount and wallet addresses.</p>
          <div className="flex items-center gap-1 rounded-lg border border-line bg-wash p-2 pl-3"><code className="min-w-0 flex-1 font-mono text-sm break-all">{`${location.origin}${receipt.sharePath}`}</code><CopyButton value={`${location.origin}${receipt.sharePath}`} label="Copy link" /></div>
          <Button className="mt-4" small variant="quiet" busy={busy === 'unshare'} onClick={() => run('unshare', async () => { await api('DELETE', path(`/receipts/${id}/share`)); await resource.mutate(); setSharing(false); }, 'Link turned off')}>Turn off this link</Button>
        </Dialog>}
      </>
    )}</Load></div>
  );
}
