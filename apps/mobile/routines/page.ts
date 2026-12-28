import { runRoutines } from '../src/logic/routine-run.js';
import type { RoutineRequest } from '../src/logic/routines.js';

declare const window: {
  ReactNativeWebView: { postMessage(text: string): void };
  addEventListener(name: 'message', listener: (event: { data: string }) => void): void;
};
declare const document: typeof window;

const send = (message: object) => window.ReactNativeWebView.postMessage(JSON.stringify(message));
const answer = ({ data }: { data: string }) => {
  const { id, request } = JSON.parse(data) as { id: number; request: RoutineRequest };
  try {
    send({ id, reply: runRoutines(request) });
  } catch {
    send({ id, failed: true });
  }
};
window.addEventListener('message', answer);
send({ ready: true });
