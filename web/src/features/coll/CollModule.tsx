// قسم «ديون الزبائن»، شاشته قائمتها مباشرة (28/12/2026، وقبلها «العملاء» ثم «الديون»، وكان «التحصيل» حتى 26/12/2026): أرصدة العملاء المدينين لكل مندوب (7/11/2026، بطلب ZEKRI).
// المندوب يرى عملاءه فقط، والمدير يختار المندوب.
// قراءة فقط. إقرار الدين الذي كان هنا حُذف يوم 26/12/2026 بطلب ZEKRI.
// العنوان بعد #: ‎#coll للقائمة، و‎#coll/c/<معرّف العميل> لبطاقة العميل.
import { setLate } from '@/features/cheques/late';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { FilterButton, ListTools } from '@/components/search';
import { AnimatedAmount, Amount, Ltr, Num } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, Note, RefreshButton, ScreenHead, SkeletonList, Slab, SlabTop } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me } from '@/lib/api';
import { useFixedBottom } from '@/lib/layout';
import { savedScroll } from '@/lib/hash';
import { readCache, writeCache } from '@/lib/cache';
import { load as loadKey, save as saveKey } from '@/lib/storage';
import { customersWord, daysWord, fmtAmount, fmtDate, invoicesWord, norm, round2 } from '@/lib/format';
import { cn } from '@/lib/utils';
import { isShared, markShared, sharedStyle } from '@/lib/motion';
import { ChequeCard, LIST_BOX, LateMark } from '@/features/cheques/ui';
import type { ChequesData } from '@/features/cheques/types';
import { Block, KV } from '@/features/cheques/pickers';
import { goTo } from '@/lib/hash';
import { can } from '@/lib/places';

const STALE_MS = 5 * 60_000;
const PAGE = 40;
const REP_KEY = 'shikati-coll-rep';

// الفئات حسب تأخر أقدم فاتورة غير مسدّدة، كما في قائمة الاتصال
const CATS: [string, string][] = [['', 'الكل'], ['old', 'أكثر من 90 يوماً'], ['d90', 'من 31 إلى 90'], ['d30', 'حتى 30 يوماً'], ['due', 'لم يحن موعدها'], ['open', 'أرصدة افتتاحية']];
const CAT_NOTE: Record<string, string> = {
  old: 'أقدم فاتورة غير مسدّدة تأخرت أكثر من ثلاثة أشهر. ابدأ بهم.',
  d90: 'أقدم فاتورة غير مسدّدة تأخرت بين شهر وثلاثة أشهر.',
  d30: 'أقدم فاتورة غير مسدّدة تأخرت شهراً على الأكثر.',
  due: 'فواتيرهم لم يحن موعد دفعها بعد.',
  open: 'أرصدة نُقلت عند بداية زوهو بوكس، بلا تاريخ استحقاق. تابعها مع الإدارة.',
};

type Inv = { number: string; date: string; due: string; balance: number; late: number };
type Cust = { id: string; name: string; balance: number; opening: number; credit?: number; late: number | null; owner: string; phone: string; invoices: Inv[] };
type CollData = { at: number; is_admin: boolean; rep: string; own_rep: string; customers: Cust[]; reps?: { rep: string; count: number; total: number; old: number }[]; rep_names?: Record<string, string> };

const catOf = (c: Cust) => (c.late === null ? 'open' : c.late > 90 ? 'old' : c.late > 30 ? 'd90' : c.late > 0 ? 'd30' : 'due');
// ما للزبون في زوهو ولم يُربط بدينه (دفعة أو إشعار دائن). الكسور الصغيرة الباقية من التقريب لا تُعرض
const creditOf = (c: Cust) => ((c.credit || 0) >= 100 ? c.credit! : 0);
const isOld = (c: Cust) => c.late === null || c.late > 90;

// الاسم الظاهر لرمز المندوب (من حسابه في التطبيق)، وإلا الرمز نفسه. يُحدَّث مع كل بيانات تصل للمدير
let REP_NAMES: Record<string, string> = {};
const repText = (code: string): React.ReactNode => (REP_NAMES[code] ? REP_NAMES[code] : <Ltr>{code}</Ltr>);

const total = (list: Cust[]) => round2(list.reduce((t, c) => t + c.balance, 0));
const lateText = (c: Cust) => (c.late === null ? 'رصيد افتتاحي' : c.late > 0 ? `متأخر ${daysWord(c.late)}` : 'لم يحن موعدها');
// الرقم بالصيغة المحلية: 213561765718 يصبح 0561 76 57 18
const localPhone = (p: string) => (p.startsWith('213') && p.length === 12 ? ('0' + p.slice(3)).replace(/^(\d{4})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4') : '+' + p);

function parseRoute(hash: string) {
  const h = decodeURIComponent(hash.replace(/^#/, ''));
  const m = h.match(/^coll\/c\/(\d{10,25})$/);
  if (m) return { view: 'customer' as const, id: m[1] };
  return { view: 'list' as const, id: '' };
}

export function CollModule({ me, hash }: { me: Me; hash: string }) {
  const isAdmin = me.user.role === 'admin';
  const route = useMemo(() => parseRoute(hash), [hash]);
  const [rep, setRep] = useState(() => (isAdmin ? loadKey(REP_KEY) : ''));
  // آخر أرصدة على الهاتف تُعرض فوراً، ثم تُحدَّث. لكل اختيار مندوب نسخته
  const keyOf = (code: string) => 'coll:' + me.user.username + ':' + code;
  const [data, setData] = useState<CollData | null>(() => readCache<CollData>(keyOf(rep))?.data || null);
  if (data?.rep_names) REP_NAMES = data.rep_names;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadedAt, setLoadedAt] = useState(() => readCache<CollData>(keyOf(rep))?.at || 0);
  const [, tick] = useState(0);
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [sheet, setSheet] = useState<'' | 'rep' | 'cat'>('');
  const busyRef = useRef(false);
  const prev = useRef(route.view);
  const fromList = useRef(false);

  const load = useCallback(async (refresh: boolean, repCode = rep) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (refresh) qs.set('refresh', '1');
      if (isAdmin && repCode) qs.set('rep', repCode);
      const d = await api<CollData>('/api/m/coll' + (qs.toString() ? '?' + qs : ''));
      setData(d);
      setLoadedAt(Number(d.at) || Date.now());
      setError('');
      writeCache(keyOf(repCode), d, Number(d.at) || Date.now());
    } catch (e) {
      setData((old) => { if (old) toast(errText(e), 'err'); else setError(errText(e)); return old; });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [isAdmin, rep]);

  useEffect(() => { load(false); /* eslint-disable-next-line */ }, []);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible' && Date.now() - loadedAt > STALE_MS) load(false); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load, loadedAt]);
  useEffect(() => {
    const p = prev.current;
    fromList.current = route.view === 'customer' && p === 'list';
    prev.current = route.view;
    document.title = 'ديون الزبائن';
    window.scrollTo(0, route.view === 'list' ? savedScroll(hash) : 0);
  }, [route.view, route.id]);

  function pickRep(code: string) {
    if (code === rep) return;
    setRep(code); saveKey(REP_KEY, code); setCat('');
    const c = readCache<CollData>(keyOf(code));
    if (c) { setData(c.data); setLoadedAt(c.at); }
    load(false, code);
  }

  if (route.view === 'customer') {
    return (
      <CustomerPage data={data} id={route.id} me={me} onBack={() => { if (fromList.current) history.back(); else goTo('#coll'); }} />
    );
  }

  const title = 'ديون الزبائن';
  if (error && !data) return <><ScreenHead title={title} up="home" /><ErrorBox>{error}</ErrorBox></>;
  if (!data) return <><ScreenHead title={title} up="home" /><SkeletonList rows={8} /></>;

  const list = data.customers;
  const inCatV = (c: Cust, v: string) => !v || (v === 'old' ? isOld(c) : catOf(c) === v);
  const match = (c: Cust) => !q || norm(c.name).includes(q) || c.invoices.some((i) => norm(i.number).includes(q));
  const items = list.filter((c) => inCatV(c, cat) && match(c));
  const shown = items.slice(0, limit);
  const more = items.length - shown.length;
  const old = list.filter(isOld);
  const who = data.is_admin ? (rep ? (rep === '-' ? 'الزبائن بلا مندوب' : null) : 'كل الزبائن') : 'زبائنك';
  // الفئات في اللوحة السفلية: كل فئة بعدد عملائها ومجموعها، والفارغة تُخفى
  const catList = CATS.map(([v, t]) => ({ v, t, of: list.filter((c) => inCatV(c, v)) }))
    .filter((x) => !x.v || x.of.length || x.v === cat);
  const catLabel = cat ? CATS.find(([v]) => v === cat)![1] : 'كل الفئات';
  const repLabel = rep ? (rep === '-' ? 'بلا مندوب' : repText(rep)) : 'كل المندوبين';
  const reps = data.reps || [];

  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      {/* ميداني 2.0: العنوان، ثم سطر الحالة بزر التحديث كباقي القوائم (6/12/2026)، ثم لوح أسود فيه مجموع الديون */}
      <ScreenHead title={title} up="home" />
      <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
        <div className="min-w-0 text-sm text-muted" aria-live="polite">
          {list.length ? <><span className="font-semibold text-foreground">{customersWord(list.length)}</span>{old.length ? <> · <Num>{String(old.length)}</Num> تجاوز 90 يوماً</> : null}</> : 'لا رصيد مفتوح'}
        </div>
        <RefreshButton busy={busy} loadedAt={loadedAt} onClick={() => load(true)} />
      </div>
      <section className="cut mt-2 bg-hero px-4 py-4 text-white">
        <div className="text-sm text-on-dark-muted">{who ? `مجموع ديون ${who}` : <>مجموع ديون زبائن <Ltr>{rep}</Ltr></>}</div>
        <AnimatedAmount value={total(list)} className="block font-display text-3xl font-semibold leading-tight tracking-tight max-[360px]:text-2xl" />
        <div className="mt-1 text-sm text-on-dark-muted">{old.length ? <>منها <Amount value={total(old)} className="font-semibold text-white" /> تجاوزت 90 يوماً</> : list.length ? 'لا شيء تجاوز 90 يوماً' : 'لا رصيد مفتوح'}</div>
      </section>

      {/* شريط الأدوات الموحّد في صف واحد (6/12/2026): المندوب (للمدير) والفئة في لوحتين سفليتين، ثم العدسة.
          «أكثر من 90 يوماً» في لوحة الفئة بعددها */}
      <ListTools className="mt-3" placeholder="بحث باسم الزبون أو رقم الفاتورة" onSearch={(v) => { setQ(norm(v)); setLimit(PAGE); }}>
        {data.is_admin ? <FilterButton className="rep-btn" label="اختيار المندوب" value={repLabel} active={!!rep} onClick={() => setSheet('rep')} /> : null}
        <FilterButton className="cat-btn" label="الفئة حسب التأخر" value={catLabel} active={!!cat} onClick={() => setSheet('cat')} />
      </ListTools>

      <section className="mt-4">
        <div className="mb-2 flex items-center justify-between gap-3 border-b border-line-strong pb-2">
          <h2 className="m-0 flex items-center gap-2 text-lg font-bold"><span>{cat ? catLabel : 'كل المدينين'}</span>
            <span className="num min-w-[22px] bg-foreground px-2 py-1 text-center text-sm font-semibold leading-none text-background">{items.length}</span></h2>
          <Amount value={total(items)} className="text-sm text-muted" />
        </div>
        {cat ? <p className="mb-2 mt-0 text-sm text-muted">{CAT_NOTE[cat]}</p> : null}
        {items.length ? (
          <ul className={LIST_BOX}>
            {shown.map((c) => <CustomerItem key={c.id} c={c} d={data} rep={rep} />)}
          </ul>
        ) : <Empty>{q ? 'لا زبون يطابق البحث.' : list.length ? 'لا زبائن في هذه الفئة.'
          : data.is_admin ? 'لا أرصدة مفتوحة لهذا الاختيار.' : 'لا رصيد مفتوح على زبائنك. إن كان هذا غير صحيح، تأكد مع الإدارة أن حقل «Owner» على زبائنك في زوهو يحمل رمزك.'}</Empty>}
        {more > 0 ? <Button className="mt-2 w-full py-3" onClick={() => setLimit(limit + PAGE)}>عرض {customersWord(more)} آخرين</Button> : null}
      </section>

      <Sheet open={sheet === 'rep'} onClose={() => setSheet('')} title="المندوب" action={<Button onClick={() => setSheet('')}>إغلاق</Button>}>
        {[{ code: '', label: 'كل المندوبين' as React.ReactNode, count: reps.reduce((t, r) => t + r.count, 0), sum: round2(reps.reduce((t, r) => t + r.total, 0)), old: 0 },
          ...reps.map((r) => ({ code: r.rep || '-', label: r.rep ? repText(r.rep) : 'بلا مندوب' as React.ReactNode, count: r.count, sum: r.total, old: r.old }))].map((o) => (
          <SheetOption key={o.code || 'all'} selected={o.code === rep} label={o.label}
            meta={<><span>{customersWord(o.count)}{o.old ? <> · قديم <Amount value={o.old} /></> : null}</span><Amount value={o.sum} /></>}
            onClick={() => { setSheet(''); pickRep(o.code); window.scrollTo(0, 0); }} />
        ))}
      </Sheet>

      <Sheet open={sheet === 'cat'} onClose={() => setSheet('')} title="الفئة حسب التأخر" action={<Button onClick={() => setSheet('')}>إغلاق</Button>}>
        {catList.map(({ v, t, of }) => (
          <SheetOption key={v || 'all'} selected={v === cat} empty={!of.length} label={v ? t : 'كل الفئات'}
            meta={<><span>{of.length ? customersWord(of.length) : 'لا زبائن'}</span>{of.length ? <Amount value={total(of)} /> : null}</>}
            onClick={() => { setSheet(''); if (v !== cat) { setCat(v); setLimit(PAGE); window.scrollTo(0, 0); } }} />
        ))}
        <p className="m-0 px-4 pb-2 pt-3 text-sm text-muted">أيام التأخر تُعدّ من تاريخ استحقاق أقدم فاتورة غير مسدّدة. الرصيد الافتتاحي هو ما نُقل عند بداية زوهو بوكس.</p>
      </Sheet>

    </>
  );
}

// الحرفان الأولان من اسم العميل، دون الشكل القانوني (SARL وEURL…)
const LEGAL = new Set(['SARL', 'EURL', 'SPA', 'SNC', 'ETS', 'STE', 'STÉ', 'EI', 'SA']);
const initials = (name: string) => {
  const w = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x && !LEGAL.has(x.toUpperCase()));
  return (w.slice(0, 2).map((x) => x[0]).join('') || name.slice(0, 1)).toUpperCase();
};

const Dot = () => <span aria-hidden className="text-soft">·</span>;

function CustomerItem({ c, d, rep }: { c: Cust; d: CollData; rep: string }) {
  const ref = useRef<HTMLLIElement>(null);
  const open = () => { markShared(c.id, ref.current); location.hash = '#coll/c/' + c.id; };
  const shared = isShared(c.id);
  return (
    <li ref={ref} role="link" tabIndex={0} aria-label={`${c.name}، ${fmtAmount(c.balance)}، ${lateText(c)}`}
      onClick={open} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } }}
      className="item flex min-h-[60px] cursor-pointer items-center gap-3 bg-surface px-3 py-2 active:bg-surface-alt">
      {/* مربع بالحروف الأولى: أحمر بعد 90 يوماً (أو الافتتاحي)، وأسود بعد 30، ورمادي قبلها */}
      <span aria-hidden className={cn('cut-xs num grid size-10 flex-none place-items-center text-sm font-semibold',
        isOld(c) ? 'bg-brand text-white' : (c.late || 0) > 30 ? 'bg-foreground text-background' : 'bg-chip-off text-foreground')}>{initials(c.name)}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-start justify-between gap-3">
          <span data-vt="cust" style={sharedStyle(shared, 'cust')} className="min-w-0"><Ltr className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">{c.name}</Ltr></span>
          <span data-vt="amt" style={sharedStyle(shared, 'amt')}><Amount value={c.balance} className="whitespace-nowrap font-display text-base font-semibold" /></span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-muted">
            <span>{lateText(c)}</span>
            {c.invoices.length > 1 ? <><Dot /><span>{invoicesWord(c.invoices.length)}</span></> : null}
            {d.is_admin && !rep ? <><Dot />{c.owner ? repText(c.owner) : <span>بلا مندوب</span>}</> : null}
          </div>
          {creditOf(c) ? <span className="order-last basis-full text-sm font-semibold text-warning">له <Amount value={creditOf(c)} /> لم تُربط بدينه</span> : null}
          {isOld(c) ? <span className="ms-auto"><LateMark days={99} text={c.late === null ? 'افتتاحي' : <><Ltr>+90</Ltr> يوماً</>} /></span> : null}
        </div>
      </div>
    </li>
  );
}

// ——— بطاقة العميل ———
function CustomerPage({ data, id, me, onBack }: { data: CollData | null; id: string; me: Me; onBack: () => void }) {
  const c = data?.customers.find((x) => x.id === id);
  useFixedBottom(80, !!c);
  // رأس الصفحة: لوح أحمر ملاصق للشريط العلوي، كما في صفحة الشيك
  const top = <Slab><SlabTop onBack={onBack} /><h1 className="m-0 text-lg font-bold">رصيد الزبون</h1></Slab>;
  if (!data) return <>{top}<SkeletonList rows={3} /></>;
  if (!c) return <>{top}<div className="mt-4"><Empty>لم يعد لهذا الزبون رصيد مفتوح، أو ليس من زبائنك.</Empty></div></>;

  // الرسالة تطلب الباقي فعلاً: لا يُطالَب الزبون بما دفعه ولم يُربط في زوهو
  const net = round2(c.balance - creditOf(c));
  const msg = net < 1 ? `السلام عليكم، معك ${me.user.display_name} من ELONAC. نتصل بخصوص حسابك عندنا. متى يناسبك أن نراجعه معاً؟`
    : `السلام عليكم، معك ${me.user.display_name} من ELONAC. نتصل بخصوص رصيدك عندنا، ${fmtAmount(net).replace(' DA', '')} دج. متى يناسبك أن نسوّيه؟`;
  return (
    <>
      <Slab>
        <SlabTop onBack={onBack} />
        <h1 className="m-0" style={sharedStyle(isShared(c.id), 'cust')}><Ltr className="block text-lg font-bold leading-snug [overflow-wrap:anywhere]">{c.name}</Ltr></h1>
        <Amount value={c.balance} style={sharedStyle(isShared(c.id), 'amt')} className="mt-1 block font-display text-3xl font-semibold leading-tight max-[360px]:text-2xl" />
        <div className="mt-2 flex flex-wrap gap-2">
          <Badge tone={isOld(c) ? 'dark' : 'inverse'}>{lateText(c)}</Badge>
          {c.invoices.length ? <Badge tone="inverse">{invoicesWord(c.invoices.length)}</Badge> : null}
          {data.is_admin ? <Badge tone="inverse">{c.owner ? repText(c.owner) : 'بلا مندوب'}</Badge> : null}
        </div>
      </Slab>
      <div className="mt-4 flex flex-col gap-3">
        <Block title="الرصيد">
          <dl className="m-0 flex flex-col">
            <KV label="الرصيد في زوهو"><Amount value={c.balance} /></KV>
            {c.invoices.length ? <KV label="في الفواتير"><Amount value={round2(c.balance - c.opening)} /></KV> : null}
            {c.opening > 0 ? <KV label="رصيد افتتاحي"><Amount value={c.opening} /></KV> : null}
            {creditOf(c) ? <KV label="له، لم يُربط بدينه"><Amount value={creditOf(c)} className="text-warning" /></KV> : null}
            {creditOf(c) ? <KV label="الباقي عليه"><Amount value={Math.max(0, net)} /></KV> : null}
            {c.invoices.length ? <KV label="أقدم استحقاق" after={c.invoices[0].late ? `متأخرة ${daysWord(c.invoices[0].late)}` : undefined}><Num>{fmtDate(c.invoices[0].due)}</Num></KV> : null}
            <KV label="الهاتف">{c.phone ? <Num>{localPhone(c.phone)}</Num> : <span className="font-normal text-muted">لا رقم في زوهو</span>}</KV>
          </dl>
        </Block>

        {can(me, 'cheques') ? <CustomerCheques me={me} id={c.id} /> : null}

        {c.invoices.length ? (
          <Block title="الفواتير غير المسدّدة">
            <ul className="m-0 list-none p-0">
              {c.invoices.map((i) => (
                <li key={i.number} className="border-b border-line py-2 text-base last:border-b-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2"><Ltr className="font-semibold">{i.number}</Ltr><Amount value={i.balance} className="font-semibold" /></div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-muted">
                    <span>بتاريخ <Num>{fmtDate(i.date)}</Num> · الاستحقاق <Num>{fmtDate(i.due)}</Num></span>
                    <span className={cn('whitespace-nowrap', i.late > 90 && 'font-semibold text-danger')}>{i.late ? 'متأخرة ' + daysWord(i.late) : 'لم يحن موعدها'}</span>
                  </div>
                </li>
              ))}
            </ul>
          </Block>
        ) : null}
      </div>

      <div className="detailbar fixed inset-x-0 bottom-0 z-20 flex gap-2 bg-background px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2 [&>*]:flex-1">
        {c.phone ? <Button asChild variant="primary" size="lg"><a href={'tel:+' + c.phone}>اتصال</a></Button>
          : <Button variant="primary" blocked size="lg" onClick={() => toast('لا رقم هاتف لهذا الزبون في زوهو.', 'warn')}>اتصال</Button>}
        {c.phone ? <Button asChild size="lg"><a href={`https://wa.me/${c.phone}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener">واتساب</a></Button>
          : <Button blocked size="lg" onClick={() => toast('لا رقم هاتف لهذا الزبون في زوهو.', 'warn')}>واتساب</Button>}
      </div>
    </>
  );
}

// شيكات العميل في صفحته (8/11/2026، بطلب ZEKRI): الأحدث أولاً، وكل شيك يفتح صفحته.
// من قائمة الشيكات نفسها (المحفوظة على الهاتف ثم الجديدة)، قراءة فقط.
const CUST_CHEQUES = 8;
function CustomerCheques({ me, id }: { me: Me; id: string }) {
  const key = 'cheques:' + me.user.username;
  const [data, setData] = useState<ChequesData | null>(() => readCache<ChequesData>(key)?.data || null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    api<ChequesData>('/api/m/cheques').then((d) => { setData(d); writeCache(key, d); }).catch(() => { /* تبقى آخر نسخة */ });
  }, []);
  if (!data) return null;
  setLate(data);
  const mine = data.all.filter((x) => !x.transfer && x.customer_id === id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const inHand = mine.filter((x) => x.status === 'في الحوزة');
  const shown = all ? mine : mine.slice(0, CUST_CHEQUES);
  return (
    // دون إطار «Block»: القائمة نفسها لها إطارها، كما في شاشات الشيكات
    <section>
      <h2 className="mb-2 mt-0 text-sm font-semibold text-muted">شيكاته{mine.length ? <span className="font-normal"> ({mine.length}{inHand.length ? ` · في الحوزة ${inHand.length}` : ''})</span> : null}</h2>
      {mine.length ? (
        <>
          <ul className={LIST_BOX}>
            {shown.map((x) => <ChequeCard key={x.id} c={x} o={{ link: true, showStatus: true, ageInHandOnly: true, lateOnly: true }} />)}
          </ul>
          {mine.length > shown.length ? <Button className="mt-2 w-full" onClick={() => setAll(true)}>عرض {mine.length - shown.length} أخرى</Button> : null}
        </>
      ) : <Note plain>لا شيكات مسجّلة لهذا الزبون.</Note>}
    </section>
  );
}
