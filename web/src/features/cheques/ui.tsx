import { useRef } from 'react';
import { Check, ChevronLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Num } from '@/components/ltr';
import { Money, PLAIN_LI, PLAIN_ROW, Tile } from '@/components/plain';
import { Note } from '@/components/shell';
import { cn } from '@/lib/utils';
import { isShared, markShared, sharedStyle } from '@/lib/motion';
import { daysCount, daysText, fmtAmount, initials, isoAddDays, shortDate, todayIso } from '@/lib/format';
import type { Cheque } from './types';
import { custodyShort } from './custody';
import { COLLECT_LATE_DAYS, LATE_DAYS } from './late';

// بعد 14 يوماً يصير التأخير عاجلاً: شارة حمراء. قبلها نص بلون التحذير برمز الساعة
export const URGENT_DAYS = 14;
// أسماء الوجهات في الواجهة. القيمة في زوهو تبقى ELONAC، والاسم «بنك AGB» (طلب ZEKRI يوم 3/11/2026)
export const DEST_LABELS: Record<string, string> = { ELONAC: 'بنك AGB', ROSTOMIA: 'بنك الرستمية', 'Autre Fournisseur': 'أُعطي لمورد' };
// في النماذج يختارها الموظف عن نفسه
export const destChoice = (d: string) => (d === 'Autre Fournisseur' ? 'أعطيته لمورد' : d === 'ROSTOMIA' ? 'الرستمية' : DEST_LABELS[d] || d);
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

export type RowOpts = {
  // status: لقوائم فيها ما انتهى أمره، فالحالة أهم من العمر. noAge: دون عمر أبداً (الصادر)، فالتاريخ مكانه
  status?: boolean; noAge?: boolean;
  // where: الموقع والتاريخ. holder: من يحمله
  where?: boolean; holder?: boolean;
  // سطر لكل سبب تحت الشيك: alert عاجل، warn متابعة، info للعلم
  reasons?: { tone: 'alert' | 'warn' | 'info'; text: string }[];
  // قائمة تُحدَّد: اللمس يحدد، والسهم وحده يفتح التفاصيل. off: لا يُحدَّد هذا الشيك، ولمسه يفتحه
  pick?: (c: Cheque) => void; on?: boolean; off?: boolean;
  // الشيك أُودع للتو، فينطوي من القائمة قبل وصول البيانات الجديدة
  leaving?: boolean;
  // صفحة أخرى غير صفحة الشيك، أو بطاقة فوق القائمة، أو لا شيء يُفتح
  href?: string; onOpen?: () => void; still?: boolean;
  // أول السطر الثاني بدل رقم الشيك، وما يُضاف في آخره
  what?: string; meta?: string | null;
};

// سطر الشيك أو التحويل في كل القوائم: الزبون والمبلغ، ثم الرقم، وتحت المبلغ عمره أو حالته. التأخر كلمة حمراء
export function ChequeRow({ c, status, noAge, where, holder, reasons, pick, on, off, leaving, href, onOpen, still, what, meta }: { c: Cheque } & RowOpts) {
  const ref = useRef<HTMLLIElement>(null);
  // اسم الزبون والمبلغ ينتقلان إلى رأس صفحة الشيك
  const open = () => { if (onOpen) { onOpen(); return; } markShared(c.id, ref.current); location.hash = href || detailHash(c.id); };
  const shared = isShared(c.id);
  const picks = !!pick && !off;
  const act = picks ? () => pick!(c) : still ? undefined : open;
  const inHand = c.status === 'في الحوزة';
  const banked = c.status === 'مودع في البنك';
  const inBank = banked && c.deposit_days !== undefined;
  // الرستمية لا تتحوّل إلى «محصّل» في زوهو، فلا يتأخر تحصيلها. والتحويل البنكي في أي بنك يُحصَّل
  const slow = inBank && (c.destination === 'ELONAC' || !!c.transfer) && c.deposit_days! > COLLECT_LATE_DAYS;
  const late = inHand && c.days > LATE_DAYS;
  const state = slow ? 'تحصيل متأخر ' + daysCount(c.deposit_days!) : late ? 'متأخر ' + daysCount(c.days)
    : inBank ? 'في البنك ' + daysText(c.deposit_days!)
      : (noAge && !status) || (status && c.transfer && !c.status) ? shortDate(c.date)
        : inHand || !(status || banked) ? daysText(c.days) : statusText(c.status) || 'بلا حالة';
  const more = [
    inHand && c.destination === 'ROSTOMIA' && !pick ? 'للرستمية' : '',
    c.vendor && c.status === 'مظهّر لمورد' ? 'للمورد ' + c.vendor : '',
    where ? c.location : '',
    // مع التاريخ يطابق المدير كشف البنك
    where && inBank && c.deposit_date && !c.transfer ? 'أُودع ' + shortDate(c.deposit_date) : where && (c.transfer ? status || banked : !(inHand || inBank) && status) && c.status ? shortDate(c.date) : '',
    meta || '',
    holder ? custodyShort(c.custody) || '' : '',
  ].filter(Boolean);
  return (
    <li ref={ref} role={picks ? 'checkbox' : still ? undefined : 'link'} aria-checked={picks ? !!on : undefined} tabIndex={act ? 0 : undefined}
      aria-label={picks ? `${c.customer}، ${fmtAmount(c.amount)}، ${state}` : still ? undefined : `تفاصيل ${c.transfer ? 'تحويل' : 'شيك'} ${c.customer}`}
      data-selectable={picks || undefined} className={cn('item', act && 'cursor-pointer', PLAIN_LI, still && 'active:bg-transparent', leaving && 'pointer-events-none overflow-hidden animate-row-out')}
      onClick={act} onKeyDown={(e) => { if (act && e.target === e.currentTarget && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); act(); } }}>
      <div className={cn(PLAIN_ROW, reasons?.length && 'items-start')}>
        {pick ? (
          <span aria-hidden className={cn('grid size-6.5 flex-none place-items-center border-2', off ? 'border-line bg-tile' : on ? 'animate-pop border-brand bg-brand text-white' : 'border-soft')}>
            {on ? <Check className="size-4.5" strokeWidth={3} /> : null}
          </span>
        ) : <Tile>{initials(c.customer)}</Tile>}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <span data-vt="cust" style={sharedStyle(shared, 'cust')} className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]">{c.customer}</span>
            <span data-vt="amt" style={sharedStyle(shared, 'amt')} className="flex-none"><Money value={c.amount} className="text-base leading-snug" /></span>
          </div>
          <div className="mt-1 flex items-start justify-between gap-3 text-sm text-muted">
            <span className="min-w-0 [overflow-wrap:anywhere]">{what || (c.transfer ? `تحويل إلى ${c.transfer}` : c.cheque_number ? <>شيك <Num>{c.cheque_number}</Num></> : 'رقم غير مسجّل')}
              {more.map((x) => <span key={x}>، <bdi>{x}</bdi></span>)}</span>
            <span className={cn('flex-none text-end', (slow || late || c.status === 'مرفوض' || c.status === 'بانتظار التحقق') && 'font-semibold text-danger')}>{state}</span>
          </div>
          {c.lock && c.lock !== 'done' ? <Badge className="mt-1" tone={c.lock === 'unknown' ? 'warn' : 'neutral'}>{LOCK_LABELS[c.lock] || c.lock}</Badge> : null}
          {reasons?.length ? <div className="mt-1 flex flex-col gap-1">{reasons.map((r, i) => <Note key={i} plain tone={r.tone === 'info' ? undefined : r.tone}>{r.text}</Note>)}</div> : null}
        </div>
        {picks ? (
          <a href={detailHash(c.id)} onClick={(e) => { e.stopPropagation(); markShared(c.id, ref.current); }} aria-label={`تفاصيل ${c.transfer ? 'تحويل' : 'شيك'} ${c.customer}`}
            className="-my-3 -me-4 flex w-11 flex-none items-center justify-center self-stretch text-soft active:bg-chip-off">
            <ChevronLeft aria-hidden className="size-5" />
          </a>
        ) : null}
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

