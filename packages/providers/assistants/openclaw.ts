import type { HttpDriver } from './contract.js';

/** https://docs.openclaw.ai/gateway/openai-http-api */
export const openclaw: HttpDriver = {
  id: 'openclaw',
  session: (id) => ({ body: { user: id } }),
};
