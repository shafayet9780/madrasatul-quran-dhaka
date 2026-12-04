import { describe, expect, it } from 'vitest';
import { answerText } from './answer-text';
import { ageWarning, classWarnings, movableClasses, officeClasses } from './class-change';
import { fieldWithRole } from './form-config';
import { sampleSnapshot } from './testing/fixtures';

const snap = sampleSnapshot();
const option = (value: string) => officeClasses(snap).find((o) => o.value === value)!;

describe('office class change', () => {
  it('offers the open classes, then the closed ones', () => {
    const field = fieldWithRole(snap, 'classApplied')!;
    const withClosed = { ...snap, sections: snap.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f === field ? { ...f, closedOptions: [{ value: 'play', label: { bengali: 'প্লে' }, code: 'P' }] } : f)) })) };
    expect(officeClasses(withClosed).map((o) => [o.value, o.closed])).toEqual([
      ['nursery', false],
      ['kg', false],
      ['class_1', false],
      ['class_4', false],
      ['play', true],
    ]);
  });

  it('moves only to classes the application’s form version has, whose labels it can print', () => {
    const later = structuredClone(snap);
    const field = fieldWithRole(later, 'classApplied')!;
    field.options.push({ value: 'hifz', label: { bengali: 'হিফজ' }, code: 'H' });
    expect(movableClasses(later, snap).map((o) => o.value)).toEqual(['nursery', 'kg', 'class_1', 'class_4']);
    const closed = { ...field, options: [], closedOptions: [{ value: 'kg', label: { bengali: 'কেজি' } }] };
    const labels = { yes: '', no: '', notGiven: '', fileAttached: () => '', fileMissing: '' };
    expect(answerText(closed, 'kg', 'bengali', labels)).toBe('কেজি');
  });

  it('warns when the child is too young for the new class', () => {
    expect(ageWarning(option('kg'), '2021-03-12', '2027')).toBeNull();
    expect(ageWarning(option('nursery'), '2021-03-12', '2027')).toBeNull();
    expect(ageWarning(option('class_1'), '2021-03-12', '2027')).toBe('বয়স ৫ বছর ৯ মাস (১ জানুয়ারি ২০২৭-এ), এই শ্রেণির জন্য বয়স অন্তত ৬ বছর');
    expect(ageWarning(option('class_1'), '2021-03-12', '2027', 3)).toBeNull();
    expect(ageWarning(option('class_1'), '2021-04-12', '2027', 3)).toBe('বয়স ৫ বছর ৮ মাস (১ জানুয়ারি ২০২৭-এ), এই শ্রেণির জন্য বয়স অন্তত ৫ বছর ৯ মাস');
    expect(ageWarning(option('class_1'), null, '2027')).toBeNull();
    expect(ageWarning(undefined, '2021-03-12', '2027')).toBeNull();
  });

  it('lists the age range and the new class’s unanswered questions, never refusing the move', () => {
    const answers = { student_name_bn: 'আব্দুল্লাহ', date_of_birth: '2021-03-12', class_applied: 'class_1' };
    const warnings = classWarnings(snap, answers, option('class_1'), '2021-03-12', '2027');
    expect(warnings[0]).toContain('এই শ্রেণির জন্য বয়স অন্তত ৬ বছর');
    expect(warnings.at(-1)).toMatch(/^এই শ্রেণির যে প্রশ্নের উত্তর নেই: /);
    expect(warnings.at(-1)).not.toContain('যে শ্রেণীতে ভর্তি হতে চান');
  });
});
