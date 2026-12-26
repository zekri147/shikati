import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoGet, zohoRequest, zohoUpload } from '../zoho';
import { audit } from '../audit';
import { LOCATIONS, todayAlgiers } from './constants';
import { parseImage } from './ocr';
import { allocateBills, canEndorse, type BillLine } from './endorse';
import { bankBalance, OUT_BANKS } from './outcheque';
import { decodeBase64 } from './register';
import { VENDOR_CHEQUES_KEY } from './outgoing';

// التحويل البنكي إلى مورد (بطلب ZEKRI يوم 23/12/2026): دفعة مورد بطريقة «تحويل بنكي» من حساب البنك مباشرة،
// موزّعة على أقدم فواتيره. المال يخرج فوراً، فلا حوزة ولا إيداع ولا حقول شيك، كما سُجّلت في زوهو من قبل.
// للمدير ولمن أذن له بدفعة المورد. والتراجع حذف الدفعة: لصاحب التحويل، وللمدير أي تحويل.
// القواعد نفسها: قفل في القاعدة قبل أي طلب، ولا إعادة تلقائية بعد إرسال طلب الإنشاء أو الحذف.

const ID_RE = /^\d{10,25}$/;
const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
const MODE = 'Bank Transfer';
const CURRENCY = 'DZD';
const BANK_ACCOUNTS = new Set(Object.values(OUT_BANKS).map((b) => b.account));

const str = (v: unknown) => String(v ?? '').trim();
const normRef = (v: unknown) => str(v).toUpperCase().replace(/\s+/g, ' ');

// قائمة «صادرة» المخزّنة تُمسح بعد كل تسجيل أو حذف، فيظهر أثره فوراً
const dropList = (env: Env) => env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(VENDOR_CHEQUES_KEY).run();

function requireVendorPay(user: User) {
  if (!canEndorse(user)) throw new HttpError(403, 'تسجيل التحويلات إلى الموردين يحتاج إذن المدير.');
}

// المورد بعملة أجنبية تحتاج دفعته سعر صرف، فتُسجَّل في زوهو. ودون هذا الفحص يُكتب مبلغ الدينار كأنه دولار
async function requireDinarVendor(env: Env, vendorId: string): Promise<void> {
  const r = await zohoGet<{ contact?: { contact_type?: string; currency_code?: string } }>(env, `/contacts/${vendorId}`);
  if (r.contact?.contact_type !== 'vendor') throw new HttpError(400, 'اختر المورد من نتائج البحث.');
  const code = str(r.contact.currency_code);
  if (!code) throw new HttpError(502, 'تعذّرت قراءة عملة المورد من زوهو.');
  if (code !== CURRENCY) throw new HttpError(409, `حساب هذا المورد بعملة ${code}، ودفعته تحتاج سعر صرف. سجّلها في زوهو مباشرة.`);
}

// معاينة بطاقة التأكيد: التوزيع على الفواتير، ورصيد البنك المختار. لا كتابة في زوهو.
export async function handleVendorTransferPreview(req: Request, env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const b = await readJson<{ vendor_id?: string; amount?: number; bank?: string }>(req);
  const vendorId = str(b.vendor_id);
  const amount = Number(b.amount);
  const bank = OUT_BANKS[str(b.bank)];
  if (!ID_RE.test(vendorId)) throw new HttpError(400, 'اختر المورد.');
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'المبلغ غير صالح.');
  if (!bank) throw new HttpError(400, 'اختر البنك الذي خرج منه التحويل.');
  const [, alloc, balance] = await Promise.all([
    requireDinarVendor(env, vendorId), allocateBills(env, vendorId, amount), bankBalance(env, bank.account),
  ]);
  return json({ ...alloc, balance });
}

interface Body {
  request_id?: string; vendor_id?: string; vendor?: string; amount?: number; bank?: string;
  reference?: string; location?: string; image?: string; date?: string;
}

const LOCK_MESSAGES: Record<string, string> = {
  pending: 'تسجيل هذا التحويل قيد التنفيذ الآن. انتظر قليلاً ثم راجع «تحويلات الموردين» تحت النموذج.',
  done: 'تحويل بهذا المرجع من هذا البنك مسجّل من قبل لنفس المورد.',
  unknown: 'محاولة سابقة لتسجيل هذا التحويل لم تُعرف نتيجتها. لا تعد المحاولة حتى يحسمها المدير من «الإدارة»، ثم «التحقق».',
};

interface ZVendorPayment {
  payment_id: string; amount?: number; date?: string; payment_mode?: string; reference_number?: string;
  paid_through_account_id?: string; vendorpayment_refunds?: unknown[]; imported_transactions?: unknown[];
}

export async function handleVendorTransfer(req: Request, env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const b = await readJson<Body>(req);

  // 1. التحقق من المدخلات
  const requestId = str(b.request_id);
  const vendorId = str(b.vendor_id);
  const vendor = str(b.vendor).slice(0, 200);
  const amount = Math.round(Number(b.amount) * 100) / 100;
  const bankKey = str(b.bank);
  const bank = OUT_BANKS[bankKey];
  const reference = normRef(b.reference).slice(0, 50) || null;
  const loc = LOCATIONS[str(b.location)];
  if (!REQUEST_RE.test(requestId)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  if (!ID_RE.test(vendorId) || !vendor) throw new HttpError(400, 'اختر المورد.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  if (!bank) throw new HttpError(400, 'اختر البنك الذي خرج منه التحويل.');
  if (!loc) throw new HttpError(400, 'اختر الموقع.');
  if (!b.image) throw new HttpError(400, 'صوّر إشعار التحويل: الصورة إجبارية.');
  const image = parseImage(b.image);
  const today = todayAlgiers();
  const date = str(b.date) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) throw new HttpError(400, 'تاريخ التحويل غير صالح: لا يكون بعد اليوم.');

  // 2. القفل: إدخال ذرّي قبل أي طلب إلى زوهو
  try {
    await env.DB.prepare(
      'INSERT INTO vendor_transfers (request_id, state, user_id, username, display_name, vendor_id, vendor, bank, reference, amount, date) ' +
      "VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(requestId, user.id, user.username, user.display_name, vendorId, vendor, bankKey, reference, amount, date).run();
  } catch {
    const same = await env.DB.prepare('SELECT state, payment_id FROM vendor_transfers WHERE request_id = ?')
      .bind(requestId).first<{ state: string; payment_id: string | null }>();
    if (same?.state === 'done') return json({ ok: true, payment_id: same.payment_id, repeated: true });
    const other = reference ? await env.DB.prepare(
      "SELECT state FROM vendor_transfers WHERE vendor_id = ? AND bank = ? AND reference = ? AND state IN ('pending', 'done', 'unknown')",
    ).bind(vendorId, bankKey, reference).first<{ state: string }>() : null;
    const state = same?.state || other?.state || 'pending';
    await audit(env, user, 'vendor_transfer', 'denied', `${vendorId} / ${bankKey} ${reference || ''}`, `locked:${state}`);
    // معرّف الطلب نفسه بعد فشل صريح: الهاتف يولّد معرّفاً جديداً لكل محاولة، فهذا طلب قديم
    if (same?.state === 'failed' || same?.state === 'deleted') throw new HttpError(409, 'هذه المحاولة انتهت. أغلق البطاقة وسجّل من جديد.');
    throw new HttpError(409, LOCK_MESSAGES[state] || LOCK_MESSAGES.pending);
  }

  const finish = async (state: 'done' | 'failed' | 'unknown', message: string, pid: string | null = null) => {
    await env.DB.prepare(
      "UPDATE vendor_transfers SET state = ?, message = ?, payment_id = COALESCE(?, payment_id), finished_at = datetime('now') WHERE request_id = ?",
    ).bind(state, message, pid, requestId).run();
    if (state !== 'failed') await dropList(env);
    const result = state === 'done' ? 'ok' : state === 'failed' ? 'denied' : 'error';
    await audit(env, user, 'vendor_transfer', result, `${pid || vendorId} / ${bankKey} ${amount}`, `${state}: ${vendor}: ${message}`);
  };
  const fail = async (status: number, message: string): Promise<never> => {
    await finish('failed', message);
    throw new HttpError(status, message);
  };

  // 3. هل التحويل مسجّل من قبل؟ في التطبيق (محاولة لم تُحسم بالمبلغ والتاريخ نفسيهما، بطلب آخر)، ثم في زوهو
  let lines: BillLine[];
  try {
    const open = await env.DB.prepare(
      "SELECT state FROM vendor_transfers WHERE request_id != ? AND vendor_id = ? AND bank = ? AND amount = ? AND date = ? AND state IN ('pending', 'unknown')",
    ).bind(requestId, vendorId, bankKey, amount, date).first<{ state: string }>();
    if (open) return await fail(409, LOCK_MESSAGES[open.state]);
    const [dup] = await Promise.all([
      zohoGet<{ vendorpayments?: ZVendorPayment[] }>(env, '/vendorpayments', {
        vendor_id: vendorId, filter_by: 'PaymentMode.BankTransfer', per_page: 200,
      }),
      requireDinarVendor(env, vendorId),
    ]);
    const near = (dup.vendorpayments || []).filter((p) => str(p.paid_through_account_id) === bank.account);
    if (reference && near.some((p) => normRef(p.reference_number) === reference)) {
      return await fail(409, `تحويل بالمرجع ${reference} مسجّل من قبل لهذا المورد في زوهو.`);
    }
    // المرجع يميّز تحويلين متشابهين. دونه في أحدهما، المبلغ والتاريخ نفساهما تكرار
    if (near.some((p) => (!reference || !normRef(p.reference_number)) && str(p.date) === date && Math.abs((Number(p.amount) || 0) - amount) < 0.005)) {
      return await fail(409, reference
        ? 'تحويل بهذا المبلغ وهذا التاريخ مسجّل من قبل لهذا المورد دون مرجع. راجعه في زوهو.'
        : 'تحويل بهذا المبلغ وهذا التاريخ مسجّل من قبل لهذا المورد. إن كان تحويلاً آخر فاكتب رقم مرجعه.');
    }
    lines = (await allocateBills(env, vendorId, amount)).lines;
  } catch (e) {
    if (e instanceof HttpError) {
      const row = await env.DB.prepare('SELECT state FROM vendor_transfers WHERE request_id = ?').bind(requestId).first<{ state: string }>();
      if (row?.state === 'failed') throw e;
      return fail(e.status, e.publicMessage + ' لم يُسجَّل شيء.');
    }
    return fail(502, 'تعذّر الاتصال بزوهو. لم يُسجَّل شيء، ويمكنك المحاولة مجدداً.');
  }

  // 4. دفعة المورد من حساب البنك. بعد هذا الطلب لا إعادة تلقائية أبداً.
  const body = {
    vendor_id: vendorId,
    payment_mode: MODE,
    amount,
    date,
    reference_number: reference || '',
    paid_through_account_id: bank.account,
    location_id: loc.id,
    description: `تحويل بنكي من ${bank.label}${reference ? ` (${reference})` : ''} — سجّله ${user.display_name} من تطبيق ميداني`,
    bills: lines.map((l) => ({ bill_id: l.bill_id, amount_applied: l.applied })),
  };
  // المندوب لا يفتح زوهو، فرسالته تقول ماذا يفعل
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد إرسال التحويل. لا تعد المحاولة: تحقق من دفعات المورد في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».'
    : 'لم يصل رد واضح، فلا نعرف هل سُجّل التحويل. لا تعد المحاولة: أخبر المدير باسم المورد والمبلغ.';
  const unknown = async (): Promise<never> => {
    await finish('unknown', NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  };
  let created;
  try {
    created = await zohoRequest<{ vendorpayment?: { payment_id?: string } }>(env, 'POST', '/vendorpayments', { body, timeoutMs: 30_000 });
  } catch {
    return unknown();
  }
  if (!created.data) return unknown();
  if (created.data.code !== 0) {
    // زوهو رفض الطلب برمز خطأ صريح، فلم تُنشأ أي دفعة
    return fail(502, `زوهو رفض التحويل: ${str(created.data.message || created.data.code).slice(0, 200)}`);
  }
  const pid = str(created.data.vendorpayment?.payment_id);
  if (!ID_RE.test(pid)) return unknown();

  // 5. صورة الإشعار مرفقاً على دفعة المورد. فشلها لا يلغي التسجيل.
  let warning: string | null = null;
  try {
    const ext = image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg';
    const up = await zohoUpload(env, `/vendorpayments/${pid}/attachment`, 'attachment', {
      name: `virement-${date}.${ext}`, type: image.type, bytes: decodeBase64(image.data),
    });
    if (!up.data || up.data.code !== 0) {
      console.error('vendor transfer attachment failed', up.status, up.data?.code, up.data?.message);
      warning = 'سُجّل التحويل، لكن تعذّر رفع صورة الإشعار إلى زوهو.';
    }
  } catch {
    warning = 'سُجّل التحويل، لكن لم يصل رد واضح عند رفع صورة الإشعار.';
  }

  await finish('done', warning || 'تم التسجيل', pid);
  return json({ ok: true, payment_id: pid, warning, allocated: lines.length });
}

// ——— تحويلات الموردين: آخر 30 يوماً من قاعدة التطبيق، لصاحبها وللمدير الكل ———

interface Row {
  request_id: string; state: string; user_id: number | null; display_name: string | null; vendor: string | null;
  bank: string; reference: string | null; amount: number; date: string; payment_id: string | null;
}

export async function listVendorTransfers(env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const admin = user.role === 'admin';
  const sql = 'SELECT request_id, state, user_id, display_name, vendor, bank, reference, amount, date, payment_id FROM vendor_transfers ' +
    "WHERE state IN ('done', 'unknown') AND started_at >= datetime('now', '-30 days')" + (admin ? '' : ' AND user_id = ?') +
    ' ORDER BY started_at DESC LIMIT 30';
  const stmt = admin ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(user.id);
  const rows = (await stmt.all<Row>()).results || [];
  return json({
    transfers: rows.map((r) => ({
      id: r.request_id, payment_id: r.payment_id, state: r.state, vendor: r.vendor, amount: r.amount, date: r.date,
      bank: OUT_BANKS[r.bank]?.label || r.bank, reference: r.reference,
      by: admin && r.user_id !== user.id ? r.display_name : null,
    })),
  });
}

// سبب منع حذف التحويل في صفحته، أو null: نفس شروط الحذف أدناه
export async function vendorTransferForDetail(env: Env, user: User, pid: string, p: Pick<ZVendorPayment, 'vendorpayment_refunds' | 'imported_transactions'>): Promise<{ by: string | null; blocker: string | null }> {
  const row = await env.DB.prepare("SELECT user_id, display_name FROM vendor_transfers WHERE payment_id = ? AND state = 'done'")
    .bind(pid).first<{ user_id: number | null; display_name: string | null }>();
  const blocker = !row ? 'هذا التحويل سُجّل في زوهو مباشرة، فلا يُحذف من التطبيق.'
    : user.role !== 'admin' && row.user_id !== user.id ? 'تحذف التحويلات التي سجّلتها أنت فقط. اطلب ذلك من المدير.'
      : (p.vendorpayment_refunds || []).length ? 'للدفعة استرداد مسجّل في زوهو، فلا تُحذف من التطبيق.'
        : (p.imported_transactions || []).length ? 'هذا التحويل مطابَق مع كشف البنك، فلا يُحذف من التطبيق.' : null;
  return { by: row?.display_name || null, blocker };
}

// ——— التراجع: حذف دفعة المورد في زوهو ———

export async function handleVendorTransferUndo(req: Request, env: Env, user: User): Promise<Response> {
  requireVendorPay(user);
  const b = await readJson<{ payment_id?: string }>(req);
  const pid = str(b.payment_id);
  if (!ID_RE.test(pid)) throw new HttpError(400, 'معرّف الدفعة غير صالح.');
  const target = `${pid} / vendor transfer`;
  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, 'undo.vendor_transfer', 'denied', target, message);
    throw new HttpError(status, message);
  };

  const row = await env.DB.prepare("SELECT user_id, vendor FROM vendor_transfers WHERE payment_id = ? AND state = 'done'")
    .bind(pid).first<{ user_id: number | null; vendor: string | null }>();
  if (!row) return deny(404, 'هذا التحويل غير مسجّل من التطبيق، أو حُذف من قبل.');
  if (user.role !== 'admin' && row.user_id !== user.id) {
    return deny(403, 'تحذف التحويلات التي سجّلتها أنت فقط. اطلب ذلك من المدير.');
  }
  const markDeleted = async (message: string) => {
    await env.DB.prepare(
      "UPDATE vendor_transfers SET state = 'deleted', message = ?, finished_at = datetime('now') WHERE payment_id = ? AND state = 'done'",
    ).bind(message, pid).run();
    await dropList(env);
  };

  // 1. قراءة الدفعة من جديد: ما زالت تحويلاً من أحد البنوك، دون استرداد ولا مطابقة مع كشف البنك
  const r = await zohoRequest<{ vendorpayment?: ZVendorPayment }>(env, 'GET', `/vendorpayments/${pid}`, { timeoutMs: 15_000 });
  if (r.status === 404 || r.data?.code === 1002) {
    await markDeleted('حُذفت دفعته من زوهو مباشرة.');
    return json({ ok: true, message: 'هذا التحويل محذوف من زوهو من قبل، فأُزيل من القائمة.' });
  }
  const p = r.data?.vendorpayment;
  if (!r.data || r.data.code !== 0 || !p) return deny(502, 'تعذّرت قراءة التحويل من زوهو. لم يُحذف شيء.');
  if (str(p.payment_mode) !== MODE || !BANK_ACCOUNTS.has(str(p.paid_through_account_id))) {
    return deny(409, 'تغيّرت هذه الدفعة في زوهو ولم تعد تحويلاً بنكياً. راجعها في زوهو.');
  }
  if ((p.vendorpayment_refunds || []).length > 0) return deny(409, 'للدفعة استرداد مسجّل في زوهو، فلا تُحذف من التطبيق.');
  if ((p.imported_transactions || []).length > 0) return deny(409, 'هذا التحويل مطابَق مع كشف البنك، فلا يُحذف من التطبيق.');

  // 2. الحذف. لا إعادة تلقائية بعد الطلب
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد طلب الحذف. لا تعد المحاولة: تحقق من دفعات المورد في زوهو بعد دقيقة.'
    : 'لم يصل رد واضح، فلا نعرف هل حُذف التحويل. لا تعد المحاولة: أخبر المدير باسم المورد والمبلغ.';
  const cut = async (): Promise<never> => {
    await audit(env, user, 'undo.vendor_transfer', 'error', target, NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  };
  let del;
  try {
    del = await zohoRequest(env, 'DELETE', `/vendorpayments/${pid}`, { timeoutMs: 30_000 });
  } catch {
    return cut();
  }
  if (!del.data) return cut();
  if (del.data.code !== 0) return deny(502, `زوهو رفض حذف التحويل: ${str(del.data.message || del.data.code).slice(0, 200)}`);
  await markDeleted(`حُذف التحويل (${user.display_name})`);
  await audit(env, user, 'undo.vendor_transfer', 'ok', target, `${row.vendor || ''}: ${Number(p.amount) || 0}`);
  return json({ ok: true, message: `حُذف تحويل ${row.vendor || ''} من زوهو، فعادت فواتيره غير مدفوعة.` });
}
