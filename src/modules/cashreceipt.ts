import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoGet, zohoRequest } from '../zoho';
import { inReopened, reopened, type Reopened } from './boxclose';
import { isReconciled, LOCKED } from './reconciled';
import { audit } from '../audit';
import { LOCATIONS, todayAlgiers } from './constants';
import { allocate, searchContacts, type Allocation } from './register';
import { boxOf, dropBox, listBoxes } from './box';
import { heldOf } from './boxheld';

// القبض النقدي من عميل (بموافقة ZEKRI يوم 26/12/2026): دفعة عميل بطريقة «نقد» في صندوق الموظف المربوط به وحده،
// موزّعة على أقدم فواتيره، بتاريخ اليوم. والتراجع حذف الدفعة: الموظف ما سجّله هو في يومه أو بعد فتح مطابقته للتصحيح، والمدير أي قبض من التطبيق،
// ويُمنع إن كان يجعل الصندوق بالسالب.
// القواعد نفسها: قفل في القاعدة قبل أي طلب، ولا إعادة تلقائية بعد إرسال طلب الإنشاء أو الحذف.

const ID_RE = /^\d{10,25}$/;
const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
const MODE = 'Cash';
const CURRENCY = 'DZD';

const str = (v: unknown) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

// أرصدة العملاء في قسم «العملاء» تُقرأ من جديد، فلا يطالب الموظف عميلاً بما دفعه الآن
const dropDebts = (env: Env) => env.DB.prepare("DELETE FROM cache WHERE key = 'coll_snapshot'").run();

function readAmount(v: unknown): number {
  const amount = round2(Number(v));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  return amount;
}

export async function searchReceiptCustomers(env: Env, q: string): Promise<Response> {
  return json({ customers: await searchContacts(env, 'customer', q) });
}

// العميل من زوهو لا من الهاتف: اسمه ودينه وعملته
async function readCustomer(env: Env, id: string): Promise<{ name: string; debt: number }> {
  const r = await zohoGet<{ contact?: { contact_name?: string; contact_type?: string; currency_code?: string; outstanding_receivable_amount?: number } }>(env, `/contacts/${id}`);
  const c = r.contact;
  if (!c || c.contact_type !== 'customer') throw new HttpError(400, 'اختر الزبون من نتائج البحث.');
  if (str(c.currency_code) !== CURRENCY) throw new HttpError(409, `حساب هذا الزبون بعملة ${str(c.currency_code) || 'غير معروفة'}، فلا يُسجَّل قبضه من التطبيق. أخبر المدير.`);
  return { name: str(c.contact_name).slice(0, 200), debt: round2(Number(c.outstanding_receivable_amount) || 0) };
}

interface ZPayment {
  payment_id: string; amount?: number; date?: string; payment_mode?: string; account_id?: string;
  payment_refunds?: unknown[]; imported_transactions?: unknown[];
}

// كم قبضاً نقدياً بالمبلغ نفسه اليوم لهذا العميل في زوهو، من التطبيق أو من زوهو مباشرة
async function sameToday(env: Env, customerId: string, amount: number, date: string): Promise<number> {
  const r = await zohoGet<{ customerpayments?: ZPayment[] }>(env, '/customerpayments', {
    customer_id: customerId, filter_by: 'PaymentMode.Cash', sort_column: 'date', sort_order: 'D', per_page: 200,
  });
  return (r.customerpayments || []).filter((p) => str(p.payment_mode) === MODE && str(p.date) === date && same(Number(p.amount) || 0, amount)).length;
}

// معاينة بطاقة التأكيد: الفواتير التي ستُدفع، ودين العميل بعدها، ورصيد الصندوق. لا كتابة في زوهو
export async function handleReceiptPreview(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ customer_id?: string; amount?: number }>(req);
  const customerId = str(b.customer_id);
  if (!ID_RE.test(customerId)) throw new HttpError(400, 'اختر الزبون.');
  const amount = readAmount(b.amount);
  const box = await boxOf(env, user);
  const [customer, alloc, repeated] = await Promise.all([
    readCustomer(env, customerId), allocate(env, customerId, amount), sameToday(env, customerId, amount, todayAlgiers()),
  ]);
  return json({ ...alloc, debt: customer.debt, repeated, box_balance: box.balance });
}

interface Body { request_id?: string; customer_id?: string; amount?: number; location?: string; again?: boolean }

const LOCK_MESSAGES: Record<string, string> = {
  pending: 'تسجيل هذا القبض قيد التنفيذ الآن. انتظر قليلاً ثم راجع حركات صندوقك.',
  unknown: 'محاولة سابقة لتسجيل هذا القبض لم تُعرف نتيجتها. لا تعد المحاولة حتى يحسمها المدير من «الإدارة»، ثم «التحقق».',
};

export async function handleReceipt(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<Body>(req);

  // 1. التحقق من المدخلات. الصندوق من ربط المدير، لا من الطلب
  const requestId = str(b.request_id);
  const customerId = str(b.customer_id);
  const loc = LOCATIONS[str(b.location)];
  if (!REQUEST_RE.test(requestId)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  if (!ID_RE.test(customerId)) throw new HttpError(400, 'اختر الزبون.');
  const amount = readAmount(b.amount);
  if (!loc) throw new HttpError(400, 'اختر الموقع.');
  const box = await boxOf(env, user);
  const date = todayAlgiers();

  // 2. القفل: إدخال ذرّي قبل أي كتابة في زوهو
  try {
    await env.DB.prepare(
      "INSERT INTO cash_receipts (request_id, state, user_id, username, display_name, box, customer_id, amount, date) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?)",
    ).bind(requestId, user.id, user.username, user.display_name, box.id, customerId, amount, date).run();
  } catch {
    const mine = await env.DB.prepare('SELECT state, payment_id FROM cash_receipts WHERE request_id = ? AND user_id = ?')
      .bind(requestId, user.id).first<{ state: string; payment_id: string | null }>();
    if (mine?.state === 'done') return json({ ok: true, payment_id: mine.payment_id, repeated: true });
    const other = await env.DB.prepare("SELECT state FROM cash_receipts WHERE box = ? AND customer_id = ? AND amount = ? AND date = ? AND state IN ('pending', 'unknown')")
      .bind(box.id, customerId, amount, date).first<{ state: string }>();
    const state = mine?.state || other?.state || 'pending';
    await audit(env, user, 'cash_receipt', 'denied', `${customerId} / ${amount}`, `locked:${state}`);
    // معرّف الطلب نفسه بعد فشل صريح: الهاتف يولّد معرّفاً جديداً لكل محاولة، فهذا طلب قديم
    if (state === 'failed' || state === 'deleted') throw new HttpError(409, 'هذه المحاولة انتهت. أغلق البطاقة وسجّل من جديد.');
    throw new HttpError(409, LOCK_MESSAGES[state] || LOCK_MESSAGES.pending);
  }

  let name = '';
  const finish = async (state: 'done' | 'failed' | 'unknown', message: string, pid: string | null = null) => {
    await env.DB.prepare(
      "UPDATE cash_receipts SET state = ?, message = ?, customer = ?, payment_id = COALESCE(?, payment_id), finished_at = datetime('now') WHERE request_id = ?",
    ).bind(state, message, name || null, pid, requestId).run();
    if (state !== 'failed') { await dropBox(env, box.id); await dropDebts(env); }
    const result = state === 'done' ? 'ok' : state === 'failed' ? 'denied' : 'error';
    await audit(env, user, 'cash_receipt', result, `${pid || customerId} / ${amount}`, `${state}: ${name}: ${message}`);
  };
  const fail = async (status: number, message: string): Promise<never> => {
    await finish('failed', message);
    throw new HttpError(status, message);
  };

  // 3. العميل والتكرار والتوزيع، من زوهو. لا كتابة بعد
  let lines: Allocation[];
  let repeated: number;
  try {
    const [customer, count, alloc] = await Promise.all([
      readCustomer(env, customerId), sameToday(env, customerId, amount, date), allocate(env, customerId, amount),
    ]);
    name = customer.name;
    repeated = count;
    lines = alloc.lines;
    // الاسم يُحفظ قبل الإرسال: إن توقف الخادم بعده، يعرف المدير لمن القبض
    await env.DB.prepare('UPDATE cash_receipts SET customer = ? WHERE request_id = ?').bind(name, requestId).run();
  } catch (e) {
    return fail(e instanceof HttpError ? e.status : 502,
      e instanceof HttpError ? e.publicMessage + ' لم يُسجَّل شيء.' : 'تعذّر الاتصال بزوهو. لم يُسجَّل شيء، ويمكنك المحاولة مجدداً.');
  }
  // المبلغ نفسه مرتين في اليوم ممكن، لكنه بتأكيد صريح في البطاقة
  if (repeated && b.again !== true) return fail(409, 'سُجّل اليوم قبض نقدي بالمبلغ نفسه من هذا الزبون. إن كان قبضاً آخر فأعد فتح البطاقة وأكّده.');

  // 4. الدفعة في الصندوق. بعد هذا الطلب لا إعادة تلقائية أبداً
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد إرسال القبض. لا تعد المحاولة: تحقق من دفعات الزبون في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».'
    : 'لم يصل رد واضح، فلا نعرف هل سُجّل القبض. لا تعد المحاولة: أخبر المدير باسم الزبون والمبلغ.';
  const unknown = async (): Promise<never> => {
    await finish('unknown', NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  };
  let created;
  try {
    created = await zohoRequest<{ payment?: { payment_id?: string } }>(env, 'POST', '/customerpayments', { timeoutMs: 30_000, body: {
      customer_id: customerId,
      payment_mode: MODE,
      amount,
      date,
      account_id: box.id,
      location_id: loc.id,
      description: `قبض نقدي — سجّله ${user.display_name} من تطبيق ميداني`,
      invoices: lines.map((l) => ({ invoice_id: l.invoice_id, amount_applied: l.applied })),
    } });
  } catch {
    return unknown();
  }
  if (!created.data) return unknown();
  if (created.data.code !== 0) {
    // زوهو رفض الطلب برمز خطأ صريح، فلم تُنشأ أي دفعة
    return fail(502, `زوهو رفض القبض: ${str(created.data.message || created.data.code).slice(0, 200)}`);
  }
  const pid = str(created.data.payment?.payment_id);
  if (!ID_RE.test(pid)) return unknown();
  await finish('done', 'تم التسجيل', pid);
  return json({ ok: true, payment_id: pid });
}

// ——— ما سُجّل من التطبيق في آخر 30 يوماً: لكل موظف ما سجّله، وللمدير الكل ———

interface Row {
  request_id: string; state: string; user_id: number | null; display_name: string | null; box: string; customer: string | null;
  amount: number; date: string; started_at: string; payment_id: string | null;
}

// سبب منع الحذف، أو null. والرصيد يُفحص عند الحذف نفسه
function undoBlocker(user: User, r: Pick<Row, 'state' | 'user_id' | 'date' | 'payment_id' | 'box'>, open: Reopened): string | null {
  if (r.state !== 'done') return 'لم تُعرف نتيجته بعد. يتحقق منه المدير في زوهو، ثم يحسمه من «الإدارة»، ثم «التحقق». لا تسجّله مرة ثانية.';
  if (!r.payment_id) return 'حسمه المدير بعد انقطاع، فلا يُحذف من التطبيق. حذفه في زوهو مباشرة.';
  if (user.role === 'admin') return null;
  if (r.user_id !== user.id) return 'تحذف ما سجّلته أنت فقط.';
  return r.date === todayAlgiers() || inReopened(open, r.box, r.date) ? null : 'مضى يومه، ومطابقته غير مفتوحة للتصحيح. اطلب حذفه من المدير.';
}

// ما قُبض من التطبيق في آخر 30 يوماً: في صندوق واحد (شاشة الصندوق)، أو كل ما يراه المستخدم
export async function receiptRows(env: Env, user: User, box?: string) {
  const by = box ? 'box = ?' : user.role === 'admin' ? '' : 'user_id = ?';
  const stmt = env.DB.prepare(
    "SELECT request_id, state, user_id, display_name, box, customer, amount, date, started_at, payment_id FROM cash_receipts WHERE state IN ('done', 'unknown') " +
    `AND started_at >= datetime('now', '-30 days')${by && ' AND ' + by} ORDER BY started_at DESC LIMIT 200`);
  const [{ results }, boxes, open] = await Promise.all([(by ? stmt.bind(box || user.id) : stmt).all<Row>(), listBoxes(env), reopened(env, user)]);
  const titles = new Map(boxes.data.map((b) => [b.id, b.name]));
  return results.map((r) => ({
    id: r.request_id, payment_id: r.payment_id, state: r.state, customer: r.customer || 'زبون', amount: r.amount, date: r.date, started_at: r.started_at,
    by: r.display_name, box: titles.get(r.box) || 'صندوق', blocker: undoBlocker(user, r, open),
  }));
}
export const listReceipts = async (env: Env, user: User) => json({ at: Date.now(), today: todayAlgiers(), receipts: await receiptRows(env, user) });

// ——— التراجع: حذف الدفعة في زوهو ———

export async function handleReceiptUndo(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ payment_id?: string }>(req);
  const pid = str(b.payment_id);
  if (!ID_RE.test(pid)) throw new HttpError(400, 'معرّف الدفعة غير صالح.');
  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, 'undo.cash_receipt', 'denied', pid, message);
    throw new HttpError(status, message);
  };
  const row = await env.DB.prepare("SELECT state, user_id, date, payment_id, box, customer, amount FROM cash_receipts WHERE payment_id = ? AND state = 'done'")
    .bind(pid).first<Row>();
  if (!row) return deny(404, 'هذا القبض غير مسجّل من التطبيق، أو حُذف من قبل.');
  const blocker = undoBlocker(user, row, await reopened(env, user));
  if (blocker) return deny(403, blocker);
  const markDeleted = async (message: string) => {
    await env.DB.prepare("UPDATE cash_receipts SET state = 'deleted', message = ?, finished_at = datetime('now') WHERE payment_id = ? AND state = 'done'")
      .bind(message, pid).run();
    await dropBox(env, row.box);
    await dropDebts(env);
  };

  // 1. الدفعة من جديد: ما زالت كما سُجّلت، دون إرجاع ولا مطابقة
  const r = await zohoRequest<{ payment?: ZPayment }>(env, 'GET', `/customerpayments/${pid}`, { timeoutMs: 15_000 }).catch(() => null);
  if (r && (r.status === 404 || r.data?.code === 1002)) {
    await markDeleted('حُذفت دفعته من زوهو مباشرة.');
    return json({ ok: true, message: 'هذا القبض محذوف من زوهو من قبل، فأُزيل من القائمة.' });
  }
  const p = r?.data?.code === 0 ? r.data.payment : null;
  if (!p) return deny(502, 'تعذّرت قراءة القبض من زوهو. لم يُحذف شيء.');
  if (str(p.payment_mode) !== MODE || str(p.account_id) !== row.box || !same(Number(p.amount) || 0, row.amount)) {
    return deny(409, 'تغيّر هذا القبض في زوهو بعد تسجيله، فلا يُحذف من التطبيق. أخبر المدير.');
  }
  if ((p.payment_refunds || []).length) return deny(409, 'أُرجع من هذا القبض مبلغ للزبون في زوهو، فلا يُحذف من التطبيق.');
  if ((p.imported_transactions || []).length) return deny(409, 'هذا القبض مطابَق مع كشف في زوهو، فلا يُحذف من التطبيق.');

  let locked;
  try { locked = await isReconciled(env, row.box, pid, row.date); } catch { return deny(502, 'تعذّرت قراءة حركات الصندوق من زوهو. لم يُحذف شيء.'); }
  if (locked) return deny(409, LOCKED);

  // 2. الرصيد الآن، لا المخزّن: ما صُرف من الصندوق لا يُحذف قبضه
  await dropBox(env, row.box);
  let balance: number | undefined;
  try { balance = (await listBoxes(env)).data.find((x) => x.id === row.box)?.balance; } catch { /* يُرفض أدناه */ }
  if (balance === undefined) return deny(502, 'تعذّرت قراءة رصيد الصندوق من زوهو. لم يُحذف شيء.');
  if (round2(balance - await heldOf(env, row.box) - row.amount) < 0) return deny(409, 'حذف هذا القبض يجعل الصندوق بالسالب، لأن جزءاً من المبلغ خرج منه أو ينتظر الخروج. لم يُحذف شيء.');

  // 3. الحذف. لا إعادة تلقائية بعد الطلب
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد طلب الحذف. لا تعد المحاولة: تحقق من دفعات الزبون في زوهو بعد دقيقة.'
    : 'لم يصل رد واضح، فلا نعرف هل حُذف القبض. لا تعد المحاولة: أخبر المدير باسم الزبون والمبلغ.';
  const cut = async (): Promise<never> => {
    await dropBox(env, row.box);
    await audit(env, user, 'undo.cash_receipt', 'error', pid, NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  };
  let del;
  try {
    del = await zohoRequest(env, 'DELETE', `/customerpayments/${pid}`, { timeoutMs: 30_000 });
  } catch {
    return cut();
  }
  if (!del.data) return cut();
  if (del.data.code !== 0) return deny(502, `زوهو رفض حذف القبض: ${str(del.data.message || del.data.code).slice(0, 200)}`);
  await markDeleted(`حذفه ${user.display_name}`);
  await audit(env, user, 'undo.cash_receipt', 'ok', pid, `${row.customer || ''}: ${row.amount}`);
  return json({ ok: true, message: 'حُذف القبض من زوهو، فعاد المبلغ ديناً على الزبون.' });
}
