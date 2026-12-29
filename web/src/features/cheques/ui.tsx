import * as React from 'react';
import { useRef } from 'react';
import * as D from '@radix-ui/react-dialog';
import { ChevronLeft, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Amount, Num } from '@/components/ltr';
import { Money, PLAIN_LI, PLAIN_ROW, Tile } from '@/components/plain';
import { Note } from '@/components/shell';
import { useBackClose } from '@/lib/back';
import { cn } from '@/lib/utils';
import { isShared, markShared, sharedStyle } from '@/lib/motion';
import { daysCount, daysText, fmtDate, initials, isoAddDays, shortDate, sum, todayIso } from '@/lib/format';
import type { Cheque, Line } from './types';
import { custodyShort } from './custody';
import { COLLECT_LATE_DAYS, LATE_DAYS } from './late';

// بعد 14 يوماً يصير التأخير عاجلاً: شارة حمراء. قبلها نص بلون التحذير برمز الساعة
export const URGENT_DAYS = 14;
// أسماء الوجهات في الواجهة. القيمة في زوهو تبقى ELONAC، والاسم «بنك AGB» (طلب ZEKRI يوم 3/11/2026)
export const DEST_LABELS: Record<string, string> = { ELONAC: 'بنك AGB', ROSTOMIA: 'بنك الرستمية', 'Autre Fournisseur': 'أُعطي لمورد' };
// في النماذج يختارها الموظف عن نفسه
export const destChoice = (d: string) => (d === 'Autre Fournisseur' ? 'أعطيته لمورد' : DEST_LABELS[d] || d);
const LOCK_LABELS: Record<string, string> = { pending: 'الإيداع قيد التنفيذ', unknown: 'بانتظار التحقق', done: 'سُجّل إيداعه' };
const STATUS_TONE: Record<string, 'outline' | 'bank' | 'done' | 'dashed' | 'urgent' | 'neutral'> = {
  'في الحوزة': 'outline', 'مودع في البنك': 'bank', 'محصّل': 'done', 'مظهّر لمورد': 'dashed', 'مرفوض': 'urgent', 'مظهّر': 'dashed',
};

export const outHash = (id: string) => '#cheques/out/c/' + encodeURIComponent(id);
export const detailHash = (id: string) => '#cheques/c/' + encodeURIComponent(id);

// شارات الحالة محايدة، والأحمر للمرفوض وحده لأنه عاجل. الكلمة تميّز الحالة لا اللون
// الحالة قيمة في زوهو فيها «العميل»، وتُعرض بكلمة التطبيق «الزبون». المقارنة والكتابة بالقيمة الأصلية دائماً
export const statusText = (s: string) => s.replace('العميل', 'الزبون').replace('للعميل', 'للزبون');
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return <Badge tone={STATUS_TONE[status] || 'neutral'} className={className}>{statusText(status) || 'بلا حالة'}</Badge>;
}

// «متأخر»: نص تحذير برمز الساعة، وشارة حمراء بقطع الزاوية بعد 14 يوماً
export function LateMark({ days, text }: { days: number; text: React.ReactNode }) {
  const urgent = days > URGENT_DAYS;
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap text-sm font-semibold leading-relaxed text-warning',
      urgent && 'cut-sm bg-brand px-2 text-white')}>
      <Clock aria-hidden className="size-3.5" strokeWidth={2.4} />{text}
    </span>
  );
}

const Dot = () => <span aria-hidden className="text-soft">·</span>;

export type CardOpts = {
  selectable?: boolean; selected?: boolean; onToggle?: (c: Cheque) => void; link?: boolean;
  // simple: سطرها الثاني الرقم والعمر وحدهما، لشاشة «الشيكات»
  simple?: boolean;
  showStatus?: boolean; noAge?: boolean; ageInHandOnly?: boolean; lateOnly?: boolean; note?: string | null;
  // leaving: الشيك أُودع للتو، فينطوي من القائمة قبل وصول البيانات الجديدة
  leaving?: boolean;
  // أسباب التنبيه تحت البطاقة: سطر لكل سبب، بخط ملوّن على طرفه (alert عاجل، warn متابعة، info للعلم)
  reasons?: { tone: 'alert' | 'warn' | 'info'; text: string }[];
  // معلومة إضافية في السطر الثاني بعد الموقع، مثل بنك الشيك الصادر أو العميل صاحب الشيك المظهّر
  meta?: React.ReactNode;
  // نص أول السطر الثاني بدل «تحويل إلى …»، للتحويل الصادر «تحويل من …»
  what?: React.ReactNode;
  // صفحة أخرى غير صفحة شيك العميل، مثل شيك الشركة الصادر
  href?: string;
  // بطاقة فوق القائمة بدل صفحة، مثل شيك الضرائب
  onOpen?: () => void;
  // كل القائمة في عهدته: «عندك» على كل بطاقة لا تزيد شيئاً
  mineOnly?: boolean;
};

// بطاقة الشيك في سطرين: العميل والمبلغ، ثم الرقم والتاريخ والموقع وشارة واحدة.
// في شاشة الإيداع يحدد اللمسُ البطاقة، والسهم وحده يفتح التفاصيل. وفي غيرها يفتح اللمسُ البطاقة كلها التفاصيل، دون سهم.
export function ChequeCard({ c, o }: { c: Cheque; o: CardOpts }) {
  const noAge = o.noAge || (o.ageInHandOnly && c.status !== 'في الحوزة');
  const late = c.days > LATE_DAYS && !noAge;
  const selectable = !!o.selectable && !c.lock;

  let age: React.ReactNode = null;
  // أيام التأخر التي ترسم الشريط على طرف البطاقة: تحذير بعد أيام التأخر (7 افتراضياً)، وأحمر بعد 14
  let lateDays = 0;
  if (c.status === 'مودع في البنك' && c.deposit_days !== undefined) {
    // التحصيل المتأخر لبنك AGB وحده: الرستمية لا تتحوّل إلى «محصّل» في زوهو. والتحويل البنكي في أي بنك يُحصَّل
    const slow = (c.destination === 'ELONAC' || !!c.transfer) && c.deposit_days > COLLECT_LATE_DAYS;
    if (slow) lateDays = c.deposit_days;
    age = slow ? <LateMark days={c.deposit_days} text={'تحصيل متأخر ' + daysCount(c.deposit_days)} />
      : <span className="whitespace-nowrap text-sm text-muted">في البنك {daysText(c.deposit_days)}</span>;
  } else if (!noAge && (late || !o.lateOnly)) {
    if (late) lateDays = c.days;
    age = late ? <LateMark days={c.days} text={'متأخر ' + daysCount(c.days)} /> : <span className="whitespace-nowrap text-sm text-muted">{daysText(c.days)}</span>;
  }
  // في البطاقة المختصرة العمر نص، والتأخر كلمة وحدها
  const since = c.status === 'مودع في البنك' ? (c.deposit_days === undefined ? '' : 'في البنك ' + daysText(c.deposit_days)) : daysText(c.days);
  if (o.simple) age = lateDays ? <LateMark days={lateDays} text={c.status === 'مودع في البنك' ? 'تحصيل متأخر' : 'متأخر'} /> : null;
  // شارة واحدة حين lateOnly: نص العمر يغني عن شارة الحالة
  // تحويل قديم بلا حالة في زوهو: لا شارة، فلا شيء ينقصه
  const status = o.showStatus && (c.status || !c.transfer) && !(o.lateOnly && age) ? <StatusBadge status={c.status} /> : null;
  const lock = (o.selectable || (o.simple && c.lock !== 'done')) && c.lock ? <Badge tone={c.lock === 'unknown' ? 'warn' : 'neutral'}>{LOCK_LABELS[c.lock] || c.lock}</Badge> : null;

  const ref = useRef<HTMLLIElement>(null);
  // اسم العميل والمبلغ ينتقلان إلى رأس صفحة الشيك
  const open = () => { if (o.onOpen) { o.onOpen(); return; } markShared(c.id, ref.current); location.hash = o.href || detailHash(c.id); };
  const shared = isShared(c.id);
  const act = selectable ? () => o.onToggle?.(c) : o.link ? open : undefined;

  return (
    <li
      ref={ref}
      role={selectable ? 'checkbox' : o.link ? 'link' : undefined}
      aria-checked={selectable ? !!o.selected : undefined}
      aria-label={!selectable && o.link ? `تفاصيل ${c.transfer ? 'تحويل' : 'شيك'} ${c.customer}` : undefined}
      tabIndex={act ? 0 : undefined}
      onClick={act}
      onKeyDown={(e) => { if (act && e.target === e.currentTarget && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); act(); } }}
      data-selectable={selectable || undefined}
      className={cn('item relative flex min-h-[60px] items-center gap-1 bg-surface py-2 ps-3 transition-colors duration-150',
        o.selectable ? 'pe-0' : 'pe-3',
        act && 'cursor-pointer active:bg-surface-alt',
        o.selected && selectable && '!bg-brand-tint outline outline-2 -outline-offset-2 outline-brand', o.leaving && 'pointer-events-none overflow-hidden animate-row-out')}
    >
      {lateDays ? <span aria-hidden className={cn('absolute inset-y-0 start-0 w-1', lateDays > URGENT_DAYS ? 'bg-brand' : 'bg-warning')} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2 text-base font-semibold leading-snug [overflow-wrap:anywhere]">
            {selectable ? (
              <span aria-hidden className={cn('mt-px inline-flex size-[22px] flex-none items-center justify-center border-2 border-line-strong bg-surface',
                o.selected && 'animate-pop border-brand bg-brand text-white')}>
                {o.selected ? <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M3 8.5 6.5 12 13 4.5" /></svg> : null}
              </span>
            ) : null}
            <span data-vt="cust" style={sharedStyle(shared, 'cust')}>{c.customer}</span>
          </div>
          <span data-vt="amt" style={sharedStyle(shared, 'amt')}><Amount value={c.amount} className="whitespace-nowrap font-display text-base font-semibold leading-snug" /></span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-muted">
            {o.simple ? <>{c.cheque_number ? <><span>شيك <Num>{c.cheque_number}</Num></span>{since ? <Dot /> : null}</> : null}{since ? <span>{since}</span> : null}</> : <>
            {o.what ? <span className="[overflow-wrap:anywhere]">{o.what}</span> : c.transfer ? <span>تحويل إلى {c.transfer}</span> : c.cheque_number ? <span>شيك <Num>{c.cheque_number}</Num></span> : <span>رقم غير مسجّل</span>}
            <Dot />
            {c.deposit_date && c.status !== 'في الحوزة' && !c.transfer
              ? <span>إيداع <Num>{shortDate(c.deposit_date)}</Num></span>
              : <Num>{shortDate(c.date)}</Num>}
            {c.location ? <><Dot /><span>{c.location}</span></> : null}
            {/* الشيك المظهّر: لمن سُلّم (منذ 7/12/2026، بطلب ZEKRI) */}
            {c.vendor && c.status === 'مظهّر لمورد' ? <><Dot /><span className="[overflow-wrap:anywhere]">للمورد {c.vendor}</span></> : null}
            {o.meta ? <><Dot /><span className="[overflow-wrap:anywhere]">{o.meta}</span></> : null}
            {custodyShort(c.custody) && !(o.mineOnly && c.custody?.mine) ? <><Dot /><span className={cn(c.custody?.incoming && 'font-semibold text-warning')}>{custodyShort(c.custody)}</span></> : null}
            </>}
          </div>
          {(lock || status || age) ? <div className="ms-auto flex flex-none flex-wrap items-center gap-2">{lock}{status}{age}</div> : null}
        </div>
        {o.note ? <Note tone="warn" compact>{o.note}</Note> : null}
        {o.reasons && o.reasons.length ? (
          // سطر نصي لكل سبب بعلامة صغيرة ملوّنة، لا صناديق ملوّنة: الجملة نفسها تشرح
          <ul className="reasons m-0 mt-1 flex list-none flex-col gap-1 p-0">
            {o.reasons.map((r, i) => (
              <li key={i}><Note plain tone={r.tone === 'info' ? undefined : r.tone}>{r.text}</Note></li>
            ))}
          </ul>
        ) : null}
      </div>
      {o.selectable ? (
        <a href={detailHash(c.id)} onClick={(e) => { e.stopPropagation(); markShared(c.id, ref.current); }} aria-label={`تفاصيل ${c.transfer ? 'تحويل' : 'شيك'} ${c.customer}`}
          className="-my-2 flex w-11 flex-none items-center justify-center self-stretch border-s border-line text-muted active:bg-surface-alt">
          <ChevronLeft aria-hidden className="size-4.5" />
        </a>
      ) : null}
    </li>
  );
}

// سطر الشيك في الشكل الجديد (components/plain.tsx): الزبون والمبلغ، ثم الرقم، وتحت المبلغ عمره أو حالته. التأخر كلمة حمراء.
// status: لقوائم فيها شيكات انتهى أمرها، فالحالة أهم من العمر
export function ChequeRow({ c, status, reasons, where }: { c: Cheque; status?: boolean; reasons?: CardOpts['reasons']; where?: boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const open = () => { markShared(c.id, ref.current); location.hash = detailHash(c.id); };
  const shared = isShared(c.id);
  const inHand = c.status === 'في الحوزة';
  const inBank = c.status === 'مودع في البنك' && c.deposit_days !== undefined;
  // كما في ChequeCard: الرستمية لا تتحوّل إلى «محصّل» في زوهو، فلا يتأخر تحصيلها
  const slow = inBank && (c.destination === 'ELONAC' || !!c.transfer) && c.deposit_days! > COLLECT_LATE_DAYS;
  const late = inHand && c.days > LATE_DAYS;
  const state = slow ? 'تحصيل متأخر ' + daysCount(c.deposit_days!) : late ? 'متأخر ' + daysCount(c.days)
    : inBank ? 'في البنك ' + daysText(c.deposit_days!) : inHand || !status ? daysText(c.days) : c.status || !c.transfer ? statusText(c.status) || 'بلا حالة' : shortDate(c.date);
  const more = [
    inHand && c.destination === 'ROSTOMIA' ? 'للرستمية' : '',
    c.vendor && c.status === 'مظهّر لمورد' ? 'للمورد ' + c.vendor : '',
    where ? c.location : '', where && !(inHand || inBank) && c.status ? shortDate(c.date) : '',
  ].filter(Boolean);
  return (
    <li ref={ref} role="link" tabIndex={0} aria-label={`تفاصيل ${c.transfer ? 'تحويل' : 'شيك'} ${c.customer}`} className={cn('item cursor-pointer', PLAIN_LI)}
      onClick={open} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); open(); } }}>
      <div className={cn(PLAIN_ROW, reasons?.length && 'items-start')}>
        <Tile>{initials(c.customer)}</Tile>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <span data-vt="cust" style={sharedStyle(shared, 'cust')} className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]">{c.customer}</span>
            <span data-vt="amt" style={sharedStyle(shared, 'amt')} className="flex-none"><Money value={c.amount} className="text-base leading-snug" /></span>
          </div>
          <div className="mt-1 flex items-start justify-between gap-3 text-sm text-muted">
            <span className="min-w-0 [overflow-wrap:anywhere]">{c.transfer ? `تحويل إلى ${c.transfer}` : c.cheque_number ? <>شيك <Num>{c.cheque_number}</Num></> : 'رقم غير مسجّل'}
              {more.map((x) => <span key={x}>، <bdi>{x}</bdi></span>)}</span>
            <span className={cn('flex-none text-end', (slow || late || c.status === 'مرفوض') && 'font-semibold text-danger')}>{state}</span>
          </div>
          {c.lock && c.lock !== 'done' ? <Badge className="mt-1" tone={c.lock === 'unknown' ? 'warn' : 'neutral'}>{LOCK_LABELS[c.lock] || c.lock}</Badge> : null}
          {reasons?.length ? <div className="mt-1 flex flex-col gap-1">{reasons.map((r, i) => <Note key={i} plain tone={r.tone === 'info' ? undefined : r.tone}>{r.text}</Note>)}</div> : null}
        </div>
      </div>
    </li>
  );
}

// فواصل زمنية في القوائم بتاريخ الاستلام أو الإصدار (القائمة مرتبة من الأحدث). الأسبوع يبدأ السبت
export function weekGroups<T extends { date: string }>(items: T[]): { title: string; items: T[] }[] {
  const today = todayIso();
  const [y, m, d] = today.split('-').map(Number);
  const sinceSat = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 1) % 7;
  const thisWeek = isoAddDays(today, -sinceSat);
  const lastWeek = isoAddDays(thisWeek, -7);
  const groups = [{ title: 'هذا الأسبوع', items: [] as T[] }, { title: 'الأسبوع الماضي', items: [] as T[] }, { title: 'أقدم', items: [] as T[] }];
  for (const c of items) {
    const day = String(c.date || '').slice(0, 10);
    groups[day >= thisWeek ? 0 : day >= lastWeek ? 1 : 2].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

// قائمة متصلة بفواصل رفيعة بدل بطاقات منفصلة: أهدأ للعين، وتتسع لشيكات أكثر
// ميداني 2.0: بطاقات منفصلة بفراغ بينها، لا صندوق واحد بخطوط فاصلة
export const LIST_BOX = 'm-0 flex list-none flex-col gap-2 p-0 [&>li]:bg-surface';
export function CardList({ children, className }: { children: React.ReactNode; className?: string }) {
  return <ul className={cn(LIST_BOX, className)}>{children}</ul>;
}

// inTrigger: داخل زر القسم المطوي يكون العنوان نصاً لا عنواناً (لا عنوان داخل زر)
// meta: نص قصير مكان المجموع، مثل «الأقدم أولاً» حين يكون المجموع في اللوح الأحمر فوقه
export function SectionHead({ title, count, total, primary, inTrigger, meta }: { title: string; count: number; total?: number | null; primary?: boolean; inTrigger?: boolean; meta?: React.ReactNode }) {
  const H: any = inTrigger ? 'span' : 'h2';
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <H className={cn('m-0 flex items-center gap-2 font-bold', inTrigger ? 'text-base' : 'text-lg')}>
        <span>{title}</span>
        <span className={cn('num min-w-[22px] px-2 py-1 text-center text-sm font-semibold leading-none', primary ? 'bg-foreground text-background' : 'bg-surface-alt text-muted')}>{count}</span>
      </H>
      {total !== null && total !== undefined && count ? <Amount value={total} className="whitespace-nowrap text-sm text-muted" />
        : meta ? <span className="whitespace-nowrap text-sm text-muted">{meta}</span> : null}
    </div>
  );
}
