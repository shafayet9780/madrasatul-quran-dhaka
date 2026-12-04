'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { addNote, adminCycle, byPublicRef, changeClass, changeTransport, deleteUnpaid, logReceiptReprint, printReceipts, setEvaluationDay, setStatuses } from '@/lib/admissions/admin';
import { MAX_RECEIPTS, OFFICE_STATUSES } from '@/lib/admissions/admin-labels';
import { parseApplicationId } from '@/lib/admissions/ids';
import { toBengaliDigits } from '@/lib/admissions/normalise';
import { sendConfirmationEmail } from '@/lib/admissions/mail';
import { afterPaid } from '@/lib/admissions/after-paid';
import { acceptHeldPayment } from '@/lib/admissions/payments';
import { idClassCodes } from '@/lib/admissions/cycle';
import { copyPendingToSheet } from '@/lib/admissions/sheet-copy';
import { endTestPass, giveTestPass } from '@/lib/admissions/test-pass';
import { assertAdmin, requestOrigin } from '@/lib/survey/admin-auth';

// Admissions admin changes. Every action checks the admin login first (the proxy also gates /admin).

type Result = { ok: true; message?: string } | { ok: false; error: string };
const BAD_REQUEST: Result = { ok: false, error: 'কিছু একটা গোলমাল হয়েছে; পেজটি আবার লোড করুন।' };

const id = z.uuid();
const status = z.enum(OFFICE_STATUSES as [string, ...string[]]);

/** The changed rows go to the Google Sheet after the response. */
function refresh(detailId?: string) {
  revalidatePath('/admin/admissions', 'layout');
  if (detailId) revalidatePath(`/admin/admissions/${detailId}`);
  after(() => copyPendingToSheet({ limit: 30, budgetMs: 15_000 }).catch(() => undefined));
}

export async function changeStatusAction(ids: string[], next: string): Promise<Result> {
  await assertAdmin();
  const parsed = z.object({ ids: z.array(id).min(1).max(500), next: status }).safeParse({ ids, next });
  if (!parsed.success) return BAD_REQUEST;
  const changed = await setStatuses(parsed.data.ids, parsed.data.next as (typeof OFFICE_STATUSES)[number]);
  refresh(ids.length === 1 ? ids[0] : undefined);
  return { ok: true, message: changed ? `${toBengaliDigits(changed)}টি আবেদনের অবস্থা বদলানো হয়েছে।` : 'অবস্থা আগে থেকেই এটি ছিল।' };
}

const CLASS_CHANGE_ERROR = {
  not_found: BAD_REQUEST.error,
  not_paid: 'শুধু ফি পরিশোধিত আবেদনের শ্রেণি বদলানো যায়।',
  unknown_class: 'এই শ্রেণিটি ফর্মে নেই; পেজটি আবার লোড করুন।',
  same: 'শ্রেণি আগে থেকেই এটি ছিল।',
  changed: 'এর মধ্যে শ্রেণি বদলানো হয়েছে; পেজটি আবার লোড করুন।',
} as const;

/** The office moves a paid application to another class; the ID stays. Warnings come back in the message. */
export async function changeClassAction(appId: string, value: string): Promise<Result> {
  await assertAdmin();
  const parsed = z.object({ appId: id, value: z.string().min(1).max(100) }).safeParse({ appId, value });
  if (!parsed.success) return BAD_REQUEST;
  const result = await changeClass(parsed.data.appId, parsed.data.value);
  if (!result.ok) return { ok: false, error: CLASS_CHANGE_ERROR[result.reason] };
  refresh(appId);
  return { ok: true, message: `শ্রেণি বদলানো হয়েছে, আইডি একই আছে।${result.warnings.length ? ` খেয়াল করুন: ${result.warnings.join('; ')}।` : ''}` };
}

const TRANSPORT_CHANGE_ERROR = {
  not_found: BAD_REQUEST.error,
  not_paid: 'শুধু ফি পরিশোধিত আবেদনের পরিবহন বদলানো যায়।',
  no_transport: 'এই আবেদনের ফর্মে পরিবহনের প্রশ্ন নেই।',
  invalid: 'একটি স্টপ বাছাই করুন; রুটে না থাকলে এলাকার নাম লিখুন।',
  same: 'পরিবহন আগে থেকেই এটি ছিল।',
  changed: 'এর মধ্যে আবেদনটি বদলানো হয়েছে; পেজটি আবার লোড করুন।',
} as const;

/** The office changes a paid application's transport interest and stop. Warnings (a full route) come back in the message. */
export async function changeTransportAction(appId: string, interest: string, stop: string, area: string): Promise<Result> {
  await assertAdmin();
  const parsed = z
    .object({ appId: id, interest: z.enum(['yes', 'no']), stop: z.string().max(200), area: z.string().max(200) })
    .safeParse({ appId, interest, stop, area });
  if (!parsed.success) return BAD_REQUEST;
  const { interest: i, stop: s, area: a } = parsed.data;
  const result = await changeTransport(parsed.data.appId, { interest: i, stop: s || undefined, area: a || undefined });
  if (!result.ok) return { ok: false, error: TRANSPORT_CHANGE_ERROR[result.reason] };
  refresh(appId);
  return { ok: true, message: `পরিবহন বদলানো হয়েছে।${result.warnings.length ? ` খেয়াল করুন: ${result.warnings.join('; ')}।` : ''}` };
}

export async function evaluationDayAction(appId: string, field: 'attended' | 'evalFee', on: boolean): Promise<Result> {
  await assertAdmin();
  const parsed = z.object({ appId: id, field: z.enum(['attended', 'evalFee']), on: z.boolean() }).safeParse({ appId, field, on });
  if (!parsed.success) return BAD_REQUEST;
  const done = await setEvaluationDay(parsed.data.appId, parsed.data.field, parsed.data.on);
  if (!done) return { ok: false, error: 'শুধু ফি পরিশোধিত আবেদনে চিহ্ন দেওয়া যায়।' };
  refresh(appId);
  return { ok: true };
}

export type ReceiptPrintResult = { ok: true; numbers: Record<string, string>; duplicates: string[] } | { ok: false; error: string };

/**
 * The receipt print button: gives numbers to those without one, records the print and returns the
 * numbers and the duplicates, which the page shows before the print dialog opens (no reload).
 * `again`: the same copy printed again right after (only logged).
 */
export async function receiptPrintAction(appIds: string[], again = false): Promise<ReceiptPrintResult> {
  await assertAdmin();
  if (!z.array(id).min(1).max(MAX_RECEIPTS).safeParse(appIds).success) return BAD_REQUEST as { ok: false; error: string };
  if (again) {
    await logReceiptReprint(appIds);
    return { ok: true, numbers: {}, duplicates: [] };
  }
  const { printed, duplicates, numbers } = await printReceipts(appIds);
  if (!printed.length) return { ok: false, error: 'অ্যাসেসমেন্ট ফি গৃহীত চিহ্নিত হলে রসিদ প্রিন্ট করা যায়।' };
  return { ok: true, numbers, duplicates };
}

export async function addNoteAction(appId: string, text: string): Promise<Result> {
  await assertAdmin();
  if (!id.safeParse(appId).success || typeof text !== 'string') return BAD_REQUEST;
  if (!(await addNote(appId, text))) return { ok: false, error: 'নোট খালি।' };
  revalidatePath(`/admin/admissions/${appId}`);
  return { ok: true };
}

export async function deleteUnpaidAction(appId: string, back?: 'list'): Promise<Result> {
  await assertAdmin();
  if (!id.safeParse(appId).success) return BAD_REQUEST;
  const result = await deleteUnpaid(appId);
  if (result === 'paid') return { ok: false, error: 'পরিশোধিত (বা যাচাইয়ের অপেক্ষায় থাকা) আবেদন মুছে ফেলা যায় না।' };
  if (result === 'paying') return { ok: false, error: 'অভিভাবক এখন পেমেন্ট পেজে আছেন। দুই ঘণ্টা পরে আবার চেষ্টা করুন।' };
  revalidatePath('/admin/admissions', 'layout');
  if (back === 'list') return { ok: true, message: 'আবেদনটি মুছে ফেলা হয়েছে।' };
  redirect('/admin/admissions/unpaid?deleted=1');
}

/** The office's test pass: the form opens on this device only, for 12 hours. */
export async function testPassAction(on: boolean): Promise<Result> {
  await assertAdmin();
  if (!on) {
    await endTestPass();
  } else if (!(await giveTestPass())) {
    return { ok: false, error: 'ADMISSIONS_SECRET বা CRON_SECRET সেট করা নেই, তাই পাস দেওয়া যাচ্ছে না।' };
  }
  revalidatePath('/admin/admissions');
  return { ok: true };
}

export async function acceptHeldAction(appId: string, paymentId: string): Promise<Result> {
  await assertAdmin();
  if (!id.safeParse(appId).success || !id.safeParse(paymentId).success) return BAD_REQUEST;
  const result = await acceptHeldPayment(paymentId, appId);
  if (result.outcome !== 'paid') return { ok: false, error: 'পেমেন্টটি আর যাচাইয়ের অপেক্ষায় নেই, অথবা আইডি দেওয়া যায়নি। ইতিহাস দেখুন।' };
  afterPaid(appId, await requestOrigin());
  refresh(appId);
  return { ok: true, message: `আইডি ${result.publicRef} দেওয়া হয়েছে।` };
}

export async function resendEmailAction(appId: string): Promise<Result> {
  await assertAdmin();
  if (!id.safeParse(appId).success) return BAD_REQUEST;
  const result = await sendConfirmationEmail(appId, await requestOrigin(), undefined, true);
  revalidatePath(`/admin/admissions/${appId}`);
  if (result.ok) return { ok: true, message: 'ইমেইল পাঠানো হয়েছে।' };
  return { ok: false, error: result.reason === 'not_configured' ? 'ইমেইল এখনো চালু হয়নি (Resend সেটআপ বাকি)।' : 'ইমেইল পাঠানো যায়নি। কিছুক্ষণ পরে আবার চেষ্টা করুন।' };
}

export type CheckInState = { error?: string; query?: string };

/** Evaluation day: an application ID typed in (or read from the PDF) opens that application. */
export async function checkInAction(_: CheckInState, form: FormData): Promise<CheckInState> {
  await assertAdmin();
  const query = String(form.get('id') ?? '').trim().slice(0, 300);
  // A barcode scanner reading the staff QR on the PDF types the whole link.
  const scanned = /\/admin\/admissions\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(query)?.[1];
  if (scanned) redirect(`/admin/admissions/${scanned}?from=evaluation-day`);
  const cycle = await adminCycle();
  if (!cycle) return { error: 'কোনো ভর্তি সেশন খোলা নেই।', query };
  const ref = parseApplicationId(query, await idClassCodes(cycle.cycleId, cycle.snapshot));
  const found = ref ? await byPublicRef(cycle.cycleId, ref) : null;
  if (!found) return { error: ref ? `${ref} আইডির কোনো আবেদন নেই।` : 'আইডিটি পড়া যায়নি। যেমন: KG-017', query };
  redirect(`/admin/admissions/${found}?from=evaluation-day`);
}
