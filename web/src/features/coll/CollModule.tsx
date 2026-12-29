// قسم «ديون الزبائن»، شاشته قائمتها مباشرة (28/12/2026، وقبلها «العملاء» ثم «الديون»، وكان «التحصيل» حتى 26/12/2026): أرصدة العملاء المدينين لكل مندوب (7/11/2026، بطلب ZEKRI).
// المندوب يرى عملاءه فقط، والمدير يختار المندوب.
// قراءة فقط. إقرار الدين الذي كان هنا حُذف يوم 26/12/2026 بطلب ZEKRI.
// العنوان بعد #: ‎#coll للقائمة، و‎#coll/c/<معرّف العميل> لبطاقة العميل.
import { setLate } from '@/features/cheques/late';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { FilterButton, ListTools } from '@/components/search';
import { Amount, Ltr, Num } from '@/components/ltr';
import { Money, PLAIN_LI, PLAIN_ROW, PlainHead, PlainList, PlainTop, Tile } from '@/components/plain';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, HomeButton, Note, RefreshButton, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me } from '@/lib/api';
import { useFixedBottom } from '@/lib/layout';
import { savedScroll } from '@/lib/hash';
import { readCache, writeCache } from '@/lib/cache';
import { load as loadKey, save as saveKey } from '@/lib/storage';
import { chequeWord, customersWord, daysWord, fmtAmount, fmtDate, invoicesWord, norm, round2, initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import { isShared, markShared, sharedStyle } from '@/lib/motion';
import { ChequeRow } from '@/features/cheques/ui';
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

// ثلاث مجموعات بترتيب العمل: القديم والافتتاحي أولاً، ثم المتأخر، ثم ما لم يحن موعده. وداخل المجموعة الأكبر مبلغاً أولاً
const GROUPS = [
  { title: 'ابدأ بهؤلاء', key: 'فوق 90 يوماً', color: 'bg-brand', has: isOld },
  { title: 'متأخرون', key: 'متأخر', color: 'bg-foreground', has: (c: Cust) => !isOld(c) && (c.late || 0) > 0 },
  { title: 'لم يحن موعدهم', key: 'لم يحن موعده', color: 'bg-on-dark-muted', has: (c: Cust) => c.late === 0 },
];
const groupOf = (c: Cust) => GROUPS.findIndex((g) => g.has(c));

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
  const items = list.filter((c) => inCatV(c, cat) && match(c)).sort((a, b) => groupOf(a) - groupOf(b) || b.balance - a.balance);
  const shown = items.slice(0, limit);
  const more = items.length - shown.length;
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
      <ScreenHead title={title} up="home" />
      <div className="mt-6 flex min-h-11 items-center justify-between gap-3">
        <span className="min-w-0 text-base text-muted" aria-live="polite">{who || <>زبائن {repText(rep)}</>}{list.length ? <>: {customersWord(list.length)}</> : null}</span>
        <RefreshButton busy={busy} loadedAt={loadedAt} onClick={() => load(true)} />
      </div>
      <Money big value={total(list)} />
      {/* المبلغ مقسوماً حسب التأخر: شريط واحد، ومفتاحه تحته بالأرقام */}
      {total(list) > 0 ? (
        <>
          <div aria-hidden className="mt-4 flex h-3 gap-0.5">
            {GROUPS.map((g) => { const v = total(list.filter(g.has)); return v > 0 ? <span key={g.key} className={g.color} style={{ flexGrow: v, flexBasis: 4 }} /> : null; })}
          </div>
          <dl className="m-0 mt-3 grid grid-cols-3 gap-3">
            {GROUPS.map((g) => (
              <div key={g.key} className="min-w-0">
                <dt className="flex items-center gap-1.5 text-sm text-muted"><span aria-hidden className={cn('size-2.5 flex-none', g.color)} />{g.key}</dt>
                <dd className="m-0"><Money value={total(list.filter(g.has))} className="text-base max-[380px]:text-sm" /></dd>
              </div>
            ))}
          </dl>
        </>
      ) : <p className="m-0 mt-1 text-sm text-muted">لا رصيد مفتوح</p>}

      {/* شريط الأدوات الموحّد في صف واحد (6/12/2026): المندوب (للمدير) والفئة في لوحتين سفليتين، ثم العدسة.
          «أكثر من 90 يوماً» في لوحة الفئة بعددها */}
      <ListTools className="mt-4" placeholder="بحث باسم الزبون أو رقم الفاتورة" onSearch={(v) => { setQ(norm(v)); setLimit(PAGE); }}>
        {data.is_admin ? <FilterButton className="rep-btn" label="اختيار المندوب" value={repLabel} active={!!rep} onClick={() => setSheet('rep')} /> : null}
        <FilterButton className="cat-btn" label="الفئة حسب التأخر" value={catLabel} active={!!cat} onClick={() => setSheet('cat')} />
      </ListTools>

      <section>
        {cat ? <p className="mb-0 mt-3 text-sm text-muted">{CAT_NOTE[cat]}</p> : null}
        {items.length ? GROUPS.map((g, i) => {
          const of = shown.filter((c) => groupOf(c) === i);
          const all = items.filter((c) => groupOf(c) === i);
          return of.length ? (
            <section key={g.title} className="mt-6">
              <PlainHead title={cat ? catLabel : g.title}>{customersWord(all.length)}{q || cat ? <Money value={total(all)} className="text-base text-foreground" /> : null}</PlainHead>
              <PlainList>{of.map((c) => <CustomerItem key={c.id} c={c} d={data} rep={rep} />)}</PlainList>
            </section>
          ) : null;
        }) : <div className="mt-6"><Empty>{q ? 'لا زبون يطابق البحث.' : list.length ? 'لا زبائن في هذه الفئة.'
          : data.is_admin ? 'لا أرصدة مفتوحة لهذا الاختيار.' : 'لا رصيد مفتوح على زبائنك. إن كان هذا غير صحيح، تأكد مع الإدارة أن حقل «Owner» على زبائنك في زوهو يحمل رمزك.'}</Empty></div>}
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

const Dot = () => <span aria-hidden className="text-soft">·</span>;

function CustomerItem({ c, d, rep }: { c: Cust; d: CollData; rep: string }) {
  const ref = useRef<HTMLLIElement>(null);
  const open = () => { markShared(c.id, ref.current); location.hash = '#coll/c/' + c.id; };
  const shared = isShared(c.id);
  return (
    <li ref={ref} role="link" tabIndex={0} aria-label={`${c.name}، ${fmtAmount(c.balance)}، ${lateText(c)}`}
      onClick={open} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } }}
      className={cn('item cursor-pointer', PLAIN_LI)}>
      <div className={PLAIN_ROW}>
      <Tile>{initials(c.name)}</Tile>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-start justify-between gap-3">
          <span data-vt="cust" style={sharedStyle(shared, 'cust')} className="min-w-0"><Ltr className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">{c.name}</Ltr></span>
          <span data-vt="amt" style={sharedStyle(shared, 'amt')}><Money value={c.balance} className="text-base leading-snug" /></span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-muted">
            <span className={cn(isOld(c) && 'font-semibold text-danger')}>{lateText(c)}</span>
            {c.invoices.length > 1 ? <><Dot /><span>{invoicesWord(c.invoices.length)}</span></> : null}
            {d.is_admin && !rep ? <><Dot />{c.owner ? repText(c.owner) : <span>بلا مندوب</span>}</> : null}
          </div>
          {creditOf(c) ? <span className="order-last basis-full text-sm font-semibold text-warning">له <Amount value={creditOf(c)} /> لم تُربط بدينه</span> : null}
        </div>
      </div>
      </div>
    </li>
  );
}

// ——— بطاقة العميل ———
function CustomerPage({ data, id, me, onBack }: { data: CollData | null; id: string; me: Me; onBack: () => void }) {
  const c = data?.customers.find((x) => x.id === id);
  useFixedBottom(80, !!c);
  const top = <PlainTop title="رصيد الزبون" onBack={onBack} end={<HomeButton />} />;
  if (!data) return <>{top}<SkeletonList rows={3} /></>;
  if (!c) return <>{top}<div className="mt-4"><Empty>لم يعد لهذا الزبون رصيد مفتوح، أو ليس من زبائنك.</Empty></div></>;

  // الرسالة تطلب الباقي فعلاً: لا يُطالَب الزبون بما دفعه ولم يُربط في زوهو
  const net = round2(c.balance - creditOf(c));
  const msg = net < 1 ? `السلام عليكم، معك ${me.user.display_name} من ELONAC. نتصل بخصوص حسابك عندنا. متى يناسبك أن نراجعه معاً؟`
    : `السلام عليكم، معك ${me.user.display_name} من ELONAC. نتصل بخصوص رصيدك عندنا، ${fmtAmount(net).replace(' DA', '')} دج. متى يناسبك أن نسوّيه؟`;
  return (
    <>
      {top}
      <h2 className="m-0 mt-6 text-right text-xl font-bold" style={sharedStyle(isShared(c.id), 'cust')}><Ltr className="block text-right [overflow-wrap:anywhere]">{c.name}</Ltr></h2>
      <div className="mt-1" style={sharedStyle(isShared(c.id), 'amt')}><Money big value={c.balance} /></div>
      <p className={cn('m-0 mt-1 text-base', isOld(c) ? 'font-semibold text-danger' : 'text-muted')}>{lateText(c)}{c.invoices.length ? <span className="font-normal text-muted">، {invoicesWord(c.invoices.length)} لم تُدفع</span> : null}</p>
      <div className="mt-6 flex flex-col gap-7">
        <Block title="الرصيد">
          <dl className="m-0 flex flex-col">
            {c.invoices.length && c.opening > 0 ? <KV label="في الفواتير"><Amount value={round2(c.balance - c.opening)} /></KV> : null}
            {c.opening > 0 ? <KV label="رصيد افتتاحي"><Amount value={c.opening} /></KV> : null}
            {creditOf(c) ? <KV label="له، لم يُربط بدينه"><Amount value={creditOf(c)} className="text-warning" /></KV> : null}
            {creditOf(c) ? <KV label="الباقي عليه"><Amount value={Math.max(0, net)} /></KV> : null}
            {c.invoices.length ? <KV label="أقدم استحقاق"><Num>{fmtDate(c.invoices[0].due)}</Num></KV> : null}
            {data.is_admin ? <KV label="المندوب">{c.owner ? repText(c.owner) : 'بلا مندوب'}</KV> : null}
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

      <div className="detailbar fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-line bg-background px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2 [&>*]:flex-1">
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
    <section>
      <PlainHead title="شيكاته">{mine.length ? <>{chequeWord(mine.length)}{inHand.length ? `، ${inHand.length} في الحوزة` : ''}</> : null}</PlainHead>
      {mine.length ? (
        <>
          <PlainList>{shown.map((x) => <ChequeRow key={x.id} c={x} status where />)}</PlainList>
          {mine.length > shown.length ? <Button className="mt-2 w-full" onClick={() => setAll(true)}>عرض {mine.length - shown.length} أخرى</Button> : null}
        </>
      ) : <Note plain>لا شيكات مسجّلة لهذا الزبون.</Note>}
    </section>
  );
}
