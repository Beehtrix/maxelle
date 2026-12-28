import type { HttpDriver } from './contract.js';

/** https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server */
export const hermes: HttpDriver = {
  id: 'hermes',
  session: (id) => ({ headers: { 'X-Hermes-Session-Id': id } }),
};
