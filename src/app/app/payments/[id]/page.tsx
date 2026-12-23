'use client';
import { useParams } from 'next/navigation';
import { PaymentView, type Payment } from '@/components/payment';
import { PageHeader, Panel } from '@/components/ui';
import { useOrgApi } from '@/lib/session';

export default function PaymentPage() {
  const { id } = useParams<{ id: string }>();
  const { data } = useOrgApi<Payment>(`/payment-requests/${id}`);
  return <div className="mx-auto max-w-3xl"><PageHeader title={data?.title ?? 'Payment'} /><Panel><PaymentView id={id} /></Panel></div>;
}
