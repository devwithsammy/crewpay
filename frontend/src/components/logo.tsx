export const Logo = ({ light, mark }: { light?: boolean; mark?: boolean }) => (
  <span className={`inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight ${light ? 'text-white' : 'text-ink'}`}>
    <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden><rect width="32" height="32" rx="9" fill="#1f5eff" /><path d="M21.5 11.2a7 7 0 1 0 0 9.6M12.5 16h13" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" /></svg>
    {!mark && 'CrewPay'}
  </span>
);
