/** The API documentation must cover every route, with examples the API would accept. Needs no database. */
import type { Router } from 'express';
import { beforeAll, describe, expect, it } from 'vitest';
import { configure } from './helpers';

let docs: typeof import('../src/docs/openapi');
const real: string[] = [];

beforeAll(async () => {
  configure();
  docs = await import('../src/docs/openapi');
  const { identityRoutes, organizationRoutes } = await import('../src/routes/identity.routes');
  const { financeRoutes, publicRoutes } = await import('../src/routes/finance.routes');
  const { agentRoutes } = await import('../src/routes/agent.routes');
  const collect = (router: Router, prefix: string) => {
    for (const { route } of router.stack) {
      if (!route) continue;
      const path = `${prefix}${route.path}`.replace(/\/$/, '').replace(/:(\w+)/g, '{$1}');
      for (const layer of route.stack) real.push(`${layer.method} ${path}`);
    }
  };
  collect(identityRoutes, '');
  collect(publicRoutes, '/public');
  collect(organizationRoutes, '/organizations/:orgId');
  collect(financeRoutes, '/organizations/:orgId');
  collect(agentRoutes, '/organizations/:orgId/agent/conversations');
});

describe('API documentation', () => {
  it('describes every route, and no route that does not exist', () => {
    expect(docs.operations.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([...new Set(real)].sort());
  });
  it('shows examples that pass validation', () => {
    for (const { method, path, body } of docs.operations) {
      if (body) expect(body.schema.safeParse(body.example).error?.issues, `${method} ${path}`).toBeUndefined();
    }
  });
  it('has no broken references and unique operation ids', () => {
    const spec = docs.buildOpenApi() as { paths: Record<string, Record<string, { operationId: string }>>; components: { schemas: object } };
    const names = Object.keys(spec.components.schemas);
    for (const [, name] of JSON.stringify(spec).matchAll(/"\$ref":"([^"]+)"/g)) expect(names).toContain(name.replace('#/components/schemas/', ''));
    const ids = Object.values(spec.paths).flatMap((methods) => Object.values(methods).map((operation) => operation.operationId));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
