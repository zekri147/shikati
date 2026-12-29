import type { Env, User } from '../env';
import { HttpError, json } from '../http';
import { cacheGet, cachePut, zohoGet } from '../zoho';
import { ACCOUNT_ENDORSED, todayAlgiers } from './constants';
import { canEndorse } from './endorse';
import { dutyList } from './dutycheque';
import { OUT_BANKS } from './outcheque';

// الشيكات الصادرة لموردين، قراءة فقط (بطلب ZEKRI يوم 7/12/2026): دفعات الموردين بطريقة «شيك»،
// شيكات الشركة من حسابات البنوك، وشيكات العملاء المظهّرة من حساب الشيكات المظهّرة.
// ومنذ 23/12/2026 (بطلب ZEKRI) دفعات الموردين بطريقة «تحويل بنكي» أيضاً، ما سجّله التطبيق وما سُجّل في زوهو.
// منها أيضاً اسم المورد على بطاقة الشيك المظهّر، لأن قائمة دفعات العملاء في زوهو لا تحمل سجل الدفعة.

export const VENDOR_CHEQUES_KEY = 'vendor_cheques_v2';
const CACHE_TTL = 120;
const MAX_PAGES = 20;

interface ZohoVendorPayment {
  payment_id: string;
  vendor_id?: string;
  vendor_name?: string;
  amount?: number;
  // المبلغ بالدينار، لدفعة مورد بعملة أجنبية
  bcy_amount?: number;
  currency_code?: string;
  date?: string;
  payment_mode?: string;
  reference_number?: string;
  paid_through_account_id?: string;
  paid_through_account_name?: string;
  location_name?: string;
  has_attachment?: boolean;
  last_modified_time?: string;
  cf_n_cheque?: string;
  cf_5d7197?: string;
  cf_c3f811?: string;
  cf_c3f811_unformatted?: string;
}

// شيك صادر كما يصل إلى الواجهة
export interface OutCheque {
  id: string;
  vendor: string;
  amount: number;
  date: string;
  cheque_number: string;
  // company: شيك الشركة من حساب البنك. endorsed: شيك عميل مظهّر. transfer: تحويل بنكي إلى المورد
  // duty: شيك ضرائب أو كناس، من جدول التطبيق (dutycheque.ts)
  kind: 'company' | 'endorsed' | 'transfer' | 'duty';
  // اسم البنك لشيك الشركة وللتحويل (أو اسم الحساب في زوهو إن لم يكن من البنوك الثلاثة)
  bank: string;
  status: string;
  location: string;
  // للمظهّر: العميل صاحب الشيك ومعرّف دفعته في زوهو إن عُرفت، فتُفتح صفحة الشيك
  customer?: string;
  cheque_id?: string;
  // داخلي للمطابقة: معرّف سجل الشيك الوارد (cf_c3f811)، لا يُرسل إلى الواجهة
  link?: string;
}

const LOCATIONS: Record<string, string> = { ALGER: 'الجزائر', 'EL EULMA': 'العلمة' };
const BANK_BY_ACCOUNT = new Map(Object.values(OUT_BANKS).map((b) => [b.account, b.label]));
const str = (v: unknown) => String(v ?? '').trim();
export const chequeDigits = (v: unknown) => str(v).replace(/\D/g, '').replace(/^0+/, '');

const TRANSFER_MODE = 'Bank Transfer';

function toTransfer(p: ZohoVendorPayment): OutCheque {
  const foreign = !!p.currency_code && p.currency_code !== 'DZD';
  return {
    id: str(p.payment_id),
    vendor: str(p.vendor_name),
    amount: Number(foreign ? p.bcy_amount : p.amount) || 0,
    date: str(p.date),
    cheque_number: '',
    kind: 'transfer',
    bank: BANK_BY_ACCOUNT.get(str(p.paid_through_account_id)) || str(p.paid_through_account_name),
    status: '',
    location: LOCATIONS[str(p.location_name).toUpperCase()] || str(p.location_name),
  };
}

function toOut(p: ZohoVendorPayment): OutCheque | null {
  const account = str(p.paid_through_account_id);
  const endorsed = account === ACCOUNT_ENDORSED;
  const bank = BANK_BY_ACCOUNT.get(account);
  if (!endorsed && !bank) return null;
  const digits = chequeDigits(p.cf_n_cheque) || (/^\d{1,7}$/.test(str(p.reference_number)) ? chequeDigits(p.reference_number) : '');
  // «CHQ-0459011 - EURL HOUSE FIX»: اسم العميل بعد الشرطة، لشيك مظهّر لم تُعرف دفعته
  const linkText = str(p.cf_c3f811);
  const dash = linkText.indexOf(' - ');
  return {
    id: str(p.payment_id),
    vendor: str(p.vendor_name),
    amount: Number(p.amount) || 0,
    date: str(p.date),
    cheque_number: digits ? digits.padStart(7, '0') : '',
    kind: endorsed ? 'endorsed' : 'company',
    bank: bank || '',
    status: str(p.cf_5d7197),
    location: LOCATIONS[str(p.location_name).toUpperCase()] || str(p.location_name),
    customer: endorsed && dash > 0 ? linkText.slice(dash + 3).trim() : undefined,
    link: endorsed ? str(p.cf_c3f811_unformatted) || undefined : undefined,
  };
}

async function fetchVendorPayments(env: Env, filter: string): Promise<ZohoVendorPayment[]> {
  const all: ZohoVendorPayment[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await zohoGet<{ vendorpayments?: ZohoVendorPayment[]; page_context?: { has_more_page?: boolean } }>(env, '/vendorpayments', {
      filter_by: filter, per_page: 200, page,
    });
    all.push(...(data.vendorpayments || []));
    if (!data.page_context?.has_more_page) return all;
  }
  throw new HttpError(502, 'عدد دفعات الموردين أكبر من المتوقع. راجع المطوّر.');
}

// كل الشيكات والتحويلات الصادرة، الأحدث أولاً. تُخزَّن دقيقتين، ويشترك فيها قسم الشيكات (اسم المورد) وقائمة الصادرة
export async function vendorCheques(env: Env, refresh = false): Promise<OutCheque[]> {
  if (!refresh) {
    const cached = await cacheGet(env, VENDOR_CHEQUES_KEY);
    if (cached) return JSON.parse(cached) as OutCheque[];
  }
  const [cheques, transfers] = await Promise.all([
    fetchVendorPayments(env, 'PaymentMode.Check'), fetchVendorPayments(env, 'PaymentMode.BankTransfer'),
  ]);
  const all = [
    ...cheques.map(toOut).filter((o): o is OutCheque => !!o),
    ...transfers.filter((p) => !p.payment_mode || p.payment_mode === TRANSFER_MODE).map(toTransfer),
  ];
  all.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  await cachePut(env, VENDOR_CHEQUES_KEY, JSON.stringify(all), CACHE_TTL);
  return all;
}

// شيك العميل المظهّر ودفعة المورد التي سُلّم بها: بالربط بسجل الشيك الوارد، وإلا برقم الشيك والمبلغ معاً
// إن طابقا دفعة واحدة فقط (كما في التراجع، undo.ts)
export interface EndorsedCheque { id: string; amount: number; cheque_number: string; link?: string }
export function matchEndorsed(cheques: EndorsedCheque[], outs: OutCheque[]): Map<string, OutCheque> {
  const endorsed = outs.filter((o) => o.kind === 'endorsed');
  const byLink = new Map(endorsed.filter((o) => o.link).map((o) => [o.link as string, o]));
  const res = new Map<string, OutCheque>();
  const used = new Set<string>();
  for (const c of cheques) {
    const o = c.link ? byLink.get(c.link) : undefined;
    if (o) { res.set(c.id, o); used.add(o.id); }
  }
  for (const c of cheques) {
    if (res.has(c.id)) continue;
    const chq = chequeDigits(c.cheque_number);
    if (!chq) continue;
    const hits = endorsed.filter((o) => !used.has(o.id) && chequeDigits(o.cheque_number) === chq && Math.abs(o.amount - c.amount) < 0.005);
    if (hits.length === 1) { res.set(c.id, hits[0]); used.add(hits[0].id); }
  }
  return res;
}

// المظهّر الذي لم تُعرف دفعة مورده: من جدول التظهيرات في التطبيق، إن تمّ التظهير منه
export async function appEndorsements(env: Env): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare("SELECT payment_id, vendor FROM endorsements WHERE state = 'done' AND vendor IS NOT NULL")
    .all<{ payment_id: string; vendor: string }>();
  return new Map((results || []).map((r) => [r.payment_id, r.vendor]));
}

// ما دُفع هذا الشهر، لسطر «للموردين» في الرئيسية: الرقم نفسه في رأس شاشته (outlist.tsx)
export async function handleOutMonth(env: Env, user: User): Promise<Response> {
  if (!canEndorse(user)) throw new HttpError(403, 'قائمة الشيكات الصادرة للمدير ولمن أذن له بدفعات الموردين.');
  const [outs, duties] = await Promise.all([vendorCheques(env), dutyList(env, user)]);
  const month = todayAlgiers().slice(0, 7);
  const items = [...outs, ...duties].filter((o) => o.date.slice(0, 7) === month);
  return json({ count: items.length, total: Math.round(items.reduce((t, o) => t + o.amount, 0) * 100) / 100 });
}

// قائمة الشيكات الصادرة: للمدير ولمن أذن له بدفعات الموردين.
// cheques: شيكات العملاء المظهّرة كما ربطها قسم الشيكات بدفعة المورد (vp)، فتُفتح صفحة الشيك من القائمة
export async function handleOutList(req: Request, env: Env, user: User, cheques: () => Promise<{ id: string; customer: string; vp?: string }[]>): Promise<Response> {
  if (!canEndorse(user)) throw new HttpError(403, 'قائمة الشيكات الصادرة للمدير ولمن أذن له بدفعات الموردين.');
  const refresh = new URL(req.url).searchParams.get('refresh') === '1';
  const [outs, duties] = await Promise.all([vendorCheques(env, refresh), dutyList(env, user)]);
  const byVp = new Map((await cheques()).filter((c) => c.vp).map((c) => [c.vp as string, c]));
  const items = outs.map(({ link: _link, ...o }) => {
    const c = byVp.get(o.id);
    return c ? { ...o, cheque_id: c.id, customer: c.customer } : o;
  });
  const all = [...items, ...duties].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return json({ generated_at: new Date().toISOString(), items: all });
}
