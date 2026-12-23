import { z } from 'zod';
import * as repo from '../repositories/scoped';
import { assertCan, type Ctx } from './context';

export interface AuditEntry {
  action: string;
  resourceType: string;
  resourceId?: unknown;
  summary: string;
  metadata?: Record<string, unknown>;
}

export const recordAudit = (ctx: Pick<Ctx, 'orgId' | 'actor' | 'origin'>, entry: AuditEntry) =>
  repo.auditLogs.create(ctx.orgId, {
    ...entry,
    resourceId: entry.resourceId ? String(entry.resourceId) : undefined,
    metadata: entry.metadata ?? {},
    actorId: ctx.actor.id,
    actorName: ctx.actor.name,
    origin: ctx.origin,
  });

export const auditQuery = z.object({
  resourceType: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export async function listAudit(ctx: Ctx, query: z.infer<typeof auditQuery>) {
  assertCan(ctx, 'audit:view');
  const filter = query.resourceType ? { resourceType: query.resourceType } : {};
  const pageSize = 30;
  const [entries, total] = await Promise.all([
    repo.auditLogs.find(ctx.orgId, filter, { limit: pageSize, skip: (query.page - 1) * pageSize }),
    repo.auditLogs.count(ctx.orgId, filter),
  ]);
  return { entries, total, page: query.page, pages: Math.max(1, Math.ceil(total / pageSize)) };
}
