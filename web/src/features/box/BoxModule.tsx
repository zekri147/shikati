// قسم «الصندوق»: شاشة واحدة (28/12/2026، بقرار ZEKRI) بدل قائمة الأزرار.
// الموظف: رصيده، ثم «قبضت» و«صرفت» و«سلّمت»، ثم ما ينتظر جوابه، ثم كل حركاته في قائمة واحدة (ledger.tsx).
// المدير: المجموع، ثم ما ينتظر جوابه، ثم كل خزنة وصندوق. لمس الصندوق يفتح حركاته (‎#box/c/<معرّف>).
// وصندوقه هو، إن ربطه بحسابه، أولها (1/1/2027، بطلب ZEKRI): يفتح ‎#box/mine، وهي شاشة الموظف نفسها بعملياتها.
// التسليم والتحويل من داخل الصندوق وحده (2/1/2027، بطلب ZEKRI): الصندوق معروف، ويبقى الطرف الآخر.
// النماذج وبطاقاتها في receipt.tsx وexpense.tsx وhandover.tsx، وإقفال اليوم في close.tsx.
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, ChevronLeft, Landmark, TriangleAlert } from 'lucide-react';
import { Amount } from '@/components/ltr';
import { Hero, IconActs, Money, PLAIN_LI, PLAIN_ROW, PlainHead, PlainList, type IconAct } from '@/components/plain';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, Note, RefreshButton, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { api, ApiError, errText, type Me } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { fmtAmount, isoAddDays, longDate, round2, todayIso } from '@/lib/format';
import { replaceHash, savedScroll } from '@/lib/hash';
import { myBox, setMyBox, type MyBox } from '@/lib/mybox';
import { CloseForm, CloseLine, CloseRow, CloseStrip, CountCard, GapAsk, mustClose, ZohoCard, ZohoRow, type Close, type Count } from './close';
import { ExpenseForm } from './expense';
import { HandoverForm } from './handover';
import { Asking, buildLedger, EntryCard, EntryRow, openEntries, type Entry, type Move, type Ops } from './ledger';
import { PickField } from './pick';
import { ReceiptForm } from './receipt';

type Box = { id: string; title: string; balance: number; group: 'mine' | 'store' | 'staff' | 'other'; closed: boolean; store: boolean; close: Close | null };
type ListData = Omit<Ops, 'receipts'> & { at: number; today: string; boxes: Box[]; gaps: Count[] };
type MovesData = (Ops & { linked: true; at: number; today: string; id: string; title: string; balance: number; held: number; more: boolean; moves: Move[]; close?: Close | null; store?: boolean; closed?: boolean; mine?: MyBox[] }) | { linked: false };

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
  // من معه أكثر من صندوق يختار في أعلى الشاشة، فتُفتح من جديد بالصندوق الذي اختاره (lib/mybox.ts)
  const [turn, setTurn] = useState(0);
  const choose = (b: MyBox) => { setMyBox(b); setTurn((n) => n + 1); };
  // كل الصناديق للمدير، والخادم يفحص
  const id = hash.match(/^#box\/c\/(\d{10,25})$/)?.[1] || '';
  // التسليم: ‎#box/give للموظف من صندوقه. وللمدير ‎#box/give/mine من صندوقه، و‎#box/give/<معرّف> من غيره، و‎#box/take/… يُدخل إليه من حساب آخر
  const pass = isAdmin ? hash.match(/^#box\/(give|take)\/(mine|\d{10,25})$/) : null;
  const form = pass ? <HandoverForm key={hash} me={me} box={pass[2]} take={pass[1] === 'take'} /> : hash === '#box/give' && !isAdmin ? <HandoverForm me={me} box="mine" />
    : hash === '#box/in' ? <ReceiptForm me={me} /> : hash === '#box/spend' ? <ExpenseForm me={me} /> : hash === '#box/close' ? <CloseForm me={me} /> : null;
  const mine = isAdmin && hash === '#box/mine';
  // عناوين القوائم القديمة، ومنها إشعارات وصلت قبل التحديث: كلها الآن في هذه الشاشة
  const stray = !form && !id && !mine && hash !== '#box';
  useEffect(() => { if (stray) replaceHash('#box'); }, [stray]);
  if (form) return form;
  if (id) return <Ledger key={id} me={me} id={id} />;
  return !isAdmin || mine ? <Ledger key={'mine' + turn} me={me} id="" onChoose={choose} /> : <AllBoxes me={me} />;
}

// رأس الشاشة: الرجوع والاسم ووقت التحديث، ثم الرصيد
function Head({ title, up, label, value, at, busy, onRefresh, before, children }: {
  title: string; up: 'home' | 'box'; label: string; value?: number; at: number; busy: boolean; onRefresh: () => void; before?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <>
      <ScreenHead title={<bdi>{title}</bdi>} up={up} />
      {before}
      {value === undefined ? null : (
        <Hero label={label} value={value} end={<RefreshButton busy={busy} loadedAt={at} onClick={onRefresh} />}>
          {value < 0 ? <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-danger"><TriangleAlert aria-hidden className="size-4" />الرصيد بالسالب: خرج أكثر مما دخل. راجع التسجيل.</div> : null}
        </Hero>
      )}
      {children}
    </>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <PlainHead title={children} />;

// ——— المدير: كل الخزائن والصناديق ———
const GROUPS: [Box['group'], string][] = [['mine', 'معي'], ['store', 'للتخزين'], ['staff', 'مع الموظفين'], ['other', 'لا أحد معها']];

function AllBoxes({ me }: { me: Me }) {
  const { data, at, error, busy, load } = useBoxData<ListData>('box-all:' + me.user.username, '/api/m/box/list');
  const [picked, setPicked] = useState<{ e: Entry; refuse?: boolean } | null>(null);
  useEffect(() => { document.title = 'الصندوق'; window.scrollTo(0, savedScroll('#box')); }, []);
  const { asking, open } = data ? openEntries(data, true) : { asking: [], open: [] };
  const [gap, setGap] = useState<Count | null>(null);
  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      <Head title="الصندوق" up="home" label="في كل الصناديق" value={data ? round2(data.boxes.reduce((t, b) => t + b.balance, 0)) : undefined} at={at} busy={busy} onRefresh={() => load(true)} />
      {!data ? (error ? <ErrorBox onRetry={() => load(true)}>{error}</ErrorBox> : <SkeletonList rows={8} />) : (
        <>
          <Waiting asking={asking} open={open} gaps={data.gaps} onGap={setGap} onPick={(e, refuse) => setPicked({ e, refuse })} />
          {GROUPS.map(([g, title]) => {
            const items = data.boxes.filter((b) => b.group === g);
            return items.length ? (
              <section key={g} className="mt-7">
                <Heading>{title}</Heading>
                <PlainList>
                  {items.map((b) => (
                    <li key={b.id} className={PLAIN_LI}>
                      <a href={g === 'mine' && !b.store ? '#box/mine' : '#box/c/' + b.id} onClick={() => { if (g === 'mine' && !b.store) setMyBox(items.length > 1 ? { id: b.id, title: b.title } : null); }} data-box={b.id} aria-label={`${b.title}، ${fmtAmount(b.balance)}${b.balance < 0 ? '، بالسالب' : ''}`}
                        className={PLAIN_ROW}>
                        <span className="flex min-w-0 flex-1 flex-col leading-snug">
                          <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{b.title}</bdi></span>
                          {b.balance < 0 ? <span className="flex items-center gap-1 text-sm font-semibold text-danger"><TriangleAlert aria-hidden className="size-4" />بالسالب</span> : null}
                          {b.closed ? <span className="text-sm text-muted">مغلق في التطبيق</span> : null}
                          <CloseLine c={b.close} today={data.today} />
                        </span>
                        <Money value={b.balance} className="text-base" />
                        <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
                      </a>
                    </li>
                  ))}
                </PlainList>
              </section>
            ) : null;
          })}
          {data.boxes.length ? <p className="mb-0 mt-4 text-sm text-muted">لتسلّم نقداً أو تحوّله، المس الصندوق الذي يخرج منه.</p> : <Empty>لا صناديق نشطة في زوهو.</Empty>}
          {data.boxes.some((b) => b.group === 'mine') ? null : <LinkHint />}
        </>
      )}
      {picked ? <EntryCard e={picked.e} refuse={picked.refuse} isAdmin onClose={(changed) => { setPicked(null); if (changed) load(true); }} /> : null}
      {gap ? <CountCard key={gap.id} g={gap} onClose={(changed) => { setGap(null); if (changed) load(true); }} /> : null}
    </>
  );
}

// المدير دون صندوق: يختاره بنفسه، ولا يُستنتج من اسمه
const LinkHint = () => (
  <p className="mb-0 mt-4 text-sm text-muted">لتسجّل في صندوقك ما تقبضه وتصرفه وتسلّمه: افتح <a href="#admin/boxes" data-link-box className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4">الصناديق</a>، ثم المس صندوقك، ثم اختر اسمك.</p>
);

// ما ينتظر جواب المستخدم بأزراره، ثم ما سجّله ولم ينتهِ
function Waiting({ asking, open, gaps = [], onGap, onPick }: { asking: Entry[]; open: Entry[]; gaps?: Count[]; onGap?: (g: Count) => void; onPick: (e: Entry, refuse?: boolean) => void }) {
  return (
    <>
      {asking.length || gaps.length ? (
        <section className="mt-7">
          <Heading>ينتظر جوابك</Heading>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">{asking.map((e) => <Asking key={e.key} e={e} onPick={onPick} />)}{onGap ? gaps.map((g) => <GapAsk key={g.id} g={g} onPick={onGap} />) : null}</ul>
        </section>
      ) : null}
      {open.length ? (
        <section className="mt-7">
          <Heading>لم ينتهِ بعد</Heading>
          <PlainList>{open.map((e) => <EntryRow key={e.key} e={e} onPick={onPick} />)}</PlainList>
        </section>
      ) : null}
    </>
  );
}

const acts = (isAdmin: boolean): IconAct[] => [
  { id: 'in', href: '#box/in', label: 'قبضت', Icon: ArrowDownToLine },
  { id: 'spend', href: '#box/spend', label: 'صرفت', Icon: ArrowUpFromLine },
  { id: 'give', href: isAdmin ? '#box/give/mine' : '#box/give', label: 'سلّمت', Icon: ArrowRightLeft },
  ...(isAdmin ? [take('mine')] : []),
];
// المدير في أي صندوق آخر: يُخرج منه، أو يُدخل إليه من حساب. والمغلق يُفرغ ولا يُملأ
const take = (box: string): IconAct => ({ id: 'take', href: '#box/take/' + box, label: 'أدخل من حساب', Icon: Landmark });
const bossActs = (box: string, closed: boolean): IconAct[] => [{ id: 'give', href: '#box/give/' + box, label: 'سلّم أو حوّل', Icon: ArrowRightLeft }, ...(closed ? [] : [take(box)])];

// ——— صندوق واحد: صندوق صاحبه بعملياته (id فارغ)، أو أي صندوق يراجعه المدير ———
function Ledger({ me, id, onChoose }: { me: Me; id: string; onChoose?: (b: MyBox) => void }) {
  const boss = me.user.role === 'admin';
  const review = !!id;
  const here = review ? '' : boss ? '#box/mine' : '#box';
  const account = id || (boss ? 'mine' : '');
  const [cacheKey] = useState(() => `box-one:${me.user.username}:${id || myBox()?.id || 'mine'}`);
  const { data, at, error, busy, load } = useBoxData<MovesData>(cacheKey, '/api/m/box/moves' + (account ? '?account=' + account : ''));
  const [dir, setDir] = useState<'' | 'in' | 'out'>('');
  const [picked, setPicked] = useState<{ e: Entry; refuse?: boolean } | null>(null);
  const [count, setCount] = useState<Count | null>(null);
  const [zoho, setZoho] = useState(false);
  const synced = useCallback(() => load(true), [load]);
  // الأقدم: أولاً ما وصل وعمره أكثر من 30 يوماً، ثم صفحة بعد صفحة من الخادم. التحديث يعيد القائمة إلى أولها
  const [all, setAll] = useState(false);
  const [older, setOlder] = useState<{ base: number; page: number; moves: Move[]; more: boolean } | null>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  useEffect(() => { document.title = review ? 'حركات الصندوق' : boss ? 'صندوقي' : 'الصندوق'; window.scrollTo(0, here ? savedScroll(here) : 0); }, [review, boss, here]);

  const d = data?.linked ? data : null;
  // ما يعرضه الخادم هو الصندوق الذي تُسجَّل فيه النماذج. أُخذ منه صندوق أو بقي له واحد: يُصحَّح هنا
  const several = !review && (d?.mine?.length || 0) > 1;
  useEffect(() => { if (!review && data) setMyBox(several ? { id: d!.id, title: d!.title } : null); }, [review, data, several]);
  const next = older && older.base === d?.at ? older : null;
  const seen = new Set<string>();
  const loaded = d ? [...d.moves, ...(next?.moves || [])].filter((m) => !seen.has(m.id) && seen.add(m.id)) : [];
  const today = d?.today || todayIso();
  const from = isoAddDays(today, -DAYS);
  const more = d ? (next ? next.more : d.more) : false;
  const entries = d ? buildLedger(loaded, d, review, more) : [];
  const windowed = all ? entries : entries.filter((e) => e.date >= from);
  const shown = windowed.filter((e) => !dir || e.in === (dir === 'in'));
  const canOlder = windowed.length < entries.length || more;
  const { asking, open } = d ? openEntries(d, review) : { asking: [], open: [] };
  const sumOf = (isIn: boolean) => round2(loaded.reduce((t, m) => (m.date === today && m.in === isIn ? t + m.amount : t), 0));

  async function showOlder() {
    if (windowed.length < entries.length) { setAll(true); return; }
    if (!d || olderBusy) return;
    setOlderBusy(true);
    try {
      const page = (next?.page || 1) + 1;
      const r = await api<{ linked: boolean; moves: Move[]; more: boolean }>(`/api/m/box/moves?page=${page}` + (account ? '&account=' + account : ''));
      if (r.linked) { setOlder({ base: d.at, page, moves: [...(next?.moves || []), ...r.moves], more: r.more }); setAll(true); }
    } catch (e) { toast(errText(e), 'err'); } finally { setOlderBusy(false); }
  }

  const groups: { date: string; items: Entry[] }[] = [];
  for (const e of shown) { const g = groups[groups.length - 1]; if (g?.date === e.date) g.items.push(e); else groups.push({ date: e.date, items: [e] }); }

  const head = (
    <Head title={review ? d?.title || 'الصندوق' : boss ? 'صندوقي' : 'الصندوق'} up={boss || review ? 'box' : 'home'} label={review ? 'فيه الآن' : 'في صندوقك الآن'} value={d?.balance} at={at} busy={busy} onRefresh={() => load(true)}
      before={several ? <div className="mt-3" data-my-boxes><PickField label="أي صندوق؟" placeholder="اختر الصندوق" value={{ id: d!.id, title: d!.title }} options={d!.mine!} onChange={(b) => { if (b.id !== d!.id) onChoose?.(b); }} /></div> : null}>
      {d?.held ? <p className="mb-0 mt-1 text-sm text-muted">منها <Amount value={d.held} className="font-semibold text-foreground" /> لم تنتهِ بعد، والمتاح <Amount value={round2(d.balance - d.held)} className="font-semibold text-foreground" /></p> : null}
      {d ? (
        <dl className="m-0 mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-muted">دخل اليوم</dt><dd className="m-0"><Money value={sumOf(true)} className="text-base" /></dd></div>
          <div><dt className="text-muted">خرج اليوم</dt><dd className="m-0"><Money value={sumOf(false)} className="text-base" /></dd></div>
        </dl>
      ) : null}
      {d && review && boss ? <IconActs items={bossActs(d.id, !!d.closed)} /> : d && !review && !d.store ? <IconActs items={acts(boss)} /> : null}
      {d?.store ? <p className="mb-0 mt-3 text-sm text-muted">للتخزين: يدخله المال ويخرج منه فقط{boss ? '' : '، والمدير من يحرّكه'}.</p> : null}
    </Head>
  );
  if (data && !data.linked) return <>{head}{boss ? <LinkHint /> : <Note tone="warn" className="mt-4">لا صندوق معك بعد. اطلب من المدير أن يعطيك صندوقك.</Note>}</>;
  if (!d) return <>{head}{error ? <ErrorBox onRetry={() => load(true)}>{error}</ErrorBox> : <SkeletonList rows={7} />}</>;
  const pick = (e: Entry, refuse?: boolean) => setPicked({ e, refuse });
  const c = d.store ? null : d.close || null;
  // زر الإقفال تحت حركات اليوم: آخر ما يفعله صاحب الصندوق في يومه. والنتيجة، وما طلبه المدير، وما بقي من أيام سابقة، فوق القائمة
  const strip = !review && c ? <CloseStrip c={c} today={today} boss={boss} onSynced={synced} /> : null;
  const early = !!strip && (!mustClose(c) || groups[0]?.date !== today || c!.state === 'recount' || c!.state === 'changed' || (mustClose(c) && !!c!.since && c!.since < today));
  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      {head}
      <Waiting asking={asking} open={open} onPick={pick} />
      {review ? <Segmented label="نوع الحركة" className="mt-6" value={dir} onChange={setDir}
        options={[{ value: '', label: 'الكل' }, { value: 'in', label: 'ما دخل' }, { value: 'out', label: 'ما خرج' }]} /> : null}
      {early ? strip : null}
      {review && c ? <CloseRow c={c} today={today} onPick={(l) => setCount({ ...l, title: d.title })} /> : null}
      {boss && c?.zoho && (c.zoho.live || c.zoho.state) ? <div className={review ? '' : 'mt-4'}><ZohoRow c={c} today={today} onPick={() => setZoho(true)} /></div> : null}
      {groups.map((g) => (
        <Fragment key={g.date}>
          <section className="mt-7">
            <Heading>{g.date === today ? 'اليوم' : g.date === isoAddDays(today, -1) ? 'أمس' : longDate(g.date)}</Heading>
            <PlainList>{g.items.map((e) => <EntryRow key={e.key} e={e} onPick={pick} />)}</PlainList>
          </section>
          {!early && g.date === today ? strip : null}
        </Fragment>
      ))}
      {shown.length ? null : <div className="mt-4"><Empty>{dir ? 'لا حركات من هذا النوع في هذه المدة.' : all ? 'لا حركات في هذا الصندوق.' : `لا حركات في آخر ${DAYS} يوماً.`}</Empty></div>}
      {canOlder ? <Button className="mt-4 w-full py-3" disabled={olderBusy} onClick={showOlder}>{olderBusy ? 'جارٍ التحميل…' : 'عرض الأقدم'}</Button> : null}
      {picked ? <EntryCard e={picked.e} refuse={picked.refuse} isAdmin={boss} onClose={(changed) => { setPicked(null); if (changed) load(true); }} /> : null}
      {zoho && c?.zoho ? <ZohoCard z={c.zoho} box={d.id} onClose={(changed) => { setZoho(false); if (changed) load(true); }} /> : null}
      {count ? <CountCard key={count.id} g={count} current={c?.state === count.state} zoho={c?.zoho?.state === 'done'} onClose={(changed) => { setCount(null); if (changed) load(true); }} /> : null}
    </>
  );
}
