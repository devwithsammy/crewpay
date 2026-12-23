import type { Frequency } from './constants';

/** ISO-8601 week key such as 2026-W52. */
export function isoWeek(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function currentPeriod(frequency: Frequency, now = new Date()): string {
  if (frequency === 'weekly') return isoWeek(now);
  return now.toISOString().slice(0, frequency === 'monthly' ? 7 : 10);
}

export function isValidPeriod(frequency: Frequency, period: string): boolean {
  if (frequency === 'monthly') return /^20\d{2}-(0[1-9]|1[0-2])$/.test(period);
  if (frequency === 'weekly') return /^20\d{2}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(period);
  return /^20\d{2}-\d{2}-\d{2}$/.test(period) && !Number.isNaN(Date.parse(period));
}

export function periodLabel(frequency: Frequency, period: string): string {
  if (frequency === 'weekly') return `Week ${period.slice(6)}, ${period.slice(0, 4)}`;
  const date = new Date(`${frequency === 'monthly' ? `${period}-01` : period}T00:00:00Z`);
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'long', year: 'numeric', ...(frequency === 'one_time' && { day: 'numeric' }),
  });
}
