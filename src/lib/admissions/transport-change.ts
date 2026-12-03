import type { Answers } from './answers';
import { txt } from './display';
import { NO_ROUTE, NO_ROUTE_LABEL, allFields, type FormField, type FormSnapshot, type Transport } from './form-config';
import { stopText, transportAcrossVersions } from './transport';

// The office changes a paid application's transport answers: interest, and the stop (any stop of
// the current routes, added since the guardian applied too) or "not on a route" with the area. Pure.

export type TransportQuestions = { interest: FormField; stop: FormField; area?: FormField };
export type TransportChoice = { interest: 'yes' | 'no'; stop?: string; area?: string };

/** The interest question, the stop question it shows, and the area asked when not on a route. */
export function transportQuestions(snapshot: Pick<FormSnapshot, 'sections'>): TransportQuestions | null {
  const fields = allFields(snapshot);
  const stop = fields.find((f) => f.type === 'transportStop');
  const interest = stop?.showWhen && fields.find((f) => f.key === stop.showWhen!.field && f.type === 'yesno');
  if (!stop || !interest) return null;
  return { interest, stop, area: fields.find((f) => f.showWhen?.field === stop.key && f.showWhen.values.includes(NO_ROUTE)) };
}

/** The application's routes with the stops added since (its own wording and charges first). */
export function withLaterStops<T extends { transport?: Transport }>(own: T, current: { transport?: Transport }): T {
  const transport = transportAcrossVersions([own, current]);
  return transport ? { ...own, transport } : own;
}

/** The answers after the change, or null when the choice is incomplete or names an unknown stop. */
export function applyTransport(answers: Answers, q: TransportQuestions, choice: TransportChoice, allowedStops: Set<string>): Answers | null {
  const next: Answers = { ...answers, [q.interest.key]: choice.interest };
  if (q.area) delete next[q.area.key];
  if (choice.interest === 'no') {
    delete next[q.stop.key];
    return next;
  }
  if (choice.stop === NO_ROUTE) {
    const area = choice.area?.trim().slice(0, 200);
    if (q.area && !area) return null;
    next[q.stop.key] = NO_ROUTE;
    if (q.area) next[q.area.key] = area!;
    return next;
  }
  if (!choice.stop || !allowedStops.has(choice.stop)) return null;
  next[q.stop.key] = choice.stop;
  return next;
}

/** "চায় না" / "মিরপুর ১০, মিরপুর মাইক্রো রুট (…)" / "রুটে নেই: বনানী", for the activity log. */
export function transportText(answers: Answers, q: TransportQuestions, transport: Transport | undefined): string {
  if (answers[q.interest.key] !== 'yes') return 'পরিবহন চায় না';
  const stop = answers[q.stop.key];
  if (stop === NO_ROUTE) return `${txt(NO_ROUTE_LABEL, 'bengali')}${q.area && answers[q.area.key] ? `: ${String(answers[q.area.key])}` : ''}`;
  return stopText(transport, stop, 'bengali') ?? (typeof stop === 'string' ? stop : 'স্টপ দেওয়া নেই');
}
