import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoRequest, ZohoTimeout } from '../zoho';
import { audit } from '../audit';
import { DEPOSIT_DATE_FIELD } from './depositdate';
import { bankCollectedDate, showDate } from './banksms';
import { ACCOUNT_CHEQUES_IN_HAND, ACCOUNT_ENDORSED, CACHE_KEY, DEST, NO_RETRY_PREFIX, STATUS, todayAlgiers } from './constants';
import { collectUnsettled, MANUAL_LINE_RE, MANUAL_UNDO_TEXT } from './cashin';
import { isBankTransfer, transferBankLabel } from './transfer';

// التراجع عن آخر عملية على الشيك، بموافقة ZEKRI يوم 2/11/2026:
//   الإيداع  ← حذف المعاملة البنكية، والحالة تعود «في الحوزة»
//   التظهير  ← حذف دفعة المورد، والحالة تعود «في الحوزة»
//   التسجيل  ← حذف دفعة العميل
//   التحصيل اليدوي ← الحالة تعود «مودع في البنك» (بموافقة ZEKRI يوم 24/11/2026، للمدير، لا لتحصيل رسالة البنك)
// يشمل ما أُنشئ قبل التطبيق. المدير يتراجع عن أي عملية، والمندوب عن عملياته هو فقط.
// التراجع يكون من آخر عملية إلى أولها، ويُفحص كل شيء في زوهو قبل الحذف.
// لا إعادة تلقائية بعد طلب الحذف: إن انقطع الرد يُطلب التحقق.

const ID_RE = /^\d{10,25}$/;

export type UndoKind = 'collect' | 'deposit' | 'endorse' | 'register';

interface Payment {
  payment_id: string;
  payment_number?: string;
  customer_name?: string;
  amount?: number;
  date?: string;
  account_id?: string;
  payment_mode?: string;
  deposit_details?: { deposit_id?: string; account_name?: string; deposit_bank_id?: string }[];
  payment_refunds?: unknown[];
  custom_field_hash?: Record<string, string>;
}

interface VendorPayment {
  payment_id: string;
  vendor_name?: string;
  payment_number?: string;
  amount?: number;
  paid_through_account_id?: string;
  reference_number?: string;
  cf_n_cheque?: string;
  cf_c3f811_unformatted?: string;
}

export interface UndoPlan {
  kind: UndoKind;
  title: string;
  // ما سيحدث بالضبط، يُعرض في نافذة التأكيد
  effect: string;
  // سبب المنع إن وُجد، وإلا فالتراجع ممكن
  blocker: string | null;
  txn_id?: string;
  vendor_payment_id?: string;
}

const str = (v: unknown) => String(v ?? '').trim();
const isRostomia = (p: Payment) => str(p.custom_field_hash?.cf_d_pos_vers) === DEST.ROSTOMIA;
const digits = (v: unknown) => str(v).replace(/\D/g, '').replace(/^0+/, '');

// قراءة قبل أي كتابة: انقطاعها لم يغيّر شيئاً، فالمحاولة من جديد مسموحة (502 لا 504)
async function read<T>(env: Env, path: string, params?: Record<string, string | number>) {
  try {
    return await zohoRequest<T>(env, 'GET', path, { params, timeoutMs: 15_000 });
  } catch (e) {
    if (e instanceof ZohoTimeout) throw new HttpError(502, 'زوهو لم يرد. لم يتغيّر شيء، ويمكنك المحاولة مجدداً.');
    throw e;
  }
}

async function readPayment(env: Env, pid: string): Promise<Payment | null> {
  const r = await read<{ payment?: Payment }>(env, `/customerpayments/${pid}`);
  if (r.status === 404 || r.data?.code === 1002) return null;
  if (!r.data || r.data.code !== 0 || !r.data.payment) throw new HttpError(502, 'تعذّرت قراءة الشيك من زوهو.');
  return r.data.payment;
}

// دفعة المورد التي سُلّم بها هذا الشيك: من حساب الشيكات المظهّرة، بالمبلغ نفسه،
// ومربوطة بسجل الشيك الوارد أو تحمل رقمه. تعمل أيضاً للتظهير القديم قبل التطبيق.
export async function findVendorPayment(env: Env, p: Payment): Promise<VendorPayment | null> {
  const r = await read<{ vendorpayments?: VendorPayment[] }>(env, '/vendorpayments', { amount: Number(p.amount) || 0, per_page: 50 });
  if (!r.data || r.data.code !== 0) throw new HttpError(502, 'تعذّر البحث عن دفعة المورد في زوهو.');
  const cf = p.custom_field_hash || {};
  const incoming = str(cf.cf_a1dfce_unformatted);
  const chq = digits(cf.cf_n_cheque);
  const hits = (r.data.vendorpayments || []).filter((v) => {
    if (str(v.paid_through_account_id) !== ACCOUNT_ENDORSED) return false;
    if (Math.abs((Number(v.amount) || 0) - (Number(p.amount) || 0)) > 0.005) return false;
    if (incoming && str(v.cf_c3f811_unformatted) === incoming) return true;
    return !!chq && (digits(v.cf_n_cheque) === chq || digits(v.reference_number) === chq);
  });
  if (hits.length > 1) throw new HttpError(409, 'وُجدت أكثر من دفعة مورد لهذا الشيك. راجعها في زوهو.');
  return hits[0] || null;
}

// ما الذي يمكن التراجع عنه الآن؟ آخر عملية فقط.
export async function undoPlan(env: Env, p: Payment): Promise<UndoPlan | null> {
  const cf = p.custom_field_hash || {};
  const status = str(cf.cf_5d7197);
  const deposits = p.deposit_details || [];

  // 0. التحصيل اليدوي: آخر سطر تحصيل في السجل يدوي من التطبيق، ولم يؤكده البنك برسالة
  // والتحويل البنكي مثله (منذ 24/11/2026): في الحوزة مع إيداعه، أو في حساب البنك مباشرة (قبل 25/11/2026)
  if (status === STATUS.COLLECTED && lastIsManualCollect(cf.cf_fffaad)) {
    const transfer = !!transferBankLabel(p);
    const plan: UndoPlan = {
      kind: 'collect', title: 'التراجع عن التحصيل',
      effect: transfer ? `تعود حالة التحويل «${STATUS.DEPOSITED}» في زوهو.` : `تعود حالة الشيك «${STATUS.DEPOSITED}» في زوهو، ويبقى إيداعه كما هو.`,
      blocker: null,
    };
    const bank = bankCollectedDate(cf.cf_fffaad);
    if (bank) return { ...plan, blocker: `البنك أكّد تحصيل هذا الشيك برسالة يوم ${showDate(bank)}، فلا يمكن التراجع عن تحصيله.` };
    if (!deposits.length && !transfer) return { ...plan, blocker: 'لا إيداع لهذا الشيك في زوهو. راجعه هناك.' };
    return plan;
  }

  // التحويل البنكي لا يُتراجع عن إيداعه وحده: يُحذف كله، إيداعه ودفعته، من «تحويلات سجّلتها» (transfer.ts)
  if (isBankTransfer(p)) return null;

  // 1. الإيداع. وللرستمية الإيداع هو تسليمه في الجزائر أو قسنطينة، فيُسمّى «التسليم» (طلب ZEKRI يوم 23/11/2026)
  if (deposits.length > 0) {
    const plan: UndoPlan = isRostomia(p) ? {
      kind: 'deposit', title: 'التراجع عن التسليم',
      effect: `يُحذف تسليم الشيك للرستمية (الإيداع في «${str(deposits[0].account_name) || 'حساب الرستمية'}») من زوهو، وتعود حالة الشيك «${STATUS.IN_HAND}» في عهدة من سلّمه.`,
      blocker: null,
    } : {
      kind: 'deposit', title: 'التراجع عن الإيداع',
      effect: `يُحذف الإيداع في «${str(deposits[0].account_name) || 'البنك'}» من زوهو، وتعود حالة الشيك «${STATUS.IN_HAND}».`,
      blocker: null,
    };
    if (status === STATUS.COLLECTED) return { ...plan, blocker: 'الشيك محصّل، فلا يمكن التراجع عن إيداعه.' };
    // الحالة قد تعود «مودع في البنك» بعد التحصيل بتعديل في زوهو، وسطر رسالة البنك يبقى في السجل
    const collected = bankCollectedDate(cf.cf_fffaad);
    if (collected) {
      return { ...plan, blocker: `البنك أكّد تحصيل هذا الشيك برسالة يوم ${showDate(collected)}، فلا يمكن التراجع عن إيداعه.` };
    }
    if (status !== STATUS.DEPOSITED) return { ...plan, blocker: `حالة الشيك «${status || 'فارغة'}» وليست «${STATUS.DEPOSITED}».` };
    if (deposits.length > 1) return { ...plan, blocker: 'للشيك أكثر من إيداع في زوهو. راجعه هناك.' };
    if (p.account_id !== ACCOUNT_CHEQUES_IN_HAND) return { ...plan, blocker: 'الشيك ليس في حساب الشيكات في الحوزة.' };
    const tid = str(deposits[0].deposit_id);
    if (!ID_RE.test(tid)) return { ...plan, blocker: 'تعذّر تحديد الإيداع في زوهو.' };
    const r = await read<{ banktransaction?: { line_items?: { transaction_id?: string }[]; imported_transactions?: unknown[]; status?: string } }>(
      env, `/banktransactions/${tid}`,
    );
    const t = r.data?.banktransaction;
    if (!r.data || r.data.code !== 0 || !t) return { ...plan, blocker: 'تعذّرت قراءة الإيداع من زوهو.' };
    const lines = t.line_items || [];
    if (lines.length !== 1 || str(lines[0].transaction_id) !== p.payment_id) {
      return { ...plan, blocker: 'هذا الإيداع يضم شيكات أخرى، فحذفه يلغي إيداعها أيضاً. راجعه في زوهو.' };
    }
    if ((t.imported_transactions || []).length > 0 || ['matched', 'reconciled'].includes(str(t.status))) {
      return { ...plan, blocker: 'الإيداع مطابَق مع كشف البنك، فلا يمكن حذفه من التطبيق.' };
    }
    return { ...plan, txn_id: tid };
  }

  // 2. التظهير
  const inEndorsed = p.account_id === ACCOUNT_ENDORSED;
  if (inEndorsed && (status === STATUS.ENDORSED || status === STATUS.IN_HAND)) {
    const vp = await findVendorPayment(env, p);
    if (vp) {
      return {
        kind: 'endorse', title: 'التراجع عن التظهير',
        effect: `تُحذف دفعة المورد ${str(vp.vendor_name)} (${str(vp.payment_number)}) من زوهو، فتعود فواتيره غير مدفوعة، وتعود حالة الشيك «${STATUS.IN_HAND}».`,
        blocker: null, vendor_payment_id: vp.payment_id,
      };
    }
    if (status === STATUS.ENDORSED) {
      return { kind: 'endorse', title: 'التراجع عن التظهير', effect: '', blocker: 'لم تُعرف دفعة المورد لهذا الشيك. راجعها في زوهو.' };
    }
  }

  // 3. التسجيل
  const plan: UndoPlan = {
    kind: 'register', title: 'حذف تسجيل الشيك',
    effect: 'تُحذف دفعة الزبون من زوهو، فتعود فواتيره غير مدفوعة، ويختفي الشيك من التطبيق.',
    blocker: null,
  };
  // الشيك المرفوض أو المعاد أو شيك الضمان: مراحل لم يدخلها التطبيق بعد
  if (status !== STATUS.IN_HAND) return null;
  if ((p.payment_refunds || []).length > 0) return { ...plan, blocker: 'للدفعة استرداد مسجّل في زوهو.' };
  return plan;
}

// آخر سطر تحصيل يدوي أو تراجع عنه في سجل الدفعة: تحصيل؟
function lastIsManualCollect(log: unknown): boolean {
  const lines = str(log).split('\n').map((l) => l.trim()).filter((l) => MANUAL_LINE_RE.test(l) || l.includes(MANUAL_UNDO_TEXT));
  return lines.length > 0 && MANUAL_LINE_RE.test(lines[lines.length - 1]);
}

// من أنجز العملية في التطبيق؟ المندوب يتراجع عن عملياته هو فقط
async function performer(env: Env, kind: UndoKind, pid: string): Promise<number | null> {
  const sql = {
    collect: "SELECT user_id FROM collections WHERE payment_id = ? AND state IN ('done', 'unknown')",
    deposit: "SELECT user_id FROM deposits WHERE payment_id = ? AND state IN ('done', 'unknown')",
    endorse: "SELECT user_id FROM endorsements WHERE payment_id = ? AND state IN ('done', 'unknown')",
    register: "SELECT user_id FROM registrations WHERE payment_id = ? AND state = 'done'",
  }[kind];
  const row = await env.DB.prepare(sql).bind(pid).first<{ user_id: number | null }>();
  return row?.user_id ?? null;
}

export async function canUndo(env: Env, user: User, kind: UndoKind, pid: string): Promise<boolean> {
  if (user.role === 'admin') return true;
  return (await performer(env, kind, pid)) === user.id;
}

// قفل الإيداع «قيد التنفيذ» أو «غير معروف»: إيداع أو تراجع عنه لم تُعرف نتيجته بعد
// والتحصيل اليدوي أو التراجع عنه إن لم تُعرف نتيجته يقفل الإيداع والتحصيل معاً
async function depositUnsettled(env: Env, pid: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 FROM deposits WHERE payment_id = ? AND state IN ('pending', 'unknown')").bind(pid).first();
  return !!row || (await collectUnsettled(env, pid));
}
const UNSETTLED = 'عملية سابقة على إيداع هذا الشيك لم تُعرف نتيجتها. لا تعد المحاولة، وأخبر المدير ليتحقق في زوهو.';

const NOT_YOURS = 'يتراجع المندوب عن العمليات التي أنجزها هو من التطبيق فقط. اطلب ذلك من المدير.';

// لصفحة التفاصيل: خيار التراجع المتاح لهذا المستخدم، أو لا شيء
export async function undoForDetail(env: Env, user: User, p: Payment): Promise<(UndoPlan & { allowed: boolean }) | null> {
  let plan: UndoPlan | null;
  try {
    plan = await undoPlan(env, p);
  } catch {
    return null;
  }
  if (!plan) return null;
  const mine = await canUndo(env, user, plan.kind, p.payment_id);
  if (!mine) {
    // المندوب لا يرى زر تراجع لعملية غيره
    return null;
  }
  const blocker = plan.blocker || ((plan.kind === 'deposit' || plan.kind === 'collect') && (await depositUnsettled(env, p.payment_id)) ? UNSETTLED : null);
  return { kind: plan.kind, title: plan.title, effect: plan.effect, blocker, allowed: !blocker };
}

function logLine(user: User, text: string): string {
  return `${todayAlgiers()} — ${text} من تطبيق ميداني (${user.display_name})`;
}

async function setStatus(env: Env, p: Payment, user: User, text: string, clearDepositDate = false): Promise<boolean> {
  const old = str(p.custom_field_hash?.cf_fffaad);
  const line = logLine(user, text);
  const put = (clear: boolean) => zohoRequest(env, 'PUT', `/customerpayments/${p.payment_id}`, {
    body: { custom_fields: [
      { api_name: 'cf_5d7197', value: STATUS.IN_HAND },
      { api_name: 'cf_fffaad', value: old ? `${old}\n${line}` : line },
      ...(clear ? [{ api_name: DEPOSIT_DATE_FIELD, value: '' }] : []),
    ] },
  });
  try {
    const up = await put(clearDepositDate);
    if (up.data && up.data.code === 0) return true;
    // رفض صريح (لم يُنفَّذ شيء): إن كان السبب تفريغ تاريخ الإيداع، نعيد الحالة دونه
    if (clearDepositDate && up.data && up.data.code !== 0) {
      const again = await put(false);
      return !!again.data && again.data.code === 0;
    }
    return false;
  } catch {
    return false;
  }
}

const NO_RETRY = 'لم يصل رد واضح من زوهو بعد طلب الحذف. لا تعد المحاولة: حدّث الصفحة بعد دقيقة وتحقق، ثم أخبر المدير.';

async function del(env: Env, path: string): Promise<{ ok: boolean; message: string }> {
  let r;
  try {
    r = await zohoRequest(env, 'DELETE', path, { timeoutMs: 30_000 });
  } catch (e) {
    if (e instanceof ZohoTimeout) throw new HttpError(504, NO_RETRY);
    throw e;
  }
  if (!r.data) throw new HttpError(504, NO_RETRY);
  if (r.data.code !== 0) return { ok: false, message: `زوهو رفض الحذف: ${str(r.data.message || r.data.code).slice(0, 200)}` };
  return { ok: true, message: '' };
}

const UNDO_UNKNOWN = 'انقطع الرد بعد طلب حذف الإيداع (تراجع). تحقق في زوهو: إن حُذف الإيداع فأرجع حالة الشيك «في الحوزة» وفرّغ تاريخ الإيداع، ثم حرّر القفل.';

// قفل «غير معروف» على الشيك بعد تراجع منقطع. يُبقي صاحب الإيداع الأصلي إن وُجد سطره
async function markUndoUnknown(env: Env, user: User, p: Payment, txnId: string): Promise<void> {
  const cf = p.custom_field_hash || {};
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO deposits (payment_id, state, user_id, username, display_name, customer, cheque_number, amount, bank_txn_id, message, finished_at) " +
        "VALUES (?, 'unknown', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) " +
        "ON CONFLICT(payment_id) DO UPDATE SET state = 'unknown', message = excluded.message, bank_txn_id = excluded.bank_txn_id, finished_at = datetime('now')",
      ).bind(p.payment_id, user.id, user.username, user.display_name, str(p.customer_name) || null, str(cf.cf_n_cheque) || null,
        Number(p.amount) || null, txnId || null, UNDO_UNKNOWN),
      env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(CACHE_KEY),
    ]);
  } catch (e) {
    console.error('undo unknown lock', e instanceof Error ? e.message : e);
  }
}

export async function handleUndo(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ payment_id?: string; kind?: string }>(req);
  const pid = str(b.payment_id);
  const kind = str(b.kind) as UndoKind;
  if (!ID_RE.test(pid)) throw new HttpError(400, 'معرّف الدفعة غير صالح.');
  if (!['collect', 'deposit', 'endorse', 'register'].includes(kind)) throw new HttpError(400, 'نوع التراجع غير صالح.');
  // التحصيل اليدوي للمدير وحده، والتراجع عنه كذلك
  if (kind === 'collect' && user.role !== 'admin') throw new HttpError(403, 'التراجع عن التحصيل للمدير وحده.');

  const target = `${pid} / ${kind}`;
  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, `undo.${kind}`, 'denied', target, message);
    throw new HttpError(status, message);
  };

  if (!(await canUndo(env, user, kind, pid))) return deny(403, NOT_YOURS);

  // إيداع أو تراجع سابق عن الإيداع لم تُعرف نتيجته: لا محاولة جديدة حتى يتحقق المدير ويحرّر القفل
  if ((kind === 'deposit' || kind === 'collect') && (await depositUnsettled(env, pid))) return deny(409, UNSETTLED);

  // 1. قراءة الشيك من جديد، والتأكد أن آخر عملية هي التي طلب المستخدم التراجع عنها
  const p = await readPayment(env, pid);
  if (!p) return deny(404, 'هذا الشيك غير موجود في زوهو، ربما حُذف من قبل.');
  const plan = await undoPlan(env, p);
  if (!plan || plan.kind !== kind) return deny(409, 'تغيّرت حالة الشيك. حدّث الصفحة.');
  if (plan.blocker) return deny(409, plan.blocker);
  const chq = str(p.custom_field_hash?.cf_n_cheque);

  const done = async (message: string, warning?: string) => {
    await env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(CACHE_KEY).run();
    await audit(env, user, `undo.${kind}`, 'ok', target, `${chq}: ${warning || message}`);
    return json({ ok: true, message, warning });
  };

  // التحصيل اليدوي: كتابة واحدة تعيد الحالة «مودع في البنك»، دون حذف
  if (kind === 'collect') {
    const old = str(p.custom_field_hash?.cf_fffaad);
    const line = logLine(user, MANUAL_UNDO_TEXT);
    let up;
    try {
      up = await zohoRequest(env, 'PUT', `/customerpayments/${pid}`, {
        body: { custom_fields: [
          { api_name: 'cf_5d7197', value: STATUS.DEPOSITED },
          { api_name: 'cf_fffaad', value: old ? `${old}\n${line}` : line },
        ] },
      });
    } catch (e) {
      if (!(e instanceof ZohoTimeout)) throw e;
      up = null;
    }
    if (!up || !up.data) {
      const msg = `${NO_RETRY_PREFIX} طلب التراجع عن التحصيل. لا تعد المحاولة: افتح الشيك في زوهو، فإن كانت حالته «${STATUS.DEPOSITED}» فقد تم، ثم احسمه في «الإدارة»، ثم «التحقق».`;
      await env.DB.prepare(
        "INSERT INTO collections (payment_id, state, user_id, username, display_name, customer, cheque_number, amount, message, finished_at) " +
        "VALUES (?, 'unknown', ?, ?, ?, ?, ?, ?, ?, datetime('now')) " +
        "ON CONFLICT(payment_id) DO UPDATE SET state = 'unknown', message = excluded.message, finished_at = datetime('now')",
      ).bind(pid, user.id, user.username, user.display_name, str(p.customer_name) || null, chq || null, Number(p.amount) || null, msg).run();
      await env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(CACHE_KEY).run();
      await audit(env, user, 'undo.collect', 'error', target, msg);
      throw new HttpError(504, msg);
    }
    if (up.data.code !== 0) return deny(502, `زوهو رفض التراجع: ${str(up.data.message || up.data.code).slice(0, 200)}. لم يتغيّر شيء.`);
    await env.DB.prepare(
      "UPDATE collections SET state = 'failed', message = ?, finished_at = datetime('now') WHERE payment_id = ?",
    ).bind(`تراجع عن التحصيل (${user.display_name})`, pid).run();
    return done(`أُلغي التحصيل، وعادت حالة ${transferBankLabel(p) ? "التحويل" : "الشيك"} «${STATUS.DEPOSITED}».`);
  }

  // 2. الحذف، ثم إرجاع الحالة
  if (kind === 'deposit') {
    const rost = isRostomia(p);
    const what = rost ? 'التسليم' : 'الإيداع';
    const r = await del(env, `/banktransactions/${plan.txn_id}`).catch(async (e) => {
      await audit(env, user, 'undo.deposit', 'error', target, String(e.message));
      // انقطع الرد بعد طلب الحذف: قد يكون الإيداع حُذف والحالة بقيت «مودع في البنك».
      // يُقفل الشيك «بانتظار التحقق» كما في الإيداع، فيظهر تنبيه للمدير ولا تُعاد المحاولة.
      if (e instanceof HttpError && e.status === 504) await markUndoUnknown(env, user, p, plan.txn_id || '');
      throw e;
    });
    if (!r.ok) return deny(502, r.message);
    await env.DB.prepare(
      "UPDATE deposits SET state = 'failed', message = ?, finished_at = datetime('now') WHERE payment_id = ?",
    ).bind(`تراجع عن ${what} (${user.display_name})`, pid).run();
    const ok = await setStatus(env, p, user, rost ? 'تراجع عن التسليم للرستمية' : 'تراجع عن الإيداع', true);
    await env.DB.prepare('DELETE FROM deposit_dates WHERE payment_id = ?').bind(pid).run();
    return done(`حُذف ${what}، وعاد الشيك «في الحوزة».`,
      ok ? undefined : `حُذف ${what}، لكن تعذّر إرجاع حالة الشيك إلى «في الحوزة». حدّثها في زوهو.`);
  }

  if (kind === 'endorse') {
    const r = await del(env, `/vendorpayments/${plan.vendor_payment_id}`).catch(async (e) => {
      await audit(env, user, 'undo.endorse', 'error', target, String(e.message));
      throw e;
    });
    if (!r.ok) return deny(502, r.message);
    await env.DB.prepare(
      "UPDATE endorsements SET state = 'failed', message = ?, finished_at = datetime('now') WHERE payment_id = ?",
    ).bind(`تراجع عن التظهير (${user.display_name})`, pid).run();
    const status = str(p.custom_field_hash?.cf_5d7197);
    const ok = status === STATUS.IN_HAND ? true : await setStatus(env, p, user, 'تراجع عن التظهير');
    return done('حُذفت دفعة المورد، وعاد الشيك «في الحوزة».',
      ok ? undefined : 'حُذفت دفعة المورد، لكن تعذّر إرجاع حالة الشيك إلى «في الحوزة». حدّثها في زوهو.');
  }

  const r = await del(env, `/customerpayments/${pid}`).catch(async (e) => {
    await audit(env, user, 'undo.register', 'error', target, String(e.message));
    throw e;
  });
  if (!r.ok) return deny(502, r.message);
  // يحرّر الفهرس الفريد، فيمكن تسجيل الشيك نفسه من جديد
  await env.DB.prepare(
    "UPDATE registrations SET state = 'failed', message = ?, finished_at = datetime('now') WHERE payment_id = ?",
  ).bind(`حُذف التسجيل (${user.display_name})`, pid).run();
  return done(`حُذف تسجيل شيك ${p.customer_name || ''} من زوهو.`);
}
