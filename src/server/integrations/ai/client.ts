import { env } from '../../config/env';
import { demoModel, readSampleInvoice } from './demo';
import type { InvoiceExtraction } from './extraction';
import { openRouterModel, readInvoice } from './openrouter';
import type { FileBlock, ModelClient } from './types';

export type { InvoiceExtraction } from './extraction';
export type * from './types';

/** Without a key, a scripted stand-in answers so that anyone can try the app. The interface always says so. */
export const isDemoAi = () => !env().OPENROUTER_API_KEY;

export const currentModel = (): ModelClient => (isDemoAi() ? demoModel : openRouterModel);

export const documentBlock = (mimeType: string, data: Buffer): FileBlock => ({ type: 'file', mimeType, data: data.toString('base64') });

/** Reads an invoice document into form fields. A person always reviews them before anything is saved. */
export const extractInvoice = async (mimeType: string, data: Buffer): Promise<InvoiceExtraction> =>
  isDemoAi() ? readSampleInvoice(data) : readInvoice(documentBlock(mimeType, data));
