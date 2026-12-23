import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from '@crewpay/shared/constants';
import { badRequest, notFound } from '../http/errors';
import * as repo from '../repositories/scoped';
import { assertCan, type Ctx } from './context';

/** Trust the bytes, not the browser's label. */
function sniff(bytes: Buffer): (typeof UPLOAD_TYPES)[number] | null {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export async function saveAttachment(ctx: Ctx, file: { name: string; data: Buffer }) {
  assertCan(ctx, 'invoices:manage');
  const { data } = file;
  if (data.length > MAX_UPLOAD_BYTES) throw badRequest('Files can be up to 4 MB.');
  const mimeType = sniff(data);
  if (!mimeType) throw badRequest('Upload a PDF, PNG, JPEG or WebP file.');
  const filename = file.name.replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120) || 'document';
  const saved = await repo.attachments.create(ctx.orgId, { filename, mimeType, size: data.length, data, uploadedBy: ctx.actor.id });
  return { id: String(saved._id), filename, mimeType, size: data.length };
}

export async function loadAttachment(ctx: Ctx, id: string) {
  assertCan(ctx, 'finance:view');
  const file = await repo.attachments.findById(ctx.orgId, id);
  if (!file) throw notFound('Document');
  // Lean reads return the driver's Binary wrapper rather than a Buffer.
  const raw = file.data as unknown as Buffer | { buffer: Uint8Array };
  return { filename: file.filename, mimeType: file.mimeType, data: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer) };
}
