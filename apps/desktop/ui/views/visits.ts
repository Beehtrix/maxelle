import { action as btn, escapeText as e, prettyDate } from '../view-helpers.js';
import { placeCount, type Visit, type VisitAsk, type VisitsState } from '../visits.js';

const clock = (time: string): string => time.slice(11, 16);
const span = ({ from, to }: Visit): string => {
  if (!to) return 'From ' + clock(from);
  const end = to.slice(0, 10) === from.slice(0, 10) ? clock(to) : prettyDate(to.slice(0, 10));
  return clock(from) + ' to ' + end;
};

/** Days, places and times, newest day first. */
export function visitList(visits: readonly Visit[]): string {
  if (!visits.length) return '<p class="recall-done">No visits yet.</p>';
  const days = new Map<string, Visit[]>();
  for (const visit of visits) {
    const day = visit.from.slice(0, 10);
    days.set(day, [...(days.get(day) ?? []), visit]);
  }
  return [...days]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, list]) => {
      const name = prettyDate(day, { weekday: 'long', day: 'numeric', month: 'long' });
      return `<h3 class="visit-day">${e(name)}</h3><ul class="visit-list">${[...list]
        .sort((a, b) => a.from.localeCompare(b.from))
        .map(
          (visit) =>
            `<li><span class="visit-place">${e(visit.place)}</span><span>${e(span(visit))}</span></li>`,
        )
        .join('')}</ul>`;
    })
    .join('');
}

/** Under the paired phones, one row for each phone that sends, or one that says how to turn it on. */
export function visitRows({ phones }: VisitsState): string {
  if (!phones.length) return '';
  const row = (hint: string, controls = '') =>
    `<div class="set-row visit-row"><span class="set-copy"><span class="set-title">Visits from your phone</span><span class="set-hint">${hint}</span></span>${controls}</div>`;
  const rows = phones.flatMap(({ id, name, state }) =>
    state === 'on'
      ? row(
          `On, from ${e(name)}.`,
          btn('visits-log', 'Show log', { className: 'text-button' }) +
            btn('visits-stop', 'Stop and delete them here', { id, className: 'text-button' }),
        )
      : state === 'stopped'
        ? row(
            `Stopped on this computer, from ${e(name)}.`,
            btn('visits-allow', 'Turn on again here', { id, className: 'text-button' }),
          )
        : [],
  );
  return rows.length ? rows.join('') : row('To turn this on, use Settings on your phone.');
}

/** The question before a model gets visits. */
export function visitCard(messageId: string, ask: VisitAsk, provider: string): string {
  if (ask.listed)
    return `<section class="plan-card visit-card" aria-label="Your visits">${visitList(ask.shown)}</section>`;
  const places = placeCount(ask.shown);
  if (!places) return '<p class="recall-done">No visits in that time.</p>';
  const counted = places === 1 ? '1 place' : places + ' places';
  return `<section class="plan-card visit-card" data-state="proposed" aria-label="Permission to share visits">
    <p class="recall-ask"><strong>Share this with ${e(provider)}?</strong>
    <small>To write your summary, ${e(provider)} gets the names of ${counted} and the times you were there. The summary stays in this conversation and syncs with it.</small></p>
    <div class="plan-foot">${btn('visits-list', 'Show a plain list instead', { id: messageId })}${btn('visits-share', 'Share once', { id: messageId, className: 'primary' })}</div></section>`;
}
