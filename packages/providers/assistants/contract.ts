import type { OtherAssistant } from '../catalog.js';

/** What one assistant needs on top of the OpenAI-compatible chat it offers. */
export interface HttpDriver {
  readonly id: OtherAssistant['id'];
  readonly program?: undefined;
  /** Keeps one conversation in one session on the side of the assistant. */
  session(id: string): { headers?: Record<string, string>; body?: Record<string, string> };
}

/** One that runs as a program on this computer and speaks over its pipes. */
export interface ProgramDriver {
  readonly id: OtherAssistant['id'];
  readonly program: 'agy';
  readonly args: readonly string[];
}
export type AssistantDriver = HttpDriver | ProgramDriver;

export const maxReply = 32000;

export interface AssistantTarget {
  driver: HttpDriver;
  /** An origin on this computer, as `localAddress` gives it. */
  address: string;
  key: string;
  signal: AbortSignal;
}

/** Written here, never by the assistant, so it is safe to show. */
export class AssistantError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
