// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { addNote, adminCycle, applicationCounts, applicationDetail, changeClass, changeTransport, deleteUnpaid, outOfAgeApplications, listApplications, overview, logReceiptReprint, printReceipts, receiptApplications, receiptTargets, setEvaluationDay, setStatuses, transportAreas, transportCounts } from './admin';
import { cycleClasses, idClassCodes, syncCycle, type CycleState } from './cycle';
import { createDraft, getByToken, saveDraft, submitDraft, type Application } from './drafts';
import { acceptHeldPayment, confirmPayment, latestPayment, startPayment } from './payments';
import { applicationEvents, applications } from './schema';
import type { FormDocument } from './snapshot';
import { birthDateFor, sampleSnapshot } from './testing/fixtures';
import { liveFeeDocument } from './testing/live-form';
import { TRANSPORT_FIELDS, TRANSPORT_GROUP } from './updates-2027';
import { mockGateway, type MockGateway } from './testing/mock-gateway';
import { startTestDb } from './testing/pg';
import type { AdmissionsDb } from './db';
import type { BlobStore } from './uploads';

let db: AdmissionsDb;
let stop: () => Promise<void>;
let cycle: CycleState;
let gateway: MockGateway;
let formDoc: FormDocument;

beforeAll(async () => {
  ({ db, stop } = await startTestDb());
});
afterAll(async () => stop());
beforeEach(async () => {
  await db.execute(sql`TRUNCATE admission_cycles, applications, application_events, payments, application_serials RESTART IDENTITY CASCADE`);
  const s = sampleSnapshot();
  const doc: FormDocument = {
    _rev: 'r1',
    formSettings: { isEnabled: true },
    declarationText: s.settings.declaration,
    cycle: { session: '2027', applicationFee: 500, evaluationFee: 500, closesAt: '2099-01-01T00:00:00Z' },
    sections: structuredClone(s.sections),
  };
  formDoc = doc;
  cycle = (await syncCycle(doc))!;
  gateway = mockGateway();
});

async function application(opts: { name: string; mobile: string; classValue?: string; pay?: 'pay' | 'risky' | false; submit?: boolean }): Promise<Application> {
  const started = await createDraft(cycle, { mobile: opts.mobile, email: 'a@b.co', locale: 'bengali' });
  if (!started.ok) throw new Error('start');
  let app = (await getByToken(started.token))!;
  const file = (k: string, type = 'image/jpeg') => ({ key: `admissions/${app.id}/${k}-x`, name: k, size: 1, type });
  await saveDraft(app, cycle.snapshot, {
    student_photo: file('student_photo'),
    student_name_bn: opts.name,
    student_name_en: 'Student',
    date_of_birth: birthDateFor(opts.classValue ?? 'kg'),
    class_applied: opts.classValue ?? 'kg',
    birth_certificate: file('birth_certificate', 'application/pdf'),
    father_name: 'রফিক',
    father_occupation: 'other',
    father_prayer_location: ['mosque'],
    father_smoking: 'no',
    father_facebook: 'নেই',
    address: 'মিরপুর',
  });
  if (opts.submit === false) return (await getByToken(started.token))!;
  app = (await getByToken(started.token))!;
  await submitDraft(app, cycle.snapshot, true);
  app = (await getByToken(started.token))!;
  if (opts.pay) {
    await startPayment(app, cycle.snapshot, 'https://x.org', gateway);
    const p = (await latestPayment(app.id))!;
    await confirmPayment(p.tranId, gateway.complete(p.tranId, opts.pay)!, 'ipn', gateway);
  }
  return (await getByToken(started.token))!;
}

describe('admin queries', () => {
  it('lists paid and unpaid applications with search and filters', async () => {
    const a = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    await application({ name: 'আয়েশা', mobile: '01812345678', classValue: 'nursery', pay: 'pay' });
    await application({ name: 'উমর', mobile: '01912345678' });
    await application({ name: 'হাসান', mobile: '01612345678', submit: false });

    expect((await adminCycle())!.session).toBe('2027');
    expect(await applicationCounts(cycle.cycleId)).toEqual({ paid: 2, unpaid: 2 });
    const paid = await listApplications(cycle.cycleId, { tab: 'paid' });
    expect(paid.rows.map((r) => r.publicRef)).toEqual(['N-001', 'KG-001']);
    expect(paid.rows[1].paymentAttempts).toBe(1);
    expect((await listApplications(cycle.cycleId, { tab: 'paid', q: 'kg 1', classCodes: ['N', 'KG', 'C1', 'C4'] })).rows.map((r) => r.id)).toEqual([a.id]);
    expect((await listApplications(cycle.cycleId, { tab: 'paid', q: '০১৭১২' })).rows.map((r) => r.id)).toEqual([a.id]);
    expect((await listApplications(cycle.cycleId, { tab: 'paid', q: 'আয়েশা' })).total).toBe(1);
    expect((await listApplications(cycle.cycleId, { tab: 'paid', classCode: 'N' })).total).toBe(1);
    expect((await listApplications(cycle.cycleId, { tab: 'unpaid' })).total).toBe(2);
    expect((await listApplications(cycle.cycleId, { tab: 'unpaid', status: 'draft' })).rows.map((r) => r.studentNameBn)).toEqual(['হাসান']);
  });

  it('changes status, marks evaluation day, keeps notes, and logs each', async () => {
    const a = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    const unpaid = await application({ name: 'উমর', mobile: '01912345678' });
    expect(await setStatuses([a.id, unpaid.id], 'interview')).toBe(1);
    expect(await setStatuses([a.id], 'interview')).toBe(0);
    expect(await setEvaluationDay(a.id, 'attended', true)).toBe(true);
    expect(await setEvaluationDay(a.id, 'evalFee', true)).toBe(true);
    expect(await setEvaluationDay(unpaid.id, 'attended', true)).toBe(false);
    expect(await addNote(a.id, '  পরিবহন দরকার  ')).toBe(true);
    expect(await addNote(a.id, '   ')).toBe(false);

    const detail = (await applicationDetail(a.id))!;
    expect(detail.app).toMatchObject({ status: 'interview' });
    expect(detail.app.attendedAt).not.toBeNull();
    expect(detail.app.evalFeeReceivedAt).not.toBeNull();
    expect(detail.payments).toHaveLength(1);
    expect(detail.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['note', 'eval_fee', 'attended', 'status', 'paid']));
    expect(detail.events.find((e) => e.kind === 'eval_fee')!.detail).toEqual({ receiptNo: '2027/001' });
    expect(detail.events.find((e) => e.kind === 'note')!.detail).toEqual({ text: 'পরিবহন দরকার' });
    expect(await applicationDetail('nope')).toBeNull();
  });

  it('numbers assessment fee receipts once each, and marks reprints as duplicates', async () => {
    const a = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    const b = await application({ name: 'উমর', mobile: '01912345678', pay: 'pay' });
    const test = await application({ name: 'পরীক্ষা', mobile: '01812345678', pay: 'pay' });
    await db.update(applications).set({ isTest: true }).where(eq(applications.id, test.id));
    const app = async (id: string) => (await applicationDetail(id))!.app;

    await setEvaluationDay(b.id, 'evalFee', true);
    await setEvaluationDay(a.id, 'evalFee', true);
    await setEvaluationDay(test.id, 'evalFee', true);
    expect([(await app(b.id)).evalReceiptNo, (await app(a.id)).evalReceiptNo, (await app(test.id)).evalReceiptNo]).toEqual([1, 2, null]);

    expect(await printReceipts([a.id])).toEqual({ printed: [a.id], duplicates: [], numbers: { [a.id]: '2027/002' } });
    expect(await printReceipts([a.id])).toEqual({ printed: [a.id], duplicates: [a.id], numbers: { [a.id]: '2027/002' } });
    expect(await logReceiptReprint([a.id, b.id])).toBe(1); // b was never printed
    const printed = (await applicationDetail(a.id))!.events.filter((e) => e.kind === 'eval_receipt_printed').map((e) => e.detail);
    expect(printed).toEqual([
      { again: true, receiptNo: '2027/002' },
      { duplicate: true, receiptNo: '2027/002' },
      { duplicate: false, receiptNo: '2027/002' },
    ]);
    expect(await printReceipts([test.id])).toEqual({ printed: [test.id], duplicates: [], numbers: {} });

    // Switched off and on again: the same number, and the printed receipt keeps its date.
    const { evalFeeReceivedAt: first, evalReceiptDate } = await app(a.id);
    expect(evalReceiptDate).toEqual(first);
    await new Promise((r) => setTimeout(r, 5));
    await setEvaluationDay(a.id, 'evalFee', false);
    await setEvaluationDay(a.id, 'evalFee', true);
    const again = await app(a.id);
    expect(again.evalReceiptNo).toBe(2);
    expect(again.evalFeeReceivedAt!.getTime()).toBeGreaterThan(first!.getTime());
    expect(again.evalReceiptDate).toEqual(first);
  });

  it('numbers receipts printed in advance at the print, in class and ID order, and keeps them when the fee is received', async () => {
    const one = await application({ name: 'ক', mobile: '01712345601', classValue: 'class_1', pay: 'pay' });
    const kg1 = await application({ name: 'খ', mobile: '01712345602', pay: 'pay' });
    const kg2 = await application({ name: 'গ', mobile: '01712345603', pay: 'pay' });
    const early = await application({ name: 'ঘ', mobile: '01712345604', pay: 'pay' });
    const unpaid = await application({ name: 'ঙ', mobile: '01712345605' });
    const test = await application({ name: 'চ', mobile: '01712345607', pay: 'pay' });
    await db.update(applications).set({ isTest: true }).where(eq(applications.id, test.id));
    await setEvaluationDay(early.id, 'evalFee', true); // 1

    // The bulk page's targets: paid, tests left out; nothing is numbered by looking.
    const targets = await receiptTargets(cycle.cycleId, { tab: 'paid' }, 200);
    expect(targets.total).toBe(4);
    expect(await receiptTargets(cycle.cycleId, { tab: 'paid' }, 0)).toEqual({ ids: [], total: 4 });
    const ids = [one.id, kg2.id, early.id, kg1.id, unpaid.id];
    expect((await receiptApplications(cycle.cycleId, ids)).filter((x) => x.evalReceiptNo).length).toBe(1);

    // The print numbers them in the form's class order (কেজি before ১ম), then ID.
    const result = await printReceipts(ids);
    expect(result.duplicates).toEqual([]);
    expect(result.printed).toHaveLength(4);
    const apps = await receiptApplications(cycle.cycleId, ids, ['N', 'KG', 'C1', 'C4']);
    expect(apps.map((x) => [x.publicRef, x.evalReceiptNo, result.numbers[x.id]])).toEqual([
      ['KG-001', 2, '2027/002'],
      ['KG-002', 3, '2027/003'],
      ['KG-003', 1, '2027/001'],
      ['C1-001', 4, '2027/004'],
    ]);
    // Printed before the fee: no date kept yet.
    expect(apps.find((x) => x.id === kg1.id)!.evalReceiptDate).toBeNull();

    // Fee received later: same number; a reprint is a duplicate and fixes the date.
    await setEvaluationDay(kg1.id, 'evalFee', true);
    expect((await applicationDetail(kg1.id))!.app.evalReceiptNo).toBe(2);
    expect((await printReceipts([kg1.id])).duplicates).toEqual([kg1.id]);
    expect((await applicationDetail(kg1.id))!.app.evalReceiptDate).not.toBeNull();

    // The next number continues after the bulk ones.
    const late = await application({ name: 'ছ', mobile: '01712345606', pay: 'pay' });
    await setEvaluationDay(late.id, 'evalFee', true);
    expect((await applicationDetail(late.id))!.app.evalReceiptNo).toBe(5);
  });

  it('deletes an unpaid application with its documents, never a paid one', async () => {
    const deleted: string[] = [];
    const store: BlobStore = { put: async () => {}, get: async () => null, del: async (p) => void deleted.push(p) };
    const paid = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    const unpaid = await application({ name: 'উমর', mobile: '01912345678' });
    expect(await deleteUnpaid(paid.id, store)).toBe('paid');
    // Not while the guardian is on the payment page.
    const paying = await application({ name: 'আয়েশা', mobile: '01812345678' });
    await startPayment(paying, cycle.snapshot, 'https://x.org', gateway);
    expect(await deleteUnpaid(paying.id, store)).toBe('paying');
    expect(await deleteUnpaid(unpaid.id, store)).toBe('deleted');
    expect(deleted.sort()).toEqual([`admissions/${unpaid.id}/birth_certificate-x`, `admissions/${unpaid.id}/student_photo-x`]);
    expect(await db.select().from(applications).where(eq(applications.id, unpaid.id))).toEqual([]);
    const log = await db.select().from(applicationEvents).where(eq(applicationEvents.kind, 'deleted'));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ applicationId: null, label: 'উমর' });
    expect(await deleteUnpaid(unpaid.id, store)).toBe('not_found');
  });

  it('deletes a test application even when paid', async () => {
    const store: BlobStore = { put: async () => {}, get: async () => null, del: async () => {} };
    cycle = { ...cycle, testPass: true };
    const test = await application({ name: 'পরীক্ষা', mobile: '01712345678', pay: 'pay' });
    expect(test.publicRef).toBe('TEST-001');
    const paying = await application({ name: 'পরীক্ষা ২', mobile: '01812345678' });
    await startPayment(paying, cycle.snapshot, 'https://x.org', gateway);
    expect(await deleteUnpaid(test.id, store)).toBe('deleted');
    expect(await deleteUnpaid(paying.id, store)).toBe('deleted');
    expect(await db.select().from(applications)).toEqual([]);
  });

  it('a held payment accepted by the office gets the next ID', async () => {
    const risky = await application({ name: 'আয়েশা', mobile: '01812345678', pay: 'risky' });
    expect(risky.publicRef).toBeNull();
    const p = (await latestPayment(risky.id))!;
    expect(p.status).toBe('held');
    expect(await deleteUnpaid(risky.id)).toBe('paid');
    expect(await acceptHeldPayment(p.id, crypto.randomUUID())).toEqual({ outcome: 'not_valid' });
    expect(await acceptHeldPayment(p.id, risky.id)).toMatchObject({ outcome: 'paid', publicRef: 'KG-001' });
    expect(await acceptHeldPayment(p.id, risky.id)).toEqual({ outcome: 'not_valid' });
  });

  it('summarises the cycle for the overview', async () => {
    const a = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    await application({ name: 'আয়েশা', mobile: '01812345678', classValue: 'nursery', pay: 'pay' });
    await application({ name: 'উমর', mobile: '01912345678' });
    await setEvaluationDay(a.id, 'attended', true);
    const o = await overview(cycle.cycleId, null);
    expect(o).toMatchObject({ paid: 2, unpaid: 1, drafts: 0, attended: 1, evalFees: 0 });
    expect(o.byClass.sort((x, y) => x.classCode.localeCompare(y.classCode))).toEqual([
      { classCode: 'KG', count: 1 },
      { classCode: 'N', count: 1 },
    ]);
    expect(o.byDay).toHaveLength(1);
    expect(o.byDay[0].count).toBe(2);
    expect(o.recent).toHaveLength(2);
  });

  it('counts each ticked way they heard, and single answers from before it was multiple choice', async () => {
    const ids: string[] = [];
    for (const [name, mobile] of [['আব্দুল্লাহ', '01712345678'], ['আয়েশা', '01812345678'], ['উমর', '01912345678'], ['খাদিজা', '01612345678']])
      ids.push((await application({ name, mobile, pay: 'pay' })).id);
    // A draft (started, not paid) counts as started only.
    ids.push((await application({ name: 'যায়েদ', mobile: '01512345678', submit: false })).id);
    const answers = [['facebook', 'friends'], ['facebook'], 'friends_family', null, ['facebook']];
    for (const [i, heard] of answers.entries())
      await db.execute(sql`UPDATE applications SET answers = answers || jsonb_build_object('heard_from', ${JSON.stringify(heard)}::jsonb) WHERE id = ${ids[i]}`);
    const o = await overview(cycle.cycleId, 'heard_from');
    expect(o.heardFrom).toEqual([
      { value: 'facebook', started: 3, paid: 2 },
      { value: 'friends', started: 1, paid: 1 },
      { value: 'friends_family', started: 1, paid: 1 },
      { value: '', started: 1, paid: 1 },
    ]);
  });

  it('filters and counts by transport stop, booked once admitted', async () => {
    const ids: string[] = [];
    for (const [name, mobile] of [['আব্দুল্লাহ', '01712345678'], ['আয়েশা', '01812345678'], ['উমর', '01912345678'], ['খাদিজা', '01612345678']])
      ids.push((await application({ name, mobile, pay: 'pay' })).id);
    const stops = [{ transport_stop: 'mirpur_micro:m10' }, { transport_stop: 'uttara_auto:s18' }, { transport_stop: 'none', transport_area: ' বনানী ' }, {}];
    for (const [i, extra] of stops.entries())
      await db.execute(sql`UPDATE applications SET answers = answers || ${JSON.stringify(extra)}::jsonb WHERE id = ${ids[i]}`);
    await setStatuses([ids[0]], 'admitted');
    const list = async (filter: { routes: string[] } | { kind: 'none' | 'no' }) =>
      (await listApplications(cycle.cycleId, { tab: 'paid', transport: { key: 'transport_stop', filter } })).rows.map((r) => r.id).sort();
    expect(await list({ routes: ['mirpur_micro', 'uttara_auto'] })).toEqual([ids[0], ids[1]].sort());
    expect(await list({ routes: ['uttara_auto'] })).toEqual([ids[1]]);
    expect(await list({ routes: [] })).toEqual([]);
    expect(await list({ kind: 'none' })).toEqual([ids[2]]);
    expect(await list({ kind: 'no' })).toEqual([ids[3]]);
    const counts = await transportCounts(cycle.cycleId, 'transport_stop');
    expect(counts).toEqual(
      expect.arrayContaining([
        { value: 'mirpur_micro:m10', status: 'admitted', count: 1 },
        { value: 'uttara_auto:s18', status: 'paid', count: 1 },
        { value: 'none', status: 'paid', count: 1 },
        { value: null, status: 'paid', count: 1 },
      ]),
    );
    expect(await transportAreas(cycle.cycleId, 'transport_stop', 'transport_area')).toEqual([{ area: 'বনানী', count: 1 }]);
  });

  it('moves a paid application to another class, keeping its ID, and lists it as outside the age range', async () => {
    const a = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    const unpaid = await application({ name: 'উমর', mobile: '01912345678' });
    await db.update(applications).set({ pdfKey: `admissions/${a.id}/old.pdf`, mirroredAt: new Date() }).where(eq(applications.id, a.id));
    const now = (await adminCycle())!;
    expect(await outOfAgeApplications(now)).toEqual([]);

    expect(await changeClass(a.id, 'class_1')).toEqual({ ok: true, warnings: ['বয়স ৫ বছর ৯ মাস (১ জানুয়ারি ২০২৭-এ), এই শ্রেণির জন্য বয়স অন্তত ৬ বছর'] });
    const [row] = await db.select().from(applications).where(eq(applications.id, a.id));
    expect(row).toMatchObject({ publicRef: a.publicRef, serial: a.serial, classValue: 'class_1', classCode: 'C1', pdfKey: null, mirroredAt: null });
    expect(row.answers.class_applied).toBe('class_1');
    const [event] = await db.select().from(applicationEvents).where(eq(applicationEvents.kind, 'class_changed'));
    expect(event).toMatchObject({ applicationId: a.id, label: a.publicRef, actor: 'admin', detail: { from: 'কেজি', to: '১ম শ্রেণী' } });
    expect(await outOfAgeApplications(now)).toEqual([{ id: a.id, publicRef: a.publicRef, name: 'আব্দুল্লাহ', classValue: 'class_1', warning: expect.stringContaining('এই শ্রেণির জন্য বয়স অন্তত ৬ বছর') }]);

    expect(await changeClass(a.id, 'class_1')).toEqual({ ok: false, reason: 'same' });
    expect(await changeClass(a.id, 'nope')).toEqual({ ok: false, reason: 'unknown_class' });
    expect(await changeClass(unpaid.id, 'class_1')).toEqual({ ok: false, reason: 'not_paid' });
    expect(await changeClass(a.id, 'kg')).toEqual({ ok: true, warnings: [] });
  });

  it('changes a paid application’s transport, to a stop added after its form version too', async () => {
    const a = await application({ name: 'আব্দুল্লাহ', mobile: '01712345678', pay: 'pay' });
    expect(await changeTransport(a.id, { interest: 'no' })).toEqual({ ok: false, reason: 'no_transport' });
    // A version with the transport questions, then the application answered on it ("not on a route").
    const next = structuredClone(formDoc);
    const last = next.sections!.at(-1)!;
    last.groups = [...(last.groups ?? []), structuredClone(TRANSPORT_GROUP)] as never;
    last.fields = [...(last.fields ?? []), ...structuredClone(TRANSPORT_FIELDS)] as never;
    const v2 = (await syncCycle({ ...next, fees: liveFeeDocument(), _rev: 'r2' } as never))!;
    expect(v2.version).toBe(2);
    await db.execute(sql`UPDATE applications SET snapshot_version = 2, pdf_key = 'old.pdf', mirrored_at = now(), answers = answers || ${JSON.stringify({ transport_interest: 'yes', transport_stop: 'none', transport_area: 'বনানী' })}::jsonb WHERE id = ${a.id}`);
    const stop = v2.snapshot.transport!.routes[0];
    const value = `${stop.key}:${stop.stops[1].key}`;

    expect(await changeTransport(a.id, { interest: 'yes', stop: 'nowhere:x' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await changeTransport(a.id, { interest: 'yes', stop: value })).toEqual({ ok: true, warnings: [] });
    const [row] = await db.select().from(applications).where(eq(applications.id, a.id));
    expect(row).toMatchObject({ publicRef: a.publicRef, pdfKey: null, mirroredAt: null });
    expect(row.answers).toMatchObject({ transport_interest: 'yes', transport_stop: value });
    expect(row.answers.transport_area).toBeUndefined();
    const [event] = await db.select().from(applicationEvents).where(eq(applicationEvents.kind, 'transport_changed'));
    expect(event).toMatchObject({ label: a.publicRef, actor: 'admin', detail: { from: 'আমার এলাকা কোনো রুটে নেই: বনানী', to: expect.stringContaining(stop.stops[1].name.bengali) } });
    expect(await changeTransport(a.id, { interest: 'yes', stop: value })).toEqual({ ok: false, reason: 'same' });
    expect(await changeTransport(a.id, { interest: 'no' })).toEqual({ ok: true, warnings: [] });
  });

  it('keeps a class taken out of the form for filters and IDs while an application chose it', async () => {
    await application({ name: 'আয়েশা', mobile: '01812345678', classValue: 'nursery', pay: 'pay' });
    await application({ name: 'উমর', mobile: '01912345678', submit: false });
    const next = structuredClone(formDoc);
    const classField = next.sections!.flatMap((x) => x.fields ?? []).find((f) => f.role === 'classApplied')!;
    classField.options = classField.options!.filter((o) => o.value !== 'nursery' && o.value !== 'class_4');
    const updated = (await syncCycle({ ...next, _rev: 'r2' }))!;
    expect(updated.version).toBe(2);
    // Nursery gave an ID on version 1 and stays; class 4 gave none and is gone.
    expect((await cycleClasses(updated.cycleId, updated.snapshot)).map((o) => o.code)).toEqual(['KG', 'C1', 'N']);
    expect(await idClassCodes(updated.cycleId, updated.snapshot)).toEqual(['KG', 'C1', 'N']);
  });
});
