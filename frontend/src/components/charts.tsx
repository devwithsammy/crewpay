'use client';
import { useState } from 'react';
import { monthName } from '@/lib/format';
import { formatMoney } from '@crewpay/shared/money';

const SERIES = [
  { key: 'payroll', label: 'Payroll', color: 'var(--color-series-1)' },
  { key: 'vendors', label: 'Vendors', color: 'var(--color-series-2)' },
  { key: 'other', label: 'Other', color: 'var(--color-series-3)' },
] as const;
export interface MonthRow { month: string; payroll: string; vendors: string; other: string; total: string }

/** Rounds the axis up to a clean number: 1, 2, 4 or 5 times a power of ten. */
function niceMax(value: number) {
  if (value <= 0) return 100;
  const power = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 4, 5, 10].find((step) => step * power >= value) ?? 10) * power;
}
const compact = (value: number) => value.toLocaleString('en-US', { notation: value >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 });
const Swatch = ({ color }: { color: string }) => <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} aria-hidden />;
const TableToggle = ({ table, onChange }: { table: boolean; onChange: (value: boolean) => void }) =>
  <button type="button" className="link no-print min-h-9 text-sm" onClick={() => onChange(!table)}>{table ? 'Show chart' : 'Show table'}</button>;

/** Monthly spending, stacked by what it paid for. */
export function MonthlyChart({ rows, currency }: { rows: MonthRow[]; currency: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = niceMax(Math.max(...rows.map((row) => Number(row.total)), 0));
  const row = active === null ? null : rows[active];
  const years = new Set(rows.map((item) => item.month.slice(0, 4))).size > 1;
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
        <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">{SERIES.map((series) => <span key={series.key} className="flex items-center gap-1.5"><Swatch color={series.color} />{series.label}</span>)}</span>
        <TableToggle table={table} onChange={setTable} />
      </figcaption>
      {table ? (
        <div className="overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr className="border-b border-line text-soft"><th className="py-2 text-left font-medium">Month</th>{SERIES.map((series) => <th key={series.key} className="py-2 pl-4 font-medium">{series.label}</th>)}<th className="py-2 pl-4 font-medium">Total ({currency})</th></tr></thead>
          <tbody>{rows.map((item) => <tr key={item.month} className="border-b border-line last:border-0"><th scope="row" className="py-2 text-left font-normal whitespace-nowrap">{monthName(item.month, 'long')} {item.month.slice(0, 4)}</th>{SERIES.map((series) => <td key={series.key} className="pl-4">{formatMoney(item[series.key])}</td>)}<td className="pl-4 font-medium">{formatMoney(item.total)}</td></tr>)}</tbody></table></div>
      ) : (
        <div className="relative pt-2 pl-12" onPointerLeave={() => setActive(null)}>
          <div className="relative h-52">
            {[1, 0.75, 0.5, 0.25, 0].map((step) => <div key={step} className={`absolute inset-x-0 border-t ${step ? 'border-[#e7ebf2]' : 'border-[#b8c2d3]'}`} style={{ bottom: `${step * 100}%` }}><span className="absolute -top-2.5 right-full pr-2 text-xs whitespace-nowrap text-soft tabular-nums">{compact(max * step)}</span></div>)}
            <div className="absolute inset-0 flex">
              {rows.map((item, index) => {
                const parts = SERIES.filter((series) => Number(item[series.key]) > 0);
                return (
                  <button key={item.month} type="button" onPointerEnter={() => setActive(index)} onFocus={() => setActive(index)} onBlur={() => setActive(null)} onClick={() => setActive(index)}
                    aria-label={`${monthName(item.month, 'long')} ${item.month.slice(0, 4)}: ${formatMoney(item.total, currency)}. ${parts.map((series) => `${series.label} ${formatMoney(item[series.key])}`).join(', ')}`}
                    className={`flex h-full min-w-0 flex-1 cursor-default flex-col items-center justify-end rounded-md ${active === index ? 'bg-[#1f5eff0d]' : ''}`}>
                    <span className="flex w-[min(24px,62%)] flex-col-reverse gap-0.5" style={{ height: `${(Number(item.total) / max) * 100}%` }}>
                      {parts.map((series, position) => <span key={series.key} style={{ background: series.color, flex: `${Number(item[series.key])} 1 0`, minHeight: 2, borderRadius: position === parts.length - 1 ? '4px 4px 0 0' : 0 }} />)}
                    </span>
                  </button>
                );
              })}
            </div>
            {row && active !== null && (
              <div className="pointer-events-none absolute top-0 z-10 w-48 rounded-lg bg-navy px-3 py-2.5 text-sm text-white shadow-lg" style={active < rows.length / 2 ? { left: `calc(${((active + 1) / rows.length) * 100}% + 4px)` } : { right: `calc(${((rows.length - active) / rows.length) * 100}% + 4px)` }}>
                <p className="mb-1 font-medium">{monthName(row.month, 'long')} {row.month.slice(0, 4)}</p>
                {[...SERIES].reverse().map((series) => <p key={series.key} className="flex items-center gap-1.5 text-mist"><Swatch color={series.color} />{series.label}<span className="ml-auto text-white tabular-nums">{formatMoney(row[series.key])}</span></p>)}
                <p className="mt-1 flex justify-between border-t border-navy-3 pt-1 font-medium">Total<span className="tabular-nums">{formatMoney(row.total)}</span></p>
              </div>
            )}
          </div>
          <div className="mt-2 flex text-xs text-soft" aria-hidden>{rows.map((item, index) => <span key={item.month} className="min-w-0 flex-1 text-center"><span className={rows.length > 8 && index % Math.ceil(rows.length / 6) ? (rows.length > 14 ? 'hidden' : 'hidden sm:inline') : ''}>{monthName(item.month)}</span>{years && (index === 0 || item.month.endsWith('-01')) && <span className="block">{item.month.slice(0, 4)}</span>}</span>)}</div>
        </div>
      )}
    </figure>
  );
}

/** One hue, longest first. Every bar carries its own value, so no axis or tooltip is needed. */
export function CategoryBars({ rows, currency }: { rows: { category: string; amount: string }[]; currency: string }) {
  const max = Math.max(...rows.map((row) => Number(row.amount)), 1);
  return (
    <ul className="space-y-3.5" aria-label={`Spending by category in ${currency}`}>
      {rows.map((row) => (
        <li key={row.category}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><span>{row.category}</span><span className="font-medium tabular-nums">{formatMoney(row.amount)}</span></div>
          <div className="h-2" aria-hidden><div className="h-full rounded-r-[4px] bg-series-1" style={{ width: `${Math.max(0.5, (Number(row.amount) / max) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}
