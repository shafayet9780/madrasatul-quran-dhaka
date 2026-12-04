import { describe, expect, it } from 'vitest';
import { allowedAge, ageOn, classAgesText, classesForAge, classesOutOfAge, parseIsoDate, sessionStart, youngestAgeText } from './age';
import { formatApplicationId, parseApplicationId } from './ids';
import { emailSuggestion, formatMobile, normaliseEmail, normaliseMobile } from './normalise';
import { fieldWithRole } from './form-config';
import { sampleSnapshot } from './testing/fixtures';

describe('mobile and email', () => {
  it('accepts Bengali digits, spaces and dashes', () => {
    expect(normaliseMobile('০১৭১২ ৩৪৫৬৭৮')).toBe('8801712345678');
    expect(normaliseMobile('+880 1712-345678')).toBe('8801712345678');
    expect(normaliseMobile('১৭১২ ৩৪৫৬৭৮')).toBe('8801712345678');
    expect(normaliseMobile('171234567')).toBeNull();
    expect(normaliseMobile('1712345678')).toBe('8801712345678');
  });

  it('formats for display', () => {
    expect(formatMobile('8801712345678')).toBe('01712-345678');
    expect(formatMobile('491701234567')).toBe('+491701234567');
  });

  it('normalises email and suggests fixes for common typos', () => {
    expect(normaliseEmail('  Rafiq.Islam@Gmail.com ')).toBe('rafiq.islam@gmail.com');
    expect(normaliseEmail('rafiq@gmail')).toBeNull();
    expect(emailSuggestion('rafiq.islam@gmial.com')).toBe('rafiq.islam@gmail.com');
    expect(emailSuggestion('rafiq@GMAIL.CON')).toBe('rafiq@gmail.com');
    expect(emailSuggestion('rafiq@gmail.com')).toBeNull();
    expect(emailSuggestion('no-at-sign')).toBeNull();
  });
});

describe('age', () => {
  it('rejects impossible dates', () => {
    expect(parseIsoDate('2021-02-29')).toBeNull();
    expect(parseIsoDate('2020-02-29')).toEqual({ y: 2020, m: 2, d: 29 });
    expect(parseIsoDate('12/03/2021')).toBeNull();
  });

  it('counts completed years and months at session start', () => {
    expect(sessionStart('2027')).toBe('2027-01-01');
    expect(ageOn('2021-03-12', '2027-01-01')).toEqual({ years: 5, months: 9 });
    expect(ageOn('2021-01-01', '2027-01-01')).toEqual({ years: 6, months: 0 });
    expect(ageOn('2021-01-02', '2027-01-01')).toEqual({ years: 5, months: 11 });
    expect(ageOn('2028-01-01', '2027-01-01')).toBeNull();
  });

  it('finds the classes whose age range fits', () => {
    const options = fieldWithRole(sampleSnapshot(), 'classApplied')!.options;
    expect(classesForAge(options, { years: 5, months: 9 })).toEqual(['kg']);
    expect(classesForAge(options, { years: 3, months: 0 })).toEqual([]);
    expect(classesForAge(options, null)).toEqual([]);
  });

  it('rules out only the classes the child is too young for, never one without a range', () => {
    const options = [...fieldWithRole(sampleSnapshot(), 'classApplied')!.options, { value: 'hifz', label: { bengali: 'হিফজ' }, code: 'H' }];
    expect(classesOutOfAge(options, { years: 5, months: 9 })).toEqual(['class_1', 'class_4']);
    expect(classesOutOfAge(options, { years: 5, months: 9 }, 3)).toEqual(['class_4']);
    expect(classesOutOfAge(options, null)).toEqual([]);
  });

  it('lets a child under the from age apply within the grace months', () => {
    const class4 = { ageMin: 10, ageMax: 11 };
    expect(allowedAge(class4, { years: 9, months: 9 }, 3)).toBe(true);
    expect(allowedAge(class4, { years: 9, months: 8 }, 3)).toBe(false);
    expect(allowedAge(class4, { years: 9, months: 6 }, 3)).toBe(false);
    expect(allowedAge(class4, { years: 9, months: 11 })).toBe(false);
    expect(allowedAge(class4, { years: 14, months: 0 }, 3)).toBe(true);
    expect(allowedAge({}, { years: 1, months: 0 }, 3)).toBe(true);
    expect(youngestAgeText(class4, 3, 'bengali')).toBe('৯ বছর ৯ মাস');
    expect(youngestAgeText(class4, 3, 'english')).toBe('9 years 9 months');
    expect(youngestAgeText(class4, undefined, 'bengali')).toBe('১০ বছর');
  });

  it('writes a class age range', () => {
    expect(classAgesText({ ageMin: 5, ageMax: 6 }, 'bengali')).toBe('৫');
    expect(classAgesText({ ageMin: 13, ageMax: 15 }, 'bengali')).toBe('১৩–১৪');
    expect(classAgesText({ ageMin: 13, ageMax: 15 }, 'english')).toBe('13–14');
    expect(classAgesText({ ageMin: 13 }, 'english')).toBe('13+');
    expect(classAgesText({ ageMax: 5 }, 'english')).toBe('0–4');
    expect(classAgesText({}, 'english')).toBe('');
  });
});

describe('application IDs', () => {
  const codes = ['N', 'KG', 'C1', 'C4'];

  it('formats with three-digit serials', () => {
    expect(formatApplicationId('KG', 17)).toBe('KG-017');
    expect(formatApplicationId('N', 1000)).toBe('N-1000');
  });

  it('parses what guardians type', () => {
    expect(parseApplicationId('kg 17', codes)).toBe('KG-017');
    expect(parseApplicationId('KG-০১৭', codes)).toBe('KG-017');
    expect(parseApplicationId('c1017', codes)).toBe('C1-017');
    expect(parseApplicationId('n-5', codes)).toBe('N-005');
    expect(parseApplicationId('X-017', codes)).toBeNull();
    expect(parseApplicationId('KG-000', codes)).toBeNull();
    expect(parseApplicationId('01712345678', codes)).toBeNull();
  });
});
