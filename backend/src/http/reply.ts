import type { Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

type Params = Record<string, string>;

/** Sends what the handler returns as { data }, unless the handler already wrote the response itself. */
export const reply = (handler: (req: Request<Params>, res: Response) => unknown): RequestHandler<Params> => async (req, res) => {
  const data = await handler(req, res);
  if (!res.headersSent) res.json({ data: data ?? null });
};

export const body = <S extends z.ZodType>(req: Request<Params>, schema: S): z.output<S> => schema.parse(req.body ?? {});

/** Empty values are what an untouched filter sends, so they count as missing. */
export const query = <S extends z.ZodType>(req: Request<Params>, schema: S): z.output<S> =>
  schema.parse(Object.fromEntries(Object.entries(req.query).filter(([, value]) => value !== '')));

export const file = (res: Response, data: Buffer | string, type: string, name: string, disposition: 'inline' | 'attachment' = 'attachment') =>
  res.set({
    'content-type': type, 'cache-control': 'private, no-store',
    'content-disposition': `${disposition}; filename="${name.replace(/[^\w.-]+/g, '-')}"`,
  }).send(data);
