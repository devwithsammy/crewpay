import { z } from 'zod';
import { CATEGORIES } from '@crewpay/shared/constants';

const field = (description: string) => z.string().nullable().describe(description);

export const invoiceExtraction = z.object({
  vendorName: field('Business that issued the invoice'),
  invoiceNumber: field('Invoice number exactly as printed'),
  amount: field('Total due as digits with a decimal point and no symbols, e.g. 1250.00'),
  statedCurrency: field('Currency as printed, e.g. USD, EUR, USDC'),
  issueDate: field('YYYY-MM-DD'),
  dueDate: field('YYYY-MM-DD'),
  description: field('What the invoice is for, in under 15 words'),
  category: z.enum(CATEGORIES).nullable(),
  walletAddress: field('Stellar address if one is printed (starts with G, 56 characters)'),
});
export type InvoiceExtraction = z.infer<typeof invoiceExtraction>;
