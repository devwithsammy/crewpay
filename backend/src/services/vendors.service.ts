import { z } from 'zod';
import { CATEGORIES } from '@crewpay/shared/constants';
import type { VendorRow } from '../db/models';
import { conflict, isDuplicateKey, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { recordAudit } from './audit.service';
import { assertCan, type Ctx } from './context';
import { email, optionalAddress, optionalText, text } from './validation';

export const vendorInput = z.object({
  name: text(120),
  email: z.union([z.literal(''), email]).nullish().transform((value) => value || undefined),
  category: z.enum(CATEGORIES),
  walletAddress: optionalAddress,
  notes: optionalText(1000),
  status: z.enum(['active', 'inactive']).default('active'),
});

export const vendorDto = (row: VendorRow) => ({
  id: String(row._id), name: row.name, email: row.email ?? null, category: row.category,
  walletAddress: row.walletAddress ?? null, notes: row.notes ?? null, status: row.status,
});

const nameTaken = () => conflict('A vendor with this name already exists.', 'vendor_exists');

export async function listVendors(ctx: Ctx) {
  assertCan(ctx, 'finance:view');
  return (await repo.vendors.find(ctx.orgId, {}, { sort: { name: 1 } })).map(vendorDto);
}

export async function createVendor(ctx: Ctx, input: z.infer<typeof vendorInput>) {
  assertCan(ctx, 'vendors:manage');
  try {
    const vendor = await repo.vendors.create(ctx.orgId, input);
    await recordAudit(ctx, { action: 'vendor.created', resourceType: 'vendor', resourceId: vendor._id, summary: `Added vendor ${vendor.name}` });
    return vendorDto(vendor);
  } catch (error) {
    throw isDuplicateKey(error) ? nameTaken() : error;
  }
}

export async function updateVendor(ctx: Ctx, id: string, input: z.infer<typeof vendorInput>) {
  assertCan(ctx, 'vendors:manage');
  const before = await repo.vendors.findById(ctx.orgId, id);
  if (!before) throw notFound('Vendor');
  try {
    const vendor = await repo.vendors.update(ctx.orgId, { _id: id }, {
      $set: input, ...(!input.walletAddress && { $unset: { walletAddress: 1 } }),
    });
    const walletChanged = before.walletAddress !== vendor!.walletAddress;
    await recordAudit(ctx, {
      action: 'vendor.updated', resourceType: 'vendor', resourceId: id,
      summary: `Updated vendor ${vendor!.name}${walletChanged ? ' (wallet address changed)' : ''}`,
      metadata: walletChanged ? { walletAddress: { from: before.walletAddress, to: vendor!.walletAddress } } : {},
    });
    return vendorDto(vendor!);
  } catch (error) {
    throw isDuplicateKey(error) ? nameTaken() : error;
  }
}
