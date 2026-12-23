import { agentRoutes } from './controllers/agent.controller';
import { financeRoutes } from './controllers/finance.controller';
import { identityRoutes } from './controllers/identity.controller';
import { createRouter } from './http/router';

/** The whole REST API. A plain Request -> Response function, so tests call it without a web server. */
export const handleApi = createRouter({ ...identityRoutes, ...financeRoutes, ...agentRoutes }, '/api/v1');
