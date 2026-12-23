'use client';
import { Download, Printer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { PublicCard } from '@/components/auth';
import { ReceiptDocument, type ReceiptData } from '@/components/receipt';
import { Button, buttonClass, ButtonLink, Skeleton } from '@/components/ui';
import { useApi } from '@/lib/api';

export default function SharedReceiptPage() {
  const { token } = useParams<{ token: string }>();
  const { data, error } = useApi<ReceiptData>(`/public/receipts/${token}`, { revalidateOnFocus: false });
  if (error) return <PublicCard title="Receipt not available" intro={error.status === 404 ? 'This link was turned off or is not correct. Ask the sender for a new one.' : error.message}><ButtonLink href="/" variant="secondary" className="w-full">Go to CrewPay</ButtonLink></PublicCard>;
  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:py-10 print:p-0">
      {data ? <><div className="no-print mb-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" />Print</Button><a className={buttonClass('primary')} href={`/api/v1/public/receipts/${token}/pdf`}><Download className="size-4" />Download PDF</a></div><ReceiptDocument receipt={data} /></> : <Skeleton rows={9} />}
    </main>
  );
}
