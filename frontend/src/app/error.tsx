'use client';
import { PublicCard } from '@/components/auth';
import { Button } from '@/components/ui';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <PublicCard title="This page could not load" intro="Nothing was sent or changed. Try again, and check Transactions if you were in the middle of a payment."><Button className="w-full" onClick={reset}>Try again</Button></PublicCard>;
}
