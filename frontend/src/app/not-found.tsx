import { PublicCard } from '@/components/auth';
import { ButtonLink } from '@/components/ui';

export default function NotFound() {
  return <PublicCard title="Page not found" intro="The address may be wrong, or the page has moved."><ButtonLink href="/app" className="w-full">Go to your workspace</ButtonLink></PublicCard>;
}
