import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApi } from '../docs/openapi';

const spec = buildOpenApi();

/** Swagger UI at /docs, and the same description for tools such as Postman at /openapi.json. */
export const docsRoutes = Router();

docsRoutes.get('/openapi.json', (_req, res) => { res.json(spec); });
docsRoutes.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, {
  customSiteTitle: 'CrewPay API', customCss: '.swagger-ui .topbar { display: none }',
  swaggerOptions: { docExpansion: 'none', defaultModelsExpandDepth: 0, displayRequestDuration: true, filter: true },
}));
