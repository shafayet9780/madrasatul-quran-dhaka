import { ageDateText, ageText, classAgesText, fitsAge, sessionAge } from './age';
import { checkAll, classRequirementErrors, type Answers } from './answers';
import { txt } from './display';
import { allFields, fieldWithRole, type FormOption, type FormSnapshot } from './form-config';

// The office moves a paid application to another class (its recommendation after meeting the
// child). The age ranges and classes come from the current form; the answers are checked against
// the form version the guardian filled in. Nothing here refuses a move: it only warns.

export type OfficeClass = FormOption & { closed: boolean };

/** Every class of the current form: open ones, then those closed for online applications. */
export function officeClasses(snapshot: Pick<FormSnapshot, 'sections'>): OfficeClass[] {
  const field = fieldWithRole(snapshot, 'classApplied');
  return [...(field?.options ?? []).map((o) => ({ ...o, closed: false })), ...(field?.closedOptions ?? []).map((o) => ({ ...o, closed: true }))];
}

/**
 * The classes an application can move to: the current form's classes that its own form version also
 * has (open or closed there), so its PDF, Sheet row and answers can name the class.
 */
export function movableClasses(current: Pick<FormSnapshot, 'sections'>, appSnapshot: Pick<FormSnapshot, 'sections'>): OfficeClass[] {
  const known = new Set(officeClasses(appSnapshot).map((o) => o.value));
  return officeClasses(current).filter((o) => known.has(o.value));
}

/** "বয়স ৭ বছর ২ মাস (১ জানুয়ারি ২০২৭-এ), এই শ্রেণির বয়স ৫ বছর" when the child is outside the class's age range (too young or too old). */
export function ageWarning(option: Pick<FormOption, 'ageMin' | 'ageMax'> | undefined, dateOfBirth: string | null, session: string): string | null {
  const age = sessionAge(dateOfBirth, session);
  if (!option || !age || fitsAge(option, age)) return null;
  return `বয়স ${ageText(age, 'bengali')} (${ageDateText(session, 'bengali')}-এ), এই শ্রেণির বয়স ${classAgesText(option, 'bengali')} বছর`;
}

/**
 * What the application does not meet in its new class: the age range, the class's requirements
 * (girls only, …) and the questions the class asks that were never answered.
 */
export function classWarnings(appSnapshot: FormSnapshot, answers: Answers, option: FormOption, dateOfBirth: string | null, session: string): string[] {
  const out: string[] = [];
  const age = ageWarning(option, dateOfBirth, session);
  if (age) out.push(age);
  const fields = allFields(appSnapshot);
  for (const b of new Set([...classRequirementErrors(fields, answers).values()].map((b) => txt(b.message, 'bengali')))) out.push(b);
  // The class question itself may name a class the guardian's form version did not have.
  const classKey = fieldWithRole(appSnapshot, 'classApplied')?.key;
  const { errors } = checkAll(appSnapshot, answers);
  const unanswered = Object.entries(errors)
    .filter(([key, e]) => key !== classKey && e === 'required')
    .map(([key]) => txt(fields.find((f) => f.key === key)?.label, 'bengali'));
  if (unanswered.length) out.push(`এই শ্রেণির যে প্রশ্নের উত্তর নেই: ${unanswered.join(', ')}`);
  return out;
}
