import { z } from 'zod';
import { CURRENCIES } from '@crewpay/shared/constants';
import { isValidAmount, normalizeAmount, toStroops } from '@crewpay/shared/money';
import { isStellarAddress } from '../integrations/stellar/network';

export const text = (max: number) => z.string().trim().min(1, 'Required').max(max);
export const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((value) => value || undefined);
export const objectId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
export const email = z.email('Enter a valid email address').max(200).transform((value) => value.toLowerCase());
export const currency = z.enum(CURRENCIES);

export const nonNegativeAmount = z.string().trim()
  .refine(isValidAmount, 'Enter an amount with up to 7 decimal places').transform(normalizeAmount);
export const amount = nonNegativeAmount.refine((value) => toStroops(value) > 0n, 'Amount must be more than zero');

export const stellarAddress = z.string().trim().superRefine((value, ctx) => {
  if (/^S[A-Z2-7]{55}$/.test(value)) {
    ctx.addIssue({ code: 'custom', message: 'That looks like a secret key. Never share it. Enter the public address, which starts with G.' });
  } else if (!isStellarAddress(value)) {
    ctx.addIssue({ code: 'custom', message: 'Enter a valid Stellar address (56 characters, starting with G)' });
  }
});
export const optionalAddress = z.union([z.literal(''), z.null(), stellarAddress]).optional().transform((value) => value || undefined);
