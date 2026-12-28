import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoGet, zohoRequest, zohoUpload, ZohoTimeout } from '../zoho';
import { audit } from '../audit';
import { ACCOUNT_ENDORSED, LOCATIONS, todayAlgiers } from './constants';
import { chequeNumber, isoDate } from './fields';
import { parseImage } from './ocr';
import { decodeBase64 } from './register';
import { canEndorse, type BillLine } from './endorse';
import { bankBalance, OUT_BANKS } from './outcheque';
import { dutyTaken } from './dutynumber';
import { VENDOR_CHEQUES_KEY } from './outgoing';
import { vendorTransferForDetail } from './vendortransfer';

// شيك الشركة الصادر لمورد بعد تسجيله: تفاصيله وتعديله وحذفه، بموافقة ZEKRI يوم 23/12/2026.
// التعديل: الرقم والمبلغ والتاريخ والبنك والموقع والصورة. المورد لا يُعدَّل: يُحذف الشيك ويُسجَّل من جديد.
// المدير لأي شيك، حتى ما سُجّل قبل التطبيق، والمأذون له بدفعة المورد لما سجّله هو من التطبيق.
// يُمنعان إن كانت الدفعة مطابقة مع كشف البنك، أو لها استرداد، أو كانت عملية سابقة عليها لم تُحسم.
// القواعد نفسها: قفل قبل القراءة والكتابة (out_cheque_ops)، ولا إعادة تلقائية بعد الإرسال.

const ID_RE = /^\d{10,25}$/;
const CHEQUE_RE = /^\d{7}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface PaymentBill {
  bill_id?: string; bill_payment_id?: string; bill_number?: string; date?: string;
  amount_applied?: number; balance?: number; is_opening_balance?: boolean; tax_amount_withheld?: number;
}
interface VendorPayment {
  payment_id: string;
  payment_number?: string;
  payment_mode?: string;
  vendor_id?: string;
  vendor_name?: string;
  amount?: number;
  balance?: number;
  date?: string;
  description?: string;
  reference_number?: string;
  paid_through_account_id?: string;
  paid_through_account_name?: string;
  location_name?: string;
  currency_code?: string;
  exchange_rate?: number;
  bank_charges?: number;
  created_by_name?: string;
  last_modified_time?: string;
  bills?: PaymentBill[];
  documents?: { document_id?: string; file_type?: string }[];
  vendorpayment_refunds?: unknown[];
  imported_transactions?: unknown[];
  custom_field_hash?: Record<string, string>;
}
interface Row { request_id: string; state: string; user_id: number | null; display_name: string | null }

const str = (v: unknown) => String(v ?? '').trim();
const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const version = (p: VendorPayment) => str(p.last_modified_time);
const bankKeyOf = (p: VendorPayment) => Object.keys(OUT_BANKS).find((k) => OUT_BANKS[k].account === str(p.paid_through_account_id)) || '';
// رقم الشيك في زوهو حقل رقمي، فيفقد الأصفار الأولى
const numberOf = (p: VendorPayment) => {
  const n = chequeNumber(p.custom_field_hash?.cf_n_cheque) || (/^\d{1,7}$/.test(str(p.reference_number)) ? str(p.reference_number) : '');
  return /^\d{1,7}$/.test(n) ? n.padStart(7, '0') : n;
};

function requireVendorPay(user: User) {
  if (!canEndorse(user)) throw new HttpError(403, 'شيكات الشركة للموردين تحتاج إذن المدير.');
}

// قراءة الدفعة والتأكد أنها شيك من أحد بنوك الشركة. null: حُذفت من زوهو
// transfers: صفحة التفاصيل وحدها تقبل التحويل البنكي أيضاً. التعديل والحذف هنا للشيك وحده
async function readPayment(env: Env, pid: string, transfers = false): Promise<VendorPayment | null> {
  let r;
  try {
    r = await zohoRequest<{ vendorpayment?: VendorPayment }>(env, 'GET', `/vendorpayments/${pid}`, { timeoutMs: 15_000 });
  } catch (e) {
    if (e instanceof ZohoTimeout) throw new HttpError(504, 'زوهو لم يرد. لم يتغيّر شيء.');
    throw e;
  }
  if (r.status === 404 || r.data?.code === 1002) return null;
  const p = r.data?.vendorpayment;
  if (!r.data || r.data.code !== 0 || !p) throw new HttpError(502, 'تعذّرت قراءة الشيك من زوهو. لم يتغيّر شيء.');
  if (str(p.paid_through_account_id) === ACCOUNT_ENDORSED) {
    throw new HttpError(409, 'هذا شيك زبون مظهّر، لا شيك من الشركة. افتح صفحة شيك الزبون للتراجع عن تظهيره.');
  }
  if (transfers && str(p.payment_mode) === 'Bank Transfer') return p;
  if (str(p.payment_mode) !== 'Check' || !bankKeyOf(p)) throw new HttpError(409, 'هذه الدفعة ليست شيكاً من أحد بنوك الشركة. راجعها في زوهو.');
  return p;
}

// سطر التسجيل من التطبيق: بمعرّف الدفعة، أو بالبنك والرقم للتسجيل المنقطع الذي لم يصلنا معرّف دفعته
async function findRow(env: Env, p: VendorPayment): Promise<Row | null> {
  return env.DB.prepare(
    "SELECT request_id, state, user_id, display_name FROM out_cheques WHERE state != 'failed' AND " +
    '(vendor_payment_id = ?1 OR (vendor_payment_id IS NULL AND bank = ?2 AND cheque_number = ?3)) ORDER BY vendor_payment_id IS NULL LIMIT 1',
  ).bind(p.payment_id, bankKeyOf(p), numberOf(p)).first<Row>();
}

// التسجيل الذي حُسم بعد انقطاع لا يحمل معرّف دفعته: يُكتب قبل أي عملية، فيجده الحسم اللاحق
const bindRow = (env: Env, row: Row | null, pid: string) => (row
  ? env.DB.prepare('UPDATE out_cheques SET vendor_payment_id = ? WHERE request_id = ? AND vendor_payment_id IS NULL').bind(pid, row.request_id).run() : null);

const UNSETTLED = 'عملية سابقة على هذا الشيك لم تُعرف نتيجتها. يحسمها المدير في «الإدارة»، ثم «التحقق».';

// سبب منع التعديل والحذف معاً، أو null
function blocker(user: User, p: VendorPayment, row: Row | null): string | null {
  if (user.role !== 'admin' && row?.user_id !== user.id) return 'تعدّل وتحذف ما سجّلته أنت من التطبيق فقط. اطلب ذلك من المدير.';
  if (row && row.state !== 'done') return UNSETTLED;
  if ((p.imported_transactions || []).length) return 'الشيك مطابَق مع كشف البنك، فلا يُعدَّل ولا يُحذف من التطبيق.';
  if ((p.vendorpayment_refunds || []).length) return 'للدفعة استرداد مسجّل في زوهو، فلا تُعدَّل ولا تُحذف من التطبيق.';
  return null;
}

// GET /out/{id}: تفاصيل شيك الشركة، لكل من يرى قائمة «صادرة»
export async function handleOutDetail(env: Env, user: User, pid: string): Promise<Response> {
  requireVendorPay(user);
  const p = await readPayment(env, pid, true);
  if (!p) throw new HttpError(404, 'هذه الدفعة غير موجودة في زوهو. ربما حُذفت.');
  const transfer = str(p.payment_mode) === 'Bank Transfer';
  const [row, op, history] = await Promise.all([
    transfer ? null : findRow(env, p),
    env.DB.prepare("SELECT kind, state FROM out_cheque_ops WHERE payment_id = ? AND state IN ('pending', 'unknown')").bind(pid).first<{ kind: string; state: string }>(),
    user.role === 'admin' ? env.DB.prepare(
      'SELECT at, username, action, result, details FROM audit_log WHERE target >= ? AND target < ? ORDER BY id DESC LIMIT 20',
    ).bind(`${pid} /`, `${pid} 0`).all().then((r) => r.results) : [],
  ]);
  const vt = transfer ? await vendorTransferForDetail(env, user, pid, p) : null;
  const why = vt ? vt.blocker : blocker(user, p, row) || (op ? UNSETTLED : null);
  const bank = bankKeyOf(p);
  // دفعة المورد بعملة أجنبية (سُجّلت في زوهو): المبالغ بالدينار بسعر صرف الدفعة، والمبلغ الأصلي معها
  const code = str(p.currency_code);
  const foreign = !!code && code !== 'DZD';
  const dzd = (v: unknown) => (foreign ? cents((Number(v) || 0) * (Number(p.exchange_rate) || 0)) / 100 : Number(v) || 0);
  const loc = str(p.location_name).toUpperCase();
  return json({
    id: pid,
    vendor: str(p.vendor_name),
    transfer,
    reference: transfer ? str(p.reference_number) : '',
    foreign: foreign ? { amount: Number(p.amount) || 0, currency: code } : null,
    amount: dzd(p.amount),
    unused: dzd(p.balance),
    date: isoDate(p.date),
    cheque_number: transfer ? '' : numberOf(p),
    bank,
    bank_label: OUT_BANKS[bank]?.label || str(p.paid_through_account_name),
    location_key: loc,
    location: LOCATIONS[loc]?.label || str(p.location_name),
    status: str(p.custom_field_hash?.cf_5d7197),
    has_image: (p.documents || []).some((x) => /^(jpe?g|png|webp|gif|heic)$/i.test(str(x.file_type))),
    version: version(p),
    number: str(p.payment_number),
    recorded_by: vt?.by || row?.display_name || str(p.created_by_name),
    description: str(p.description),
    bills: (p.bills || []).map((b) => ({
      number: b.is_opening_balance ? 'رصيد افتتاحي' : str(b.bill_number), date: isoDate(b.date), applied: dzd(b.amount_applied), balance: dzd(b.balance),
    })),
    unsettled: !!op || (!!row && row.state !== 'done'),
    blocker: why,
    // سجل «فاتورة الشيك» في زوهو (CHQ-OUT) لا يحذفه حذف الدفعة
    linked_record: str(p.custom_field_hash?.cf_a1dfce),
    banks: Object.entries(OUT_BANKS).map(([value, b]) => ({ value, label: b.label })),
    history,
  });
}

// التوزيع الجديد: الفواتير التي يسدّدها الشيك الآن (برصيدها قبله) مع فواتير المورد غير المدفوعة، الأقدم أولاً
async function reallocate(env: Env, p: VendorPayment, amount: number): Promise<{ lines: BillLine[]; unused: number }> {
  const vendorId = str(p.vendor_id);
  const data = await zohoGet<{ bills?: { bill_id: string; bill_number: string; date: string; balance: number; vendor_id?: string }[] }>(env, '/bills', {
    vendor_id: vendorId, filter_by: 'Status.Unpaid', sort_column: 'date', sort_order: 'A', per_page: 200,
  });
  const pool = new Map<string, { number: string; date: string; cents: number }>();
  for (const b of data.bills || []) {
    if (b.vendor_id && b.vendor_id !== vendorId) continue;
    pool.set(b.bill_id, { number: b.bill_number, date: isoDate(b.date), cents: cents(b.balance) });
  }
  for (const b of p.bills || []) {
    const id = str(b.bill_id);
    const cur = pool.get(id);
    if (cur) cur.cents += cents(b.amount_applied);
    else pool.set(id, { number: str(b.bill_number), date: isoDate(b.date), cents: cents(b.balance) + cents(b.amount_applied) });
  }
  const sorted = [...pool.entries()].sort((a, b) => a[1].date.localeCompare(b[1].date) || a[1].number.localeCompare(b[1].number));
  let rest = cents(amount);
  const lines: BillLine[] = [];
  for (const [id, b] of sorted) {
    if (rest <= 0) break;
    if (b.cents <= 0) continue;
    const give = Math.min(b.cents, rest);
    lines.push({ bill_id: id, number: b.number, date: b.date, balance: b.cents / 100, applied: give / 100 });
    rest -= give;
  }
  return { lines, unused: rest / 100 };
}

interface EditBody {
  payment_id?: string; version?: string; cheque_number?: string; amount?: number;
  date?: string; bank?: string; location?: string; image?: string;
}
interface Change { label: string; from: string; to: string }

// يتحقق من المدخلات ويحسب الفروق، دون أي كتابة
async function plan(env: Env, user: User, b: EditBody, pid: string) {
  const p = await readPayment(env, pid);
  if (!p) throw new HttpError(404, 'هذا الشيك غير موجود في زوهو. ربما حُذف.');
  if (str(b.version) !== version(p)) throw new HttpError(409, 'تغيّر الشيك في زوهو بعد فتح النموذج. حدّث الصفحة.');
  const row = await findRow(env, p);
  const why = blocker(user, p, row);
  if (why) throw new HttpError(why.startsWith('تعدّل') ? 403 : 409, why);

  const old = {
    chq: numberOf(p), amount: cents(p.amount) / 100, date: isoDate(p.date), bank: bankKeyOf(p), loc: str(p.location_name).toUpperCase(),
  };
  const chq = str(b.cheque_number);
  const amount = Math.round(Number(b.amount) * 100) / 100;
  const date = str(b.date);
  const bankKey = str(b.bank);
  const locKey = str(b.location);
  if (!CHEQUE_RE.test(chq) || chq === '0000000') throw new HttpError(400, 'رقم الشيك يجب أن يكون 7 أرقام.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  if (!DATE_RE.test(date) || (date !== old.date && date > todayAlgiers())) throw new HttpError(400, 'تاريخ التسليم غير صالح: لا يكون بعد اليوم.');
  if (!Object.hasOwn(OUT_BANKS, bankKey)) throw new HttpError(400, 'اختر البنك.');
  if (!Object.hasOwn(LOCATIONS, locKey)) throw new HttpError(400, 'اختر الموقع.');
  const image = b.image ? parseImage(b.image) : null;

  const amountChanged = cents(amount) !== cents(old.amount);
  const moved = chq !== old.chq || bankKey !== old.bank;
  const changes: Change[] = [];
  if (chq !== old.chq) changes.push({ label: 'رقم الشيك', from: old.chq || '—', to: chq });
  if (amountChanged) changes.push({ label: 'المبلغ', from: String(old.amount), to: String(amount) });
  if (date !== old.date) changes.push({ label: 'تاريخ التسليم', from: old.date || '—', to: date });
  if (bankKey !== old.bank) changes.push({ label: 'البنك', from: OUT_BANKS[old.bank].label, to: OUT_BANKS[bankKey].label });
  if (locKey !== old.loc) changes.push({ label: 'الموقع', from: LOCATIONS[old.loc]?.label || old.loc || '—', to: LOCATIONS[locKey].label });
  if (image) changes.push({ label: 'الصورة', from: '', to: 'صورة جديدة' });
  if (!changes.length) throw new HttpError(400, 'لم يتغيّر شيء.');

  // الرقم الجديد في دفتر البنك نفسه: محجوز في التطبيق، أو مسجّل لهذا المورد في زوهو؟
  if (moved) {
    const taken = await env.DB.prepare(`SELECT 1 FROM out_cheques WHERE bank = ?1 AND cheque_number = ?2 AND state != 'failed' AND request_id != ?3 UNION ALL ${dutyTaken('?1', '?2')}`)
      .bind(bankKey, chq, row?.request_id || '').first();
    const dup = taken ? null : await zohoGet<{ vendorpayments?: { payment_id: string; paid_through_account_id?: string; cf_n_cheque?: string | number; reference_number?: string }[] }>(
      env, '/vendorpayments', { vendor_id: str(p.vendor_id), filter_by: 'PaymentMode.Check', per_page: 200 },
    );
    if (taken || (dup?.vendorpayments || []).some((x) => x.payment_id !== pid && x.paid_through_account_id === OUT_BANKS[bankKey].account
      && (str(x.cf_n_cheque) === String(Number(chq)) || str(x.reference_number) === chq))) {
      throw new HttpError(409, `شيك ${chq} من ${OUT_BANKS[bankKey].label} مسجّل من قبل.`);
    }
  }
  if (amountChanged && ((str(p.currency_code) && str(p.currency_code) !== 'DZD') || cents(p.bank_charges)
    || (p.bills || []).some((x) => x.is_opening_balance || !str(x.bill_id) || cents(x.tax_amount_withheld)))) {
    throw new HttpError(409, 'في هذه الدفعة رصيد افتتاحي أو اقتطاع أو عملة أجنبية، فلا يُعدَّل مبلغها من التطبيق. عدّله في زوهو.');
  }
  const alloc = amountChanged ? await reallocate(env, p, amount) : null;
  return { p, row, old, chq, amount, date, bankKey, locKey, image, changes, alloc };
}

const editId = (b: { payment_id?: string }) => {
  const pid = str(b.payment_id);
  if (!ID_RE.test(pid)) throw new HttpError(400, 'معرّف الدفعة غير صالح.');
  return pid;
};
const unsettledOp = (env: Env, pid: string) =>
  env.DB.prepare("SELECT 1 FROM out_cheque_ops WHERE payment_id = ? AND state IN ('pending', 'unknown')").bind(pid).first();

export async function handleOutEditPreview(req: Request, env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const b = await readJson<EditBody>(req);
  const pid = editId(b);
  if (await unsettledOp(env, pid)) throw new HttpError(409, UNSETTLED);
  const r = await plan(env, user, b, pid);
  // رصيد البنك حين يخرج منه أكثر من قبل: بنك آخر، أو مبلغ أكبر. out: ما يخرج زيادة على ما في زوهو الآن
  const out = r.bankKey !== r.old.bank ? r.amount : Math.round((r.amount - r.old.amount) * 100) / 100;
  const bank = out > 0 ? { label: OUT_BANKS[r.bankKey].label, out, balance: await bankBalance(env, OUT_BANKS[r.bankKey].account) } : null;
  return json({ changes: r.changes, allocation: r.alloc, bank });
}

type OpState = 'done' | 'failed' | 'unknown';

// القفل قبل قراءة الدفعة، فلا تُبنى كتابة على قراءة سبقت عملية أخرى. ما رُفض قبل الإرسال لا يترك أثراً
async function lockOp(env: Env, user: User, pid: string, kind: 'edit' | 'delete', action: string) {
  const res = await env.DB.prepare(
    "INSERT INTO out_cheque_ops (payment_id, kind, state, user_id, username, display_name) VALUES (?, ?, 'pending', ?, ?, ?) " +
    "ON CONFLICT(payment_id) DO UPDATE SET kind = excluded.kind, state = 'pending', user_id = excluded.user_id, username = excluded.username, " +
    'display_name = excluded.display_name, vendor = NULL, bank = NULL, cheque_number = NULL, amount = NULL, summary = NULL, message = NULL, ' +
    "started_at = datetime('now'), finished_at = NULL WHERE out_cheque_ops.state IN ('done', 'failed')",
  ).bind(pid, kind, user.id, user.username, user.display_name).run();
  if (!res.meta.changes) {
    await audit(env, user, action, 'denied', `${pid} / locked`, UNSETTLED);
    throw new HttpError(409, UNSETTLED);
  }
  return {
    describe: (v: { vendor: string; bank: string; chq: string; amount: number; summary: string }) => env.DB.prepare(
      'UPDATE out_cheque_ops SET vendor = ?, bank = ?, cheque_number = ?, amount = ?, summary = ? WHERE payment_id = ?',
    ).bind(v.vendor, v.bank, v.chq, v.amount, v.summary, pid).run(),
    finish: (state: OpState, message: string) => env.DB.prepare(
      "UPDATE out_cheque_ops SET state = ?, message = ?, finished_at = datetime('now') WHERE payment_id = ?",
    ).bind(state, message, pid).run(),
    release: () => env.DB.prepare("DELETE FROM out_cheque_ops WHERE payment_id = ? AND state = 'pending'").bind(pid).run(),
  };
}

// سطر التسجيل في التطبيق يتبع ما صار في زوهو: القيم الجديدة، أو تحرير رقم الشيك بعد الحذف.
// request: سطر التسجيل، أو معرّف الدفعة وحده عند حسم عملية منقطعة
async function applyEdit(env: Env, pid: string, request: string | null, bank: string, chq: string, amount: number) {
  try {
    await env.DB.prepare(
      "UPDATE out_cheques SET bank = ?, cheque_number = ?, amount = ?, vendor_payment_id = ? WHERE state = 'done' AND (request_id = ? OR vendor_payment_id = ?)",
    ).bind(bank, chq, amount, pid, request || '', pid).run();
  } catch (e) {
    // الرقم الجديد حجزه تسجيل آخر في اللحظة نفسها: التعديل تم في زوهو، والحجز قائم للرقم
    console.error('out cheque row not updated', pid, e);
  }
}
const applyDelete = (env: Env, pid: string, request: string | null, message: string) => env.DB.prepare(
  "UPDATE out_cheques SET state = 'failed', message = ?, finished_at = datetime('now') WHERE state = 'done' AND (request_id = ? OR vendor_payment_id = ?)",
).bind(message, request || '', pid).run();
const dropList = (env: Env) => env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(VENDOR_CHEQUES_KEY).run();

// حسم المدير لعملية منقطعة (stuck.ts): إن تمّت في زوهو يأخذ سطر التسجيل أثرها. في قاعدة التطبيق وحدها
export async function settleOutOp(env: Env, pid: string, outcome: 'done' | 'failed'): Promise<void> {
  const op = await env.DB.prepare('SELECT kind, bank, cheque_number, amount FROM out_cheque_ops WHERE payment_id = ?')
    .bind(pid).first<{ kind: string; bank: string | null; cheque_number: string | null; amount: number | null }>();
  if (op && outcome === 'done') {
    if (op.kind === 'delete') await applyDelete(env, pid, null, 'حُذف الشيك، بعد حسم المدير.');
    else if (op.bank && op.cheque_number && op.amount) await applyEdit(env, pid, null, op.bank, op.cheque_number, op.amount);
  }
  await dropList(env);
}

const noRetry = (user: User, what: string) => (user.role === 'admin'
  ? `لم يصل رد واضح من زوهو بعد ${what}. لا تعد المحاولة: تحقق من دفعات المورد في زوهو، ثم احسم العملية في «الإدارة»، ثم «التحقق».`
  : `لم يصل رد واضح بعد ${what}. لا تعد المحاولة: أخبر المدير باسم المورد ورقم الشيك.`);

export async function handleOutEdit(req: Request, env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const b = await readJson<EditBody>(req);
  const pid = editId(b);
  const op = await lockOp(env, user, pid, 'edit', 'edit.outcheque');
  let r;
  try {
    r = await plan(env, user, b, pid);
  } catch (e) {
    await op.release();
    if (e instanceof HttpError) await audit(env, user, 'edit.outcheque', 'denied', `${pid} / ${str(b.cheque_number)}`, e.publicMessage);
    throw e;
  }
  const { p, row, old, chq, amount, date, bankKey, locKey, image, changes, alloc } = r;
  const bank = OUT_BANKS[bankKey];
  const target = `${pid} / ${bankKey} ${chq}`;
  const summary = changes.map((c) => (c.from ? `${c.label} ${c.from} ← ${c.to}` : c.to)).join('، ');
  const fieldChanges = changes.some((c) => c.label !== 'الصورة');
  await bindRow(env, row, pid);
  await op.describe({ vendor: str(p.vendor_name), bank: bankKey, chq, amount, summary });
  let warning: string | undefined;

  // 1. تحديث الدفعة. المبلغ والفواتير معاً وفقط إن تغيّر المبلغ، والفاتورة المطبَّقة بمعرّف تطبيقها (كما في edit.ts)
  if (fieldChanges) {
    let description = str(p.description);
    if (old.chq && chq !== old.chq) description = description.split(old.chq).join(chq);
    if (bankKey !== old.bank) description = description.split(OUT_BANKS[old.bank].field).join(bank.field);
    const body: Record<string, unknown> = {
      date,
      reference_number: chq,
      paid_through_account_id: bank.account,
      location_id: LOCATIONS[locKey].id,
      custom_fields: [
        { api_name: 'cf_n_cheque', value: Number(chq) },
        { api_name: 'cf_0370c8', value: bank.field },
      ],
    };
    if (description) body.description = description;
    if (alloc) {
      Object.assign(body, {
        vendor_id: p.vendor_id,
        payment_mode: 'Check',
        amount,
        bills: alloc.lines.map((l) => {
          const cur = (p.bills || []).find((x) => str(x.bill_id) === l.bill_id && str(x.bill_payment_id));
          return cur
            ? { bill_id: l.bill_id, bill_payment_id: str(cur.bill_payment_id), amount_applied: l.applied }
            : { bill_id: l.bill_id, amount_applied: l.applied };
        }),
      });
    }
    let up;
    try {
      up = await zohoRequest(env, 'PUT', `/vendorpayments/${pid}`, { body, timeoutMs: 30_000 });
    } catch { up = null; }
    if (!up?.data) {
      const msg = noRetry(user, 'حفظ التعديل');
      await op.finish('unknown', msg);
      await dropList(env);
      await audit(env, user, 'edit.outcheque', 'error', target, `unknown: ${summary}`);
      throw new HttpError(504, msg);
    }
    if (up.data.code !== 0) {
      const msg = `زوهو رفض التعديل: ${str(up.data.message || up.data.code).slice(0, 200)}`;
      await op.finish('failed', msg);
      await audit(env, user, 'edit.outcheque', 'denied', target, msg);
      throw new HttpError(502, msg);
    }
    await applyEdit(env, pid, row?.request_id || null, bankKey, chq, amount);

    // 2. قراءة ثانية: هل بقي التوزيع على الفواتير كما عُرض؟ تنبيه فقط، ولا كتابة أخرى
    const want = alloc ? alloc.lines.reduce((s, l) => s + cents(l.applied), 0) : (p.bills || []).reduce((s, x) => s + cents(x.amount_applied), 0);
    const now = await readPayment(env, pid).catch(() => null);
    if (now && (cents(now.amount) !== cents(amount) || (now.bills || []).reduce((s, x) => s + cents(x.amount_applied), 0) !== want)) {
      warning = 'حُفظ التعديل، لكن المبلغ أو توزيعه على الفواتير في زوهو يختلف عما عُرض. راجع الدفعة في زوهو.';
    }
  }

  // 3. الصورة الجديدة مرفقاً إضافياً، والصفحة تعرض أحدث صورة. فشلها لا يلغي التعديل
  if (image) {
    let failed = '';
    try {
      const ext = image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg';
      const upl = await zohoUpload(env, `/vendorpayments/${pid}/attachment`, 'attachment', {
        name: `cheque-${chq}-${Date.now()}.${ext}`, type: image.type, bytes: decodeBase64(image.data),
      });
      if (!upl.data || upl.data.code !== 0) failed = 'تعذّر رفع الصورة الجديدة.';
    } catch {
      failed = 'لم يصل رد واضح عند رفع الصورة الجديدة. تحقق منها في صفحة الشيك.';
    }
    if (failed) warning = [warning, !warning && fieldChanges ? 'حُفظ التعديل، لكن' : '', failed].filter(Boolean).join(' ');
  }

  const onlyImageFailed = !fieldChanges && !!warning;
  await op.finish(onlyImageFailed ? 'failed' : 'done', warning || 'حُفظ التعديل');
  await dropList(env);
  await audit(env, user, 'edit.outcheque', onlyImageFailed ? 'error' : 'ok', target, warning ? `${summary} — ${warning}` : summary);
  return json({ ok: true, message: 'حُفظ التعديل.', warning });
}

export async function handleOutDelete(req: Request, env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const b = await readJson<{ payment_id?: string; version?: string }>(req);
  const pid = editId(b);
  const action = 'undo.outcheque';
  const op = await lockOp(env, user, pid, 'delete', action);
  let p: VendorPayment | null;
  let row: Row | null;
  try {
    p = await readPayment(env, pid);
    if (!p) {
      // حُذفت في زوهو مباشرة: يتحرر رقمها في التطبيق، لصاحبها أو للمدير
      const own = await env.DB.prepare("SELECT user_id FROM out_cheques WHERE vendor_payment_id = ? AND state = 'done'").bind(pid).first<{ user_id: number | null }>();
      if (user.role !== 'admin' && own?.user_id !== user.id) throw new HttpError(404, 'هذا الشيك غير موجود في زوهو. ربما حُذف.');
      await applyDelete(env, pid, null, 'حُذفت دفعته من زوهو مباشرة.');
      await op.release();
      await dropList(env);
      return json({ ok: true, message: 'هذا الشيك محذوف من زوهو من قبل، فأُزيل من القائمة وتحرر رقمه.' });
    }
    row = await findRow(env, p);
    const why = blocker(user, p, row);
    if (why) throw new HttpError(why.startsWith('تعدّل') ? 403 : 409, why);
    if (str(b.version) !== version(p)) throw new HttpError(409, 'تغيّر الشيك في زوهو بعد فتح صفحته. حدّث الصفحة وراجعه قبل الحذف.');
  } catch (e) {
    await op.release();
    if (e instanceof HttpError) await audit(env, user, action, 'denied', `${pid} / outcheque`, e.publicMessage);
    throw e;
  }
  const bank = bankKeyOf(p);
  const chq = numberOf(p);
  const target = `${pid} / ${bank} ${chq}`;
  const summary = `${str(p.vendor_name)}: ${Number(p.amount) || 0}`;
  await bindRow(env, row, pid);
  await op.describe({ vendor: str(p.vendor_name), bank, chq, amount: Number(p.amount) || 0, summary: 'حذف الشيك' });

  let del;
  try {
    del = await zohoRequest(env, 'DELETE', `/vendorpayments/${pid}`, { timeoutMs: 30_000 });
  } catch { del = null; }
  if (!del?.data) {
    const msg = noRetry(user, 'طلب الحذف');
    await op.finish('unknown', msg);
    await dropList(env);
    await audit(env, user, action, 'error', target, `unknown: ${summary}`);
    throw new HttpError(504, msg);
  }
  if (del.data.code !== 0) {
    const msg = `زوهو رفض حذف الشيك: ${str(del.data.message || del.data.code).slice(0, 200)}`;
    await op.finish('failed', msg);
    await audit(env, user, action, 'denied', target, msg);
    throw new HttpError(502, msg);
  }
  await applyDelete(env, pid, row?.request_id || null, `حُذف الشيك (${user.display_name})`);
  await op.finish('done', `حُذف الشيك (${user.display_name})`);
  await dropList(env);
  await audit(env, user, action, 'ok', target, summary);
  return json({ ok: true, message: `حُذف شيك ${str(p.vendor_name)} من زوهو، فعادت فواتيره غير مدفوعة.` });
}
