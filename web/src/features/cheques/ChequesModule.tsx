// قسم «الشيكات»: ثلاث شاشات (الإيداع، كل الشيكات، التنبيهات)، والتسجيل، وصفحة تفاصيل لكل شيك.
// العنوان بعد # يحدد الشاشة: #cheques و#cheques/all و#cheques/out (الصادرة، outlist.tsx) و#cheques/out/c/<دفعة المورد> (شيك الشركة، outdetail.tsx) و#cheques/alerts و#cheques/new و#cheques/c/<معرّف الدفعة>
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilterButton, ListTools } from '@/components/search';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions, Sheet, SheetOption } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, BigAmount, Num } from '@/components/ltr';
import { haptic } from '@/lib/motion';
import { PullToRefresh } from '@/components/pull';
import { setAlertCount } from '@/components/nav';
import { Empty, ErrorBox, RefreshButton, ScreenHead, SkeletonList, Slab, SlabTop, type MenuLink } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff, type Me } from '@/lib/api';
import { useFixedBottom } from '@/lib/layout';
import { cameFrom, savedScroll } from '@/lib/hash';
import { navigate } from '@/lib/back';
import { readCache, writeCache } from '@/lib/cache';
import { ackLeft, loadAckStatus, useAckStatus } from '@/lib/ack';
import { load as loadKey, save as saveKey } from '@/lib/storage';
import { cn } from '@/lib/utils';
import { chequeWord, fmtAmount, fmtDate, itemsWord, longDate, norm, sum, todayIso } from '@/lib/format';
import { CardList, ChequeCard, ChequeSection, SectionHead, URGENT_DAYS, weekGroups } from './ui';
import { InOutSwitch, LIST_TITLE, OutPage } from './outlist';
import { OutDetailPage } from './outdetail';
import { Fold } from '@/components/ui/collapsible';
import { DetailPage } from './detail';
import { RegisterPage } from './register';
import { DepositRun, RECIPIENTS, SlideConfirm, type DepositResult, type Recipient } from './deposit';
import { CollectDialog } from './collect';
import { HandoverDialog, heldByMe, IncomingBox, IncomingSection } from './custody';
import { byCustody, CUSTODY_FILTERS } from './custody';
import { TodayPage } from './today';
import type { AlertKind, Cheque, ChequesData } from './types';

const MAX_BATCH = 15;
const STALE_MS = 60_000;
const PAGE = 60;
const LOC_KEY = 'shikati-location';
const CUSTODY_KEY = 'shikati-custody';
// نطاق التنبيهات: «لي» (عملائي وعهدتي) أو كل الشركة. المندوب يبدأ على «لي» (8/11/2026، بطلب ZEKRI)
const SCOPE_KEY = 'shikati-alerts-scope';
const SCOPES: [string, string, string][] = [['mine', 'عملائي وعهدتي', 'عملائي'], ['', 'كل الشركة', 'كل الشركة']];
// القيمة المحفوظة على الجهاز، وإلا ما يناسب الدور
const savedOr = (key: string, fallback: string) => { const v = loadKey(key, '\u0000'); return v === '\u0000' ? fallback : v; };
const LOCATIONS = [{ value: '', label: 'الكل' }, { value: 'الجزائر', label: 'الجزائر' }, { value: 'العلمة', label: 'العلمة' }];
const MAIN_STATUSES = ['في الحوزة', 'مودع في البنك', 'محصّل', 'مظهّر لمورد', 'مرفوض'];
const STATUS_FILTERS: [string, string][] = [['', 'كل الحالات'], ['في الحوزة', 'في الحوزة'], ['مودع في البنك', 'في البنك'], ['محصّل', 'محصّل'],
  ['مظهّر لمورد', 'مظهّر'], ['مرفوض', 'مرفوض'], ['other', 'أخرى'], ['transfer', 'تحويلات بنكية']];
// أسباب التنبيه مرتبة من الأعجل. كل شيك يظهر مرة واحدة في مجموعة أعجل أسبابه، وتحته أسبابه كلها.
// text: سطر السبب تحت البطاقة. «متأخر» و«تحصيل متأخر» تظهر في شارة البطاقة نفسها، فلا سطر لهما.
// quiet: لا يُحسب في عدد التبويب.
type Tier = 'urgent' | 'follow' | 'info';
// admin: المدير يرى التفصيل كما في زوهو، والموظف يرى جملة تقول ما يفعل
const REASONS: Record<AlertKind, { rank: number; tier: Tier; text: (t: string | undefined, admin: boolean) => string | null; quiet?: boolean }> = {
  unknown_lock: { rank: 0, tier: 'urgent', text: (_t, admin) => admin
    ? 'بانتظار التحقق: انقطع الرد أثناء إيداعه أو التراجع عن إيداعه. تحقق في زوهو، ثم احسمه في الإدارة من تبويب «التحقق».'
    : 'انقطع الرد أثناء إيداعه أو التراجع عنه، فلا نعرف النتيجة. لا تعد المحاولة، وأبلغ المدير.' },
  rejected: { rank: 1, tier: 'urgent', text: () => 'تابعه مع العميل.' },
  endorse_incomplete: { rank: 2, tier: 'urgent', text: () => 'تظهير غير مكتمل: لم تُنشأ دفعة المورد. افتح الشيك وأتمّ التظهير.' },
  // سُلّم إليك شيك: له قسم مستقل في أعلى التنبيهات (IncomingSection)، فلا يتكرر في المجموعات. يُحسب في عدد التبويب
  handover: { rank: 2.9, tier: 'follow', text: (t) => `سلّمه إليك ${t || 'زميل'}. أكّد استلامه أو ارفضه.` },
  collect_late: { rank: 3, tier: 'follow', text: () => null },
  late: { rank: 4, tier: 'follow', text: () => null },
  wrong_account: { rank: 5, tier: 'follow', text: (t, admin) => admin && t ? t + '.' : 'سُجّل في حساب خطأ في زوهو. أبلغ المدير ليصحّحه.' },
  box: { rank: 6, tier: 'follow', text: (t, admin) => admin && t ? 'الصندوق غير مطابق: ' + t.replace(/\s*\|\s*/g, ' · ') : 'الصندوق المسجّل لا يطابق من استلم الشيك. أبلغ المدير.' },
  // نص زوهو يبدأ بـ«ينقص:»، فلا تتكرر الكلمة بعد «ناقص»
  fiscal: { rank: 7, tier: 'info', text: (t) => { const rest = (t || '').replace(/^\s*(ينقص|ناقص)\s*:?\s*/, ''); return 'الملف الجبائي للعميل ناقص' + (rest ? ': ' + rest : '.'); }, quiet: true },
};
// التأخر بعد 14 يوماً عاجل، كما يرسمه شريط البطاقة الأحمر
function reasonOf(kind: AlertKind, c: Cheque): { rank: number; tier: Tier } {
  const late = kind === 'late' ? c.days : kind === 'collect_late' ? c.deposit_days || 0 : 0;
  return late > URGENT_DAYS ? { rank: 2.5, tier: 'urgent' } : REASONS[kind];
}
const TIERS: { id: Tier; title: string; tone: 'alert' | 'warn' | 'info' }[] = [
  { id: 'urgent', title: 'عاجل', tone: 'alert' },
  { id: 'follow', title: 'للمتابعة', tone: 'warn' },
  { id: 'info', title: 'للعلم', tone: 'info' },
];

type View = 'today' | 'deposit' | 'all' | 'out' | 'alerts' | 'new' | 'detail' | 'outdetail';
function parseRoute(hash: string): { view: View; id?: string } {
  const h = decodeURIComponent(hash.replace(/^#/, ''));
  const m = h.match(/^cheques\/c\/(\d{10,25})$/);
  if (m) return { view: 'detail', id: m[1] };
  const o = h.match(/^cheques\/out\/c\/(\d{10,25})$/);
  if (o) return { view: 'outdetail', id: o[1] };
  if (h === 'cheques/today') return { view: 'today' };
  if (h === 'cheques/all') return { view: 'all' };
  if (h === 'cheques/out') return { view: 'out' };
  if (h === 'cheques/alerts') return { view: 'alerts' };
  if (h === 'cheques/new') return { view: 'new' };
  return { view: 'deposit' };
}

// «تحويلات بنكية» نوع لا حالة، في اللوحة نفسها لأن شريط الأدوات صف واحد
const byStatus = (c: Cheque, s: string) => !s || (s === 'transfer' ? !!c.transfer : s === 'other' ? !MAIN_STATUSES.includes(c.status) : c.status === s);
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
  if (k?.incoming) return 'سُلّم إليك: أكّد استلامه من «التنبيهات»، ثم أودِعه.';
  if (k?.outgoing) return 'سلّمته وينتظر تأكيد المستلم، فلا تودعه.';
  if (k?.to) return `سُلّم إلى ${k.to} وينتظر تأكيده، فلا يُودَع قبل ذلك.`;
  if (!k?.holder) return 'عهدته غير محددة: إن كان معك، افتحه واضغط «هو في عهدتي».';
  return `في عهدة ${k.holder}: يودعه هو، أو يسلّمه إليك.`;
};

export function ChequesModule({ me, hash, links }: { me: Me; hash: string; links: MenuLink[] }) {
  const isAdmin = me.user.role === 'admin';
  const route = useMemo(() => parseRoute(hash), [hash]);
  // آخر بيانات على الهاتف تُعرض فوراً، ثم تُحدَّث. الإيداع ينتظر البيانات الجديدة (fresh)
  const cacheKey = 'cheques:' + me.user.username;
  const [cached] = useState(() => readCache<ChequesData>(cacheKey));
  const [data, setData] = useState<ChequesData | null>(cached ? cached.data : null);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(cached ? cached.at : 0);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const [loc, setLoc] = useState(() => loadKey(LOC_KEY));
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Map<string, Cheque>>(new Map());
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [sheet, setSheet] = useState(false);
  const hasRep = !!(me.user.rep_code || '').trim();
  // المندوب يبدأ على عهدته في الإيداع، وعلى عملائه وعهدته في التنبيهات، حتى يختار غير ذلك
  const [custody, setCustody] = useState(() => savedOr(CUSTODY_KEY, isAdmin ? '' : 'mine'));
  const [scope, setScope] = useState(() => (hasRep ? savedOr(SCOPE_KEY, isAdmin ? '' : 'mine') : ''));
  const [scopeSheet, setScopeSheet] = useState(false);
  const [custodySheet, setCustodySheet] = useState(false);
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
  // إشعار تسليم وصل والتطبيق مفتوح (lib/page.tsx): تحديث فوري، فيظهر «استلام ينتظر تأكيدك»، إلا أثناء التأكيد أو التحديد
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
    window.scrollTo(0, next === 'detail' || next === 'outdetail' || next === 'new' ? 0 : savedScroll(hash));
    // التاريخ يعود إلى اليوم في كل زيارة لشاشة الإيداع: لا تاريخ قديم مخفي
    if (next === 'deposit' && prev !== 'deposit') setDepDate(todayIso());
  }, [route.view, route.id]);

  // البحث يُمسح عند تغيير الشاشة، لأن حقله يُغلق معها: لا تصفية خفية
  useEffect(() => { setQ(''); }, [route.view]);

  const isList = route.view === 'deposit' || route.view === 'all' || route.view === 'alerts';
  // المندوب الذي لم ينهِ إقرار الدين يفتح التنبيهات لتأكيد الاستلام وحده (24/11/2026)، وباقيها بعد الإقرار
  const ack = useAckStatus();
  const ackLock = !isAdmin && hasRep && ackLeft(ack) > 0;
  // حلقة إقرار الدين في «اليوم»: لمن له رمز مندوب وقسم التحصيل
  const hasAckModule = hasRep && me.modules.some((m) => m.id === 'coll');
  // للمدير: عدد العمليات المنقطعة من كل الأنواع (تسجيل وتظهير وتحويل…) في أعلى التنبيهات، وحسمها في الإدارة
  const [stuck, setStuck] = useState(0);
  useEffect(() => {
    if (!isAdmin || route.view !== 'alerts') return;
    api<{ items: unknown[] }>('/api/admin/stuck').then((r) => setStuck(r.items.length)).catch(() => {});
  }, [isAdmin, route.view, loadedAt]);

  const matches = (c: Cheque) =>
    (!loc || c.location === loc) &&
    (!q || norm(c.customer).includes(q) || norm(c.cheque_number).includes(q) || norm(c.invoices).includes(q) || norm(c.number) === q || norm(c.vendor).includes(q));
  const pick = (items: Cheque[]) => items.filter(matches);

  // عدد التنبيهات في التبويب: الشيكات لا الأسباب، ودون التنبيهات الهادئة
  const inScope = (c: Cheque | undefined) => !scope || !!c?.own;
  // قائمة «واردة»: كل الشيكات وكل التحويلات البنكية من العملاء، الأحدث أولاً (بطلب ZEKRI يوم 23/12/2026)
  const incomingAll = useMemo(() => (data?.other_transfers?.length
    ? [...data.all, ...data.other_transfers].sort((a, b) => (b.date || '').localeCompare(a.date || '')) : data?.all || []), [data]);
  const allById = useMemo(() => new Map((data?.all || []).map((c) => [c.id, c])), [data]);
  const alertCount = data ? new Set(data.alerts.filter((x) => REASONS[x.kind] && !REASONS[x.kind].quiet && inScope(allById.get(x.id))).map((x) => x.id)).size : 0;
  useEffect(() => { setAlertCount(alertCount); }, [alertCount]);

  // إزالة ما لم يعد قابلاً للإيداع من التحديد
  useEffect(() => {
    if (!data) return;
    const available = new Set([...data.agb_in_hand.items, ...data.rostomia_in_hand.items].filter((c) => !c.lock && canPick(c, isAdmin)).map((c) => c.id));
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

  const openFold = (id: string, has: boolean) => (q ? has : !!open[id]);
  const setFold = (id: string) => (v: boolean) => { if (!q) setOpen((o) => ({ ...o, [id]: v })); };

  // ——— الأشرطة الثابتة ———
  const selItems = route.view === 'deposit' ? [...selected.values()] : [];
  const barShown = selItems.length > 0;
  const selRost = selItems.length > 0 && selItems.every(isRost);
  const selMixed = selItems.some(isRost) && !selRost;
  const selCollect = selItems.length > 0 && selItems.every(inBank);
  // شريط السحب: سطر الشرح والتاريخ، ومكان التسليم للرستمية، ثم زر السحب. والتحصيل: المحدد وزر واحد
  // أحدث تاريخ استلام بين المحدد: تاريخ الإيداع لا يسبقه
  const selLatest = selItems.map((c) => String(c.date || '').slice(0, 10)).sort().pop() || '';
  useFixedBottom(selCollect ? 128 : !data?.can_deposit ? 76 : selRost ? 208 : 148, barShown);

  // من صفحة الشيك: «أودِع هذا الشيك» يفتح شاشة الإيداع والشيك محدد فيها (ميداني 2.0)
  function depositFromDetail(c: Cheque) {
    setDest(isRost(c) ? 'rost' : '');
    setSelected(new Map([[c.id, c]]));
    navigate('#cheques');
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
    if (selMixed) { toast('للإيداع حدّد شيكات AGB وحدها أو شيكات الرستمية وحدها. التسليم إلى زميل يقبلها معاً.', 'warn'); return; }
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
    await load(true);
  }

  // شاشة «تم» عرضت النتيجة، فلا رسالة نجاح هنا. ما لم يُودَع يبقى في القائمة ليُتحقق منه
  async function afterDeposit(r: DepositResult) {
    dialogRef.current = false;
    setDepositing(null);
    if (!r.attempted) return;
    setSelected(new Map());
    if (r.done.length) {
      const ids = new Set(r.done.map((c) => c.id));
      setLeaving(ids);
      setTimeout(() => { setGone(ids); setLeaving(new Set()); }, 320);
    }
    await load(true);
    setGone(new Set());
  }

  async function afterCollect(r: { done: Cheque[]; failed: Cheque[]; attempted: boolean }) {
    dialogRef.current = false;
    setCollecting(null);
    if (!r.attempted) return;
    setSelected(new Map());
    if (r.done.length) {
      haptic('success');
      const ids = new Set(r.done.map((c) => c.id));
      setLeaving(ids);
      setTimeout(() => { setGone(ids); setLeaving(new Set()); }, 320);
    }
    if (r.done.length && !r.failed.length) toast(`حُصّل ${itemsWord(r.done)} · ${fmtAmount(sum(r.done))}`);
    else if (r.done.length) toast(`حُصّل ${itemsWord(r.done)}، وبقي ${itemsWord(r.failed)} دون تحصيل`, 'warn');
    else toast('لم يُسجَّل أي تحصيل. راجع الرسائل.', 'err');
    await load(true);
    setGone(new Set());
  }

  // ——— الشاشات ———
  // زر التحديث بوقته: في اللوح الأحمر في شاشة الإيداع، وفي سطر الحالة في غيرها
  const refresh = (onRed: boolean) => <RefreshButton busy={busy} loadedAt={loadedAt} onClick={() => load(true)} onRed={onRed} />;
  const onDeposit = route.view === 'deposit';
  // التنبيهات تُفتح من جرس «اليوم»: الرجوع إليه، أو إلى ما قبله في السجل
  const backToToday = () => { if (cameFrom()) history.back(); else location.hash = '#cheques/today'; };
  let summary: React.ReactNode = null;
  let statusText: React.ReactNode = null;
  let body: React.ReactNode = null;

  if (data && route.view === 'deposit') {
    // العهدة تصفّي ما في الحوزة وحده
    const held = (items: Cheque[]) => pick(items).filter((c) => byCustody(c.custody, custody));
    const agb = held(data.agb_in_hand.items).filter((c) => !gone.has(c.id));
    const rost = held(data.rostomia_in_hand.items).filter((c) => !gone.has(c.id));
    // البيانات المحفوظة على الهاتف قبل هذا القسم لا تحمله
    const rostRecent = pick(data.rostomia_recent?.items || []);
    const noDest = held(data.no_destination.items);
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
    const incoming = data.all.filter((c) => c.custody?.incoming);
    const verb = dest === 'rost' ? 'ستسلّم' : 'ستودِع';
    const sel = selItems.filter((c) => !inBank(c));
    // الرأس: العنوان واختيار البنك، ثم رقم واحد كبير: مجموع المحدد، أو مجموع القائمة باهتاً قبل التحديد
    summary = (
      <>
        <ScreenHead title="الإيداع" end={
          <Segmented label="الوجهة" className="flex-none [&>*]:min-h-11 [&>*]:whitespace-nowrap [&>*]:px-3 [&>*]:text-sm" value={dest} onChange={pickDest}
            options={[{ value: '' as const, label: 'بنك AGB' }, { value: 'rost' as const, label: <>الرستمية{rost.length ? <> <Num>{String(rost.length)}</Num></> : null}</> }]} />
        } />
        <section aria-live="polite" className="mt-4 flex flex-col">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-sm text-muted">{sel.length
              ? <>{verb} {depDate === today ? 'اليوم' : longDate(depDate)} · {chequeWord(sel.length)}</>
              : <>{dest === 'rost' ? 'للرستمية' : 'لبنك AGB'}{loc ? ` — ${loc}` : ''} · {main.length ? chequeWord(main.length) : 'لا شيكات'}</>}</span>
            {refresh(false)}
          </div>
          <BigAmount value={sel.length ? sum(sel) : sum(main.filter((c) => !leaving.has(c.id)))}
            className={cn('text-4xl max-[360px]:text-3xl', !sel.length && 'text-muted')} unitClassName="text-muted opacity-100" />
          <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted">
            {lateCount ? <span className="font-semibold text-warning"><Num>{String(lateCount)}</Num> متأخرة</span> : null}
            <span>{doneToday.length ? <>أُودع اليوم <span className="font-semibold text-foreground">{doneToday.length}</span> · <Amount value={sum(doneToday)} /></> : 'لم يُودَع شيء اليوم بعد'}</span>
          </div>
        </section>
        <IncomingBox items={incoming} onChanged={() => { load(true); if (hasRep) loadAckStatus().catch(() => {}); }} />
      </>
    );
    const opts = { selected: false, onToggle: toggle, link: true };
    const rejected = pick(data.rejected.items);
    const bankItems = pick(data.agb_pending_collection.items).filter((c) => !gone.has(c.id));
    const title = custody === 'mine' ? 'في عهدتك' : custody === 'others' ? 'عند غيرك' : custody === 'none' ? 'عهدتها غير محددة' : 'في الحوزة';
    body = (
      <>
        <section className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="m-0 flex items-center gap-2 text-base font-bold">{title}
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
          ) : <Empty>{q || loc ? 'لا شيك يطابق البحث أو الموقع.'
            : dest === 'rost' ? 'لا شيكات للرستمية في الحوزة بهذا الاختيار.'
              : custody === 'mine' ? 'لا شيكات في عهدتك لبنك AGB. الشيك الذي تصوّره يدخل عهدتك، وكذلك ما يسلّمه إليك زميل بعد أن تؤكد استلامه. لرؤية شيكات غيرك اختر «كل العهد».'
                : custody ? 'لا شيكات لبنك AGB بهذه العهدة. لرؤية كل الشيكات اختر «كل العهد».'
                  : 'لا شيكات تنتظر الإيداع في بنك AGB.'}</Empty>}
          {dest === 'rost' && data.can_deposit && main.length ? <p className="m-0 mt-2 text-sm text-muted">إيداعها تسليمها في الجزائر أو قسنطينة. حدّد ما سلّمته منها، ثم اختر المكان واسحب.</p> : null}
        </section>
        <div className="mt-6 flex flex-col gap-2">
          {rejected.length ? <ChequeSection title="شيكات مرفوضة" items={rejected} opts={opts} collapsible note="تحتاج متابعة مع العميل." noteTone="alert"
            open={openFold('rejected', rejected.length > 0)} onOpenChange={setFold('rejected')} /> : null}
          {noDest.length ? <ChequeSection title="في الحوزة والوجهة غير محددة" items={noDest} opts={opts} collapsible noteTone="warn"
            note="لا تأخذها إلى البنك قبل أن يحدد المدير وجهتها." open={openFold('nodest', noDest.length > 0)} onOpenChange={setFold('nodest')} /> : null}
          {/* التحصيل اليدوي للمدير (24/11/2026)، ومعها التحويلات البنكية. ومنذ 6/12/2026 تُحصَّل الشيكات آلياً من إشعارات بريد AGB،
              وما ذكره إشعار ولم يُحصَّل به (تحويل مقترح، أو شيك للمراجعة) عليه سطر بتاريخه */}
          <ChequeSection title="في البنك بانتظار التحصيل" items={bankItems} opts={opts} collapsible
            note={isAdmin && bankItems.length ? 'المس ما تأكدت من تحصيله في كشف البنك، ثم «حصّلت المحدد».' : undefined}
            optsFor={isAdmin ? (c) => ({
              selectable: !c.clock, link: !!c.clock, selected: selected.has(c.id), leaving: leaving.has(c.id),
              note: c.clock === 'unknown' ? 'تحصيل لم تُعرف نتيجته: تحقق في زوهو، ثم احسمه في الإدارة من تبويب «التحقق».' : c.clock ? 'تحصيله قيد التنفيذ.'
                : c.bank_seen ? `ذكره إشعار البنك يوم ${fmtDate(c.bank_seen)} فتأكد منه ثم حصّله.` : undefined,
            }) : undefined}
            open={openFold('pending', bankItems.length > 0)} onOpenChange={setFold('pending')} />
          {dest === 'rost'
            // آخر تسليمات الرستمية: التراجع عن التسليم من صفحة الشيك، كالإيداع في AGB
            ? <ChequeSection title="آخر 5 شيكات سُلّمت للرستمية" items={rostRecent} opts={{ ...opts, showStatus: true, noAge: true }} collapsible hideTotal
              emptyText="لا توجد تسليمات بعد." open={openFold('rostrecent', rostRecent.length > 0)} onOpenChange={setFold('rostrecent')} />
            : <ChequeSection title="آخر 5 شيكات أُودعت في بنك AGB" items={pick(data.agb_recent.items)} opts={{ ...opts, showStatus: true, noAge: true }} collapsible hideTotal
              emptyText="لا توجد إيداعات بعد." open={openFold('recent', pick(data.agb_recent.items).length > 0)} onOpenChange={setFold('recent')} />}
        </div>
      </>
    );
  } else if (data && route.view === 'all') {
    const items = incomingAll.filter((c) => byStatus(c, status) && matches(c));
    const shown = items.slice(0, limit);
    const more = items.length - shown.length;
    summary = <><ScreenHead title={LIST_TITLE} />{data.can_out ? <InOutSwitch current="in" /> : null}</>;
    statusText = items.length ? <><span className="font-semibold text-foreground">{itemsWord(items)}</span> · <Amount value={sum(items)} /></> : 'لا نتائج';
    body = (
      <>
        {items.length ? weekGroups(shown).map((g) => (
          <section key={g.title}>
            <h2 className="mb-2 mt-4 flex justify-between gap-3 text-sm font-semibold text-muted"><span>{g.title}</span><span>{itemsWord(g.items)}</span></h2>
            <CardList>
              {g.items.map((c) => <ChequeCard key={c.id} c={c} o={{ link: true, showStatus: !status || status === 'other' || status === 'transfer', ageInHandOnly: true, lateOnly: true }} />)}
            </CardList>
          </section>
        )) : <div className="mt-3"><Empty>لا شيك ولا تحويل يطابق البحث أو التصفية.</Empty></div>}
        {more > 0 ? <Button className="mt-2 w-full py-3" onClick={() => setLimit(limit + PAGE)}>عرض المزيد ({more})</Button> : null}
      </>
    );
  } else if (data && route.view === 'alerts') {
    const byId = new Map(data.all.map((c) => [c.id, c]));
    // ما في البنك بانتظار التحصيل (شيكات AGB والتحويلات): متابعة للمدير، لا عمل يومي للمودِع
    const bankItems = pick(data.agb_pending_collection.items);
    summary = (
      <>
        <ScreenHead title="التنبيهات" onBack={backToToday} />
        <div className="cut mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-hero px-4 py-3 text-white">
          <div className="text-sm font-semibold">في البنك بانتظار التحصيل<span className="block font-normal text-on-dark-muted">{bankItems.length ? itemsWord(bankItems) : 'لا شيء'}</span></div>
          <BigAmount value={sum(bankItems)} className="whitespace-nowrap text-2xl" unitClassName="text-on-dark-muted opacity-100" />
        </div>
      </>
    );
    statusText = alertCount ? <>تحتاج متابعة: <span className="font-semibold text-foreground">{chequeWord(alertCount)}</span></> : 'لا شيك يحتاج متابعة.';
    // كل شيك مرة واحدة: أسبابه كلها، وأعجلها يحدد مجموعته وترتيبه
    const groups = new Map<string, { c: Cheque; kinds: { kind: AlertKind; text?: string }[]; rank: number; tier: Tier }>();
    // ما سُلّم إليّ وينتظر تأكيدي: قسم مستقل في الأعلى، دون تصفية الموقع أو البحث أو النطاق
    const incoming = data.all.filter((c) => c.custody?.incoming);
    for (const x of data.alerts) {
      const c = byId.get(x.id);
      if (x.kind === 'handover' || !REASONS[x.kind] || !c || !matches(c) || !inScope(c)) continue;
      const def = reasonOf(x.kind, c);
      const g = groups.get(x.id) || { c, kinds: [], rank: 99, tier: 'info' as Tier };
      if (!g.kinds.some((k) => k.kind === x.kind)) g.kinds.push({ kind: x.kind, text: x.text });
      if (def.rank < g.rank) { g.rank = def.rank; g.tier = def.tier; }
      groups.set(x.id, g);
    }
    const sorted = [...groups.values()].sort((a, b) => a.rank - b.rank || b.c.days - a.c.days);
    const parts = TIERS.map((t) => {
      const list = sorted.filter((g) => g.tier === t.id);
      if (!list.length) return null;
      const cards = (
        <CardList>
          {list.map((g) => {
            const reasons = g.kinds.sort((a, b) => REASONS[a.kind].rank - REASONS[b.kind].rank)
              .map((k) => ({ tone: REASONS[k.kind].tier === 'urgent' ? 'alert' as const : REASONS[k.kind].tier === 'follow' ? 'warn' as const : 'info' as const, text: REASONS[k.kind].text(k.text, isAdmin) }))
              .filter((r): r is { tone: 'alert' | 'warn' | 'info'; text: string } => !!r.text);
            return <ChequeCard key={g.c.id} c={g.c} o={{ link: true, showStatus: true, lateOnly: true, ageInHandOnly: true, reasons }} />;
          })}
        </CardList>
      );
      const items = list.map((g) => g.c);
      // «للعلم» مطوي: ليس عملاً للمودِع
      if (t.id === 'info') {
        return (
          <Fold key={t.id} open={openFold('al-info', true)} onOpenChange={setFold('al-info')} className="fold mt-2"
            head={<SectionHead title={t.title} count={items.length} total={sum(items)} inTrigger />}>
            <div className="[&_.item]:bg-raised">{cards}</div>
          </Fold>
        );
      }
      return (
        <section key={t.id} className="mt-4">
          <div className={cn('mb-2 border-b pb-2', t.id === 'urgent' ? 'border-brand' : 'border-warning')}>
            <SectionHead title={t.title} count={items.length} total={sum(items)} primary />
          </div>
          {cards}
        </section>
      );
    }).filter(Boolean);
    const inc = <><StuckNote count={stuck} /><IncomingSection items={incoming} onChanged={() => { load(true); if (hasRep) loadAckStatus().catch(() => {}); }} /></>;
    body = parts.length ? <div>{inc}{parts}</div>
      : incoming.length ? inc
      : <div><StuckNote count={stuck} /><div className="mt-4"><Empty>{q || loc ? 'لا تنبيه يطابق البحث أو الموقع.' : scope ? 'لا تنبيهات لعملائك ولا لشيكات عهدتك. لرؤية تنبيهات الشركة كلها اختر «كل الشركة».' : 'لا توجد تنبيهات. كل الشيكات في وضع سليم.'}</Empty></div></div>;
  }

  const statusDef = STATUS_FILTERS.find(([v]) => v === status) || STATUS_FILTERS[0];
  const custodyDef = CUSTODY_FILTERS.find(([v]) => v === custody) || CUSTODY_FILTERS[0];
  const scopeDef = SCOPES.find(([v]) => v === scope) || SCOPES[1];

  return (
    <>
      {route.view === 'today' ? (
        <>
          <PullToRefresh busy={busy} onRefresh={() => load(true)} />
          {error && !data ? <><TodayPage me={me} data={null} links={links} ack={ack} hasAck={hasAckModule} /><ErrorBox>{error}</ErrorBox></>
            : <TodayPage me={me} data={data} links={links} ack={ack} hasAck={hasAckModule} />}
        </>
      ) : route.view === 'alerts' && ackLock ? (
        <>
          <Slab>
            <SlabTop onBack={backToToday} />
            <div className="pt-4 text-lg font-bold">استلام ينتظر تأكيدك</div>
            <p className="m-0 mt-1 text-sm">أكّد ما وصلك من زملائك، ثم أكمل إقرار الدين. باقي التنبيهات تُفتح بعد الإقرار.</p>
          </Slab>
          {error && !data ? <ErrorBox>{error}</ErrorBox> : !data ? <SkeletonList rows={2} />
            : data.all.some((c) => c.custody?.incoming)
              ? <IncomingSection items={data.all.filter((c) => c.custody?.incoming)} onChanged={() => { load(true); loadAckStatus().catch(() => {}); }} />
              : <div className="mt-4"><Empty>لا شيكات تنتظر تأكيدك الآن.</Empty></div>}
          <Button asChild size="lg" className="mt-6 w-full"><a href="#coll/ack">عُد إلى إقرار الدين</a></Button>
        </>
      ) : isList ? (
        <>
          <PullToRefresh busy={busy} onRefresh={() => load(true)} disabled={selected.size > 0} />
          {onDeposit && !data ? <ScreenHead title="الإيداع" /> : summary}
          {/* سطر الحالة: معلومة قصيرة يميناً، وزر التحديث بوقته يساراً. في الإيداع صار في الملخص */}
          {!onDeposit ? (
            <div className={cn('flex min-h-11 items-center justify-between gap-3', summary && 'mt-2')}>
              <div className="min-w-0 text-sm text-muted" aria-live="polite">{data ? statusText : null}</div>
              {refresh(false)}
            </div>
          ) : null}
          {/* شريط الأدوات الموحّد: الموقع، والحالة في «كل الشيكات»، ثم العدسة */}
          <ListTools key={route.view} className={onDeposit ? 'mt-4' : 'mt-2'} placeholder="بحث باسم العميل أو رقم الشيك أو الفاتورة"
            onSearch={(v) => { setQ(norm(v)); setLimit(PAGE); }}>
            <Segmented label="الموقع" className="min-w-0 flex-[2]" value={loc} options={LOCATIONS} onChange={(v) => { setLoc(v); saveKey(LOC_KEY, v); setLimit(PAGE); }} />
            {route.view === 'deposit' ? (
              <FilterButton className="custody-btn max-w-[38%]" label={'تصفية بالعهدة: ' + custodyDef[1]} value={custodyDef[1]} active={!!custody} onClick={() => { if (data) setCustodySheet(true); }} />
            ) : null}
            {route.view === 'alerts' && hasRep ? (
              <FilterButton className="scope-btn max-w-[38%]" label={'نطاق التنبيهات: ' + scopeDef[1]} value={scopeDef[2]} active={!!scope} onClick={() => { if (data) setScopeSheet(true); }} />
            ) : null}
            {route.view === 'all' ? (
              <FilterButton className="status-btn max-w-[38%]" label={'تصفية بالحالة أو النوع: ' + statusDef[1]} value={status === 'transfer' ? 'تحويلات' : statusDef[1]} active={!!status} onClick={() => { if (data) setSheet(true); }} />
            ) : null}
          </ListTools>
          {error && !data ? <ErrorBox>{error}</ErrorBox> : !data ? <SkeletonList rows={route.view === 'deposit' ? 5 : 8} /> : <div aria-live="polite">{body}</div>}
        </>
      ) : route.view === 'out' ? (
        // الصادرة لمن لا يحق له: تعود إلى كل الشيكات بعد وصول البيانات (الخادم يرفضها أيضاً)
        data && !data.can_out ? <><ScreenHead title={LIST_TITLE} /><div className="mt-4"><Empty>قائمة الشيكات والتحويلات الصادرة للمدير ولمن أذن له بدفعات الموردين.</Empty></div>
          <Button asChild className="mt-4 w-full"><a href="#cheques/all">إلى الواردة</a></Button></>
          : <OutPage me={me} loc={loc} locOptions={LOCATIONS} onLoc={(v) => { setLoc(v); saveKey(LOC_KEY, v); }} />
      ) : route.view === 'outdetail' && route.id ? (
        <OutDetailPage key={route.id} id={route.id} me={me} onBack={() => { if (cameFrom()) history.back(); else location.hash = '#cheques/out'; }} />
      ) : route.view === 'detail' && route.id ? (
        <DetailPage id={route.id} isAdmin={isAdmin} preview={incomingAll.find((c) => c.id === route.id)}
          // «أودِع هذا الشيك» في صفحته: لشيك في الحوزة لبنك AGB، دون قفل، وبعد وصول البيانات الجديدة
          depositable={fresh && data?.can_deposit ? data.agb_in_hand.items.find((c) => c.id === route.id && !c.lock && canPick(c, isAdmin))
            || data.rostomia_in_hand.items.find((c) => c.id === route.id && !c.lock && !inTransit(c) && heldByMe(c)) || null : null}
          // «حصّلته» للمدير: شيك مودع في AGB بانتظار التحصيل، دون قفل تحصيل
          collectable={fresh && isAdmin ? data?.agb_pending_collection.items.find((c) => c.id === route.id && !c.clock) || null : null}
          onDeposit={depositFromDetail} onDeposited={() => load(true)} onBack={() => { if (fromList.current || cameFrom()) history.back(); else location.hash = '#cheques'; }} />
      ) : route.view === 'new' ? (
        <RegisterPage onDone={(pid) => { load(true); location.hash = '#cheques/c/' + pid; }} onClose={() => { if (cameFrom()) history.back(); else location.hash = '#cheques/today'; }} />
      ) : null}

      {/* شريط السحب فوق شريط التنقل (ميداني 2.0): الشرح والتاريخ والتسليم لزميل، ومكان الرستمية، ثم السحب للتأكيد.
          للتحصيل: المحدد وزر «حصّلت المحدد» */}
      {barShown ? (
        <div className="actionbar fixed inset-x-4 z-[21] mx-auto flex max-w-[728px] animate-bar-in flex-col gap-2 bg-hero p-3 text-white cut [&_:focus-visible]:outline-white bottom-[calc(var(--nav-h,60px)+8px+env(safe-area-inset-bottom))]">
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
                {/* التسليم إلى زميل في قاعدة التطبيق وحدها: يؤكده المستلم، وقبل ذلك لا يُودَع الشيك */}
                <Button variant="ghost" className="px-2 text-sm text-white hover:bg-press-on-dark active:bg-press-on-dark" blocked={!fresh} onClick={() => {
                  if (!fresh) { toast(busy ? 'انتظر لحظة حتى يكتمل التحديث.' : 'البيانات قديمة. حدّث الشاشة أولاً.', 'warn'); return; }
                  dialogRef.current = true; setHanding(selItems);
                }}>سلّمها لزميل</Button>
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

      <Sheet open={sheet} onClose={() => setSheet(false)} title="تصفية بالحالة أو النوع" action={<Button onClick={() => setSheet(false)}>إغلاق</Button>}>
        {data ? STATUS_FILTERS.map(([value, label]) => {
          const items = incomingAll.filter((c) => matches(c) && byStatus(c, value));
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
          const items = data.agb_in_hand.items.filter((c) => matches(c) && byCustody(c.custody, value));
          const on = value === custody;
          return (
            <SheetOption key={value || 'all'} selected={on} empty={!items.length} label={label}
              meta={<><span>{items.length ? chequeWord(items.length) + ' لبنك AGB' : 'لا شيكات لبنك AGB'}</span>{items.length ? <Amount value={sum(items)} /> : null}</>}
              onClick={() => { setCustodySheet(false); setCustody(value); saveKey(CUSTODY_KEY, value); window.scrollTo(0, 0); }} />
          );
        }) : null}
      </Sheet>

      <Sheet open={scopeSheet} onClose={() => setScopeSheet(false)} title="نطاق التنبيهات" action={<Button onClick={() => setScopeSheet(false)}>إغلاق</Button>}>
        {data ? SCOPES.map(([value, label]) => {
          const n = new Set(data.alerts.filter((x) => REASONS[x.kind] && (!value || allById.get(x.id)?.own)).map((x) => x.id)).size;
          return (
            <SheetOption key={value || 'all'} selected={value === scope} empty={!n} label={label}
              meta={<span>{n ? chequeWord(n) : 'لا تنبيهات'}</span>}
              onClick={() => { setScopeSheet(false); setScope(value); saveKey(SCOPE_KEY, value); window.scrollTo(0, 0); }} />
          );
        }) : null}
        <p className="m-0 px-4 pb-2 pt-3 text-sm text-muted">«عملائي وعهدتي»: شيكات عملائك في التحصيل، والشيكات التي في عهدتك أو سُلّمت إليك.</p>
      </Sheet>

      {depositing ? <DepositRun items={depositing} date={depDate} to={selRost ? rostTo : ''} onClosed={afterDeposit}
        nextIncoming={(() => { const inc = data?.all.filter((c) => c.custody?.incoming) || []; return inc.length ? { from: inc[0].custody?.from || 'زميل', count: inc.length } : null; })()} /> : null}
      {collecting ? <CollectDialog items={collecting} onClosed={afterCollect} /> : null}
      {handing ? <HandoverDialog items={handing} onClosed={afterHandover} /> : null}
    </>
  );
}

// سطر للمدير في أعلى التنبيهات: عمليات انقطع ردّها أو توقفت، تنتظر حسمه في الإدارة
function StuckNote({ count }: { count: number }) {
  if (!count) return null;
  return (
    <a href="/admin" className="stuck-note mt-4 flex min-h-11 items-center border-s-4 border-s-brand bg-brand-tint px-3 py-2 text-base font-semibold text-foreground no-underline">
      {count === 1 ? 'عملية واحدة بانتظار التحقق' : `${count} عمليات بانتظار التحقق`}: احسمها في الإدارة من تبويب «التحقق»
    </a>
  );
}
