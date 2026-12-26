// قسم «الصندوق» (26/12/2026، بموافقة ZEKRI). القبض النقدي وقائمته في receipt.tsx، وتسليم النقد في handover.tsx، والمصروف في expense.tsx، وهنا القراءة: الموظف يفتح حركات صندوقه مباشرة،
// والمدير يفتح قائمة كل الصناديق والخزنتين (‎#box)، ثم حركات أي منها (‎#box/c/<معرّف>).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, TriangleAlert } from 'lucide-react';
import { Amount, BigAmount } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, Note, RefreshButton, ScreenHead, SkeletonList, Slab, SlabTop } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { api, ApiError, errText, type Me } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { countNoun, fmtAmount, isoAddDays, longDate, round2, todayIso } from '@/lib/format';
import { goTo, savedScroll } from '@/lib/hash';
import { ExpenseForm, ExpenseList } from './expense';
import { HandoverForm, HandoverList } from './handover';
import { ReceiptForm, ReceiptList } from './receipt';

type Box = { id: string; title: string; zoho: string; balance: number; linked: boolean };
type ListData = { at: number; boxes: Box[] };
type Move = { id: string; date: string; in: boolean; amount: number; type: string; what: string; note: string; balance: number };
type MovesData = { linked: true; at: number; today: string; id: string; title: string; balance: number; more: boolean; moves: Move[] } | { linked: false };

const DAYS = 30;
const STALE_MS = 120_000;
const movesWord = (n: number) => (n === 1 ? 'حركة واحدة' : n === 2 ? 'حركتان' : countNoun(n, 'حركات', 'حركة'));
const boxesWord = (n: number) => (n === 1 ? 'صندوق واحد' : n === 2 ? 'صندوقان' : countNoun(n, 'صناديق', 'صندوقاً'));

// آخر بيانات على الهاتف فوراً، ثم من الخادم. الرفض (الصندوق لم يعد له) يمسح ما على الشاشة، وانقطاع الشبكة يبقيه
export function useBoxData<T extends object>(key: string, path: string) {
  const [data, setData] = useState<T | null>(() => readCache<T>(key)?.data || null);
  const [at, setAt] = useState(() => readCache<T>(key)?.at || 0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const lock = useRef(false);
  const load = useCallback(async (refresh: boolean) => {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const d = await api<T>(path + (refresh ? (path.includes('?') ? '&' : '?') + 'refresh=1' : ''));
      const when = (d as { at?: number }).at || Date.now();
      setData(d); setAt(when); setError('');
      writeCache(key, d, when);
    } catch (e) {
      const refused = e instanceof ApiError && (e.status === 403 || e.status === 404);
      if (refused) writeCache(key, null);
      setData((old) => { if (old && !refused) { toast(errText(e), 'err'); return old; } setError(errText(e)); return null; });
    } finally { lock.current = false; setBusy(false); }
  }, [key, path]);
  useEffect(() => { load(false); }, [load]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - at > STALE_MS) load(false); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load, at]);
  return { data, at, error, busy, load };
}

export function BoxModule({ me, hash }: { me: Me; hash: string }) {
  const id = hash.match(/^#box\/c\/(\d{10,25})$/)?.[1] || '';
  if (hash === '#box/give') return <HandoverForm me={me} />;
  if (hash === '#box/handovers') return <HandoverList me={me} />;
  if (hash === '#box/spent') return <ExpenseList me={me} />;
  if (hash === '#box/received') return <ReceiptList me={me} />;
  // المدير لا يقبض ولا يصرف من هنا: يفتح له العنوان قائمة الصناديق
  if (hash === '#box/in' && me.user.role !== 'admin') return <ReceiptForm />;
  if (hash === '#box/spend' && me.user.role !== 'admin') return <ExpenseForm />;
  if (me.user.role !== 'admin') return <Moves key="mine" me={me} id="" />;
  return id ? <Moves key={id} me={me} id={id} /> : <BoxList me={me} />;
}

const Minus = () => <span className="flex items-center gap-1 text-sm font-semibold text-warning"><TriangleAlert aria-hidden className="size-4" />بالسالب</span>;

// ——— كل الصناديق (للمدير) ———
function BoxList({ me }: { me: Me }) {
  const { data, at, error, busy, load } = useBoxData<ListData>('box:' + me.user.username, '/api/m/box/list');
  useEffect(() => { document.title = 'كل الصناديق'; window.scrollTo(0, savedScroll('#box')); }, []);
  const minus = data?.boxes.filter((b) => b.balance < 0).length || 0;
  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      <ScreenHead title="كل الصناديق" up="box" />
      {!data ? (error ? <ErrorBox>{error}</ErrorBox> : <SkeletonList rows={8} />) : (
        <>
          <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
            <div className="min-w-0 text-sm text-muted" aria-live="polite"><span className="font-semibold text-foreground">{boxesWord(data.boxes.length)}</span>{minus ? ` · ${minus === 1 ? 'واحد' : minus} بالسالب` : ' · لا رصيد بالسالب'}</div>
            <RefreshButton busy={busy} loadedAt={at} onClick={() => load(true)} />
          </div>
          <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
            {data.boxes.map((b) => (
              <li key={b.id}>
                <a href={'#box/c/' + b.id} data-box={b.id} aria-label={`${b.title}، ${fmtAmount(b.balance)}${b.balance < 0 ? '، بالسالب' : ''}`}
                  className={`flex min-h-[64px] items-center gap-3 bg-surface px-4 py-3 text-foreground no-underline active:bg-surface-alt ${b.balance < 0 ? 'border-s-4 border-warning' : ''}`}>
                  <span className="flex min-w-0 flex-1 flex-col leading-snug">
                    <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{b.title}</bdi></span>
                    {b.balance < 0 ? <Minus /> : !b.linked ? <span className="text-sm text-muted">غير مربوط بموظف</span> : null}
                  </span>
                  <Amount value={b.balance} className="whitespace-nowrap font-display text-base font-semibold" />
                  <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
                </a>
              </li>
            ))}
          </ul>
          {data.boxes.length ? null : <Empty>لا صناديق نشطة في زوهو.</Empty>}
        </>
      )}
    </>
  );
}

// ——— حركات صندوق واحد ———
function Moves({ me, id }: { me: Me; id: string }) {
  const isAdmin = !!id;
  const { data, at, error, busy, load } = useBoxData<MovesData>(`box:${me.user.username}:${id || 'mine'}`, '/api/m/box/moves' + (id ? '?account=' + id : ''));
  const [dir, setDir] = useState<'' | 'in' | 'out'>('');
  // الأقدم: أولاً ما وصل وعمره أكثر من 30 يوماً، ثم صفحة بعد صفحة من الخادم. التحديث يعيد القائمة إلى أولها
  const [all, setAll] = useState(false);
  const [older, setOlder] = useState<{ base: number; page: number; moves: Move[]; more: boolean } | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  useEffect(() => { document.title = isAdmin ? 'حركات الصندوق' : 'حركات صندوقي'; window.scrollTo(0, 0); }, [isAdmin]);

  const d = data?.linked ? data : null;
  const next = older && older.base === d?.at ? older : null;
  const seen = new Set<string>();
  const loaded = d ? [...d.moves, ...(next?.moves || [])].filter((m) => !seen.has(m.id) && seen.add(m.id)) : [];
  const today = d?.today || todayIso();
  const from = isoAddDays(today, -DAYS);
  const windowed = all ? loaded : loaded.filter((m) => m.date >= from);
  const shown = windowed.filter((m) => !dir || m.in === (dir === 'in'));
  const more = d ? (next ? next.more : d.more) : false;
  const canOlder = windowed.length < loaded.length || more;
  const sumOf = (isIn: boolean) => round2(loaded.reduce((t, m) => (m.date === today && m.in === isIn ? t + m.amount : t), 0));

  async function showOlder() {
    if (windowed.length < loaded.length) { setAll(true); return; }
    if (!d || olderBusy) return;
    setOlderBusy(true);
    try {
      const page = (next?.page || 1) + 1;
      const r = await api<MovesData>(`/api/m/box/moves?page=${page}` + (id ? '&account=' + id : ''));
      if (r.linked) { setOlder({ base: d.at, page, moves: [...(next?.moves || []), ...r.moves], more: r.more }); setAll(true); }
    } catch (e) { toast(errText(e), 'err'); } finally { setOlderBusy(false); }
  }

  // الأيام: الحركات مرتبة من الأحدث، فاليوم الجديد يبدأ حين يتغير التاريخ
  const groups: { date: string; items: Move[] }[] = [];
  for (const m of shown) { const g = groups[groups.length - 1]; if (g?.date === m.date) g.items.push(m); else groups.push({ date: m.date, items: [m] }); }

  const head = isAdmin
    ? <Slab><SlabTop onBack={() => goTo('#box')} extra="حركات الصندوق" />{d ? <Balance d={d} inn={sumOf(true)} out={sumOf(false)} /> : null}</Slab>
    : <ScreenHead title="حركات صندوقي" up="box" />;
  if (data && !data.linked) return <>{head}<Note tone="warn" className="mt-4">لم يُربط صندوقك بحسابك بعد. اطلب من المدير ربطه من «المستخدمون».</Note></>;
  if (!d) return <>{head}{error ? <ErrorBox>{error}</ErrorBox> : <SkeletonList rows={7} />}</>;
  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      {head}
      <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
        <div className="min-w-0 text-sm text-muted" aria-live="polite">{shown.length ? <><span className="font-semibold text-foreground">{movesWord(shown.length)}</span> منذ {longDate(shown[shown.length - 1].date)}</> : 'لا حركات'}</div>
        <RefreshButton busy={busy} loadedAt={at} onClick={() => load(true)} />
      </div>
      {isAdmin ? null : <section className="cut mt-2 bg-hero px-4 py-4 text-white"><Balance d={d} inn={sumOf(true)} out={sumOf(false)} /></section>}
      <Segmented label="نوع الحركة" className="mt-3" value={dir} onChange={setDir}
        options={[{ value: '', label: 'الكل' }, { value: 'in', label: 'ما دخل' }, { value: 'out', label: 'ما خرج' }]} />
      {groups.map((g) => (
        <section key={g.date} className="mt-4">
          <h2 className="m-0 mb-2 text-base font-bold">{g.date === today ? 'اليوم، ' : g.date === isoAddDays(today, -1) ? 'أمس، ' : ''}{longDate(g.date)}</h2>
          <ul className="m-0 flex list-none flex-col gap-px p-0">{g.items.map((m) => <MoveItem key={m.id} m={m} />)}</ul>
        </section>
      ))}
      {shown.length ? null : <div className="mt-4"><Empty>{dir ? 'لا حركات من هذا النوع في هذه المدة.' : all ? 'لا حركات في هذا الصندوق.' : `لا حركات في آخر ${DAYS} يوماً.`}</Empty></div>}
      {canOlder ? <Button className="mt-4 w-full py-3" disabled={olderBusy} onClick={showOlder}>{olderBusy ? 'جارٍ التحميل…' : 'عرض الأقدم'}</Button> : null}
    </>
  );
}

function Balance({ d, inn, out }: { d: { title: string; balance: number }; inn: number; out: number }) {
  return (
    <>
      <div className="mt-1 text-sm text-on-dark-muted">{d.title === 'صندوقي' ? 'رصيد صندوقي' : <>رصيد <bdi>{d.title}</bdi></>}</div>
      <BigAmount value={d.balance} className="text-3xl leading-tight" />
      {d.balance < 0 ? <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-white"><TriangleAlert aria-hidden className="size-4" />الرصيد بالسالب: خرج أكثر مما دخل. راجع التسجيل.</div> : null}
      <dl className="m-0 mt-3 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-on-dark-muted">دخل اليوم</dt><dd className="m-0"><Amount value={inn} className="text-base font-semibold" /></dd></div>
        <div><dt className="text-on-dark-muted">خرج اليوم</dt><dd className="m-0"><Amount value={out} className="text-base font-semibold" /></dd></div>
      </dl>
    </>
  );
}

function MoveItem({ m }: { m: Move }) {
  const Icon = m.in ? ArrowDownLeft : ArrowUpRight;
  return (
    <li data-move={m.id} className="flex min-h-[60px] items-center gap-3 bg-surface px-3 py-2">
      <span className={`grid size-10 flex-none place-items-center ${m.in ? 'bg-foreground text-background' : 'bg-chip-off text-foreground'}`}><Icon aria-hidden className="size-5" /><span className="sr-only">{m.in ? 'دخل' : 'خرج'}</span></span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{m.what || m.type}</bdi></span>
          <bdi dir="ltr" className="ltr num whitespace-nowrap font-display text-base font-semibold">{(m.in ? '+' : '-') + fmtAmount(m.amount)}</bdi>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-muted">
          <span>{m.what ? m.type : ''}</span>
          <span className="whitespace-nowrap">الرصيد <Amount value={m.balance} /></span>
        </div>
        {m.note ? <span className="text-sm text-muted [overflow-wrap:anywhere]"><bdi>{m.note}</bdi></span> : null}
      </div>
    </li>
  );
}
