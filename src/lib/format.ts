export const shortAddress = (address: string) => `${address.slice(0, 5)}…${address.slice(-5)}`;
/** Calendar dates (due dates, periods) are stored as UTC midnight and must not shift with the viewer. */
export const calendarDate = (value: string) => new Date(value).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
export const date = (value: string) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const dateTime = (value: string) => new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
export const monthName = (month: string, style: 'short' | 'long' = 'short') => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: style });
export const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ');
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const FREQUENCY_LABEL = { monthly: 'Monthly', weekly: 'Weekly', one_time: 'One-time' } as const;
export const TYPE_LABEL = { payroll: 'Payroll', invoice: 'Invoice', individual: 'One-off payment', other: 'Other' } as const;
