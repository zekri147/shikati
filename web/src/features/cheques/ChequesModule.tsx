// شاشات الشيكات والتحويلات ودفعات الموردين (أقسامها في lib/places.ts)، وصفحة تفاصيل لكل منها.
// العنوان بعد # يحدد الشاشة: #cheques شاشة القسم الواحدة (home.tsx)، و#cheques/all البحث فيها، و#cheques/new التسجيل،
// و#cheques/deposit الإيداع، و#cheques/give التسليم لزميل. وللمدير: #cheques/by/<الحامل> و#cheques/nodest و#cheques/bank،
// و#cheques/transfer تسجيل تحويل، و#cheques/transfers قائمة التحويلات،
// و#cheques/out ما دُفع للموردين (outlist.tsx)، و#cheques/out/new و#cheques/out/transfer دفعة لمورد،
// و#cheques/c/<معرّف الدفعة> و#cheques/out/c/<دفعة المورد> (outdetail.tsx).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilterButton, ListTools } from '@/components/search';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, BigAmount, Num } from '@/components/ltr';
import { haptic } from '@/lib/motion';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, RefreshButton, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me } from '@/lib/api';
import { useFixedBottom } from '@/lib/layout';
import { cameFrom, goTo, replaceHash, savedScroll } from '@/lib/hash';
import { placeHash, placeTitle, type PlaceId } from '@/lib/places';
import { navigate } from '@/lib/back';
import { readCache, writeCache } from '@/lib/cache';
import { setLate } from './late';
import { load as loadKey, save as saveKey } from '@/lib/storage';
import { cn } from '@/lib/utils';
import { chequeWord, fmtAmount, fmtDate, itemsWord, longDate, norm, sum, todayIso } from '@/lib/format';
import { CardList, ChequeCard, outHash, SectionHead, weekGroups } from './ui';
import { OutPage } from './outlist';
import { inHandOf, savedOr } from './alerts';
import { ChequesHome, holderKey, NO_HOLDER } from './home';
import { UnsettledTransfers } from './transfer';
import { OutDetailPage } from './outdetail';
import { DetailPage } from './detail';
import { RegisterPage } from './register';
import { DepositRun, RECIPIENTS, SlideConfirm, type DepositResult, type Recipient } from './deposit';
import { CollectDialog } from './collect';
import { HandoverDialog, heldByMe } from './custody';
import { byCustody, CUSTODY_FILTERS } from './custody';
import type { Cheque, ChequesData } from './types';

const MAX_BATCH = 15;
const STALE_MS = 60_000;
const PAGE = 60;
const LOC_KEY = 'shikati-location';
const CUSTODY_KEY = 'shikati-custody';
const LOCATIONS = [{ value: '', label: 'الكل' }, { value: 'الجزائر', label: 'الجزائر' }, { value: 'العلمة', label: 'العلمة' }];
const MAIN_STATUSES = ['في الحوزة', 'مودع في البنك', 'محصّل', 'مظهّر لمورد', 'مرفوض'];
const STATUS_FILTERS: [string, string][] = [['', 'كل الحالات'], ['في الحوزة', 'في الحوزة'], ['مودع في البنك', 'في البنك'], ['محصّل', 'محصّل'],
  ['مظهّر لمورد', 'مظهّر'], ['مرفوض', 'مرفوض'], ['other', 'أخرى']];
type View = 'home' | 'all' | 'deposit' | 'custody' | 'by' | 'nodest' | 'bank' | 'transfers' | 'out' | 'new' | 'transfer' | 'outnew' | 'outtransfer' | 'duty' | 'detail' | 'outdetail';
const VIEWS: Record<string, View> = {
  'cheques/all': 'all', 'cheques/deposit': 'deposit', 'cheques/give': 'custody', 'cheques/nodest': 'nodest', 'cheques/bank': 'bank', 'cheques/new': 'new',
  'cheques/transfer': 'transfer', 'cheques/transfers': 'transfers', 'cheques/out': 'out', 'cheques/out/new': 'outnew', 'cheques/out/transfer': 'outtransfer', 'cheques/out/duty': 'duty',
};
// شاشات التسجيل: نوع كل منها من عنوانها، والعودة إلى قسمها
const FORMS: Partial<Record<View, { party: 'customer' | 'vendor'; method: 'cheque' | 'transfer' | 'duty'; place: PlaceId }>> = {
  new: { party: 'customer', method: 'cheque', place: 'cheques' }, transfer: { party: 'customer', method: 'transfer', place: 'cheques' },
  outnew: { party: 'vendor', method: 'cheque', place: 'vendors' }, outtransfer: { party: 'vendor', method: 'transfer', place: 'vendors' },
  duty: { party: 'vendor', method: 'duty', place: 'vendors' },
};
const TITLES: Partial<Record<View, string>> = {
  deposit: 'أودعت', custody: 'سلّمت لزميل', transfers: 'التحويلات', by: 'من يحمل الشيكات', nodest: 'شيكات دون وجهة', bank: 'بانتظار التحصيل',
};
// قوائم المدير، من شاشة القسم
const ADMIN_VIEWS: View[] = ['by', 'nodest', 'bank'];
function parseRoute(hash: string): { view: View; id?: string } {
  let h = hash.replace(/^#/, '');
  try { h = decodeURIComponent(h); } catch { /* عنوان غير صالح: شاشة القسم */ }
  const m = h.match(/^cheques\/c\/(\d{10,25})$/);
  if (m) return { view: 'detail', id: m[1] };
  const o = h.match(/^cheques\/out\/c\/(\d{10,25})$/);
  if (o) return { view: 'outdetail', id: o[1] };
  const w = h.match(/^cheques\/by\/(.+)$/);
  if (w) return { view: 'by', id: w[1] };
  // وما عداها شاشة القسم، ومنه العناوين القديمة (custody وalerts) في إشعارات وصلت قبل 28/12/2026
  return { view: VIEWS[h] || 'home' };
}

const byStatus = (c: Cheque, s: string) => !s || (s === 'other' ? !MAIN_STATUSES.includes(c.status) : c.status === s);
// المندوب يودع ما في عهدته وحده (بطلب ZEKRI يوم 9/11/2026)، والخادم يرفض غيره. المدير يودع أي شيك (heldByMe في custody.tsx)
const isRost = (c: Cheque | undefined) => c?.destination === 'ROSTOMIA';
// مودع في AGB ينتظر التحصيل: يحصّله المدير يدوياً (بطلب ZEKRI يوم 24/11/2026)، فلا يجتمع مع الإيداع في تحديد واحد
const inBank = (c: Cheque | undefined) => c?.status === 'مودع في البنك';
// تسليم لم يُؤكَّد: الشيك مقفل على الجميع، المدير أيضاً (بطلب ZEKRI يوم 23/11/2026)
const inTransit = (c: Cheque) => !!c.custody?.to;
// يُحدَّد للإيداع وللتسليم إلى زميل: ما في عهدتي، وللمدير أي شيك، دون تسليم معلّق
const canPick = (c: Cheque, isAdmin: boolean) => !inTransit(c) && (isAdmin || heldByMe(c));
const whyNotHeld = (c: Cheque) => {
  const k = c.custody;
  if (k?.incoming) return 'سُلّم إليك: أكّد استلامه من شاشة «من الزبائن»، ثم أودِعه.';
  if (k?.outgoing) return 'سلّمته وينتظر تأكيد المستلم، فلا تودعه.';
  if (k?.to) return `سُلّم إلى ${k.to} وينتظر تأكيده، فلا يُودَع قبل ذلك.`;
  if (!k?.holder) return 'عهدته غير محددة: إن كان معك، افتحه واضغط «هو في عهدتي».';
  return `في عهدة ${k.holder}: يودعه هو، أو يسلّمه إليك.`;
};

export function ChequesModule({ me, hash }: { me: Me; hash: string }) {
  const isAdmin = me.user.role === 'admin';
  const route = useMemo(() => {
    const x = parseRoute(hash);
    return !isAdmin && ADMIN_VIEWS.includes(x.view) ? { view: 'home' as const } : x;
  }, [hash, isAdmin]);
  useEffect(() => { if (route.view === 'home' && hash !== '#cheques') replaceHash('#cheques'); }, [route.view, hash]);
  // آخر بيانات على الهاتف تُعرض فوراً، ثم تُحدَّث. الإيداع ينتظر البيانات الجديدة (fresh)
  const cacheKey = 'cheques:' + me.user.username;
  const [cached] = useState(() => readCache<ChequesData>(cacheKey));
  const [data, setData] = useState<ChequesData | null>(cached ? cached.data : null);
  setLate(data);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(cached ? cached.at : 0);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const [loc, setLoc] = useState(() => loadKey(LOC_KEY));
  const [q, setQ] = useState('');
  // نص البحث في شاشة القسم: يبقى عند فتح شيك والرجوع منه
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Map<string, Cheque>>(new Map());
  const [sheet, setSheet] = useState(false);
  // تصفية الإيداع بالعهدة للمدير وحده. الموظف يرى ما في عهدته
  const [custody, setCustody] = useState(() => (isAdmin ? savedOr(CUSTODY_KEY, '') : 'mine'));
  const [custodySheet, setCustodySheet] = useState(false);
  // «سلّمت»: ما في عهدتي، والمدير يستطيع عرض ما عند غيره ليسلّمه
  const [handFilter, setHandFilter] = useState('mine');
  const [depositing, setDepositing] = useState<Cheque[] | null>(null);
  // شاشة الإيداع (ميداني 2.0): بنك AGB أو الرستمية في رأسها، وتاريخ الإيداع (اليوم إلا إن غيّره)، ومكان تسليم الرستمية
  const [dest, setDest] = useState<'' | 'rost'>('');
  const [depDate, setDepDate] = useState(todayIso);
  const [rostTo, setRostTo] = useState<Recipient>('');
  const [dateSheet, setDateSheet] = useState(false);
  const [collecting, setCollecting] = useState<Cheque[] | null>(null);
  const [handing, setHanding] = useState<Cheque[] | null>(null);
  // بعد الإيداع: الشيكات المودَعة تنطوي (leaving) ثم تُخفى (gone) حتى تصل البيانات الجديدة
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [gone, setGone] = useState<Set<string>>(new Set());
  const busyRef = useRef(false);
  const dialogRef = useRef(false);
  const prevView = useRef<View>(route.view);
  const fromList = useRef(false);

  const load = useCallback(async (refresh: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const d = await api<ChequesData>('/api/m/cheques' + (refresh ? '?refresh=1' : ''));
      setData(d);
      setLoadedAt(Date.now());
      setFresh(true);
      setError('');
      writeCache(cacheKey, d);
    } catch (e) {
      setData((old) => { if (old) toast(errText(e), 'err'); else setError(errText(e)); return old; });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [cacheKey]);

  useEffect(() => { load(false); }, [load]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  // تحديث تلقائي حين يعود الموظف إلى التطبيق، إلا أثناء التأكيد أو التحديد
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible' || dialogRef.current || selected.size) return;
      if (Date.now() - loadedAt > STALE_MS) load(false);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load, loadedAt, selected.size]);
  // إشعار تسليم وصل والتطبيق مفتوح (lib/page.tsx): تحديث فوري، فيظهر «ينتظر جوابك»، إلا أثناء التأكيد أو التحديد
  useEffect(() => {
    const onPush = () => { if (!dialogRef.current && !selected.size) load(false); };
    window.addEventListener('mydani:push', onPush);
    return () => window.removeEventListener('mydani:push', onPush);
  }, [load, selected.size]);

  // حفظ موضع التمرير لكل شاشة، والرجوع إليه
  useEffect(() => {
    const prev = prevView.current;
    const next = route.view;
    fromList.current = next === 'detail' && prev !== 'detail' ? true : next === 'detail' ? fromList.current : false;
    prevView.current = next;
    document.title = 'ميداني';
    window.scrollTo(0, next === 'detail' || next === 'outdetail' || FORMS[next] ? 0 : savedScroll(hash));
    // التاريخ يعود إلى اليوم في كل زيارة لشاشة الإيداع: لا تاريخ قديم مخفي
    if (next === 'deposit' && prev !== 'deposit') setDepDate(todayIso());
  }, [route.view, route.id]);

  // البحث يُمسح عند تغيير الشاشة، لأن حقله يُغلق معها: لا تصفية خفية
  useEffect(() => {
    setQ('');
    if (route.view === 'home') { setText(''); setStatus(''); setSelected((x) => (x.size ? new Map() : x)); }
  }, [route.view]);

  const title = TITLES[route.view];

  // في الإيداع والتسليم: أدوات التصفية للمدير، ولمن معه شيكات كثيرة. ودونها لا تصفية خفية
  const heldCount = data ? inHandOf(data).filter(heldByMe).length : 0;
  const tools = isAdmin || heldCount > 8 || !(route.view === 'deposit' || route.view === 'custody');
  const matches = (c: Cheque) => !tools || matchesWith(c, q);
  const matchesWith = (c: Cheque, q: string) =>
    (!loc || c.location === loc) &&
    (!q || norm(c.customer).includes(q) || norm(c.cheque_number).includes(q) || norm(c.invoices).includes(q) || norm(c.number) === q || norm(c.vendor).includes(q));
  const pick = (items: Cheque[]) => items.filter(matches);

  // الشيكات، والتحويلات من العملاء كلها، الأحدث أولاً
  const cheques = useMemo(() => (data?.all || []).filter((c) => !c.transfer), [data]);
  const transfers = useMemo(() => [...(data?.all || []).filter((c) => c.transfer), ...(data?.other_transfers || [])]
    .sort((a, b) => (b.date || '').localeCompare(a.date || '')), [data]);

  // إزالة ما لم يعد قابلاً للإيداع من التحديد
  useEffect(() => {
    if (!data) return;
    const available = new Set([...data.agb_in_hand.items, ...data.rostomia_in_hand.items, ...data.no_destination.items].filter((c) => !c.lock && canPick(c, isAdmin)).map((c) => c.id));
    if (isAdmin) for (const c of data.agb_pending_collection.items) if (!c.clock) available.add(c.id);
    setSelected((s) => {
      const n = new Map([...s].filter(([id]) => available.has(id)));
      return n.size === s.size ? s : n;
    });
  }, [data]);

  function toggle(c: Cheque) {
    haptic();
    setSelected((s) => {
      const n = new Map(s);
      if (n.has(c.id)) n.delete(c.id);
      else if (n.size && inBank(c) !== inBank(n.values().next().value)) { toast(inBank(c) ? 'التحصيل لا يجتمع مع الإيداع. ألغِ التحديد أولاً، ثم حدّد ما حُصّل.' : 'الإيداع لا يجتمع مع التحصيل. ألغِ التحديد أولاً، ثم حدّد ما تودعه.', 'warn'); return s; }
      else if (n.size >= MAX_BATCH) { toast(`يمكن تحديد ${MAX_BATCH} شيكاً على الأكثر في المرة الواحدة.`, 'warn'); return s; }
      else n.set(c.id, c);
      return n;
    });
  }

  // ——— الأشرطة الثابتة ———
  const onCustody = route.view === 'custody';
  const selItems = route.view === 'deposit' || onCustody || route.view === 'transfers' || route.view === 'bank' ? [...selected.values()] : [];
  const barShown = selItems.length > 0;
  const selRost = selItems.length > 0 && selItems.every(isRost);
  const selMixed = selItems.some(isRost) && !selRost;
  const selCollect = selItems.length > 0 && selItems.every(inBank);
  // شريط السحب: سطر الشرح والتاريخ، ومكان التسليم للرستمية، ثم زر السحب. والتحصيل: المحدد وزر واحد
  // أحدث تاريخ استلام بين المحدد: تاريخ الإيداع لا يسبقه
  const selLatest = selItems.map((c) => String(c.date || '').slice(0, 10)).sort().pop() || '';
  useFixedBottom(selCollect || onCustody ? 128 : selRost ? 208 : 148, barShown);

  // من صفحة الشيك: «أودِع هذا الشيك» يفتح شاشة الإيداع والشيك محدد فيها (ميداني 2.0)
  function depositFromDetail(c: Cheque) {
    setDest(isRost(c) ? 'rost' : '');
    setSelected(new Map([[c.id, c]]));
    navigate('#cheques/deposit');
  }
  function pickDest(v: '' | 'rost') {
    if (v === dest) return;
    setDest(v);
    setSelected((s) => (s.size ? new Map() : s));
  }
  // تحقق قبل السحب، كما كانت بطاقة التأكيد تفعل
  function startDeposit() {
    if (!fresh) { toast(busy ? 'انتظر لحظة حتى يكتمل التحديث، ثم أودع.' : 'البيانات قديمة. حدّث الشاشة أولاً، ثم أودع.', 'warn'); return; }
    // AGB يُودَع في البنك، والرستمية تُسلَّم في الجزائر أو قسنطينة: لا يجتمعان في إيداع واحد
    if (selMixed) { toast('للإيداع حدّد شيكات AGB وحدها أو شيكات الرستمية وحدها.', 'warn'); return; }
    if (selRost && selItems.some((c) => !heldByMe(c))) { toast('شيكات الرستمية يسلّمها حاملها وحده. خذها في عهدتك أولاً من صفحتها.', 'warn'); return; }
    if (selRost && !rostTo) { toast('اختر أين سلّمت الشيكات: في الجزائر أو قسنطينة.', 'warn'); return; }
    if (selLatest && depDate < selLatest) { toast(`تاريخ ${selRost ? 'التسليم' : 'الإيداع'} قبل تاريخ استلام أحد الشيكات. غيّره.`, 'warn'); return; }
    dialogRef.current = true;
    setDepositing(selItems);
  }

  async function afterHandover(r: { done: string[]; to: string }) {
    dialogRef.current = false;
    setHanding(null);
    if (!r.done.length) return;
    setSelected(new Map());
    toast(r.done.length === 1 ? `سُلّم الشيك إلى ${r.to}، وينتظر تأكيده.` : `سُلّمت ${chequeWord(r.done.length)} إلى ${r.to}، وتنتظر تأكيده.`);
    // ما سُلّم كله: إلى شاشة القسم، وفيها «سلّمتها وتنتظر جواب المستلم»
    if (r.done.length === handing?.length) goTo('#cheques');
    await load(true);
  }

  // شاشة «تم» عرضت النتيجة، فلا رسالة نجاح هنا. إن أُودع كل المحدد فإلى شاشة القسم، وإلا بقي ما لم يُودَع في القائمة ليُتحقق منه
  async function afterDeposit(r: DepositResult) {
    const all = r.done.length === depositing?.length;
    dialogRef.current = false;
    setDepositing(null);
    if (!r.attempted) return;
    setSelected(new Map());
    let hide: ReturnType<typeof setTimeout> | undefined;
    const ids = new Set(r.done.map((c) => c.id));
    if (all) { setGone(ids); goTo('#cheques'); }
    else if (r.done.length) {
      setLeaving(ids);
      hide = setTimeout(() => { setGone(ids); setLeaving(new Set()); }, 320);
    }
    await load(true);
    clearTimeout(hide); // قد يصل التحديث قبل نهاية الحركة، فلا تُخفى البطاقة بعده
    setLeaving(new Set());
    setGone(new Set());
  }

  async function afterCollect(r: { done: Cheque[]; failed: Cheque[]; attempted: boolean }) {
    dialogRef.current = false;
    setCollecting(null);
    if (!r.attempted) return;
    setSelected(new Map());
    let hide: ReturnType<typeof setTimeout> | undefined;
    if (r.done.length) {
      haptic('success');
      const ids = new Set(r.done.map((c) => c.id));
      setLeaving(ids);
      hide = setTimeout(() => { setGone(ids); setLeaving(new Set()); }, 320);
    }
    if (r.done.length && !r.failed.length) toast(`حُصّل ${itemsWord(r.done)} · ${fmtAmount(sum(r.done))}`);
    else if (r.done.length) toast(`حُصّل ${itemsWord(r.done)}، وبقي ${itemsWord(r.failed)} دون تحصيل`, 'warn');
    else toast('لم يُسجَّل أي تحصيل. راجع الرسائل.', 'err');
    await load(true);
    clearTimeout(hide); // قد يصل التحديث قبل نهاية الحركة، فلا تُخفى البطاقة بعده
    setLeaving(new Set());
    setGone(new Set());
  }

  // ——— الشاشات ———
  // زر التحديث بوقته: في اللوح الأحمر في شاشة الإيداع، وفي سطر الحالة في غيرها
  const refresh = (onRed: boolean) => <RefreshButton busy={busy} loadedAt={loadedAt} onClick={() => load(true)} onRed={onRed} />;
  const onDeposit = route.view === 'deposit';
  // ما في البنك بانتظار التحصيل، شيكاً أو تحويلاً: المدير يحدده ثم «حصّلت المحدد»
  const collectOpts = (c: Cheque) => ({
    mineOnly: !isAdmin, selectable: !c.clock, link: !!c.clock, selected: selected.has(c.id), leaving: leaving.has(c.id), onToggle: toggle,
    note: c.clock === 'unknown' ? 'تحصيل لم تُعرف نتيجته: تحقق في زوهو، ثم احسمه في «الإدارة»، ثم «التحقق».' : c.clock ? 'تحصيله قيد التنفيذ.'
      : c.bank_seen ? `ذكره إشعار البنك يوم ${fmtDate(c.bank_seen)} فتأكد منه ثم حصّله.` : undefined,
  });
  let summary: React.ReactNode = null;
  let statusText: React.ReactNode = null;
  let body: React.ReactNode = null;

  if (data && route.view === 'deposit') {
    // العهدة تصفّي ما في الحوزة وحده
    const held = (items: Cheque[]) => pick(items).filter((c) => (isAdmin ? byCustody(c.custody, custody) : heldByMe(c)));
    const agb = held(data.agb_in_hand.items).filter((c) => !gone.has(c.id));
    const rost = held(data.rostomia_in_hand.items).filter((c) => !gone.has(c.id));
    // ما أُودع اليوم: من تاريخ الإيداع في زوهو، فيشمل ما أودعته دالة رسائل البنك أيضاً
    const today = todayIso();
    const doneToday = pick(data.all.filter((c) => !c.transfer && c.deposit_date && c.deposit_date.slice(0, 10) === today));
    const main = dest === 'rost' ? rost : agb;
    const lateCount = main.filter((c) => c.days > 7).length;
    // يُحدَّد ما في عهدتي (وللمدير أي شيك)، دون قفل ولا تسليم معلّق. تسليم الرستمية لحاملها وحده، والخادم يرفض غيره
    const may = (c: Cheque) => !c.lock && canPick(c, isAdmin);
    const pickable = main.filter(may);
    const allOn = pickable.length > 0 && pickable.slice(0, MAX_BATCH).every((c) => selected.has(c.id));
    const selAll = () => {
      haptic();
      if (allOn) { setSelected(new Map()); return; }
      if (pickable.length > MAX_BATCH) toast(`حُدّد أقدم ${MAX_BATCH} شيكاً، وهو الحد في المرة الواحدة.`, 'warn');
      setSelected(new Map(pickable.slice(0, MAX_BATCH).map((c) => [c.id, c])));
    };
    const verb = dest === 'rost' ? 'ستسلّم' : 'ستودِع';
    const sel = selItems.filter((c) => !inBank(c));
    // الرأس: العنوان واختيار البنك، ثم رقم واحد كبير: مجموع المحدد، أو مجموع القائمة باهتاً قبل التحديد
    summary = (
      <>
        <ScreenHead title={title} up="cheques" />
          <Segmented label="الوجهة" className="mt-4" value={dest} onChange={pickDest}
            options={[{ value: '' as const, label: 'بنك AGB' }, { value: 'rost' as const, label: <>الرستمية{rost.length ? <> <Num>{String(rost.length)}</Num></> : null}</> }]} />
        <section aria-live="polite" className="mt-4 flex flex-col">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-sm text-muted">{sel.length
              ? <>{verb} {depDate === today ? 'اليوم' : longDate(depDate)}: {chequeWord(sel.length)}</>
              : <>{dest === 'rost' ? 'للرستمية' : 'لبنك AGB'}{tools && loc ? `، ${loc}` : ''}: {main.length ? chequeWord(main.length) : 'لا شيكات'}</>}</span>
            {refresh(false)}
          </div>
          <BigAmount value={sel.length ? sum(sel) : sum(main.filter((c) => !leaving.has(c.id)))}
            className={cn('text-right text-4xl max-[360px]:text-3xl', !sel.length && 'text-muted')} unitClassName="text-muted opacity-100" />
          <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted">
            {lateCount ? <span className="font-semibold text-warning"><Num>{String(lateCount)}</Num> متأخرة</span> : null}
            <span>{doneToday.length ? <>أُودع اليوم <span className="font-semibold text-foreground">{doneToday.length}</span> · <Amount value={sum(doneToday)} /></> : 'لم يُودَع شيء اليوم بعد'}</span>
          </div>
        </section>
      </>
    );
    const opts = { selected: false, onToggle: toggle, link: true };
    const heldTitle = !isAdmin ? 'المس ما أودعته' : custody === 'mine' ? 'في عهدتك' : custody === 'others' ? 'عند غيرك' : custody === 'none' ? 'عهدتها غير محددة' : 'في الحوزة';
    body = (
      <>
        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="m-0 flex items-center gap-2 text-base font-bold">{heldTitle}
              <span className="num min-w-[22px] bg-foreground px-2 py-1 text-center text-sm font-semibold leading-none text-background">{main.length}</span></h2>
            {pickable.length > 1 ? <Button variant="ghost" className="-me-2 px-2 text-sm font-bold text-danger" onClick={selAll}>{allOn ? 'ألغِ التحديد' : 'حدّد الكل'}</Button>
              : main.length > 1 ? <span className="text-sm text-muted">الأقدم أولاً</span> : null}
          </div>
          {main.length ? (
            <CardList>
              {main.map((c) => {
                const ok = canPick(c, isAdmin);
                return <ChequeCard key={c.id} c={c} o={{ ...opts, selectable: ok, link: !ok, selected: selected.has(c.id), leaving: leaving.has(c.id),
                  note: !ok ? whyNotHeld(c) : undefined }} />;
              })}
            </CardList>
          ) : <Empty>{tools && (q || loc) ? 'لا شيك يطابق البحث أو الموقع.'
            : !isAdmin ? (dest === 'rost' ? 'لا شيكات للرستمية معك.' : 'لا شيكات لبنك AGB معك. الشيك الذي في يدك ولا يظهر هنا: ابحث عنه في «من الزبائن»، وافتحه، ثم المس «هو في عهدتي».')
            : dest === 'rost' ? 'لا شيكات للرستمية في الحوزة بهذا الاختيار.'
                : custody ? 'لا شيكات لبنك AGB بهذه العهدة. لرؤية كل الشيكات اختر «كل العهد».'
                  : 'لا شيكات تنتظر الإيداع في بنك AGB.'}</Empty>}
          {dest === 'rost' && data.can_deposit && main.length ? <p className="m-0 mt-2 text-sm text-muted">إيداعها تسليمها في الجزائر أو قسنطينة. حدّد ما سلّمته منها، ثم اختر المكان واسحب.</p> : null}
        </section>
      </>
    );
  } else if (data && route.view === 'all') {
    // كل ما وصل من الزبائن، شيكات وتحويلات، الأحدث أولاً
    const items = [...cheques, ...transfers].filter((c) => byStatus(c, status) && matchesWith(c, norm(text))).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const shown = items.slice(0, limit);
    const more = items.length - shown.length;
    statusText = items.length ? <><span className="font-semibold text-foreground">{itemsWord(items)}</span> · <Amount value={sum(items)} /></> : 'لا نتائج';
    body = (
      <>
        {items.length ? weekGroups(shown).map((g) => (
          <section key={g.title}>
            <h2 className="mb-2 mt-4 flex justify-between gap-3 text-sm font-semibold text-muted"><span>{g.title}</span><span>{itemsWord(g.items)}</span></h2>
            <CardList>
              {g.items.map((c) => <ChequeCard key={c.id} c={c} o={{ link: true, showStatus: !status || status === 'other', ageInHandOnly: true, lateOnly: true }} />)}
            </CardList>
          </section>
        )) : <div className="mt-3"><Empty>لا شيك ولا تحويل يطابق البحث أو التصفية.</Empty></div>}
        {more > 0 ? <Button className="mt-2 w-full py-3" onClick={() => setLimit(limit + PAGE)}>عرض المزيد ({more})</Button> : null}
      </>
    );
  } else if (data && route.view === 'transfers') {
    // التحويلات البنكية من العملاء: ما ينتظر التحصيل أولاً (يحصّله المدير)، ثم الباقي بتاريخه
    const waiting = pick(data.agb_pending_collection.items).filter((c) => c.transfer && !gone.has(c.id));
    const waitIds = new Set(waiting.map((c) => c.id));
    const rest = pick(transfers).filter((c) => !waitIds.has(c.id) && !gone.has(c.id));
    const shown = rest.slice(0, limit);
    const more = rest.length - shown.length;
    const found = [...waiting, ...rest];
    statusText = found.length ? <><span className="font-semibold text-foreground">{itemsWord(found)}</span> · <Amount value={sum(found)} /></> : 'لا نتائج';
    body = (
      <>
        <UnsettledTransfers party="customer" />
        {waiting.length ? (
          <section className="mt-4">
            <div className="mb-2 border-b border-line-strong pb-2"><SectionHead title="في البنك بانتظار التحصيل" count={waiting.length} total={sum(waiting)} primary /></div>
            <p className="mb-2 mt-0 text-sm text-muted">{isAdmin ? 'المس ما تأكدت من وصوله في كشف البنك، ثم «حصّلت المحدد».' : 'يحصّلها المدير بعد أن يراها في كشف البنك.'}</p>
            <CardList>{waiting.map((c) => <ChequeCard key={c.id} c={c} o={isAdmin ? collectOpts(c) : { link: true }} />)}</CardList>
          </section>
        ) : null}
        {weekGroups(shown).map((g) => (
          <section key={g.title}>
            <h2 className="mb-2 mt-4 flex justify-between gap-3 text-sm font-semibold text-muted"><span>{g.title}</span><span>{itemsWord(g.items)}</span></h2>
            <CardList>{g.items.map((c) => <ChequeCard key={c.id} c={c} o={{ link: true, showStatus: true, noAge: true }} />)}</CardList>
          </section>
        ))}
        {!found.length ? <div className="mt-3"><Empty>{q || loc ? 'لا تحويل يطابق البحث أو الموقع.' : 'لا تحويلات بنكية من الزبائن بعد.'}</Empty></div> : null}
        {more > 0 ? <Button className="mt-2 w-full py-3" onClick={() => setLimit(limit + PAGE)}>عرض المزيد ({more})</Button> : null}
      </>
    );
  } else if (data && route.view === 'custody') {
    // التسليم لزميل، في قاعدة التطبيق وحدها. وجواب ما سُلّم إليّ، وما سلّمته وينتظر المستلم، في شاشة القسم
    const mine = pick(inHandOf(data)).filter((c) => (isAdmin ? byCustody(c.custody, handFilter) : heldByMe(c)) && !c.custody?.to).sort((a, b) => b.days - a.days);
    const handTitle = !isAdmin ? 'المس ما سلّمته' : handFilter === 'mine' ? 'في عهدتك' : CUSTODY_FILTERS.find(([v]) => v === handFilter)?.[1] || 'في الحوزة';
    statusText = mine.length ? <><span className="font-semibold text-foreground">{chequeWord(mine.length)}</span> · <Amount value={sum(mine)} /></> : 'لا شيكات معك';
    body = (
      <section className="mt-4">
        <div className="mb-2"><SectionHead title={handTitle} count={mine.length} meta="الأقدم أولاً" primary /></div>
        {mine.length ? (
          <>
            <p className="mb-2 mt-0 text-sm text-muted">ثم اختر الزميل في الأسفل. تبقى في عهدتك حتى يؤكد استلامها.</p>
            <CardList>{mine.map((c) => {
              const ok = !c.lock && canPick(c, isAdmin);
              return <ChequeCard key={c.id} c={c} o={{ mineOnly: !isAdmin, selectable: ok, link: !ok, selected: selected.has(c.id), onToggle: toggle }} />;
            })}</CardList>
          </>
        ) : <Empty>{tools && (q || loc) ? 'لا شيك يطابق البحث أو الموقع.' : 'لا شيكات لتسلّمها. الشيك الذي تسجّله يدخل عهدتك، وكذلك ما تؤكد استلامه.'}</Empty>}
      </section>
    );
  } else if (data && (route.view === 'by' || route.view === 'nodest')) {
    // قائمتا المدير: شيكات حامل واحد، وما لم تُحدَّد وجهته
    const key = route.id || '';
    const items = (route.view === 'nodest' ? data.no_destination.items : inHandOf(data).filter((c) => holderKey(c) === key && c.lock !== 'done')).slice().sort((a, b) => b.days - a.days);
    const name = route.view === 'nodest' ? title : items[0]?.custody?.mine ? 'الشيكات التي معك' : key === NO_HOLDER ? 'حاملها غير محدد' : <>عند <bdi>{key}</bdi></>;
    summary = <ScreenHead title={name} up="cheques" />;
    statusText = items.length ? <><span className="font-semibold text-foreground">{chequeWord(items.length)}</span> · <Amount value={sum(items)} /></> : null;
    body = items.length ? (
      <section className="mt-2">
        {route.view === 'nodest' ? <p className="mb-2 mt-0 text-sm text-muted">افتح الشيك، ثم «المزيد» في أعلى صفحته، ثم «تعديل الشيك»، واختر وجهته. لا يُودَع قبل ذلك.</p>
          : key === NO_HOLDER ? <p className="mb-2 mt-0 text-sm text-muted">سُجّلت قبل العهدة أو من خارج التطبيق. من معه أحدها يفتحه ويضغط «هو في عهدتي».</p> : null}
        <CardList>{items.map((c) => <ChequeCard key={c.id} c={c} o={{ link: true }} />)}</CardList>
      </section>
    ) : <div className="mt-2"><Empty>{route.view === 'nodest' ? 'كل الشيكات لها وجهة.' : 'لا شيكات في هذه العهدة الآن.'}</Empty></div>;
  } else if (data && route.view === 'bank') {
    // التحصيل اليدوي للمدير (24/11/2026)، والتحويلات في قائمتها. ومنذ 6/12/2026 تُحصَّل الشيكات آلياً من إشعارات بريد AGB،
    // وما ذكره إشعار ولم يُحصَّل به (شيك للمراجعة) عليه سطر بتاريخه
    const items = pick(data.agb_pending_collection.items).filter((c) => !c.transfer && !gone.has(c.id));
    statusText = items.length ? <><span className="font-semibold text-foreground">{chequeWord(items.length)}</span> · <Amount value={sum(items)} /></> : null;
    body = items.length ? (
      <section className="mt-2">
        <p className="mb-2 mt-0 text-sm text-muted">المس ما تأكدت من تحصيله في كشف البنك، ثم «حصّلت المحدد».</p>
        <CardList>{items.map((c) => <ChequeCard key={c.id} c={c} o={collectOpts(c)} />)}</CardList>
      </section>
    ) : <div className="mt-2"><Empty>{q || loc ? 'لا شيك يطابق البحث أو الموقع.' : 'لا شيك في بنك AGB ينتظر التحصيل.'}</Empty></div>;
  }

  const statusDef = STATUS_FILTERS.find(([v]) => v === status) || STATUS_FILTERS[0];
  const custodyDef = CUSTODY_FILTERS.find(([v]) => v === custody) || CUSTODY_FILTERS[0];

  const segLoc = <Segmented label="الموقع" className="min-w-0 flex-[2]" value={loc} options={LOCATIONS} onChange={(v) => { setLoc(v); saveKey(LOC_KEY, v); setLimit(PAGE); }} />;

  return (
    <>
      {route.view === 'home' || route.view === 'all' ? (
        <>
          <PullToRefresh busy={busy} onRefresh={() => load(true)} />
          <ChequesHome me={me} data={data} transfers={transfers} isAdmin={isAdmin} gone={gone} error={error} busy={busy} at={loadedAt} onRefresh={() => load(true)} onChanged={() => load(true)}
            text={text} onText={(v) => { setText(v); setLimit(PAGE); }} searching={route.view === 'all'}>
            <div className="mt-3 flex items-center gap-2">
              {segLoc}
              <FilterButton className="status-btn max-w-[38%]" label={'تصفية بالحالة: ' + statusDef[1]} value={statusDef[1]} active={!!status} onClick={() => setSheet(true)} />
            </div>
            <div className="mt-3 text-sm text-muted" aria-live="polite">{statusText}</div>
            {body}
          </ChequesHome>
        </>
      ) : title ? (
        <>
          <PullToRefresh busy={busy} onRefresh={() => load(true)} disabled={selected.size > 0} />
          {summary || <ScreenHead title={title} up="cheques" />}
          {/* سطر الحالة: معلومة قصيرة يميناً، وزر التحديث بوقته يساراً. في الإيداع صار في الملخص */}
          {!onDeposit ? (
            <div className={'mt-2 flex min-h-11 items-center justify-between gap-3'}>
              <div className="min-w-0 text-sm text-muted" aria-live="polite">{data ? statusText : null}</div>
              {refresh(false)}
            </div>
          ) : null}
          {/* شريط الأدوات الموحّد: الموقع، والعهدة للمدير، ثم العدسة */}
          {tools && route.view !== 'by' && route.view !== 'nodest' ? (
            <ListTools key={route.view} className={onDeposit ? 'mt-4' : 'mt-2'} placeholder="بحث باسم الزبون أو رقم الشيك أو الفاتورة"
              onSearch={(v) => { setQ(norm(v)); setLimit(PAGE); }}>
              {segLoc}
              {isAdmin && route.view === 'deposit' ? (
                <FilterButton className="custody-btn max-w-[38%]" label={'تصفية بالعهدة: ' + custodyDef[1]} value={custodyDef[1]} active={!!custody} onClick={() => { if (data) setCustodySheet(true); }} />
              ) : null}
              {isAdmin && route.view === 'custody' ? (
                <FilterButton className="hand-btn max-w-[38%]" label="تصفية بالعهدة" value={CUSTODY_FILTERS.find(([v]) => v === handFilter)?.[1] || ''} active={handFilter !== 'mine'} onClick={() => { if (data) setCustodySheet(true); }} />
              ) : null}
            </ListTools>
          ) : null}
          {error && !data ? <ErrorBox>{error}</ErrorBox> : !data ? <SkeletonList rows={route.view === 'deposit' ? 5 : 8} /> : <div aria-live="polite">{body}</div>}
        </>
      ) : route.view === 'out' ? (
        // لمن لا يحق له: يرفضها الخادم أيضاً
        data && !data.can_out ? <><ScreenHead title={placeTitle('vendors')} up="home" /><div className="mt-4"><Empty>ما دُفع للموردين يراه المدير ومن أذن له بدفعات الموردين.</Empty></div></>
          : <OutPage me={me} loc={loc} locOptions={LOCATIONS} onLoc={(v) => { setLoc(v); saveKey(LOC_KEY, v); }} />
      ) : route.view === 'outdetail' && route.id ? (
        <OutDetailPage key={route.id} id={route.id} me={me} onBack={() => { if (cameFrom()) history.back(); else goTo('#cheques/out'); }} />
      ) : route.view === 'detail' && route.id ? (
        <DetailPage id={route.id} isAdmin={isAdmin} preview={cheques.find((c) => c.id === route.id) || transfers.find((c) => c.id === route.id)}
          // «أودِع هذا الشيك» في صفحته: لشيك في الحوزة لبنك AGB، دون قفل، وبعد وصول البيانات الجديدة
          depositable={fresh && data?.can_deposit ? data.agb_in_hand.items.find((c) => c.id === route.id && !c.lock && canPick(c, isAdmin))
            || data.rostomia_in_hand.items.find((c) => c.id === route.id && !c.lock && !inTransit(c) && heldByMe(c)) || null : null}
          // «حصّلته» للمدير: شيك مودع في AGB بانتظار التحصيل، دون قفل تحصيل
          collectable={fresh && isAdmin ? data?.agb_pending_collection.items.find((c) => c.id === route.id && !c.clock) || null : null}
          onDeposit={depositFromDetail} onDeposited={() => load(true)} onBack={() => { if (fromList.current || cameFrom()) history.back(); else goTo(transfers.some((c) => c.id === route.id) ? '#cheques/transfers' : '#cheques'); }} />
      ) : FORMS[route.view] ? (
        // بعد التسجيل تحل صفحة الشيك أو التحويل محل النموذج في السجل، فالرجوع منها إلى القسم
        <RegisterPage key={route.view} party={FORMS[route.view]!.party} method={FORMS[route.view]!.method}
          onDone={(pid) => { load(true); replaceHash(FORMS[route.view]!.party === 'vendor' ? pid ? outHash(pid) : '#cheques/out' : '#cheques/c/' + pid); }} onClose={() => goTo(placeHash(FORMS[route.view]!.place))} />
      ) : null}

      {/* شريط السحب أسفل الشاشة (ميداني 2.0): التاريخ، ومكان الرستمية، ثم السحب للتأكيد.
          للتحصيل: المحدد وزر «حصّلت المحدد» */}
      {barShown ? (
        <div className="actionbar fixed inset-x-4 z-[21] mx-auto flex max-w-[728px] animate-bar-in flex-col gap-2 bg-hero p-3 text-white cut [&_:focus-visible]:outline-white bottom-[calc(16px+env(safe-area-inset-bottom))]">
          {selCollect ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm leading-snug">
                  <span className="font-semibold">للتحصيل: {itemsWord(selItems)}</span>
                  <Amount value={sum(selItems)} className="font-display text-base font-semibold" />
                </div>
                <Button variant="ghost" className="-me-2 px-2 text-sm text-on-dark-muted hover:bg-press-on-dark active:bg-press-on-dark" onClick={() => setSelected(new Map())}>إلغاء</Button>
              </div>
              <Button variant="primary" className="w-full" blocked={!fresh} onClick={() => {
                if (!fresh) { toast(busy ? 'انتظر لحظة حتى يكتمل التحديث، ثم حصّل.' : 'البيانات قديمة. حدّث الشاشة أولاً، ثم حصّل.', 'warn'); return; }
                dialogRef.current = true; setCollecting(selItems);
              }}>حصّلت المحدد</Button>
            </>
          ) : onCustody ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm leading-snug">
                  <span className="font-semibold">للتسليم: {chequeWord(selItems.length)}</span>
                  <Amount value={sum(selItems)} className="font-display text-base font-semibold" />
                </div>
                <Button variant="ghost" className="-me-2 px-2 text-sm text-on-dark-muted hover:bg-press-on-dark active:bg-press-on-dark" onClick={() => setSelected(new Map())}>إلغاء</Button>
              </div>
              {/* في قاعدة التطبيق وحدها: يؤكده المستلم، وقبل ذلك لا يُودَع الشيك */}
              <Button variant="primary" className="w-full" blocked={!fresh} onClick={() => {
                if (!fresh) { toast(busy ? 'انتظر لحظة حتى يكتمل التحديث.' : 'البيانات قديمة. حدّث الشاشة أولاً.', 'warn'); return; }
                dialogRef.current = true; setHanding(selItems);
              }}>سلّمها لزميل</Button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1">
                {data?.can_deposit ? (
                  <button type="button" onClick={() => setDateSheet(true)}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-start text-sm active:bg-press-on-dark"
                    aria-label={`تاريخ ${selRost ? 'التسليم' : 'الإيداع'}: ${depDate === todayIso() ? 'اليوم' : longDate(depDate)}. المس لتغييره`}>
                    <span className="text-on-dark-muted">{selRost ? 'سُلّم' : 'أُودع'}</span>
                    <span className="truncate font-semibold underline decoration-line-on-dark underline-offset-4">{depDate === todayIso() ? 'اليوم' : longDate(depDate)}</span>
                  </button>
                ) : <span className="min-w-0 flex-1 text-sm">المحدد: <span className="font-semibold">{itemsWord(selItems)}</span></span>}
                <Button variant="ghost" className="-me-1 px-2 text-sm text-on-dark-muted hover:bg-press-on-dark active:bg-press-on-dark" onClick={() => setSelected(new Map())}>إلغاء</Button>
              </div>
              {data?.can_deposit && selRost ? (
                <div role="radiogroup" aria-label="مكان التسليم" className="grid grid-cols-2 gap-2">
                  {RECIPIENTS.map((r) => (
                    <button key={r.value} type="button" role="radio" aria-checked={rostTo === r.value} onClick={() => { haptic(); setRostTo(r.value); }}
                      className={cn('cut-sm min-h-11 text-base font-semibold', rostTo === r.value ? 'bg-white text-ink-black' : 'bg-hero-raised text-white active:bg-press-on-dark')}>
                      سُلّم في {r.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {data?.can_deposit ? (
                <SlideConfirm label={`اسحب لتأكيد ${selRost ? 'تسليم' : 'إيداع'} ${selItems.length === 1 ? 'الشيك' : chequeWord(selItems.length)}`}
                  disabled={!fresh || selMixed || (selRost && !rostTo)} onConfirm={startDeposit} onBlocked={startDeposit} />
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {/* تاريخ الإيداع: اليوم إلا إن غيّره المودِع، ولا يسبق تاريخ استلام الشيك */}
      <Sheet open={dateSheet} onClose={() => setDateSheet(false)} title={selRost ? 'تاريخ التسليم' : 'تاريخ الإيداع'} action={<Button onClick={() => setDateSheet(false)}>تم</Button>}>
        <div className="px-4 pb-2 pt-1">
          <DateField label={selRost ? 'متى سلّمتها؟' : 'متى أودعتها؟'} value={depDate} onChange={(v) => setDepDate(v || todayIso())} min={selLatest || undefined} max={todayIso()} />
        </div>
      </Sheet>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="تصفية بالحالة" action={<Button onClick={() => setSheet(false)}>إغلاق</Button>}>
        {data ? STATUS_FILTERS.map(([value, label]) => {
          const items = cheques.filter((c) => matchesWith(c, norm(text)) && byStatus(c, value));
          const on = value === status;
          return (
            <SheetOption key={value || 'all'} selected={on} empty={!items.length} label={label}
              meta={<><span>{items.length ? itemsWord(items) : 'لا شيء'}</span>{items.length ? <Amount value={sum(items)} /> : null}</>}
              onClick={() => { setSheet(false); if (value !== status) { setStatus(value); setLimit(PAGE); window.scrollTo(0, 0); } }} />
          );
        }) : null}
      </Sheet>

      <Sheet open={custodySheet} onClose={() => setCustodySheet(false)} title="تصفية بالعهدة" action={<Button onClick={() => setCustodySheet(false)}>إغلاق</Button>}>
        {data ? CUSTODY_FILTERS.map(([value, label]) => {
          const from = onCustody ? [...data.agb_in_hand.items, ...data.rostomia_in_hand.items, ...data.no_destination.items].filter((c) => !c.custody?.to) : data.agb_in_hand.items;
          const items = from.filter((c) => matches(c) && byCustody(c.custody, value));
          const on = value === (onCustody ? handFilter : custody);
          const where = onCustody ? '' : ' لبنك AGB';
          return (
            <SheetOption key={value || 'all'} selected={on} empty={!items.length} label={label}
              meta={<><span>{items.length ? chequeWord(items.length) + where : 'لا شيكات' + where}</span>{items.length ? <Amount value={sum(items)} /> : null}</>}
              onClick={() => { setCustodySheet(false); setSelected(new Map()); if (onCustody) setHandFilter(value); else { setCustody(value); saveKey(CUSTODY_KEY, value); } window.scrollTo(0, 0); }} />
          );
        }) : null}
      </Sheet>

      {depositing ? <DepositRun items={depositing} date={depDate} to={selRost ? rostTo : ''} onClosed={afterDeposit} /> : null}
      {collecting ? <CollectDialog items={collecting} onClosed={afterCollect} /> : null}
      {handing ? <HandoverDialog items={handing} onClosed={afterHandover} /> : null}
    </>
  );
}
