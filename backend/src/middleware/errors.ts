import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AppError, badRequest } from '../http/errors';

export const notFoundHandler: RequestHandler = () => {
  throw new AppError(404, 'not_found', 'There is nothing at this address.');
};

/** Turns errors thrown by Express and its parsers into ours. */
function translate(error: unknown): unknown {
  if (error instanceof multer.MulterError) return badRequest(error.code === 'LIMIT_FILE_SIZE' ? 'Files can be up to 4 MB.' : 'Choose a file to upload.');
  const { type, status } = (error ?? {}) as { type?: string; status?: number };
  if (type === 'entity.parse.failed') return badRequest('The request body is not valid JSON.');
  if (type === 'entity.too.large') return badRequest('The request is too large.');
  if (!(error instanceof AppError) && status && status >= 400 && status < 500) return new AppError(status, 'bad_request', 'That request could not be read.');
  return error;
}

// Express recognises an error handler by its four parameters.
export const errorHandler: ErrorRequestHandler = (thrown, _req, res, next) => {
  if (res.headersSent) return next(thrown);
  const error = translate(thrown);
  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
  } else if (error instanceof z.ZodError) {
    const fields = Object.fromEntries(error.issues.map((issue) => [issue.path.join('.') || 'form', issue.message]).reverse());
    res.status(422).json({ error: { code: 'validation_failed', message: error.issues[0]?.message ?? 'Check the form and try again.', fields } });
  } else {
    console.error('Unhandled API error', error);
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  }
};
