import { describe, expect, it } from 'vitest';
import { blockedClasses, chapterStatus, checkAll, checkField, checkSection, classAgeMismatch, classRequirementErrors, isVisible, sanitizeDraft, type Answers } from './answers';
import { allFields } from './form-config';
import { sampleSnapshot } from './testing/fixtures';

const snap = sampleSnapshot();
const field = (key: string) => allFields(snap).find((f) => f.key === key)!;
const photo = { key: 'drafts/abc/photo.jpg', name: 'photo.jpg', size: 180000, type: 'image/jpeg' };

const complete: Answers = {
  student_photo: photo,
  student_name_bn: 'আব্দুল্লাহ আল-মাহমুদ',
  student_name_en: 'Abdullah Al-Mahmud',
  date_of_birth: '2021-03-12',
  class_applied: 'kg',
  birth_certificate: { ...photo, key: 'drafts/abc/bc.pdf', type: 'application/pdf' },
  father_name: 'মোহাম্মদ রফিকুল ইসলাম',
  father_occupation: 'service',
  father_organization: 'ঢাকা ব্যাংক',
  father_prayer_location: ['mosque'],
  father_smoking: 'no',
  father_facebook: 'নেই',
  father_mobile: '০১৭১২-৩৪৫৬৭৮',
  email: 'Rafiq@Gmail.com',
  address: 'বাসা ১২, মিরপুর ১০',
};

describe('show-when', () => {
  it('shows a field only for the listed answers', () => {
    const org = field('father_organization');
    expect(isVisible(org, { father_occupation: 'service' })).toBe(true);
    expect(isVisible(org, { father_occupation: 'other' })).toBe(false);
    expect(isVisible(org, {})).toBe(false);
    expect(isVisible(field('father_name'), {})).toBe(true);
  });
});

describe('sanitizeDraft', () => {
  it('keeps partial text but drops unknown keys, bad options and foreign files', () => {
    const out = sanitizeDraft(
      snap,
      {
        father_mobile: '0171',
        unknown: 'x',
        class_applied: 'grade_9',
        father_prayer_location: ['mosque', 'office', 'mosque', 3],
        father_smoking: 'maybe',
        student_photo: { ...photo, key: 'drafts/other/photo.jpg' },
        student_name_bn: 'ক'.repeat(600),
      },
      (f) => f.key.startsWith('drafts/abc/'),
    );
    expect(out).toEqual({ father_mobile: '0171', father_prayer_location: ['mosque'], student_name_bn: 'ক'.repeat(500) });
  });
});

describe('checkField', () => {
  it('normalises values', () => {
    expect(checkField(field('father_mobile'), '০১৭১২-৩৪৫৬৭৮')).toEqual({ value: '8801712345678' });
    expect(checkField(field('email'), ' Rafiq@Gmail.com')).toEqual({ value: 'rafiq@gmail.com' });
    expect(checkField(field('children_count'), '২')).toEqual({ value: 2 });
  });

  it('reports format errors and required answers', () => {
    expect(checkField(field('father_mobile'), '12345')).toEqual({ error: 'invalid_mobile' });
    expect(checkField(field('date_of_birth'), '2021-02-30')).toEqual({ error: 'invalid_date' });
    expect(checkField(field('father_name'), '   ')).toEqual({ error: 'required' });
    expect(checkField(field('children_count'), undefined)).toEqual({});
  });
});

describe('chapters and submit', () => {
  it('accepts a complete application and drops hidden answers', () => {
    const { errors, values } = checkAll(snap, { ...complete, father_occupation: 'other' });
    expect(errors).toEqual({});
    expect(values.father_organization).toBeUndefined();
    expect(values.father_mobile).toBe('8801712345678');
    expect(values.email).toBe('rafiq@gmail.com');
  });

  it('lists every missing or invalid field', () => {
    const { father_facebook, ...rest } = complete;
    void father_facebook;
    const { errors } = checkAll(snap, { ...rest, father_mobile: '12' });
    expect(errors).toEqual({ father_facebook: 'required', father_mobile: 'invalid_mobile' });
  });

  it('counts chapter progress for the hub', () => {
    const father = snap.sections[1];
    expect(chapterStatus(father, {})).toEqual({ status: 'not_started', required: 5, answered: 0 });
    expect(chapterStatus(father, { father_name: 'ক', father_occupation: 'service' }).status).toBe('in_progress');
    expect(chapterStatus(father, complete)).toEqual({ status: 'done', required: 5, answered: 5 });
    expect(checkSection(father, complete).errors).toEqual({});
  });
});

describe('class requirements', () => {
  // Class 4 takes girls who know nahw and sarf: gender is asked before the class, Arabic after it.
  const withRules = (arabicShownFor = ['kg', 'class_4']) => {
    const s = sampleSnapshot();
    const fields = s.sections[0].fields;
    fields.splice(3, 0, { key: 'gender', label: { bengali: 'লিঙ্গ' }, type: 'radio', required: true, options: [{ value: 'male', label: { bengali: 'ছেলে' } }, { value: 'female', label: { bengali: 'মেয়ে' } }] });
    fields.push({
      key: 'arabic',
      label: { bengali: 'আরবি' },
      type: 'radio',
      required: true,
      showWhen: { field: 'class_applied', values: arabicShownFor },
      options: [{ value: 'beginner', label: { bengali: 'নতুন' } }, { value: 'nahw', label: { bengali: 'নাহু, সরফ জানে' } }],
    });
    fields.find((f) => f.key === 'class_applied')!.options.find((o) => o.value === 'class_4')!.requires = [
      { field: 'gender', values: ['female'], message: { bengali: 'শুধু মেয়েদের জন্য' } },
      { field: 'arabic', values: ['nahw'], message: { bengali: 'নাহু-সরফ জানা আবশ্যক' } },
    ];
    return s;
  };
  const errorsOf = (s: ReturnType<typeof sampleSnapshot>, answers: Answers) =>
    Object.fromEntries([...classRequirementErrors(allFields(s), answers)].map(([k, v]) => [k, v.message.bengali]));

  it('shows a broken requirement on the question that breaks it', () => {
    const s = withRules();
    expect(errorsOf(s, { class_applied: 'class_4', gender: 'male', arabic: 'nahw' })).toEqual({ gender: 'শুধু মেয়েদের জন্য' });
    expect(errorsOf(s, { class_applied: 'class_4', gender: 'female', arabic: 'beginner' })).toEqual({ arabic: 'নাহু-সরফ জানা আবশ্যক' });
    expect(errorsOf(s, { class_applied: 'class_4', gender: 'female', arabic: 'nahw' })).toEqual({});
    // Other classes have no requirements.
    expect(errorsOf(s, { class_applied: 'kg', gender: 'male', arabic: 'beginner' })).toEqual({});
  });

  it('leaves an unanswered required question to "required", and puts a hidden one on the class', () => {
    expect(errorsOf(withRules(), { class_applied: 'class_4', gender: 'female' })).toEqual({});
    expect(errorsOf(withRules(['kg']), { class_applied: 'class_4', gender: 'female' })).toEqual({ class_applied: 'নাহু-সরফ জানা আবশ্যক' });
    // A hidden question's leftover answer does not count.
    expect(errorsOf(withRules(['kg']), { class_applied: 'class_4', gender: 'female', arabic: 'nahw' })).toEqual({ class_applied: 'নাহু-সরফ জানা আবশ্যক' });
  });

  it('blocks submitting and keeps the chapter open', () => {
    const s = withRules();
    const answers = { ...complete, date_of_birth: '2017-03-12', class_applied: 'class_4', gender: 'female', arabic: 'beginner' };
    expect(checkAll(s, answers).errors).toEqual({ arabic: 'class_requirement' });
    expect(chapterStatus(s.sections[0], answers, allFields(s)).status).toBe('in_progress');
    expect(checkAll(s, { ...answers, arabic: 'nahw' }).errors).toEqual({});
  });

  it('rules out a class once an earlier answer breaks one of its requirements', () => {
    const fields = allFields(withRules());
    expect(blockedClasses(fields, {})).toEqual([]);
    expect(blockedClasses(fields, { gender: 'male' })).toEqual(['class_4']);
    // A question after the class never rules it out (it may be hidden for the class chosen now).
    expect(blockedClasses(fields, { gender: 'female', arabic: 'beginner' })).toEqual([]);
  });
});

describe('class age range', () => {
  const fields = allFields(snap);
  it('refuses a class outside the age on 1 January of the session', () => {
    // Born 12 March 2021: 5 years 9 months on 1 January 2027, KG (5).
    expect(classAgeMismatch(fields, complete, '2027')).toBeNull();
    const old = { ...complete, class_applied: 'class_1' };
    expect(classAgeMismatch(fields, old, '2027')).toMatchObject({ option: { value: 'class_1' }, age: { years: 5, months: 9 } });
    expect(checkAll(snap, old).errors).toEqual({ class_applied: 'class_age' });
  });

  it('lets an older child apply, and a younger one within the class question’s grace', () => {
    expect(checkAll(snap, { ...complete, class_applied: 'nursery' }).errors).toEqual({});
    const graced = fields.map((f) => (f.role === 'classApplied' ? { ...f, ageGraceMonths: 3 } : f));
    // 5 years 9 months: class 1 (from 6) with 3 months' grace.
    expect(classAgeMismatch(graced, { ...complete, class_applied: 'class_1' }, '2027')).toBeNull();
    expect(classAgeMismatch(graced, { ...complete, class_applied: 'class_1', date_of_birth: '2021-04-12' }, '2027')).toMatchObject({ option: { value: 'class_1' } });
  });

  it('applies to special-consideration classes too', () => {
    expect(checkAll(snap, { ...complete, class_applied: 'class_4' }).errors).toEqual({ class_applied: 'class_age' });
  });

  it('waits for a valid date of birth, and leaves classes without a range open', () => {
    expect(classAgeMismatch(fields, { ...complete, class_applied: 'class_1', date_of_birth: '' }, '2027')).toBeNull();
    const open = fields.map((f) => (f.role === 'classApplied' ? { ...f, options: f.options.map((o) => ({ ...o, ageMin: undefined, ageMax: undefined })) } : f));
    expect(classAgeMismatch(open, { ...complete, class_applied: 'class_1' }, '2027')).toBeNull();
  });

  it('keeps the chapter open only when the session is given', () => {
    const s = snap.sections.find((x) => x.fields.some((f) => f.role === 'classApplied'))!;
    const old = { ...complete, class_applied: 'class_1' };
    expect(chapterStatus(s, old, fields, '2027').status).toBe('in_progress');
    expect(checkSection(s, old, fields).errors.class_applied).toBeUndefined();
  });
});

describe('closed class', () => {
  it('asks a draft that chose a closed class to choose again', () => {
    const f = { ...field('class_applied'), closedOptions: [{ value: 'play', label: { bengali: 'প্লে' } }] };
    expect(checkField(f, 'play')).toEqual({ error: 'class_closed' });
    expect(checkField(f, 'nope')).toEqual({ error: 'invalid_option' });
    expect(checkField(f, 'kg')).toEqual({ value: 'kg' });
  });
});

describe('a question that became multiple choice', () => {
  it('asks a draft that answered it as one choice again', () => {
    const f = { key: 'heard', label: { bengali: 'জেনেছেন' }, type: 'checkbox' as const, required: true, options: [{ value: 'facebook', label: { bengali: 'ফেসবুক' } }] };
    expect(checkField(f, 'friends_family')).toEqual({ error: 'required' });
    expect(checkField({ ...f, required: false }, 'friends_family')).toEqual({});
    expect(checkField(f, ['facebook'])).toEqual({ value: ['facebook'] });
  });
});
