import type { FormOption } from './form-config';
import { num, type Locale } from './display';

export type Age = { years: number; months: number };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date in `YYYY-MM-DD`, or null. */
export function parseIsoDate(value: string): { y: number; m: number; d: number } | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const [y, m, d] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return { y, m, d };
}

/** Ages are counted at the start of the session year (1 January), as the class age ranges are. */
export function sessionStart(session: string): string {
  const year = /^\d{4}/.exec(session)?.[0] ?? String(new Date().getUTCFullYear() + 1);
  return `${year}-01-01`;
}

/** Completed years and months on `on`, or null when either date is invalid or birth is later. */
export function ageOn(dateOfBirth: string, on: string): Age | null {
  const b = parseIsoDate(dateOfBirth);
  const r = parseIsoDate(on);
  if (!b || !r) return null;
  let months = (r.y - b.y) * 12 + (r.m - b.m);
  if (r.d < b.d) months -= 1;
  if (months < 0) return null;
  return { years: Math.floor(months / 12), months: months % 12 };
}

export const hasAgeRange = (o: Pick<FormOption, 'ageMin' | 'ageMax'>) => o.ageMin != null || o.ageMax != null;

/** Whether the age (whole years at session start) is inside the class's range; a class without one takes any age. */
export function fitsAge(o: Pick<FormOption, 'ageMin' | 'ageMax'>, age: Age): boolean {
  return (o.ageMin == null || age.years >= o.ageMin) && (o.ageMax == null || age.years < o.ageMax);
}

/** Class options whose age range contains the age. Options with no range never match ("fits the child's age" mark). */
export function classesForAge(options: FormOption[], age: Age | null): string[] {
  if (!age) return [];
  return options.filter((o) => hasAgeRange(o) && fitsAge(o, age)).map((o) => o.value);
}

/** Class options the age rules out (the online form refuses them); none until the date of birth is valid. */
export function classesOutOfAge(options: FormOption[], age: Age | null): string[] {
  if (!age) return [];
  return options.filter((o) => !fitsAge(o, age)).map((o) => o.value);
}

/** The ages a class takes, in years: "৫", "১৩–১৪", "১৩+"; '' without a range. */
export function classAgesText(o: Pick<FormOption, 'ageMin' | 'ageMax'>, locale: Locale): string {
  if (!hasAgeRange(o)) return '';
  if (o.ageMax == null) return `${num(o.ageMin!, locale)}+`;
  const from = o.ageMin ?? 0;
  const to = o.ageMax - 1;
  return from >= to ? num(from, locale) : `${num(from, locale)}–${num(to, locale)}`;
}

/** "১ জানুয়ারি ২০২৭" / "1 January 2027": the day ages are counted on. */
export function ageDateText(session: string, locale: Locale): string {
  const year = sessionStart(session).slice(0, 4);
  return locale === 'bengali' ? `১ জানুয়ারি ${num(year, locale)}` : `1 January ${year}`;
}

/** The age at the session start from a date of birth answer, or null. */
export function sessionAge(dateOfBirth: unknown, session: string): Age | null {
  return typeof dateOfBirth === 'string' ? ageOn(dateOfBirth, sessionStart(session)) : null;
}

/** "৭ বছর ৯ মাস" / "7 years 9 months". */
export function ageText(age: Age, locale: Locale): string {
  return locale === 'bengali' ? `${num(age.years, locale)} বছর ${num(age.months, locale)} মাস` : `${age.years} years ${age.months} months`;
}

/** The age on 1 January of the session as text ("৫ বছর ৯ মাস"), or '' when the date of birth is missing or invalid. */
export function sessionAgeText(dateOfBirth: unknown, session: string, locale: Locale): string {
  const age = sessionAge(dateOfBirth, session);
  return age ? ageText(age, locale) : '';
}
