import type { ReactNode } from 'react';
import Link from 'next/link';
import { Download, Printer } from 'lucide-react';
import { Button } from '@/components/shadcn/button';
import { adminCycle, applicationCounts, listApplications, receiptTargets, type AdminCycle, type ListParams, type ListTab } from '@/lib/admissions/admin';
import { OFFICE_STATUSES, STATUS_LABEL, attemptsText, lastActive, shortDate, type ApplicationStatus } from '@/lib/admissions/admin-labels';
import { chapterStatus, guardianSections } from '@/lib/admissions/answers';
import { cycleClasses, loadAnsweredSnapshots, loadSnapshot } from '@/lib/admissions/cycle';
import { sessionAgeText } from '@/lib/admissions/age';
import { longDate, txt } from '@/lib/admissions/display';
import { NO_ROUTE, allFields, type FormField, type FormSnapshot, type Transport } from '@/lib/admissions/form-config';
import { transportAcrossVersions, transportFilter, transportFilterOptions } from '@/lib/admissions/transport';
import { formatMobile, toBengaliDigits as bn } from '@/lib/admissions/normalise';
import { cn } from '@/lib/utils';
import { PageTop } from '../AdminShell';
import { DeleteUnpaid, ListFilters, PaidTable, type PaidRow } from './ListControls';
import { EmptyState, LAT, PageBody, PageTitle } from '../ui';
import { ListTabs } from './ui';

export type ListSearch = { q?: string; class?: string; status?: string; eval?: string; transport?: string; page?: string; deleted?: string };

const PAGE_SIZE = 25;

/** Every class of the cycle, a class since taken out of the form included (cycleClasses). */
export const classOptions = async (cycle: AdminCycle, versions?: Map<number, FormSnapshot> | Promise<Map<number, FormSnapshot>>) =>
  (await cycleClasses(cycle.cycleId, cycle.snapshot, versions)).map((o) => ({ value: o.code!, label: txt(o.label, 'bengali'), optionValue: o.value }));

/**
 * The transport stop question of the current form and the routes of every version answered (a
 * route hidden since guardians chose it still counts), for the list filter and the overview.
 */
export function adminTransport(cycle: AdminCycle, versions: Map<number, FormSnapshot>): { field: FormField; area?: FormField; transport: Transport } | null {
  const fields = transportFields(cycle.snapshot);
  if (!fields) return null;
  const newestFirst = [cycle.snapshot, ...[...versions.entries()].sort(([a], [b]) => b - a).map(([, v]) => v)];
  const transport = transportAcrossVersions(newestFirst);
  return transport ? { ...fields, transport } : null;
}

/** The transport stop question and the area typed in when not on any route. */
export function transportFields(snapshot: FormSnapshot): { field: FormField; area?: FormField } | null {
  const field = allFields(snapshot).find((f) => f.type === 'transportStop');
  if (!field) return null;
  return { field, area: allFields(snapshot).find((f) => f.showWhen?.field === field.key && f.showWhen.values.includes(NO_ROUTE)) };
}

export function NoCycle({ children }: { children?: ReactNode }) {
  return (
    <>
      <PageTop crumbs={[{ label: 'ভর্তি' }]} round={false} />
      <PageBody>
        <PageTitle>ভর্তি</PageTitle>
        <EmptyState>এখনো কোনো ভর্তি সেশন খোলা হয়নি। স্টুডিওতে প্রি-অ্যাডমিশন ফর্মটি প্রকাশ করলে এখানে আবেদন দেখা যাবে।</EmptyState>
        {children}
      </PageBody>
    </>
  );
}

export function ExportButton() {
  return (
    <Button asChild variant="outline" className="adm h-9 bg-white shadow-none">
      {/* A file download, not a page (the linter mistakes it for the [id] page). */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/admin/admissions/export">
        <Download aria-hidden />
        Excel এক্সপোর্ট
      </a>
    </Button>
  );
}

/** The printable offline form of the current form version, for printing copies at the office. */
export function OfflineFormButton() {
  return (
    <Button asChild variant="outline" className="adm h-9 bg-white shadow-none">
      <a href="/admin/admissions/offline-form?view=1" target="_blank" rel="noreferrer">
        <Printer aria-hidden />
        অফলাইন ফর্ম
      </a>
    </Button>
  );
}

/** Progress of an unpaid application: complete, chapters done, or only started. */
function progress(status: ApplicationStatus, snapshot: FormSnapshot | null, answers: Record<string, unknown>): string {
  if (status === 'unpaid') return 'ফর্ম সম্পূর্ণ';
  if (!snapshot) return '';
  const chapters = guardianSections(snapshot, answers as never).map((s) => chapterStatus(s, answers as never, allFields(snapshot), snapshot.settings.session));
  if (chapters.every((c) => c.answered === 0)) return 'শুধু শুরু';
  return `${bn(chapters.length)}টির মধ্যে ${bn(chapters.filter((c) => c.status === 'done').length)}টি ধাপ`;
}

/** The list's filters as an address query (no page, no one-off notice): for paging, back links and the bulk receipts. */
export function listSearchParams(search: ListSearch): URLSearchParams {
  return new URLSearchParams(Object.entries(search).filter(([k, v]) => v && k !== 'page' && k !== 'deleted' && k !== 'ids') as [string, string][]);
}

/** The class label of an application's answer (the option value), from classOptions. */
export const classLabelOf = (classes: Awaited<ReturnType<typeof classOptions>>, value: string | null) => classes.find((c) => c.optionValue === value)?.label ?? '';

/** The list's filters read from the address: shared by the list and the bulk receipts. */
export async function listQuery(cycle: AdminCycle, tab: ListTab, search: ListSearch) {
  // The form versions answered: read once, for the class filter and the transport routes.
  const loading = loadAnsweredSnapshots(cycle.cycleId);
  const [versions, classes] = await Promise.all([loading, classOptions(cycle, loading)]);
  const transport = tab === 'paid' ? adminTransport(cycle, versions) : null;
  const transportChoice = transport ? transportFilter(transport.transport, search.transport) : null;
  const statuses: ApplicationStatus[] = tab === 'paid' ? OFFICE_STATUSES : ['draft', 'unpaid'];
  const status = statuses.find((s) => s === search.status);
  const params: ListParams = {
    tab,
    q: search.q?.slice(0, 80),
    classCode: classes.find((c) => c.value === search.class)?.value,
    status,
    evalFee: search.eval === 'yes' || search.eval === 'no' ? search.eval : undefined,
    classCodes: classes.map((c) => c.value),
    transport: transport && transportChoice ? { key: transport.field.key, filter: transportChoice } : undefined,
  };
  return { classes, transport, transportChoice, statuses, status, params };
}

export async function ListPage({ tab, search }: { tab: ListTab; search: ListSearch }) {
  const cycle = await adminCycle();
  if (!cycle) return <NoCycle />;
  const { classes, transport, transportChoice, statuses, status, params } = await listQuery(cycle, tab, search);
  const page = Math.max(1, Number(search.page) || 1);
  const [counts, { rows, total }, receipts] = await Promise.all([
    applicationCounts(cycle.cycleId),
    listApplications(cycle.cycleId, { ...params, page, pageSize: PAGE_SIZE }),
    tab === 'paid' ? receiptTargets(cycle.cycleId, params, 0) : null,
  ]);
  const classLabel = (value: string | null) => classLabelOf(classes, value);
  const filtered = Boolean(search.q || search.class || status || search.eval || transportChoice);
  const title = tab === 'paid' ? 'আবেদন' : 'ফি বাকি';

  const filters = [
    { key: 'class', label: 'শ্রেণী', options: classes.map((c) => ({ value: c.value, label: c.label })) },
    {
      key: 'status',
      label: tab === 'paid' ? 'অবস্থা' : 'ধাপ',
      options: tab === 'paid' ? statuses.map((s) => ({ value: s, label: STATUS_LABEL[s] })) : [
        { value: 'unpaid', label: 'ফর্ম সম্পূর্ণ' },
        { value: 'draft', label: 'ফর্ম অসম্পূর্ণ' },
      ],
    },
    ...(tab === 'paid'
      ? [{ key: 'eval', label: 'অ্যাসেসমেন্ট ফি', options: [{ value: 'yes', label: 'গৃহীত' }, { value: 'no', label: 'বাকি' }] }]
      : []),
    ...(transport ? [{ key: 'transport', label: 'পরিবহন', options: transportFilterOptions(transport.transport, 'bengali') }] : []),
  ];

  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(total, page * PAGE_SIZE);
  const pageHref = (p: number) => {
    const query = listSearchParams(search);
    if (p > 1) query.set('page', String(p));
    const q = query.toString();
    return q ? `?${q}` : '?';
  };

  return (
    <>
      <PageTop crumbs={[{ label: 'ভর্তি', href: '/admin/admissions' }, { label: title }]} round={false} actions={tab === 'paid' ? <ExportButton /> : undefined} />
      <PageBody>
        <PageTitle>{title}</PageTitle>
        <ListTabs current={tab} paid={counts.paid} unpaid={counts.unpaid} />
        <ListFilters filters={filters} />
        {search.deleted && <p className="m-0 text-sm text-success" role="status">আবেদনটি মুছে ফেলা হয়েছে।</p>}

        {tab === 'unpaid' && (
          <p className="m-0 max-w-[75ch] text-sm leading-relaxed text-muted-foreground">
            এই আবেদনগুলোর ফর্ম শুরু বা পূরণ হয়েছে, ফি পরিশোধ হয়নি। ফোন করে মনে করিয়ে দিতে পারেন। দরকার না হলে মুছে দিন; তথ্য ও আপলোড করা কাগজ দুটোই মুছে যাবে।
          </p>
        )}

        {rows.length === 0 ? (
          <EmptyState>{filtered ? 'এই খোঁজ বা ফিল্টারে কোনো আবেদন নেই।' : tab === 'paid' ? 'এখনো কোনো আবেদনের ফি পরিশোধ হয়নি।' : 'ফি বাকি থাকা কোনো আবেদন নেই।'}</EmptyState>
        ) : tab === 'paid' ? (
          <PaidTable
            receipts={{ query: listSearchParams(search).toString(), total: receipts?.total ?? 0 }}
            rows={rows.map(
              (r): PaidRow => ({
                id: r.id,
                publicRef: r.publicRef ?? '',
                name: r.studentNameBn ?? '',
                dob: r.dateOfBirth ? longDate(r.dateOfBirth, 'bengali') : '',
                age: sessionAgeText(r.dateOfBirth, cycle.session, 'bengali'),
                classLabel: classLabel(r.classValue),
                mobile: formatMobile(r.primaryMobile),
                status: r.status,
                paid: r.paidAt ? shortDate(r.paidAt) : '',
                evalFee: !!r.evalFeeReceivedAt,
              }),
            )}
          />
        ) : (
          <UnpaidTable cycle={cycle} rows={rows} classLabel={classLabel} />
        )}

        {total > 0 && (
          <div className="flex items-center justify-between text-[13.5px] text-muted-foreground">
            <span>
              {bn(total)}টির মধ্যে {bn(from)} থেকে {bn(to)}
            </span>
            <div className="flex gap-1.5">
              <PageLink href={page > 1 ? pageHref(page - 1) : null}>আগের</PageLink>
              <PageLink href={to < total ? pageHref(page + 1) : null}>পরের</PageLink>
            </div>
          </div>
        )}
      </PageBody>
    </>
  );
}

function PageLink({ href, children }: { href: string | null; children: string }) {
  if (!href)
    return (
      <Button variant="outline" className="h-9 bg-white shadow-none" disabled>
        {children}
      </Button>
    );
  return (
    <Button asChild variant="outline" className="h-9 bg-white shadow-none">
      <Link href={href}>{children}</Link>
    </Button>
  );
}

async function UnpaidTable({ cycle, rows, classLabel }: { cycle: AdminCycle; rows: Awaited<ReturnType<typeof listApplications>>['rows']; classLabel: (v: string | null) => string }) {
  const versions = [...new Set(rows.map((r) => r.snapshotVersion))];
  const snapshots = new Map(await Promise.all(versions.map(async (v) => [v, await loadSnapshot(cycle.cycleId, v)] as const)));
  return (
    <div className="overflow-x-auto rounded-[10px] border">
      <table className="w-full min-w-[880px] border-collapse text-sm">
        <thead>
          <tr className="[&>th]:h-10 [&>th]:whitespace-nowrap [&>th]:border-b [&>th]:px-3 [&>th]:text-left [&>th]:text-[13px] [&>th]:font-medium [&>th]:text-muted-foreground">
            <th>শিক্ষার্থী</th>
            <th>শ্রেণী</th>
            <th>অভিভাবকের মোবাইল</th>
            <th>অগ্রগতি</th>
            <th>শেষ আপডেট</th>
            <th>পেমেন্ট চেষ্টা</th>
            <th>
              <span className="sr-only">কাজ</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const name = r.studentNameBn || 'নাম দেওয়া হয়নি';
            return (
              <tr key={r.id} className="hover:bg-[#fafafa] [&>td]:border-b [&>td]:px-3 [&>td]:py-2.5 [&>td]:align-middle">
                <td>
                  <Link href={`/admin/admissions/${r.id}`} className={cn('no-underline hover:underline', r.studentNameBn ? 'text-foreground' : 'text-muted-foreground')}>
                    {name}
                  </Link>
                </td>
                <td>{classLabel(r.classValue)}</td>
                <td className={cn(LAT, 'text-[13.5px]')}>
                  <a href={`tel:+${r.primaryMobile}`} className="text-foreground">
                    {formatMobile(r.primaryMobile)}
                  </a>
                </td>
                <td>{progress(r.status, snapshots.get(r.snapshotVersion) ?? null, r.answers)}</td>
                <td className="text-muted-foreground">{lastActive(r.lastActiveAt)}</td>
                <td className="text-muted-foreground">{attemptsText(r.paymentAttempts, r.lastPaymentStatus, bn)}</td>
                <td className="text-right">
                  <DeleteUnpaid id={r.id} name={name} from="list" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
