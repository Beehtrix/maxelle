/**
 * The agent asking for visited places of a period. Only the days it asks for pass through here:
 * no visit ever does, and the question is not kept in the workspace.
 */
export interface VisitPeriod {
  from: string;
  to: string;
}

const fence = /```maxelle-visits[^\n]*\n([\s\S]*?)(?:```|$)/g;
const day = /^\d{4}-\d\d-\d\d$/;

export const visitInstruction = [
  'You do not know where the user has been. Their phone noted the places they visit, and you can ask for those of a period. Only when the last user message asks where they were, when, or for how long, or for a summary that needs it, say in one short sentence that you have to look at their visits, and end the reply with exactly one block like this:',
  '```maxelle-visits',
  '{"from":"2026-12-01","to":"2026-12-07"}',
  '```',
  '"from" and "to" are the first and the last day of the period, as YYYY-MM-DD. Nothing older than 56 days is kept. The app asks the user before you get anything. Never use the block for another reason, and never guess where they were.',
].join('\n');

export function extractVisitAsk(reply: string): { text: string; period?: VisitPeriod } {
  const block = [...reply.matchAll(fence)].at(-1)?.[1];
  if (block === undefined) return { text: reply };
  const text = reply.replace(fence, '').trim();
  try {
    const { from, to } = JSON.parse(block) as Partial<VisitPeriod>;
    if (typeof from === 'string' && typeof to === 'string' && day.test(from) && day.test(to))
      if (from <= to) return { text, period: { from, to } };
  } catch {
    /* An unreadable request asks for nothing. */
  }
  return { text };
}
