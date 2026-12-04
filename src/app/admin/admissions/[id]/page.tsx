import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Download, FileText, Image as ImageIcon } from 'lucide-react';
import { Button } from '@/components/shadcn/button';
import { adminCycle, applicationDetail, transportCounts } from '@/lib/admissions/admin';
import { routeSeats } from '@/lib/admissions/cycle';
import { stopText, transportSummary } from '@/lib/admissions/transport';
import { transportQuestions } from '@/lib/admissions/transport-change';
import { PAYMENT_STATUS_LABEL, evalReceiptRef, eventText, shortDate } from '@/lib/admissions/admin-labels';
import { answerText } from '@/lib/admissions/answer-text';
import { isMissingFile, isVisible, type FileAnswer } from '@/lib/admissions/answers';
import { ageDateText, classAgesText, sessionAgeText } from '@/lib/admissions/age';
import { ageGrace, ageWarning, movableClasses, officeClasses } from '@/lib/admissions/class-change';
import { dateTime, longDate, taka, txt } from '@/lib/admissions/display';
import { NO_ROUTE, NO_ROUTE_LABEL, fieldWithRole } from '@/lib/admissions/form-config';
import { formatMobile, toBengaliDigits as bn } from '@/lib/admissions/normalise';
import { cn } from '@/lib/utils';
import { PageTop } from '../../AdminShell';
import { DeleteUnpaid } from '../ListControls';
import { AcceptHeld, ClassForm, TransportForm, type StopGroup, EvaluationSwitches, NoteForm, ResendEmail, StatusForm } from '../DetailControls';
import { Card, LAT, PageBody } from '../../ui';
import { StatusBadge } from '../ui';
import { isOwnKey } from '@/lib/admissions/files';

export const metadata: Metadata = { title: 'আবেদন' };
export const dynamic = 'force-dynamic';

const LABELS = { yes: 'হ্যাঁ', no: 'না', notGiven: 'দেওয়া হয়নি', fileAttached: (type: string) => `${type} যুক্ত`, fileMissing: 'জমা দেওয়া হয়নি, সঙ্গে আনবেন' };
const when = (d: Date) => dateTime(d.toISOString(), 'bengali');
/** "৮ অক্টো, সকাল ৬:০৬" for the activity log. */
const logWhen = (d: Date) => `${shortDate(d)}, ${when(d).split(', ')[1]}`;
const fileUrl = (id: string, key: string) => `/admin/admissions/file?id=${id}&key=${encodeURIComponent(key)}`;

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> };

export default async function ApplicationPage({ params, searchParams }: Props) {
  const [{ id }, { from }] = await Promise.all([params, searchParams]);
  const [detail, cycle] = await Promise.all([applicationDetail(id), adminCycle()]);
  if (!detail) notFound();
  const { app, snapshot, payments, events } = detail;
  const paid = !!app.publicRef;
  const fee = taka(snapshot.settings.evaluationFee, 'bengali');

  const classField = fieldWithRole(snapshot, 'classApplied');
  // The current form's classes and age ranges (the office may have moved the child to one the guardian's version lacked).
  const classes = cycle?.cycleId === app.cycleId ? officeClasses(cycle.snapshot) : [];
  // A draft may still hold a class closed since (closedOptions).
  const classOption = [...classes, ...(classField?.options ?? []), ...(classField?.closedOptions ?? [])].find((o) => o.value === app.classValue);
  const classLabel = txt(classOption?.label, 'bengali');
  const grace = cycle?.cycleId === app.cycleId ? ageGrace(cycle.snapshot) : undefined;
  const outOfAge = classes.length ? ageWarning(classOption, app.dateOfBirth, snapshot.settings.session, grace) : null;
  const classChoices = (cycle?.cycleId === app.cycleId ? movableClasses(cycle.snapshot, snapshot) : []).map((o) => {
    const ages = classAgesText(o, 'bengali');
    const tooYoung = !!ageWarning(o, app.dateOfBirth, snapshot.settings.session, grace);
    return { value: o.value, label: [txt(o.label, 'bengali'), ages && `বয়স ${ages}`, tooYoung && 'বয়স কম', o.closed && 'অনলাইনে বন্ধ'].filter(Boolean).join(' · ') };
  });
  const photoField = fieldWithRole(snapshot, 'studentPhoto');
  const photo = photoField ? (app.answers[photoField.key] as FileAnswer | undefined) : undefined;
  const name = app.studentNameBn || 'নাম দেওয়া হয়নি';
  const age = sessionAgeText(app.dateOfBirth, snapshot.settings.session, 'bengali');
  const ageNote = age ? `${ageDateText(snapshot.settings.session, 'bengali')}-এ বয়স ${age}` : '';

  // Transport: the current routes' stops (seats left per route), and the application's own stop when it is from an older route.
  const tq = paid && cycle?.cycleId === app.cycleId ? transportQuestions(snapshot) : null;
  let stopGroups: StopGroup[] = [];
  if (tq && cycle) {
    const [counts, seats] = await Promise.all([transportCounts(cycle.cycleId, tq.stop.key), routeSeats().catch(() => ({}))]);
    const summary = transportSummary(cycle.snapshot.transport, counts, seats);
    stopGroups = summary.routes.map((r) => ({
      route: [`${txt(r.route.name, 'bengali')} রুট`, txt(r.vehicle?.name, 'bengali'), r.left != null && `আসন বাকি ${bn(Math.max(0, r.left))}`].filter(Boolean).join(' · '),
      stops: r.stops.map((s) => ({ value: `${r.route.key}:${s.stop.key}`, label: txt(s.stop.name, 'bengali') })),
    }));
    const own = app.answers[tq.stop.key];
    if (typeof own === 'string' && own !== NO_ROUTE && !stopGroups.some((g) => g.stops.some((s) => s.value === own))) {
      stopGroups.push({ route: 'আগের স্টপ (এখন রুটে নেই)', stops: [{ value: own, label: stopText(snapshot.transport, own, 'bengali') ?? own }] });
    }
  }

  const sections = snapshot.sections
    .map((section) => ({
      key: section.key,
      title: txt(section.title, 'bengali'),
      rows: section.fields
        .filter((f) => f.type !== 'file' && isVisible(f, app.answers))
        .map((f) => {
          const value = answerText(f, app.answers[f.key], 'bengali', LABELS, snapshot.transport);
          return { key: f.key, label: txt(f.label, 'bengali'), value: f.role === 'dateOfBirth' && ageNote ? `${value} (${ageNote})` : value, lat: f.type === 'email' || f.role === 'studentNameEn' };
        }),
    }))
    .filter((s) => s.rows.length);
  const documents = snapshot.sections
    .flatMap((s) => s.fields)
    .filter((f) => f.type === 'file' && app.answers[f.key])
    .map((f) => ({ label: txt(f.label, 'bengali'), file: app.answers[f.key] as FileAnswer }))
    .filter((d) => !!d.file.key && isOwnKey(app.id, d.file.key));
  // Documents the guardian will bring on assessment day ("don't have it now").
  const missingDocuments = snapshot.sections
    .flatMap((s) => s.fields)
    .filter((f) => isMissingFile(f, app.answers[f.key]) && isVisible(f, app.answers))
    .map((f) => txt(f.label, 'bengali'));
  const notes = events.filter((e) => e.kind === 'note');
  const log = events.filter((e) => e.kind !== 'note');

  const back =
    from === 'evaluation-day'
      ? { label: 'অ্যাসেসমেন্টের দিন', href: '/admin/admissions/evaluation-day' }
      : paid
        ? { label: 'আবেদন', href: '/admin/admissions/applications' }
        : { label: 'ফি বাকি', href: '/admin/admissions/unpaid' };

  const sub = [classLabel, app.dateOfBirth && `জন্ম ${longDate(app.dateOfBirth, 'bengali')}`, ageNote].filter(Boolean).join(', ');

  return (
    <>
      <PageTop crumbs={[{ label: 'ভর্তি', href: '/admin/admissions' }, back, { label: app.publicRef ?? name }]} round={false} />
      <PageBody className="gap-5">
        {from === 'evaluation-day' && (
          <Link href={back.href} className="inline-flex items-center gap-1.5 self-start text-sm text-muted-foreground no-underline hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden />
            পরের আইডি খুঁজতে অ্যাসেসমেন্টের দিনে ফিরুন
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-5">
          {photo?.key ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={fileUrl(app.id, photo.key)} alt={`${name}-এর ছবি`} className="h-20 w-16 flex-none rounded-lg border object-cover" />
          ) : (
            <div className="flex h-20 w-16 flex-none items-center justify-center rounded-lg border bg-muted text-[11px] text-muted-foreground">ছবি নেই</div>
          )}
          <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-0.5">
            <div className="flex flex-wrap items-baseline gap-3">
              <h1 className="m-0 text-2xl font-semibold tracking-[-0.01em]">{name}</h1>
              {app.publicRef && <span className={cn(LAT, 'text-base font-semibold text-muted-foreground')}>{app.publicRef}</span>}
              <StatusBadge status={app.status} />
            </div>
            <span className="text-sm text-muted-foreground">
              {sub}
              {sub && '। '}
              {app.fatherName && `পিতা ${app.fatherName}, `}
              <a href={`tel:+${app.primaryMobile}`} className={cn(LAT, 'text-muted-foreground')}>
                {formatMobile(app.primaryMobile)}
              </a>
            </span>
            <span className="text-[13px] text-muted-foreground">
              আবেদন শুরু {shortDate(app.createdAt)}, {app.locale === 'english' ? 'ইংরেজিতে' : 'বাংলায়'} পূরণ করা{app.email && <>, <span className={LAT}>{app.email}</span></>}
            </span>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            {paid ? (
              <>
                <Button asChild className="h-9">
                  <a href={`/admin/admissions/${app.id}/pdf`}>
                    <Download aria-hidden />
                    আবেদনপত্র PDF
                  </a>
                </Button>
                <ResendEmail id={app.id} />
                {app.isTest && <DeleteUnpaid id={app.id} name={name} from="detail" />}
              </>
            ) : (
              <DeleteUnpaid id={app.id} name={name} from="detail" />
            )}
          </div>
        </div>

        {/* Office controls first on narrow screens: evaluation day is worked on phones. */}
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            {sections.map((s) => (
              <Card key={s.key} title={s.title}>
                <dl className="m-0 grid grid-cols-1 gap-x-4 text-sm sm:grid-cols-[minmax(140px,220px)_1fr]">
                  {s.rows.map((r) => (
                    <div key={r.key} className="contents">
                      <dt className="pt-2 text-muted-foreground sm:border-t sm:py-2 sm:first-of-type:border-t-0">{r.label}</dt>
                      <dd className={cn('m-0 border-b pb-2 sm:border-b-0 sm:border-t sm:py-2', r.lat && LAT)}>{r.value}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            ))}
          </div>

          <div className="order-first flex min-w-0 flex-col gap-4 xl:order-none">
            {paid && (
              <Card title="অবস্থা">
                <StatusForm id={app.id} status={app.status} />
                <p className="m-0 mt-2.5 text-[13px] text-muted-foreground">ধাপ: জমা, অ্যাসেসমেন্ট নির্ধারিত, অ্যাসেসমেন্ট হয়েছে, সিদ্ধান্ত, ERP-তে পাঠানো</p>
              </Card>
            )}
            {tq && (
              <Card title="পরিবহন">
                <TransportForm
                  id={app.id}
                  interest={String(app.answers[tq.interest.key] ?? 'no')}
                  stop={typeof app.answers[tq.stop.key] === 'string' ? (app.answers[tq.stop.key] as string) : ''}
                  area={tq.area && typeof app.answers[tq.area.key] === 'string' ? (app.answers[tq.area.key] as string) : ''}
                  routes={stopGroups}
                  noRoute={txt(NO_ROUTE_LABEL, 'bengali')}
                />
                <p className="m-0 mt-2.5 text-[13px] text-muted-foreground">অভিভাবকের অনুরোধ বা স্কুলের সিদ্ধান্তে বদলানো যায়। শিট ও আবেদনপত্র PDF আপডেট হয়; রুটের হিসাব ওভারভিউতে মিলে যায়।</p>
              </Card>
            )}
            {paid && classChoices.length > 0 && (
              <Card title="শ্রেণি">
                <ClassForm id={app.id} value={app.classValue ?? ''} label={classLabel} classes={classChoices} />
                {outOfAge && <p className="m-0 mt-2.5 text-[13px] text-warning">{outOfAge}</p>}
                <p className="m-0 mt-2.5 text-[13px] text-muted-foreground">স্কুলের পরামর্শে শ্রেণি বদলানো যায়। আইডি <span className={LAT}>{app.publicRef}</span> একই থাকে; শিট ও আবেদনপত্র PDF নতুন শ্রেণিতে আপডেট হয়।</p>
              </Card>
            )}
            {paid && (
              <Card title="অ্যাসেসমেন্টের দিন">
                <EvaluationSwitches
                  id={app.id}
                  attended={!!app.attendedAt}
                  evalFee={!!app.evalFeeReceivedAt}
                  fee={fee}
                  attendedNote={app.attendedAt ? `চিহ্নিত, ${when(app.attendedAt)}` : 'আবেদনপত্রের QR স্ক্যান করলে এই পেজ খোলে'}
                  feeNote={[
                    app.evalFeeReceivedAt ? `চিহ্নিত, ${when(app.evalFeeReceivedAt)}` : 'এখনো গৃহীত হয়নি',
                    app.evalReceiptNo && `রসিদ ${bn(evalReceiptRef(snapshot.settings.session, app.evalReceiptNo))}`,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  hasReceipt={!!app.evalReceiptNo}
                />
              </Card>
            )}

            <Card title="কাগজপত্র">
              {documents.length || missingDocuments.length ? (
                <ul className="m-0 flex list-none flex-col p-0">
                  {missingDocuments.map((label) => (
                    <li key={label} className="flex items-center justify-between gap-3 border-b py-2.5 text-sm last:border-b-0">
                      <span className="flex items-center gap-2.5">
                        <FileText className="size-4 text-muted-foreground" aria-hidden />
                        {label}
                      </span>
                      <span className="text-[12.5px] text-warning">{LABELS.fileMissing}</span>
                    </li>
                  ))}
                  {documents.map((d) => (
                    <li key={d.file.key} className="border-b last:border-b-0">
                      <a href={fileUrl(app.id, d.file.key)} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-3 py-2.5 text-sm text-foreground no-underline hover:underline">
                        <span className="flex items-center gap-2.5">
                          {d.file.type === 'application/pdf' ? <FileText className="size-4 text-muted-foreground" aria-hidden /> : <ImageIcon className="size-4 text-muted-foreground" aria-hidden />}
                          {d.label}
                        </span>
                        <span className={cn(LAT, 'text-[12.5px] text-muted-foreground')}>
                          {d.file.type === 'application/pdf' ? 'PDF' : 'JPG'}, {Math.max(1, Math.round(d.file.size / 1024))} KB
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 text-sm text-muted-foreground">কোনো কাগজ আপলোড হয়নি।</p>
              )}
              <p className="m-0 mt-2 text-[12.5px] text-muted-foreground">ফাইলগুলো গোপন, শুধু অ্যাডমিন থেকে খোলা যায়।</p>
            </Card>

            <Card title="পেমেন্ট">
              {payments.length ? (
                <div className="flex flex-col gap-3">
                  {payments.map((p) => (
                    <div key={p.id} className="border-b pb-3 last:border-b-0 last:pb-0">
                      <dl className="m-0 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-sm">
                        <dt className="text-muted-foreground">আবেদন ফি</dt>
                        <dd className="m-0">
                          {taka(p.amount, 'bengali')}{' '}
                          <span className={cn('ml-1.5 text-[12.5px]', p.status === 'valid' ? 'text-success' : p.status === 'held' ? 'text-warning' : 'text-muted-foreground')}>
                            {PAYMENT_STATUS_LABEL[p.status]}
                          </span>
                        </dd>
                        {p.cardType && (
                          <>
                            <dt className="text-muted-foreground">মাধ্যম</dt>
                            <dd className="m-0">{p.cardType}</dd>
                          </>
                        )}
                        <dt className="text-muted-foreground">Tran ID</dt>
                        <dd className={cn(LAT, 'm-0 break-all text-[13px]')}>{p.tranId}</dd>
                        {p.bankTranId && (
                          <>
                            <dt className="text-muted-foreground">Bank Tran</dt>
                            <dd className={cn(LAT, 'm-0 text-[13px]')}>{p.bankTranId}</dd>
                          </>
                        )}
                        <dt className="text-muted-foreground">সময়</dt>
                        <dd className="m-0">{when(p.completedAt ?? p.createdAt)}</dd>
                        {p.riskLevel && p.riskLevel !== '0' && (
                          <>
                            <dt className="text-muted-foreground">ঝুঁকি</dt>
                            <dd className="m-0 text-warning">SSLCommerz ঝুঁকিপূর্ণ বলেছে</dd>
                          </>
                        )}
                      </dl>
                      {p.status === 'held' && !paid && <AcceptHeld id={app.id} paymentId={p.id} />}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="m-0 text-sm text-muted-foreground">পেমেন্টের চেষ্টা হয়নি।</p>
              )}
            </Card>

            <Card title="নোট">
              <NoteForm id={app.id} />
              {notes.map((n) => (
                <div key={n.id} className="mt-3 border-t pt-3 text-sm leading-relaxed">
                  <p className="m-0 whitespace-pre-wrap">{String((n.detail as { text?: string } | null)?.text ?? '')}</p>
                  <div className="mt-1 text-xs text-muted-foreground">{when(n.createdAt)}</div>
                </div>
              ))}
            </Card>

            <Card title="ইতিহাস">
              <ol className="m-0 list-none p-0">
                {log.map((l) => (
                  <li key={l.id} className="grid grid-cols-[auto_1fr] gap-3 border-t py-2 text-[13.5px]">
                    <span className="whitespace-nowrap text-muted-foreground">{logWhen(l.createdAt)}</span>
                    <span>
                      {eventText(l.kind, l.label, l.detail)}
                      {l.actor === 'admin' && <span className="text-muted-foreground"> · অফিস</span>}
                    </span>
                  </li>
                ))}
              </ol>
              {events.length >= 100 && <p className="m-0 mt-2 text-xs text-muted-foreground">সাম্প্রতিক {bn(100)}টি দেখানো হচ্ছে।</p>}
            </Card>
          </div>
        </div>
      </PageBody>
    </>
  );
}
