'use client';
import { CopyButton, Dialog } from './ui';

export const InviteLink = ({ url, email, onClose }: { url: string; email?: string | null; onClose: () => void }) => (
  <Dialog title="Invitation ready" onClose={onClose}>
    <p className="mb-4 text-soft">Send this link {email ? <>to <strong className="font-medium text-ink">{email}</strong>. Only that email can use it.</> : 'to one person. Whoever opens it first can join.'} It works once and expires in 7 days. We do not email it for you.</p>
    <div className="flex items-center gap-1 rounded-lg border border-line bg-wash p-2 pl-3"><code className="min-w-0 flex-1 font-mono text-sm break-all">{url}</code><CopyButton value={url} label="Copy invitation link" /></div>
    {email && <a className="link mt-4 inline-flex min-h-11 items-center" href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Join us on CrewPay')}&body=${encodeURIComponent(`Use this link to join: ${url}`)}`}>Open in your email app</a>}
  </Dialog>
);
