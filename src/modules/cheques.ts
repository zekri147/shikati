import type { Env, User } from '../env';
import { getNotifySettings } from '../notifysettings';
import type { AppModule } from './types';
import { HttpError, json } from '../http';
import { cacheGet, cachePut, zohoGet } from '../zoho';
import { canDeposit, handleDeposit, lockStates, reconcileDoneLocks } from './deposit';
import { collectLocks, handleCollect } from './cashin';
import { handleChequeImage, handleImageRotation, type AllowPayment } from './image';
import { handleChequeDetail } from './detail';
import { canRegister, handleOrient, handlePreview, handleRead, handleRegister, registerOptions, searchCustomers } from './register';
import { ACCOUNT_CHEQUES_IN_HAND, ACCOUNT_ENDORSED, CACHE_KEY, DEST, STATUS, todayAlgiers } from './constants';
import { canEndorse, handleBillsPreview, handleEndorse, searchVendors } from './endorse';
import { dutyPhoto, handleDuty, handleDutyAct, handleDutyPreview } from './dutycheque';
import { handleOutCheque, handleOutPreview } from './outcheque';
import { handleOutDelete, handleOutDetail, handleOutEdit, handleOutEditPreview } from './outedit';
import { handleUndo } from './undo';
import { handleTransfer, handleTransferUndo, listTransfers, isBankTransfer, transferFallback, TRANSFER_BANKS } from './transfer';
import { handleVendorTransfer, handleVendorTransferPreview, handleVendorTransferUndo, listVendorTransfers } from './vendortransfer';
import { handleEdit, handleEditPreview } from './edit';
import { custodyMap, custodyPeople, handleCustody, handleCustodyBatch, type CustodyInfo } from './custody';
import { chequeNumber, wrongAccountText } from './fields';
import { COLLECT_LATE_DAYS, fieldDate, fillDepositDates } from './depositdate';
import { customerOwners, normRep } from './collect';
import { bankSeen } from './bankmail';
import { can, requireSection, type Section as SectionId } from '../sections';
import { appEndorsements, handleOutList, handleOutMonth, matchEndorsed, vendorCheques } from './outgoing';

export { ACCOUNT_CHEQUES_IN_HAND, DEST, STATUS, todayAlgiers };

const LOCATIONS: Record<string, string> = { ALGER: 'الجزائر', 'EL EULMA': 'العلمة' };

const CACHE_TTL = 60;
const MAX_PAGES = 50;

interface ZohoPayment {
  payment_id: string;
  payment_number?: string;
  customer_id: string;
  customer_name: string;
  amount: number;
  date: string;
  account_id: string;
  account_name?: string;
  payment_mode?: string;
  location_name?: string;
  reference_number?: string;
  invoice_numbers?: string;
  last_modified_time?: string;
  has_attachment?: boolean;
  cf_5d7197?: string;
  cf_d_pos_vers?: string;
  cf_n_cheque?: string;
  cf_023de7?: string;
  cf_51a7f5?: string;
  cf_46404d?: string;
  cf_46404d_unformatted?: string;
  // معرّف سجل الشيك الوارد (Factures Chèques): يربط الشيك المظهّر بدفعة المورد (cf_c3f811 فيها)
  cf_a1dfce_unformatted?: string;
  check_details?: { check_number?: string };
  // بنك التحويل في الحوزة، من جدول التحويلات (لا من زوهو)
  transfer_bank?: string;
  // تحويل من تاريخ أقدم تحويل سجّله التطبيق أو بعده: ينتظر تحصيله. الأقدم للعرض وحده
  to_collect?: boolean;
}

interface ListResponse {
  customerpayments: ZohoPayment[];
  page_context?: { has_more_page?: boolean };
}

export interface Cheque {
  id: string;
  number: string;
  customer: string;
  // معرّف العميل في زوهو: لمعرفة مندوبه في إشعار الشيك المرفوض (src/notify.ts)
  customer_id?: string;
  amount: number;
  cheque_number: string;
  date: string;
  days: number;
  location: string;
  status: string;
  destination: string;
  account: string;
  invoices: string;
  // هل للدفعة مرفق في زوهو (صورة الشيك عادةً)
  has_image?: boolean;
  // حالة قفل الإيداع في التطبيق، إن وُجد
  lock?: string;
  // حالة قفل التحصيل اليدوي (قيد التنفيذ أو غير معروف)، للشيكات المودعة
  clock?: string;
  // العهدة: من يحمل الشيك، للشيكات في الحوزة. تُضاف في كل طلب، لا تُخزَّن
  custody?: CustodyInfo;
  // «لي»: الشيك في عهدة المستخدم (أو سُلّم إليه)، أو عميله من عملاء رمز مندوبه. لتصفية التنبيهات للمندوب
  own?: boolean;
  // أودعه المستخدم نفسه من التطبيق: لقسم «أودعتها وتنتظر البنك» في شاشته
  by_me?: boolean;
  // تاريخ الإيداع في البنك، للشيكات المودعة
  deposit_date?: string;
  // أيام منذ الإيداع دون تحصيل
  deposit_days?: number;
  // تحويل بنكي من عميل: اسم البنك. ليس شيكاً: في all ما ينتظر تحصيله وحده، والباقي في other_transfers
  transfer?: string;
  // للمدير: تاريخ إشعار بنك AGB الذي ذكره ولم يُحصَّل به آلياً (تحويل مقترح، أو شيك يحتاج مراجعة)
  bank_seen?: string;
  // الشيك المظهّر: اسم المورد الذي سُلّم له، ومعرّف دفعة المورد إن عُرفت (منذ 7/12/2026، بطلب ZEKRI)
  vendor?: string;
  vp?: string;
}

interface Section {
  items: Cheque[];
  count: number;
  total: number;
}

// التنبيهات تعوّض ما كان يصل عبر تيليجرام. كل تنبيه يشير إلى شيك في قائمة all.
export type AlertKind = 'rejected' | 'late' | 'collect_late' | 'endorse_incomplete' | 'wrong_account' | 'unknown_lock' | 'box' | 'fiscal' | 'handover';
export interface ChequeAlert {
  kind: AlertKind;
  id: string;
  text?: string;
}
// تنبيهات تخص المدير وحده
const ADMIN_ONLY: AlertKind[] = ['box', 'fiscal', 'unknown_lock'];

export interface ChequesView {
  generated_at: string;
  today: string;
  waiting: { count: number; total: number };
  rejected: Section;
  agb_in_hand: Section;
  rostomia_in_hand: Section;
  no_destination: Section;
  agb_pending_collection: Section;
  agb_recent: Section;
  // آخر ما سُلّم للرستمية (في الجزائر أو قسنطينة): إيداع في حساب الرستمية، يُتراجع عنه من صفحة الشيك
  rostomia_recent: Section;
  // كل الشيكات بكل حالاتها، الأحدث أولاً، للبحث وصفحة التنبيهات
  all: Cheque[];
  // التحويلات البنكية من العملاء التي ليست في all (المحصّلة وما سُجّل قبل التطبيق)، لقائمة «واردة» وحدها
  // (منذ 23/12/2026، بطلب ZEKRI). منفصلة حتى لا تدخل في التنبيهات والإشعارات والتحصيل
  other_transfers: Cheque[];
  alerts: ChequeAlert[];
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00Z');
  const b = Date.parse(to + 'T00:00:00Z');
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export async function fetchAllChequePayments(env: Env): Promise<ZohoPayment[]> {
  const all: ZohoPayment[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await zohoGet<ListResponse>(env, '/customerpayments', {
      filter_by: 'PaymentMode.Check',
      per_page: 200,
      page,
    });
    all.push(...(data.customerpayments || []));
    if (!data.page_context?.has_more_page) return all;
  }
  // لا نعرض أرقاماً ناقصة على أنها كاملة
  throw new HttpError(502, 'عدد الشيكات أكبر من المتوقع. راجع المطوّر.');
}

// كل التحويلات البنكية من العملاء (منذ 23/12/2026، بطلب ZEKRI)، لقائمة «واردة». وما ينتظر تحصيله منها
// (to_collect، منذ 24/11/2026) من تاريخ أقدم تحويل سجّله التطبيق: الأقدم سُجّل في زوهو قبل التحصيل من التطبيق.
export async function fetchTransferPayments(env: Env): Promise<ZohoPayment[]> {
  const first = await env.DB.prepare("SELECT MIN(date) AS d FROM transfers WHERE state IN ('done', 'unknown') AND payment_id IS NOT NULL")
    .first<{ d: string | null }>();
  const since = first?.d && /^\d{4}-\d{2}-\d{2}$/.test(first.d) ? first.d : '';
  const all: ZohoPayment[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await zohoGet<ListResponse>(env, '/customerpayments', {
      filter_by: 'PaymentMode.BankTransfer', per_page: 200, page,
    });
    all.push(...(data.customerpayments || []));
    if (!data.page_context?.has_more_page) {
      for (const p of all) p.to_collect = !!since && p.date >= since;
      return withTransferBanks(env, all);
    }
  }
  throw new HttpError(502, 'عدد التحويلات أكبر من المتوقع. راجع المطوّر.');
}

// منذ 25/11/2026 التحويل في الحوزة ومودع في البنك، والقائمة لا تذكر البنك: نأخذه من جدول التحويلات.
// التحويل في الحوزة الذي لم يسجّله التطبيق لا بنك له هنا، فيُعرض في «واردة» بوجهته ولا يدخل في التحصيل
async function withTransferBanks(env: Env, list: ZohoPayment[]): Promise<ZohoPayment[]> {
  const inHand = list.filter((p) => p.account_id === ACCOUNT_CHEQUES_IN_HAND);
  if (!inHand.length) return list;
  const { results } = await env.DB.prepare("SELECT payment_id, bank FROM transfers WHERE state IN ('done', 'unknown') AND payment_id IS NOT NULL")
    .all<{ payment_id: string; bank: string }>();
  const banks = new Map((results || []).map((r) => [r.payment_id, TRANSFER_BANKS[r.bank]?.label || '']));
  for (const p of inHand) p.transfer_bank = banks.get(p.payment_id) || undefined;
  return list;
}

function section(items: Cheque[]): Section {
  const total = Math.round(items.reduce((s, c) => s + c.amount, 0) * 100) / 100;
  return { items, count: items.length, total };
}

const oldestFirst = (a: Cheque, b: Cheque) => b.days - a.days || b.amount - a.amount;

const TRANSFER_BANK_BY_ACCOUNT = new Map(Object.values(TRANSFER_BANKS).map((b) => [b.account, b.label]));

export function buildView(payments: ZohoPayment[], today: string, transfers: ZohoPayment[] = []): ChequesView {
  const toCheque = (p: ZohoPayment): Cheque => ({
    id: p.payment_id,
    number: p.payment_number || '',
    customer: p.customer_name,
    customer_id: p.customer_id,
    amount: Number(p.amount) || 0,
    cheque_number: chequeNumber(p.cf_n_cheque || p.check_details?.check_number || p.reference_number),
    date: p.date,
    days: Math.max(0, daysBetween(p.date, today)),
    location: LOCATIONS[(p.location_name || '').toUpperCase()] || p.location_name || '',
    status: (p.cf_5d7197 || '').trim(),
    destination: (p.cf_d_pos_vers || '').trim(),
    account: (p.account_name || '').trim(),
    invoices: (p.invoice_numbers || '').trim(),
    has_image: !!p.has_attachment,
    deposit_date: fieldDate(p as unknown as Record<string, unknown>) || undefined,
  });

  const rejected: Cheque[] = [];
  const agbInHand: Cheque[] = [];
  const rostomiaInHand: Cheque[] = [];
  const noDest: Cheque[] = [];
  const agbPending: Cheque[] = [];
  const agbRecent: { c: Cheque; t: string }[] = [];
  const rostomiaRecent: { c: Cheque; t: string }[] = [];
  const all: { c: Cheque; t: string }[] = [];
  const alerts: ChequeAlert[] = [];

  for (const p of payments) {
    const c = toCheque(p);
    const inHandCIH = c.status === STATUS.IN_HAND && p.account_id === ACCOUNT_CHEQUES_IN_HAND;
    all.push({ c, t: p.date + (p.last_modified_time || '') });

    if (c.status === STATUS.REJECTED) rejected.push(c);
    if (inHandCIH && c.destination === DEST.AGB) agbInHand.push(c);
    if (inHandCIH && c.destination === DEST.ROSTOMIA) rostomiaInHand.push(c);
    if (inHandCIH && !c.destination) noDest.push(c);
    if (c.status === STATUS.DEPOSITED && c.destination === DEST.AGB) agbPending.push(c);
    if ((c.status === STATUS.DEPOSITED || c.status === STATUS.COLLECTED) && c.destination === DEST.AGB) {
      agbRecent.push({ c, t: p.last_modified_time || p.date });
    }
    if ((c.status === STATUS.DEPOSITED || c.status === STATUS.COLLECTED) && c.destination === DEST.ROSTOMIA) {
      rostomiaRecent.push({ c, t: p.last_modified_time || p.date });
    }

    // التنبيهات: فقط للشيكات التي ما زالت في دورة حياتها
    if (c.status === STATUS.REJECTED) alerts.push({ kind: 'rejected', id: c.id });
    const active = c.status === STATUS.IN_HAND || c.status === STATUS.DEPOSITED || c.status === '';
    if (!active) continue;
    const wrong = wrongAccountText(p.account_id, c.account, c.destination);
    if (wrong) alerts.push({ kind: 'wrong_account', id: c.id, text: wrong });
    // مسجّل لمورد في حساب الشيكات المظهّرة، ولم تُنشأ دفعة المورد بعد
    if (c.status === STATUS.IN_HAND && p.account_id === ACCOUNT_ENDORSED && c.destination === 'Autre Fournisseur') {
      alerts.push({ kind: 'endorse_incomplete', id: c.id });
    }
    const box = (p.cf_51a7f5 || '').trim();
    if (box) alerts.push({ kind: 'box', id: c.id, text: box });
    const fiscal = (p.cf_023de7 || '').trim();
    if (fiscal.startsWith('✖')) alerts.push({ kind: 'fiscal', id: c.id, text: fiscal.replace(/^✖\s*/, '') });
  }

  // التحويل المودع في البنك ينتظر تحصيله مع الشيكات، وغيره للعرض في «واردة»
  const otherTransfers: { c: Cheque; t: string }[] = [];
  for (const p of transfers) {
    const bank = TRANSFER_BANK_BY_ACCOUNT.get(p.account_id) || (p.account_id === ACCOUNT_CHEQUES_IN_HAND ? p.transfer_bank : '');
    if (p.payment_mode && p.payment_mode !== 'Bank Transfer') continue;
    const c = toCheque(p);
    c.transfer = bank || transferFallback(c.destination);
    c.cheque_number = '';
    if (!bank || !p.to_collect || c.status !== STATUS.DEPOSITED) {
      otherTransfers.push({ c, t: p.date + (p.last_modified_time || '') });
      continue;
    }
    // في الحوزة: تاريخ إيداعه من الحقل. في البنك مباشرة (الشكل القديم): يوم وصوله
    c.deposit_date = c.deposit_date || c.date;
    agbPending.push(c);
    all.push({ c, t: p.date + (p.last_modified_time || '') });
  }

  [rejected, agbInHand, rostomiaInHand, noDest, agbPending].forEach((l) => l.sort(oldestFirst));
  // لا يوجد تاريخ إيداع في القائمة، فنرتّب بآخر تعديل للدفعة كأقرب مؤشر
  agbRecent.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));
  rostomiaRecent.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));
  all.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));
  otherTransfers.sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));

  const waitingItems = [...agbInHand, ...rostomiaInHand, ...noDest];
  const waiting = section(waitingItems);

  return {
    generated_at: new Date().toISOString(),
    today,
    waiting: { count: waiting.count, total: waiting.total },
    rejected: section(rejected),
    agb_in_hand: section(agbInHand),
    rostomia_in_hand: section(rostomiaInHand),
    no_destination: section(noDest),
    agb_pending_collection: section(agbPending),
    agb_recent: section(agbRecent.slice(0, 5).map((x) => x.c)),
    rostomia_recent: section(rostomiaRecent.slice(0, 5).map((x) => x.c)),
    all: all.map((x) => x.c),
    other_transfers: otherTransfers.map((x) => x.c),
    alerts,
  };
}

// اسم المورد على الشيك المظهّر: من دفعة المورد في زوهو، وإلا من تظهير التطبيق.
// تعذّر قراءة دفعات الموردين لا يوقف قسم الشيكات: تبقى البطاقات دون اسم المورد
async function fillVendors(env: Env, all: Cheque[], payments: ZohoPayment[]): Promise<void> {
  const endorsed = all.filter((c) => c.status === STATUS.ENDORSED);
  if (!endorsed.length) return;
  const links = new Map(payments.map((p) => [p.payment_id, String(p.cf_a1dfce_unformatted || '').trim()]));
  try {
    const found = matchEndorsed(endorsed.map((c) => ({ id: c.id, amount: c.amount, cheque_number: c.cheque_number, link: links.get(c.id) || undefined })),
      await vendorCheques(env));
    for (const c of endorsed) {
      const o = found.get(c.id);
      if (o) { c.vendor = o.vendor || undefined; c.vp = o.id; }
    }
  } catch (e) {
    console.error('vendor cheques read failed', e instanceof HttpError ? e.status : e);
  }
  const app = await appEndorsements(env);
  for (const c of endorsed) if (!c.vendor && app.get(c.id)) c.vendor = app.get(c.id);
}

export async function getView(env: Env, refresh: boolean): Promise<ChequesView> {
  if (!refresh) {
    const cached = await cacheGet(env, CACHE_KEY);
    if (cached) return JSON.parse(cached) as ChequesView;
  }
  const today = todayAlgiers();
  const payments = await fetchAllChequePayments(env);
  const view = buildView(payments, today, await fetchTransferPayments(env));
  await fillVendors(env, view.all, payments);
  // تحصيل متأخر: مودع منذ أكثر من 7 أيام ولم يُحصَّل. لبنك AGB وحده بطلب ZEKRI،
  // لأن تحصيله يُسجَّل آلياً من رسائل البنك، أما الرستمية فلا تتحوّل إلى «محصّل».
  const deposited = view.all.filter((c) => c.status === STATUS.DEPOSITED);
  await fillDepositDates(env, deposited);
  for (const c of deposited) {
    if (!c.deposit_date) continue;
    c.deposit_days = Math.max(0, daysBetween(c.deposit_date, today));
    if ((c.destination === DEST.AGB || c.transfer) && c.deposit_days > COLLECT_LATE_DAYS) view.alerts.push({ kind: 'collect_late', id: c.id });
  }
  // الأقسام نسخ من all بعد التخزين، فنكمّل تاريخ الإيداع فيها أيضاً
  const byId = new Map(view.all.map((c) => [c.id, c]));
  for (const c of view.agb_pending_collection.items.concat(view.agb_recent.items, view.rostomia_recent?.items || [])) {
    const same = byId.get(c.id);
    if (same) { c.deposit_date = same.deposit_date; c.deposit_days = same.deposit_days; }
  }
  await cachePut(env, CACHE_KEY, JSON.stringify(view), CACHE_TTL);
  return view;
}

// القسم الذي يحتاجه كل عنوان (إذن كل قسم لكل موظف، 26/12/2026). هذه الوحدة تخدم ثلاثة أقسام: الشيكات والتحويلات والموردون.
// ما لا يُذكر هنا يحتاج «الشيكات». والصورة والتفاصيل تفحصان الدفعة نفسها أيضاً: شيك أم تحويل. وقراءة الصورة تفحص نوعها (register.ts)
const NEEDS: [RegExp, SectionId[]][] = [
  [/^\/?$/, ['cheques', 'transfers', 'vendors']],
  [/^\/register\/(options|read|orient)$/, ['cheques', 'transfers', 'vendors']],
  [/^\/(detail|image)\//, ['cheques', 'transfers']],
  [/^\/register\/(customers|preview)$/, ['cheques', 'transfers']],
  [/^\/(register\/transfer|transfers)(\/|$)/, ['transfers']],
  [/^\/(out|duty|vendor-transfers|register\/(out|vendors|vendor-transfer))(\/|$)/, ['vendors']],
];
// التحصيل اليدوي للمدير وحده، فلا يحتاج سطراً هنا
const needs = (subpath: string): SectionId[] => NEEDS.find(([re]) => re.test(subpath))?.[1] || ['cheques'];

const allowPayment = (user: User): AllowPayment => (p) => requireSection(user, isBankTransfer(p) ? 'transfers' : 'cheques');

// القائمة لمن لم يُفتح له أحد القسمين: لا شيكات لمن لا يرى الشيكات، ولا تحويلات لمن لا يرى التحويلات
function onlyOpen(view: ChequesView, user: User): ChequesView {
  const ok = { cheques: can(user, 'cheques'), transfers: can(user, 'transfers') };
  if (ok.cheques && ok.transfers) return view;
  const keep = (list: Cheque[] | undefined) => (list || []).filter((c) => (c.transfer ? ok.transfers : ok.cheques));
  const cut = (s: Section | undefined) => section(keep(s?.items));
  const all = keep(view.all);
  const ids = new Set(all.map((c) => c.id));
  return {
    ...view, all, other_transfers: keep(view.other_transfers), alerts: view.alerts.filter((a) => ids.has(a.id)),
    waiting: ok.cheques ? view.waiting : { count: 0, total: 0 },
    rejected: cut(view.rejected), agb_in_hand: cut(view.agb_in_hand), rostomia_in_hand: cut(view.rostomia_in_hand), no_destination: cut(view.no_destination),
    agb_pending_collection: cut(view.agb_pending_collection), agb_recent: cut(view.agb_recent), rostomia_recent: cut(view.rostomia_recent),
  };
}

export const chequesModule: AppModule = {
  id: 'cheques',
  title: 'الشيكات',
  roles: ['admin', 'rep'],
  allow: (user) => (['cheques', 'transfers', 'vendors'] as const).some((s) => can(user, s)),
  async handle(req, env, user, subpath) {
    requireSection(user, ...needs(subpath));
    if (req.method === 'GET' && (subpath === '' || subpath === '/')) {
      const refresh = new URL(req.url).searchParams.get('refresh') === '1';
      const view = onlyOpen(await getView(env, refresh), user);
      // الأقفال تُقرأ في كل طلب، لا من التخزين المؤقت
      const locks = await lockStates(env);
      const byId = new Map(view.all.map((c) => [c.id, c]));
      const depositable = [...view.agb_in_hand.items, ...view.rostomia_in_hand.items];
      for (const c of [...depositable, ...view.all]) if (locks[c.id]) c.lock = locks[c.id];
      await reconcileDoneLocks(env, depositable);
      for (const c of depositable) {
        const same = byId.get(c.id);
        if (same) same.lock = c.lock;
      }
      // التحصيل اليدوي للمدير: الشيك المقفل لا يُحدَّد في «بانتظار التحصيل»
      if (user.role === 'admin') {
        const clocks = await collectLocks(env);
        for (const c of [...view.agb_pending_collection.items, ...view.all]) if (clocks[c.id]) c.clock = clocks[c.id];
        const seen = await bankSeen(env);
        for (const c of view.agb_pending_collection.items) { const d = seen.get(c.id); if (d) c.bank_seen = d; }
      }
      for (const [id, state] of Object.entries(locks)) {
        if (state === 'unknown' && byId.has(id)) view.alerts.push({ kind: 'unknown_lock', id });
      }
      // العهدة للشيكات في الحوزة، وتنبيه لمن سُلّم إليه شيك ينتظر تأكيده
      const custody = await custodyMap(env, user);
      const inHand = [...view.agb_in_hand.items, ...view.rostomia_in_hand.items, ...view.no_destination.items, ...view.all];
      for (const c of inHand) {
        const k = c.status === STATUS.IN_HAND ? custody.get(c.id) : undefined;
        if (k) c.custody = k;
      }
      for (const c of view.all) {
        if (c.custody?.incoming) view.alerts.push({ kind: 'handover', id: c.id, text: c.custody.from || undefined });
      }
      // «لي» لصاحب رمز المندوب: عهدته وعملاؤه
      const own = normRep(user.rep_code);
      if (own) {
        const owners = await customerOwners(env);
        for (const c of [...inHand, ...view.agb_pending_collection.items, ...view.rejected.items]) {
          c.own = !!c.custody?.mine || !!c.custody?.incoming || (!!c.customer_id && owners.get(c.customer_id) === own);
        }
      }
      const { results: byMe } = await env.DB.prepare("SELECT payment_id FROM deposits WHERE user_id = ? AND state = 'done' ORDER BY started_at DESC LIMIT 500")
        .bind(user.id).all<{ payment_id: string }>();
      const mineIds = new Set(byMe.map((r) => r.payment_id));
      for (const c of [...view.agb_pending_collection.items, ...view.all]) if (mineIds.has(c.id)) c.by_me = true;
      const alerts = user.role === 'admin' ? view.alerts : view.alerts.filter((a) => !ADMIN_ONLY.includes(a.kind));
      return json({ ...view, alerts, late_days: (await getNotifySettings(env)).late_days, role: user.role, can_deposit: can(user, 'cheques') && canDeposit(env, user), can_register: canRegister(env, user), can_out: canEndorse(user) });
    }
    if (req.method === 'POST' && subpath === '/deposit') return handleDeposit(req, env, user);
    // التحصيل اليدوي لشيك ELONAC المودع في AGB وللتحويل البنكي المودع، للمدير وحده
    if (req.method === 'POST' && subpath === '/collect') return handleCollect(req, env, user);
    // العهدة: من يحمل الشيك. قاعدة التطبيق وحدها، لا زوهو
    if (req.method === 'GET' && subpath === '/custody/people') return custodyPeople(env, user);
    if (req.method === 'POST' && subpath === '/custody/batch') {
      return handleCustodyBatch(req, env, user, async (pid) => (await getView(env, false)).all.some((c) => c.id === pid && c.status === STATUS.IN_HAND));
    }
    if (req.method === 'POST' && subpath === '/custody') {
      return handleCustody(req, env, user, async (pid) => (await getView(env, false)).all.some((c) => c.id === pid && c.status === STATUS.IN_HAND));
    }
    // تسجيل شيك جديد
    if (req.method === 'GET' && subpath === '/register/options') return registerOptions(env, user);
    if (req.method === 'GET' && subpath === '/register/vendors') {
      return searchVendors(env, user, new URL(req.url).searchParams.get('q') || '');
    }
    if (req.method === 'POST' && subpath === '/endorse') return handleEndorse(req, env, user);
    // الشيكات الصادرة لموردين: قراءة فقط، للمدير ولمن أذن له
    if (req.method === 'GET' && subpath === '/out') return handleOutList(req, env, user, async () => (await getView(env, false)).all);
    if (req.method === 'GET' && subpath === '/out/month') return handleOutMonth(env, user);
    // شيك الشركة الصادر بعد تسجيله: تفاصيله وتعديله وحذفه (outedit.ts)
    if (req.method === 'POST' && subpath === '/out/edit/preview') return handleOutEditPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/out/edit') return handleOutEdit(req, env, user);
    if (req.method === 'POST' && subpath === '/out/delete') return handleOutDelete(req, env, user);
    const out = subpath.match(/^\/out\/(\d{10,25})$/);
    if (req.method === 'GET' && out) return handleOutDetail(env, user, out[1]);
    const outImg = subpath.match(/^\/out\/image\/(\d{10,25})(\/rotation)?$/);
    if (req.method === 'GET' && outImg) {
      if (!canEndorse(user)) throw new HttpError(403, 'شيكات الشركة للموردين تحتاج إذن المدير.');
      return outImg[2] ? handleImageRotation(env, outImg[1], 'vendorpayments') : handleChequeImage(env, outImg[1], 'vendorpayments');
    }
    if (req.method === 'POST' && subpath === '/undo') return handleUndo(req, env, user);
    if (req.method === 'POST' && subpath === '/edit/preview') return handleEditPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/edit') return handleEdit(req, env, user);
    if (req.method === 'POST' && subpath === '/endorse/preview') return handleBillsPreview(req, env, user);
    if (req.method === 'GET' && subpath === '/register/customers') {
      return searchCustomers(env, user, new URL(req.url).searchParams.get('q') || '');
    }
    if (req.method === 'POST' && subpath === '/register/read') return handleRead(req, env, user);
    if (req.method === 'POST' && subpath === '/register/orient') return handleOrient(req, env, user);
    if (req.method === 'POST' && subpath === '/register/preview') return handlePreview(req, env, user);
    if (req.method === 'POST' && subpath === '/register') return handleRegister(req, env, user);
    if (req.method === 'POST' && subpath === '/register/out/preview') return handleOutPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/register/out') return handleOutCheque(req, env, user);
    // شيك الضرائب وكناس: مصروف من حساب البنك (dutycheque.ts)
    if (req.method === 'POST' && subpath === '/duty/preview') return handleDutyPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/duty') return handleDuty(req, env, user);
    if (req.method === 'POST' && subpath === '/duty/act') return handleDutyAct(req, env, user);
    if (req.method === 'GET' && subpath === '/duty/photo') return dutyPhoto(env, user, new URL(req.url).searchParams.get('id') || '');
    // التحويل البنكي من عميل: في الحوزة ثم إيداع فوري في البنك (transfer.ts)
    if (req.method === 'POST' && subpath === '/register/transfer') return handleTransfer(req, env, user);
    if (req.method === 'GET' && subpath === '/transfers') return listTransfers(env, user);
    if (req.method === 'POST' && subpath === '/transfers/undo') return handleTransferUndo(req, env, user);
    // التحويل البنكي إلى مورد: دفعة مورد من حساب البنك (vendortransfer.ts)
    if (req.method === 'POST' && subpath === '/register/vendor-transfer/preview') return handleVendorTransferPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/register/vendor-transfer') return handleVendorTransfer(req, env, user);
    if (req.method === 'GET' && subpath === '/vendor-transfers') return listVendorTransfers(env, user);
    if (req.method === 'POST' && subpath === '/vendor-transfers/undo') return handleVendorTransferUndo(req, env, user);
    const img = subpath.match(/^\/image\/(\d{10,25})$/);
    if (req.method === 'GET' && img) return handleChequeImage(env, img[1], 'customerpayments', allowPayment(user));
    const rot = subpath.match(/^\/image\/(\d{10,25})\/rotation$/);
    if (req.method === 'GET' && rot) return handleImageRotation(env, rot[1], 'customerpayments', allowPayment(user));
    const det = subpath.match(/^\/detail\/(\d{10,25})$/);
    if (req.method === 'GET' && det) return handleChequeDetail(env, user, det[1]);
    throw new HttpError(404, 'غير موجود.');
  },
};
