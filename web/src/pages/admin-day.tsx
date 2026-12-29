// «نشاط اليوم» (29/12/2026): يفتحه المدير آخر النهار، فيرى كم وصل من الزبائن، ومن سجّل ماذا.
// في الرأس اليوم المختار ومجموع ما وصل فيه، وتحته أعمدة أسبوعه، ولمس العمود يفتح يومه.
// ثم كل موظف بعملياته. للقراءة وحدها: الشيء نفسه يُفتح من قسمه.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, ErrorBox, HomeButton, Note, SkeletonList, Slab, SlabBack } from '@/components/shell';
import { Amount, BigAmount, Num } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { LIST_BOX } from '@/features/cheques/ui';
import { api, errText } from '@/lib/api';
import { actionText } from '@/lib/actions';
import { countNoun, fmtAmount, fmtDateTime, isoAddDays, longDate, round2, todayIso } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { placeHash } from '@/lib/places';
import { cn } from '@/lib/utils';

type Flow = 'in' | 'bank' | 'out' | 'move';
type DayOp = { kind: string; flow: Flow; at: string; user_id: number | null; who: string; party: string | null; ref: string | null; place: string | null; amount: number | null; state: string };
type Fix = { at: string; action: string; who: string | null };
type DayData = { date: string; today: string; week: { date: string; total: number }[]; ops: DayOp[]; fixes: Fix[]; idle: string[] };

const FIRST = 4;
const LETTERS = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
const BANK: Record<string, string> = { AGB: 'بنك AGB', CPA: 'بنك CPA', ROSTOMIA: 'الرستمية' };
const opsWord = (n: number) => (n === 1 ? 'عملية واحدة' : n === 2 ? 'عمليتان' : countNoun(n, 'عمليات', 'عملية'));
const timeOf = (utc: string) => fmtDateTime(utc).split(' ').pop() || '';

const what = (o: DayOp): string => {
  const p = o.party || 'غير معروف';
  switch (o.kind) {
    case 'register': return `شيك من ${p}`;
    case 'transfer': return `تحويل من ${p}`;
    case 'cash_receipt': return `نقد من ${p}`;
    case 'deposit': return `أودع شيك ${p}`;
    case 'collect': return `تحصيل من ${p}`;
    case 'endorse': return `شيك زبون إلى ${p}`;
    case 'outcheque': return `شيك إلى ${p}`;
    case 'vendor_transfer': return `تحويل إلى ${p}`;
    case 'duty_cheque': return `شيك ${p}`;
    case 'cash_expense': return `مصروف: ${p}`;
    default: return `نقد من ${p}`;
  }
};
const STATE: Record<string, string> = { unknown: 'بانتظار التحقق', pending: 'لم تكتمل', waiting: 'ينتظر الجواب' };

export function DayTab() {
  const [date, setDate] = useState(todayIso);
  const [data, setData] = useState<DayData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const want = useRef(date);

  const load = useCallback(async (d: string) => {
    want.current = d;
    setBusy(true);
    try {
      const r = await api<DayData>('/api/admin/day?date=' + d);
      // لمس يومين بسرعة: يُعرض آخرهما
      if (want.current === d) { setData(r); setError(''); }
    } catch (e) { if (want.current === d) setError(errText(e)); } finally { if (want.current === d) setBusy(false); }
  }, []);
  useEffect(() => { load(date); }, [date, load]);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') load(want.current); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load]);

  const today = todayIso();
  const pick = (d: string) => { if (d <= today && d !== date) { setOpen(new Set()); setDate(d); } };
  const ops = data && data.date === date ? data.ops : null;
  // المنقطع والمنتظر يُعرضان في القائمة، ولا يدخلان في المجاميع
  const total = (f: Flow, kind = '') => round2((ops || []).filter((o) => o.flow === f && (!kind || o.kind === kind) && o.state === 'done').reduce((t, o) => t + (o.amount || 0), 0));
  const max = Math.max(1, ...(data?.week || []).map((w) => w.total));
  const groups = [...(ops || []).reduce((m, o) => m.set(o.who, [...(m.get(o.who) || []), o]), new Map<string, DayOp[]>())].sort((a, b) => b[1].length - a[1].length);
  const step = 'flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark disabled:opacity-40';

  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(date)} />
      <Slab>
        <div className="flex min-h-11 items-center gap-3">
          <SlabBack onClick={() => goTo(placeHash('admin'))} />
          <h1 className="m-0 min-w-0 flex-1 text-2xl font-bold leading-tight">نشاط اليوم</h1>
          <HomeButton onDark />
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" className={step} aria-label="اليوم السابق" onClick={() => pick(isoAddDays(date, -1))}><ChevronRight aria-hidden className="size-5" /></button>
          <span className="day-title text-center text-base font-semibold" aria-live="polite">{date === today ? `اليوم، ${longDate(date)}` : date === isoAddDays(today, -1) ? `أمس، ${longDate(date)}` : longDate(date)}</span>
          <button type="button" className={step} aria-label="اليوم التالي" disabled={date >= today} onClick={() => pick(isoAddDays(date, 1))}><ChevronLeft aria-hidden className="size-5" /></button>
        </div>
        <div className="mt-4 text-base text-on-dark-muted">وصل من الزبائن</div>
        <BigAmount value={total('in')} className={cn('whitespace-nowrap text-right text-4xl leading-tight max-[360px]:text-3xl', !ops && 'opacity-40')} />
        {/* أعمدة الأسبوع من السبت إلى الجمعة: ارتفاع العمود ما وصل في يومه */}
        <ul aria-label="ما وصل في أيام الأسبوع" className="m-0 mt-4 grid list-none grid-cols-7 gap-1 p-0">
          {(data?.week || LETTERS.map(() => ({ date: '', total: 0 }))).map((w, i) => {
            const on = w.date === date;
            return (
              <li key={i}>
                <button type="button" disabled={!w.date || w.date > today} aria-pressed={on} aria-label={w.date ? `${longDate(w.date)}، ${fmtAmount(w.total)}` : undefined} onClick={() => pick(w.date)}
                  className="week-bar flex w-full flex-col items-stretch gap-1 disabled:opacity-40">
                  <span className="flex h-16 items-end">
                    <span className={cn('block w-full', w.total ? 'cut-xs' : '', on ? 'bg-brand' : 'bg-line-on-dark')} style={{ height: w.total ? `${Math.max(10, Math.round((w.total / max) * 100))}%` : '2px' }} />
                  </span>
                  <span className={cn('truncate text-center text-sm', on ? 'font-semibold text-white' : 'text-on-dark-muted')}>{LETTERS[i]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Slab>

      {error ? <ErrorBox>{error}</ErrorBox> : !ops ? <SkeletonList rows={5} /> : (
        <>
          <dl className="m-0 mt-4 grid grid-cols-2 gap-2">
            {([['bank', 'أُودع في البنك', 'deposit'], ['out', 'دُفع', '']] as [Flow, string, string][]).map(([f, t, k]) => (
              <div key={f} className="cut-sm bg-surface px-4 py-3">
                <dt className="text-sm text-muted">{t}</dt>
                <dd className="m-0"><Amount value={total(f, k)} className="whitespace-nowrap font-display text-lg font-semibold" /></dd>
              </div>
            ))}
          </dl>

          {groups.map(([who, list]) => {
            const all = open.has(who);
            const got = round2(list.filter((o) => o.flow === 'in' && o.state === 'done').reduce((t, o) => t + (o.amount || 0), 0));
            return (
              <section key={who} data-who={who} className="mt-6">
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <h2 className="m-0 min-w-0 text-lg font-bold [overflow-wrap:anywhere]"><bdi>{who}</bdi></h2>
                  <span className="flex-none text-sm text-muted">{opsWord(list.length)}{got ? <>، وصله <Amount value={got} className="whitespace-nowrap font-semibold text-foreground" /></> : null}</span>
                </div>
                <ul className={cn(LIST_BOX, 'gap-0.5')}>
                  {(all ? list : list.slice(0, FIRST)).map((o, i) => (
                    <li key={i} className="flex min-h-[60px] items-center gap-3 px-4 py-2">
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-snug">
                        <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{what(o)}</bdi></span>
                        <span className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted">
                          <Num>{timeOf(o.at)}</Num>
                          {o.ref ? <span>رقمه <Num>{o.ref}</Num></span> : null}
                          {o.place ? <bdi>{BANK[o.place] || o.place}</bdi> : null}
                        </span>
                        {STATE[o.state] ? <span><Badge tone="warn">{STATE[o.state]}</Badge></span> : null}
                      </span>
                      {o.amount === null ? null : <Amount value={o.amount} className={cn('flex-none whitespace-nowrap font-display text-base font-semibold', o.flow === 'in' && o.state === 'done' && 'text-success')} />}
                    </li>
                  ))}
                </ul>
                {list.length > FIRST ? (
                  <Button className="mt-2 w-full" onClick={() => setOpen((s) => { const n = new Set(s); if (all) n.delete(who); else n.add(who); return n; })}>
                    {all ? 'أقل' : `كل عملياته، ${opsWord(list.length)}`}
                  </Button>
                ) : null}
              </section>
            );
          })}

          {data!.fixes.length ? (
            <section className="mt-6">
              <h2 className="m-0 mb-2 text-lg font-bold">تراجع وتعديل</h2>
              <ul className={cn(LIST_BOX, 'gap-0.5')}>
                {data!.fixes.map((f, i) => (
                  <li key={i} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2">
                    <span className="min-w-0 text-base">{actionText(f.action)}<span className="block text-sm text-muted"><bdi>{f.who || '—'}</bdi></span></span>
                    <span className="flex-none text-sm text-muted"><Num>{timeOf(f.at)}</Num></span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {!groups.length ? <div className="mt-4"><Empty>{date === today ? 'لم يُسجَّل شيء اليوم بعد.' : 'لم يُسجَّل شيء في هذا اليوم.'}</Empty></div> : null}
          {groups.length && data!.idle.length ? <Note className="mt-6">لم يسجّل شيئاً: <bdi>{data!.idle.join('، ')}</bdi></Note> : null}
          <p className="mb-0 mt-4 text-sm text-muted">ما سُجّل من التطبيق وحده. ما سُجّل في زوهو مباشرة لا يظهر هنا.</p>
        </>
      )}
    </>
  );
}
