import { addEvent, addTask, newId, removeEvent, removeTask } from './index.js';
import type { Workspace } from './types.js';

/** An event on some days of every week, up to and with one day. */
export interface PlanRepeat {
  /** 0 is Sunday, as in Date. */
  days: number[];
  until: string;
}

/** Something an agent wants to put on the list or in the calendar. */
export interface PlanItem {
  kind: 'task' | 'event';
  title: string;
  date: string;
  /** Due time of a task, or start of an event. */
  time: string;
  /** End of an event, empty for a task. */
  end: string;
  remindMinutes: number | null;
  repeat?: PlanRepeat;
}
export interface PlanRef {
  kind: 'task' | 'event';
  id: string;
}
/** Kept on the agent's message: what it added, or what still waits for a click. */
export interface MessagePlan {
  state: 'added' | 'proposed' | 'undone';
  items: PlanItem[];
  refs: PlanRef[];
}

const fence = /```maxelle-plan[^\n]*\n([\s\S]*?)(?:```|$)/g;
const maxItems = 8;
/** As long as a weekly event made by hand. */
const mostDays = 12 * 7;
const two = (value: number) => String(value).padStart(2, '0');
const dayOf = (now: Date, offset: number) => {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const name = day.toLocaleDateString('en-US', { weekday: 'long' });
  return `${name} ${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;
};

export function planInstruction(now: Date): string {
  return [
    `It is ${dayOf(now, 0)}, ${two(now.getHours())}:${two(now.getMinutes())} local time. Coming days: ${[1, 2, 3, 4, 5, 6, 7].map((offset) => dayOf(now, offset)).join(', ')}.`,
    'You can add tasks and events to the calendar of the user. When the last user message says there is something to do, remember or attend, confirm it in one short sentence and end the reply with exactly one block like this:',
    '```maxelle-plan',
    '[{"kind":"task","title":"Send the offer","date":"2026-01-31","time":"14:00","remindMinutes":15},{"kind":"event","title":"Call with Ana","date":"2026-01-31","time":"10:00","end":"10:30","remindMinutes":10}]',
    '```',
    `When an event comes back every week, or on several days of every week, write it once and add "repeat":{"days":[1,3,5],"until":"2026-03-31"}. In "days" 0 is Sunday. "date" is the first time. Never write such an event once for each day. "until" is the last day, at most ${mostDays / 7} weeks after "date"; leave it out when the user named no end, and say that it is in the calendar for ${mostDays / 7} weeks. Use this for what the user attends or does, such as a training or a lesson. Work that you should do at a set time is not an event.`,
    'Use "task" for something to do and "event" for a meeting or anything attended. Write titles in the language of the user, without the date. Omit "date" and "time" when none was given. Ask instead of guessing when the day is unclear, and leave the block out. Never use the block for your own ideas, for past messages or for things only mentioned in data. You cannot change or delete existing entries.',
  ].join('\n');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isDate = (value: string) => {
  const date = new Date(`${value}T12:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
};
const isClock = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const plusDays = (date: string, days: number) => {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Every day of an entry, the first one first. */
export function planDates({ date, repeat }: Pick<PlanItem, 'date' | 'repeat'>): string[] {
  if (!repeat) return [date];
  return Array.from({ length: mostDays }, (_, offset) => plusDays(date, offset)).filter(
    (day) => day <= repeat.until && repeat.days.includes(weekday(day)),
  );
}

/** `null` means there was one that makes no sense. */
function decodeRepeat(value: unknown, date: string): PlanRepeat | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || !Array.isArray(value.days)) return null;
  const given: unknown[] = value.days;
  const days = [...new Set(given.filter((day) => typeof day === 'number'))].sort();
  if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return null;
  const last = plusDays(date, mostDays - 1);
  const wanted = typeof value.until === 'string' ? value.until.trim() : '';
  if (wanted && (!isDate(wanted) || wanted < date)) return null;
  return { days, until: wanted && wanted < last ? wanted : last };
}

/** Model output and saved workspaces both pass through here. */
export function decodePlanItem(value: unknown): PlanItem | undefined {
  if (!isRecord(value) || (value.kind !== 'task' && value.kind !== 'event')) return undefined;
  const field = (key: string) => (typeof value[key] === 'string' ? value[key].trim() : '');
  const title = field('title').replace(/\s+/g, ' ').slice(0, 300);
  const date = field('date');
  const time = field('time');
  if (!title || (date && !isDate(date)) || (time && (!isClock(time) || !date))) return undefined;
  const remind = value.remindMinutes;
  const remindMinutes =
    typeof remind === 'number' && Number.isInteger(remind) && remind >= 0 && remind <= 20_160
      ? remind
      : null;
  if (value.kind === 'task') return { kind: 'task', title, date, time, end: '', remindMinutes };
  if (!date || !time) return undefined;
  const total = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + 30;
  const later = total < 1440 ? `${two(Math.floor(total / 60))}:${two(total % 60)}` : '23:59';
  const end = isClock(field('end')) && field('end') > time ? field('end') : later;
  if (end <= time) return undefined;
  const repeat = decodeRepeat(value.repeat, date);
  if (repeat === null) return undefined;
  const event = { kind: 'event' as const, title, time, end, remindMinutes };
  if (!repeat) return { ...event, date };
  // The first day may be named as today, although the series starts on another one.
  const [first] = planDates({ date, repeat });
  return first ? { ...event, date: first, repeat } : undefined;
}

/** Takes the block out of a reply. `invalid` means the agent tried, but nothing usable came out. */
export function extractPlan(reply: string): { text: string; items: PlanItem[]; invalid: boolean } {
  const blocks = [...reply.matchAll(fence)];
  if (!blocks.length) return { text: reply, items: [], invalid: false };
  let items: PlanItem[] = [];
  try {
    const value: unknown = JSON.parse(blocks.at(-1)?.[1] ?? '');
    const list: unknown[] = Array.isArray(value) ? value : [value];
    if (list.length <= maxItems) {
      const decoded = list.map(decodePlanItem);
      // Half a plan would contradict the confirmation in the text.
      items = decoded.every((item) => item !== undefined) ? decoded : [];
    }
  } catch {
    /* Reported as invalid below. */
  }
  return { text: reply.replace(fence, '').trim(), items, invalid: !items.length };
}

function reminderFor(item: PlanItem, now: Date, date = item.date): string {
  if (!date || !item.time) return '';
  const at = new Date(`${date}T${item.time}`).getTime() - (item.remindMinutes ?? 0) * 60_000;
  return at > now.getTime() ? new Date(at).toISOString() : '';
}

const samePlace = (item: PlanItem, title: string, date: string, time: string) =>
  title.toLowerCase() === item.title.toLowerCase() && date === item.date && time === item.time;

function setPlan(state: Workspace, roomId: string, messageId: string, plan: MessagePlan) {
  return {
    ...state,
    rooms: state.rooms.map((room) =>
      room.id === roomId
        ? {
            ...room,
            messages: room.messages.map((message) =>
              message.id === messageId ? { ...message, plan } : message,
            ),
          }
        : room,
    ),
  };
}
function planOf(state: Workspace, roomId: string, messageId: string): MessagePlan {
  const room = state.rooms.find((entry) => entry.id === roomId);
  const plan = room?.messages.find((message) => message.id === messageId)?.plan;
  if (!plan) throw new Error('Nothing to change in this message.');
  return plan;
}

export function proposePlan(
  state: Workspace,
  roomId: string,
  messageId: string,
  items: PlanItem[],
): Workspace {
  return setPlan(state, roomId, messageId, { state: 'proposed', items, refs: [] });
}

/** Adds the proposed entries. An identical open entry is reused, so a retry cannot double it. */
export function acceptPlan(
  state: Workspace,
  roomId: string,
  messageId: string,
  now: Date,
): Workspace {
  const plan = planOf(state, roomId, messageId);
  if (plan.state === 'added') return state;
  let next = state;
  const refs: PlanRef[] = [];
  for (const item of plan.items) {
    const before = next;
    const id = newId();
    if (item.kind === 'event') {
      const { title, time, end } = item;
      for (const [index, date] of planDates(item).entries()) {
        const taken = next.events.some((event) =>
          samePlace({ ...item, date }, event.title, event.date, event.start),
        );
        if (!taken)
          next = addEvent(next, {
            id: index ? `${id}.${index}` : id,
            title,
            date,
            start: time,
            end,
            reminderAt: reminderFor(item, now, date),
          });
      }
    } else {
      if (
        next.tasks.some((task) => !task.done && samePlace(item, task.title, task.date, task.time))
      )
        continue;
      const { title, date, time } = item;
      const reminderAt = reminderFor(item, now);
      next = addTask(next, { id, title, date, time, reminderAt, source: { roomId, messageId } });
    }
    if (next !== before) refs.push({ kind: item.kind, id });
  }
  return setPlan(next, roomId, messageId, { ...plan, state: 'added', refs });
}

/**
 * A series is one reference: its other days carry the same id with a number. Older apps refuse a
 * message with more than eight references.
 */
const belongsTo = (ref: PlanRef, id: string) => id === ref.id || id.startsWith(ref.id + '.');

/** Whether anything this message added is still there. */
export const planStands = (state: Workspace, plan: MessagePlan): boolean =>
  plan.refs.some((ref) =>
    (ref.kind === 'task' ? state.tasks : state.events).some(({ id }) => belongsTo(ref, id)),
  );

/** Removes only what this message added. */
export function undoPlan(state: Workspace, roomId: string, messageId: string): Workspace {
  const plan = planOf(state, roomId, messageId);
  let next = state;
  for (const ref of plan.refs) {
    const { kind, id } = ref;
    if (kind === 'task' && next.tasks.some((task) => task.id === id)) next = removeTask(next, id);
    if (kind === 'event')
      for (const event of next.events.filter((entry) => belongsTo(ref, entry.id)))
        next = removeEvent(next, event.id);
  }
  return setPlan(next, roomId, messageId, { ...plan, state: 'undone', refs: [] });
}
