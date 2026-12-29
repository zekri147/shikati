// قسم «الصندوق»: شاشة واحدة (28/12/2026، بقرار ZEKRI) بدل قائمة الأزرار.
// الموظف: رصيده، ثم «قبضت» و«صرفت» و«سلّمت»، ثم ما ينتظر جوابه، ثم كل حركاته في قائمة واحدة (ledger.tsx).
// المدير: المجموع، ثم ما ينتظر جوابه، ثم كل خزنة وصندوق. لمس الصندوق يفتح حركاته (‎#box/c/<معرّف>).
// النماذج وبطاقاتها في receipt.tsx وexpense.tsx وhandover.tsx، وإقفال اليوم في close.tsx.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, ChevronLeft, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Amount, BigAmount } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, HomeButton, Note, RefreshButton, SkeletonList, Slab, SlabBack } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { api, ApiError, errText, type Me } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { fmtAmount, isoAddDays, longDate, round2, todayIso } from '@/lib/format';
import { goTo, replaceHash, savedScroll } from '@/lib/hash';
import { HOME } from '@/lib/places';
import { CloseForm, CloseLine, CloseRow, CloseStrip, CountCard, GapAsk, mustClose, ZohoCard, ZohoRow, type Close, type Count } from './close';
import { ExpenseForm } from './expense';
import { HandoverForm } from './handover';
import { Asking, buildLedger, EntryCard, EntryRow, openEntries, type Entry, type Move, type Ops } from './ledger';
import { ReceiptForm } from './receipt';

type Box = { id: string; title: string; balance: number; group: 'safe' | 'staff' | 'other'; close: Close | null };
type ListData = Omit<Ops, 'receipts'> & { at: number; today: string; boxes: Box[]; gaps: Count[] };
type MovesData = (Ops & { linked: true; at: number; today: string; id: string; title: string; balance: number; held: number; more: boolean; moves: Move[]; close?: Close | null }) | { linked: false };

const DAYS = 30;
const STALE_MS = 120_000;

// آخر بيانات على الهاتف فوراً، ثم من الخادم. الرفض (الصندوق لم يعد له) يمسح ما على الشاشة، وانقطاع الشبكة يبقيه
function useBoxData<T extends object>(key: string, path: string) {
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
    // إشعار تسليم أو طلب وصل والشاشة مفتوحة
    const onPush = () => load(true);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('mydani:push', onPush);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('mydani:push', onPush); };
  }, [load, at]);
  return { data, at, error, busy, load };
}

export function BoxModule({ me, hash }: { me: Me; hash: string }) {
  const isAdmin = me.user.role === 'admin';
  const id = (isAdmin && hash.match(/^#box\/c\/(\d{10,25})$/)?.[1]) || '';
  // المدير لا يقبض ولا يصرف من هنا
  const form = hash === '#box/give' ? <HandoverForm me={me} /> : isAdmin ? null : hash === '#box/in' ? <ReceiptForm /> : hash === '#box/spend' ? <ExpenseForm /> : hash === '#box/close' ? <CloseForm /> : null;
  // عناوين القوائم القديمة، ومنها إشعارات وصلت قبل التحديث: كلها الآن في هذه الشاشة
  const stray = !form && !id && hash !== '#box';
  useEffect(() => { if (stray) replaceHash('#box'); }, [stray]);
  if (form) return form;
  if (!isAdmin) return <Ledger key="mine" me={me} id="" />;
  return id ? <Ledger key={id} me={me} id={id} /> : <AllBoxes me={me} />;
}

// رأس الشاشة: الرجوع والاسم ووقت التحديث، ثم الرصيد
function Head({ title, up, label, value, at, busy, onRefresh, children }: {
  title: React.ReactNode; up: 'home' | 'box'; label: string; value?: number; at: number; busy: boolean; onRefresh: () => void; children?: React.ReactNode;
}) {
  return (
    <Slab>
      <div className="flex min-h-11 items-center gap-3">
        <SlabBack onClick={() => goTo(up === 'home' ? HOME : '#box')} />
        <h1 className="m-0 min-w-0 flex-1 text-2xl font-bold leading-tight [overflow-wrap:anywhere]"><bdi>{title}</bdi></h1>
        {up === 'home' ? null : <HomeButton onDark />}
      </div>
      {value === undefined ? null : (
        <>
          <div className="mt-3 flex min-h-11 items-center justify-between gap-3">
            <span className="text-base text-on-dark-muted">{label}</span>
            <RefreshButton onRed busy={busy} loadedAt={at} onClick={onRefresh} />
          </div>
          <BigAmount value={value} className="whitespace-nowrap text-right text-4xl leading-tight max-[360px]:text-3xl" />
          {value < 0 ? <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-white"><TriangleAlert aria-hidden className="size-4" />الرصيد بالسالب: خرج أكثر مما دخل. راجع التسجيل.</div> : null}
        </>
      )}
      {children}
    </Slab>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <h2 className="m-0 mb-2 text-base font-bold">{children}</h2>;

// ——— المدير: كل الخزائن والصناديق ———
const GROUPS: [Box['group'], string][] = [['safe', 'الخزنتان'], ['staff', 'صناديق الموظفين'], ['other', 'صناديق أخرى']];

function AllBoxes({ me }: { me: Me }) {
  const { data, at, error, busy, load } = useBoxData<ListData>('box-all:' + me.user.username, '/api/m/box/list');
  const [picked, setPicked] = useState<{ e: Entry; refuse?: boolean } | null>(null);
  useEffect(() => { document.title = 'الصندوق'; window.scrollTo(0, savedScroll('#box')); }, []);
  const { asking, open } = data ? openEntries(data, true) : { asking: [], open: [] };
  const [gap, setGap] = useState<Count | null>(null);
  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      <Head title="الصندوق" up="home" label="في كل الخزائن والصناديق" value={data ? round2(data.boxes.reduce((t, b) => t + b.balance, 0)) : undefined} at={at} busy={busy} onRefresh={() => load(true)} />
      {!data ? (error ? <ErrorBox>{error}</ErrorBox> : <SkeletonList rows={8} />) : (
        <>
          <Waiting asking={asking} open={open} gaps={data.gaps} onGap={setGap} onPick={(e, refuse) => setPicked({ e, refuse })} />
          {GROUPS.map(([g, title]) => {
            const items = data.boxes.filter((b) => b.group === g);
            return items.length ? (
              <section key={g} className="mt-4">
                <Heading>{title}</Heading>
                <ul className="m-0 flex list-none flex-col gap-px p-0">
                  {items.map((b) => (
                    <li key={b.id}>
                      <a href={'#box/c/' + b.id} data-box={b.id} aria-label={`${b.title}، ${fmtAmount(b.balance)}${b.balance < 0 ? '، بالسالب' : ''}`}
                        className={`flex min-h-[52px] items-center gap-3 bg-surface px-4 py-2 text-foreground no-underline active:bg-surface-alt ${b.balance < 0 ? 'border-s-4 border-warning' : ''}`}>
                        <span className="flex min-w-0 flex-1 flex-col leading-snug">
                          <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{g === 'staff' ? b.title.replace(/^صندوق /, '') : b.title}</bdi></span>
                          {b.balance < 0 ? <span className="flex items-center gap-1 text-sm font-semibold text-warning"><TriangleAlert aria-hidden className="size-4" />بالسالب</span> : null}
                          <CloseLine c={b.close} today={data.today} />
                        </span>
                        <Amount value={b.balance} className="whitespace-nowrap font-display text-base font-semibold" />
                        <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null;
          })}
          {data.boxes.length ? <Button asChild className="mt-4 w-full py-3"><a href="#box/give" data-op="give">سلّم من خزنة أو إليها</a></Button> : <Empty>لا صناديق نشطة في زوهو.</Empty>}
        </>
      )}
      {picked ? <EntryCard e={picked.e} refuse={picked.refuse} isAdmin onClose={(changed) => { setPicked(null); if (changed) load(true); }} /> : null}
      {gap ? <CountCard key={gap.id} g={gap} onClose={(changed) => { setGap(null); if (changed) load(true); }} /> : null}
    </>
  );
}

// ما ينتظر جواب المستخدم بأزراره، ثم ما سجّله ولم ينتهِ
function Waiting({ asking, open, gaps = [], onGap, onPick }: { asking: Entry[]; open: Entry[]; gaps?: Count[]; onGap?: (g: Count) => void; onPick: (e: Entry, refuse?: boolean) => void }) {
  return (
    <>
      {asking.length || gaps.length ? (
        <section className="mt-4">
          <Heading>ينتظر جوابك</Heading>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">{asking.map((e) => <Asking key={e.key} e={e} onPick={onPick} />)}{onGap ? gaps.map((g) => <GapAsk key={g.id} g={g} onPick={onGap} />) : null}</ul>
        </section>
      ) : null}
      {open.length ? (
        <section className="mt-4">
          <Heading>لم ينتهِ بعد</Heading>
          <ul className="m-0 flex list-none flex-col gap-px p-0">{open.map((e) => <EntryRow key={e.key} e={e} onPick={onPick} />)}</ul>
        </section>
      ) : null}
    </>
  );
}

const ACTS: { id: string; href: string; label: string; sub: string; Icon: LucideIcon }[] = [
  { id: 'in', href: '#box/in', label: 'قبضت', sub: 'من زبون', Icon: ArrowDownToLine },
  { id: 'spend', href: '#box/spend', label: 'صرفت', sub: 'مصروف', Icon: ArrowUpFromLine },
  { id: 'give', href: '#box/give', label: 'سلّمت', sub: 'لزميل', Icon: ArrowRightLeft },
];

// ——— صندوق واحد: صندوق الموظف بعملياته، أو أي صندوق للمدير ———
function Ledger({ me, id }: { me: Me; id: string }) {
  const isAdmin = !!id;
  const { data, at, error, busy, load } = useBoxData<MovesData>(`box-one:${me.user.username}:${id || 'mine'}`, '/api/m/box/moves' + (id ? '?account=' + id : ''));
  const [dir, setDir] = useState<'' | 'in' | 'out'>('');
  const [picked, setPicked] = useState<{ e: Entry; refuse?: boolean } | null>(null);
  const [count, setCount] = useState<Count | null>(null);
  const [zoho, setZoho] = useState(false);
  const synced = useCallback(() => load(true), [load]);
  // الأقدم: أولاً ما وصل وعمره أكثر من 30 يوماً، ثم صفحة بعد صفحة من الخادم. التحديث يعيد القائمة إلى أولها
  const [all, setAll] = useState(false);
  const [older, setOlder] = useState<{ base: number; page: number; moves: Move[]; more: boolean } | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  useEffect(() => { document.title = isAdmin ? 'حركات الصندوق' : 'الصندوق'; window.scrollTo(0, isAdmin ? 0 : savedScroll('#box')); }, [isAdmin]);

  const d = data?.linked ? data : null;
  const next = older && older.base === d?.at ? older : null;
  const seen = new Set<string>();
  const loaded = d ? [...d.moves, ...(next?.moves || [])].filter((m) => !seen.has(m.id) && seen.add(m.id)) : [];
  const today = d?.today || todayIso();
  const from = isoAddDays(today, -DAYS);
  const more = d ? (next ? next.more : d.more) : false;
  const entries = d ? buildLedger(loaded, d, isAdmin, more) : [];
  const windowed = all ? entries : entries.filter((e) => e.date >= from);
  const shown = windowed.filter((e) => !dir || e.in === (dir === 'in'));
  const canOlder = windowed.length < entries.length || more;
  const { asking, open } = d ? openEntries(d, isAdmin) : { asking: [], open: [] };
  const sumOf = (isIn: boolean) => round2(loaded.reduce((t, m) => (m.date === today && m.in === isIn ? t + m.amount : t), 0));

  async function showOlder() {
    if (windowed.length < entries.length) { setAll(true); return; }
    if (!d || olderBusy) return;
    setOlderBusy(true);
    try {
      const page = (next?.page || 1) + 1;
      const r = await api<{ linked: boolean; moves: Move[]; more: boolean }>(`/api/m/box/moves?page=${page}` + (id ? '&account=' + id : ''));
      if (r.linked) { setOlder({ base: d.at, page, moves: [...(next?.moves || []), ...r.moves], more: r.more }); setAll(true); }
    } catch (e) { toast(errText(e), 'err'); } finally { setOlderBusy(false); }
  }

  const groups: { date: string; items: Entry[] }[] = [];
  for (const e of shown) { const g = groups[groups.length - 1]; if (g?.date === e.date) g.items.push(e); else groups.push({ date: e.date, items: [e] }); }

  const head = (
    <Head title={isAdmin ? d?.title || 'الصندوق' : 'الصندوق'} up={isAdmin ? 'box' : 'home'} label={isAdmin ? 'فيه الآن' : 'في صندوقك الآن'} value={d?.balance} at={at} busy={busy} onRefresh={() => load(true)}>
      {d?.held ? <p className="mb-0 mt-1 text-sm text-on-dark-muted">منها <Amount value={d.held} className="font-semibold text-white" /> لم تنتهِ بعد، والمتاح <Amount value={round2(d.balance - d.held)} className="font-semibold text-white" /></p> : null}
      {d ? (
        <dl className="m-0 mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-on-dark-muted">دخل اليوم</dt><dd className="m-0"><Amount value={sumOf(true)} className="text-base font-semibold" /></dd></div>
          <div><dt className="text-on-dark-muted">خرج اليوم</dt><dd className="m-0"><Amount value={sumOf(false)} className="text-base font-semibold" /></dd></div>
        </dl>
      ) : null}
      {d && !isAdmin ? (
        <nav aria-label="سجّل عملية" className="mt-4 grid grid-cols-3 gap-2">
          {ACTS.map((a) => (
            <a key={a.id} href={a.href} data-op={a.id} className="cut flex min-h-[96px] flex-col items-center justify-center bg-hero-raised px-1 py-2 text-white no-underline active:bg-press-on-dark">
              <a.Icon aria-hidden className="mb-1 size-6" strokeWidth={1.8} />
              <span className="text-lg font-bold leading-snug">{a.label}</span>
              <span className="text-sm leading-snug text-on-dark-muted">{a.sub}</span>
            </a>
          ))}
        </nav>
      ) : null}
    </Head>
  );
  if (data && !data.linked) return <>{head}<Note tone="warn" className="mt-4">لم يُربط صندوقك بحسابك بعد. اطلب من المدير ربطه من «المستخدمون».</Note></>;
  if (!d) return <>{head}{error ? <ErrorBox>{error}</ErrorBox> : <SkeletonList rows={7} />}</>;
  const pick = (e: Entry, refuse?: boolean) => setPicked({ e, refuse });
  const c = d.close || null;
  // زر الإقفال تحت حركات اليوم: آخر ما يفعله الموظف في يومه. والنتيجة، وما طلبه المدير، وما بقي من أيام سابقة، فوق القائمة
  const strip = !isAdmin && c ? <CloseStrip c={c} today={today} plain={asking.length > 0} onSynced={synced} /> : null;
  const early = !!strip && (!mustClose(c) || groups[0]?.date !== today || c!.state === 'recount' || c!.state === 'changed' || (mustClose(c) && !!c!.since && c!.since < today));
  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      {head}
      <Waiting asking={asking} open={open} onPick={pick} />
      {isAdmin ? <Segmented label="نوع الحركة" className="mt-4" value={dir} onChange={setDir}
        options={[{ value: '', label: 'الكل' }, { value: 'in', label: 'ما دخل' }, { value: 'out', label: 'ما خرج' }]} /> : null}
      {early ? strip : null}
      {isAdmin && c ? <CloseRow c={c} today={today} onPick={(l) => setCount({ ...l, title: d.title })} /> : null}
      {isAdmin && c ? <ZohoRow c={c} today={today} onPick={() => setZoho(true)} /> : null}
      {groups.map((g) => (
        <Fragment key={g.date}>
          <section className="mt-4">
            <Heading>{g.date === today ? 'اليوم' : g.date === isoAddDays(today, -1) ? 'أمس' : longDate(g.date)}</Heading>
            <ul className="m-0 flex list-none flex-col gap-px p-0">{g.items.map((e) => <EntryRow key={e.key} e={e} onPick={pick} />)}</ul>
          </section>
          {!early && g.date === today ? strip : null}
        </Fragment>
      ))}
      {shown.length ? null : <div className="mt-4"><Empty>{dir ? 'لا حركات من هذا النوع في هذه المدة.' : all ? 'لا حركات في هذا الصندوق.' : `لا حركات في آخر ${DAYS} يوماً.`}</Empty></div>}
      {canOlder ? <Button className="mt-4 w-full py-3" disabled={olderBusy} onClick={showOlder}>{olderBusy ? 'جارٍ التحميل…' : 'عرض الأقدم'}</Button> : null}
      {picked ? <EntryCard e={picked.e} refuse={picked.refuse} isAdmin={isAdmin} onClose={(changed) => { setPicked(null); if (changed) load(true); }} /> : null}
      {zoho && c?.zoho ? <ZohoCard z={c.zoho} box={d.id} onClose={(changed) => { setZoho(false); if (changed) load(true); }} /> : null}
      {count ? <CountCard key={count.id} g={count} current={c?.state === count.state} zoho={c?.zoho?.state === 'done'} onClose={(changed) => { setCount(null); if (changed) load(true); }} /> : null}
    </>
  );
}
