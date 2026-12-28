import type { ProgramDriver } from './contract.js';

/**
 * The unmodified program of Google, over the Agent Client Protocol. Never
 * `--dangerously-skip-permissions`.
 */
export const antigravity: ProgramDriver = {
  id: 'antigravity',
  program: 'agy',
  args: ['acp', '--sandbox', '--disable-telemetry', '--include-default-customizations=false'],
};
