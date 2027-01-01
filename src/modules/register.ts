import { can, requireSection } from '../sections';
import type { Env, Role, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { whatsappPhone } from '../phone';
import { zohoGet, zohoList, zohoRequest, zohoUpload, ZohoTimeout } from '../zoho';
import { audit } from '../audit';
import {
  ACCOUNT_CHEQUES_IN_HAND, ACCOUNT_ENDORSED, CACHE_KEY, DESTINATIONS, LOCATIONS, parseRoles, STATUS, todayAlgiers,
} from './constants';
import { parseImage, readCheque, readerConfigured, readOrientation, readTransfer } from './ocr';
import { allocateBills, canEndorse, endorseCheque } from './endorse';
import { OPENING_LABEL } from './fields';
import { custodyOnRegister } from './custody';
import { outBankOptions } from './outcheque';
import { dutyFromPayee, dutyKinds } from './dutycheque';
import { transferBankOptions } from './transfer';

// تسجيل شيك جديد من التطبيق: دفعة عميل بطريقة «شيك»، موزّعة على أقدم فواتير العميل.
// هذا ثاني مكان يكتب في زوهو بعد الإيداع، بموافقة ZEKRI (الإنشاء مباشرة دون اعتماد).
// القواعد نفسها: قفل في القاعدة قبل أي طلب، ولا إعادة تلقائية بعد إرسال طلب الإنشاء.

const ID_RE = /^\d{10,25}$/;
const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
const CHEQUE_RE = /^\d{7}$/;
const UNPAID_FILTER = 'Status.Unpaid';

// كل مندوب يسجّل شيكاً لأي عميل (بطلب ZEKRI يوم 7/11/2026)
export function registerRoles(env: Env): Role[] {
  return parseRoles(env.REGISTER_ROLES, 'admin,rep');
}
export const canRegister = (env: Env, user: User) => registerRoles(env).includes(user.role);

export function requireRegister(env: Env, user: User) {
  if (!canRegister(env, user)) throw new HttpError(403, 'ليست لديك صلاحية تسجيل الشيكات.');
}

// ——— قراءة فقط: الخيارات، والعملاء، والقراءة الآلية، ومعاينة التوزيع ———

export function registerOptions(env: Env, user: User): Response {
  return json({
    can_register: canRegister(env, user),
    reader: readerConfigured(env),
    // وجهة «مورد آخر» تظهّر الشيك فور تسجيله، والتظهير للمدير وحده
    destinations: DESTINATIONS.filter((d) => d !== 'Autre Fournisseur' || canEndorse(user)),
    locations: Object.entries(LOCATIONS).map(([key, v]) => ({ key, label: v.label })),
    // شيك الشركة الصادر لمورد: للمدير وحده، مثل التظهير
    out_banks: canEndorse(user) ? outBankOptions() : null,
    duty_kinds: canEndorse(user) ? dutyKinds() : [],
    // التحويل البنكي من عميل: لكل من يسجّل (بموافقة ZEKRI يوم 21/11/2026)
    transfer_banks: can(user, 'transfers') || can(user, 'vendors') ? transferBankOptions() : [],
  });
}

interface Contact { contact_id: string; contact_name: string; contact_type?: string; status?: string }

// زوهو يتجاهل نوع جهة الاتصال حين يجتمع مع البحث بالاسم، فيعيد العملاء والموردين معاً. نصفّي هنا.
export async function searchContacts(env: Env, type: 'customer' | 'vendor', q: string): Promise<{ id: string; name: string }[]> {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const data = await zohoGet<{ contacts?: Contact[] }>(env, '/contacts', {
    contact_type: type, filter_by: 'Status.Active', search_text: term, per_page: 30,
  });
  return (data.contacts || [])
    .filter((c) => c.contact_type === type)
    .map((c) => ({ id: c.contact_id, name: c.contact_name }));
}

export async function searchCustomers(env: Env, user: User, q: string): Promise<Response> {
  requireRegister(env, user);
  return json({ customers: await searchContacts(env, 'customer', q) });
}

// الأشكال القانونية لا تفيد في البحث بكلمة واحدة
const LEGAL_FORMS = new Set(['SARL', 'EURL', 'SPA', 'SNC', 'ETS', 'STE', 'SOCIETE', 'ENTREPRISE', 'EI', 'MR', 'MME', 'STÉ']);

// اقتراح جهات الاتصال من الاسم المقروء على الشيك: بالاسم كاملاً، ثم بأطول كلمتين فيه إن لم يُعثر على شيء.
// اقتراح فقط: الموظف يختار بنفسه.
export async function suggestContacts(env: Env, type: 'customer' | 'vendor', name: string): Promise<{ id: string; name: string }[]> {
  let list = await searchContacts(env, type, name);
  if (!list.length) {
    const words = [...new Set(name.toUpperCase().split(/[^\p{L}\p{N}]+/u))]
      .filter((w) => w.length >= 3 && !LEGAL_FORMS.has(w))
      .sort((a, b) => b.length - a.length)
      .slice(0, 2);
    for (const w of words) list = list.concat(await searchContacts(env, type, w));
  }
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).slice(0, 8);
}

export async function handleRead(req: Request, env: Env, user: User): Promise<Response> {
  requireRegister(env, user);
  const body = await readJson<{ image?: string; kind?: string }>(req);
  // إشعار التحويل البنكي: المبلغ والتاريخ والمرجع (بطلب ZEKRI يوم 24/11/2026)
  if (body.kind === 'transfer') {
    requireSection(user, 'transfers', 'vendors');
    const t = await readTransfer(env, parseImage(body.image), todayAlgiers(), user.role === 'admin');
    await audit(env, user, 'register.read', 'ok', t.reference, `transfer ${t.amount ?? '—'}${t.note ? ': ' + t.note : ''}`);
    return json({ reading: t });
  }
  requireSection(user, body.kind === 'out' || body.kind === 'duty' ? 'vendors' : 'cheques');
  const read = await readCheque(env, parseImage(body.image), user.role === 'admin');
  // شيك الضرائب أو كناس: النوع من اسم المستفيد، دون بحث عن مورد
  if (body.kind === 'duty') {
    await audit(env, user, 'register.read', 'ok', read.cheque_number, read.note);
    return json({ reading: { ...read, destination: null }, suggest: null, duty: dutyFromPayee(read.payee) });
  }
  // الوجهة لشيك العميل وحده، لا لشيك الشركة الصادر
  const reading = body.kind === 'out' ? { ...read, destination: null } : read;
  await audit(env, user, 'register.read', 'ok', reading.cheque_number, reading.note);
  // شيك العميل: اسم صاحب الحساب يقترح العميل. شيك الشركة الصادر (للمدير): اسم المستفيد يقترح المورد.
  const out = body.kind === 'out' && canEndorse(user);
  const name = out ? reading.payee : reading.drawer;
  let suggest: { name: string; list: { id: string; name: string }[] } | null = null;
  if (name) {
    // فشل البحث لا يُفشل القراءة: يبقى الاسم ظاهراً، ويبحث الموظف بيده
    const list = await suggestContacts(env, out ? 'vendor' : 'customer', name).catch(() => []);
    suggest = { name, list };
  }
  return json({ reading, suggest });
}

interface Invoice { invoice_id: string; invoice_number: string; date: string; balance: number; customer_id?: string }
export interface Allocation { invoice_id: string; number: string; date: string; balance: number; applied: number }

// الرصيد الافتتاحي: دين قبل الفواتير. قائمة الفواتير لا تعيده، ويُدفع بمعرّفه (ob_invoice_id) كأنه فاتورة.
// الباقي منه رقم واحد للزبون كله: إن كان له رصيد في أكثر من موقع ودُفع بعضه، لا يُعرف باقي كل واحد فلا يُربط شيء
export async function openingDebt(env: Env, customerId: string): Promise<{ invoice_id: string; balance: number }[]> {
  return (await readOpening(env, customerId)).opening;
}

// ومعه رقم واتساب الزبون، من القراءة نفسها (للوصل بعد التسجيل)
async function readOpening(env: Env, customerId: string): Promise<{ opening: { invoice_id: string; balance: number }[]; phone: string }> {
  const r = await zohoGet<{ contact?: { mobile?: string; phone?: string; outstanding_ob_receivable_amount?: number; opening_balances?: { ob_invoice_id?: string; opening_balance_amount?: number }[] } }>(env, `/contacts/${customerId}`);
  const phone = whatsappPhone(r.contact);
  const left = Math.round((Number(r.contact?.outstanding_ob_receivable_amount) || 0) * 100);
  const all = (r.contact?.opening_balances || [])
    .map((o) => ({ invoice_id: String(o.ob_invoice_id || ''), cents: Math.round((Number(o.opening_balance_amount) || 0) * 100) }))
    .filter((o) => ID_RE.test(o.invoice_id) && o.cents > 0);
  if (left <= 0 || !all.length) return { opening: [], phone };
  if (all.length === 1) return { opening: [{ invoice_id: all[0].invoice_id, balance: Math.min(left, all[0].cents) / 100 }], phone };
  return { opening: all.reduce((n, o) => n + o.cents, 0) === left ? all.map((o) => ({ invoice_id: o.invoice_id, balance: o.cents / 100 })) : [], phone };
}

// الأقدم أولاً: الرصيد الافتتاحي، ثم الفواتير
export async function allocate(env: Env, customerId: string, amount: number): Promise<{ lines: Allocation[]; unused: number; phone: string }> {
  const [{ opening, phone }, data] = await Promise.all([readOpening(env, customerId), zohoGet<{ invoices?: Invoice[] }>(env, '/invoices', {
    customer_id: customerId, filter_by: UNPAID_FILTER, sort_column: 'date', sort_order: 'A', per_page: 200,
  })]);
  const due: Invoice[] = [...opening.map((o) => ({ ...o, invoice_number: OPENING_LABEL, date: '' })),
    ...(data.invoices || []).filter((i) => !opening.some((o) => o.invoice_id === i.invoice_id))];
  let rest = Math.round(amount * 100);
  const lines: Allocation[] = [];
  for (const inv of due) {
    if (inv.customer_id && inv.customer_id !== customerId) continue;
    const bal = Math.round((Number(inv.balance) || 0) * 100);
    if (rest <= 0) break;
    if (bal <= 0) continue;
    const give = Math.min(bal, rest);
    lines.push({ invoice_id: inv.invoice_id, number: inv.invoice_number, date: inv.date, balance: bal / 100, applied: give / 100 });
    rest -= give;
  }
  return { lines, unused: rest / 100, phone };
}

export async function handlePreview(req: Request, env: Env, user: User): Promise<Response> {
  requireRegister(env, user);
  const b = await readJson<{ customer_id?: string; amount?: number; vendor_id?: string }>(req);
  const customerId = String(b.customer_id || '');
  const amount = Number(b.amount);
  if (!ID_RE.test(customerId)) throw new HttpError(400, 'اختر الزبون.');
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'المبلغ غير صالح.');
  const customer = await allocate(env, customerId, amount);
  // الشيك المظهّر لمورد: توزيعه أيضاً على أقدم فواتير المورد
  const vendorId = String(b.vendor_id || '');
  const vendor = ID_RE.test(vendorId) && canEndorse(user) ? await allocateBills(env, vendorId, amount) : null;
  return json({ ...customer, vendor });
}

// اتجاه صورة جديدة فقط (صورة بديلة عند تعديل الشيك)
export async function handleOrient(req: Request, env: Env, user: User): Promise<Response> {
  requireRegister(env, user);
  const body = await readJson<{ image?: string }>(req);
  return json({ rotation: (await readOrientation(env, parseImage(body.image))) ?? 0 });
}

// ——— الكتابة: إنشاء الدفعة ———

interface RegisterBody {
  request_id?: string;
  customer_id?: string;
  customer?: string;
  amount?: number;
  cheque_number?: string;
  destination?: string;
  location?: string;
  image?: string;
  vendor_id?: string;
  vendor?: string;
  // تاريخ الاستلام: اليوم افتراضياً، ويُغيَّر إن استُلم الشيك في يوم سابق
  date?: string;
}

const LOCK_MESSAGES: Record<string, string> = {
  pending: 'تسجيل هذا الشيك قيد التنفيذ الآن. انتظر قليلاً ثم ابحث عنه في «من الزبائن».',
  done: 'هذا الشيك مسجّل من قبل لنفس الزبون.',
  unknown: 'محاولة سابقة لتسجيل هذا الشيك لم تُعرف نتيجتها. ابحث عنه في «من الزبائن» قبل أي محاولة، وأخبر المدير.',
};

// هل حُذفت الدفعة من زوهو؟ نعم فقط إن ردّ زوهو صراحة بأنها غير موجودة. أي خطأ آخر أو انقطاع: لا.
export async function paymentDeleted(env: Env, pid: string): Promise<boolean> {
  try {
    const r = await zohoRequest<{ payment?: unknown }>(env, 'GET', `/customerpayments/${pid}`, { timeoutMs: 15_000 });
    return r.status === 404 || r.data?.code === 1002;
  } catch {
    return false;
  }
}

export function decodeBase64(data: string): Uint8Array {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function handleRegister(req: Request, env: Env, user: User): Promise<Response> {
  requireRegister(env, user);
  const b = await readJson<RegisterBody>(req);

  // 1. التحقق من المدخلات بنفس قواعد التحقق في زوهو
  const requestId = String(b.request_id || '');
  const customerId = String(b.customer_id || '');
  const customer = String(b.customer || '').trim().slice(0, 200);
  const amount = Math.round(Number(b.amount) * 100) / 100;
  const chq = String(b.cheque_number || '').trim();
  const dest = String(b.destination || '');
  const loc = LOCATIONS[String(b.location || '')];
  if (!REQUEST_RE.test(requestId)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  if (!ID_RE.test(customerId)) throw new HttpError(400, 'اختر الزبون.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  if (!CHEQUE_RE.test(chq) || chq === '0000000') throw new HttpError(400, 'رقم الشيك يجب أن يكون 7 أرقام.');
  if (!(DESTINATIONS as readonly string[]).includes(dest)) throw new HttpError(400, 'اختر وجهة الشيك.');
  if (!loc) throw new HttpError(400, 'اختر الموقع.');
  const endorsed = dest === 'Autre Fournisseur';
  if (endorsed && !canEndorse(user)) throw new HttpError(403, 'التظهير لمورد يحتاج إذن المدير. سجّل الشيك لبنك AGB أو الرستمية.');
  const vendorId = String(b.vendor_id || '');
  const vendorName = String(b.vendor || '').trim().slice(0, 200);
  if (endorsed && (!ID_RE.test(vendorId) || !vendorName)) throw new HttpError(400, 'اختر المورد الذي سُلّم له الشيك.');
  const image = b.image ? parseImage(b.image) : null;
  const today = todayAlgiers();
  const date = String(b.date || today).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) throw new HttpError(400, 'تاريخ الاستلام غير صالح: لا يكون بعد اليوم.');

  // 2. القفل: إدخال ذرّي. يرفض الطلب نفسه مرتين، والشيك نفسه لنفس العميل ما دام تسجيله السابق لم يفشل.
  const lock = () => env.DB.prepare(
    'INSERT INTO registrations (request_id, state, user_id, username, display_name, customer_id, customer, cheque_number, amount) ' +
    "VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?)",
  ).bind(requestId, user.id, user.username, user.display_name, customerId, customer, chq, amount).run();
  try {
    await lock();
  } catch {
    const same = await env.DB.prepare('SELECT state, payment_id FROM registrations WHERE request_id = ?')
      .bind(requestId).first<{ state: string; payment_id: string | null }>();
    if (same?.state === 'done') return json({ ok: true, payment_id: same.payment_id, repeated: true });
    const other = await env.DB.prepare(
      "SELECT state, payment_id FROM registrations WHERE customer_id = ? AND cheque_number = ? AND state != 'failed'",
    ).bind(customerId, chq).first<{ state: string; payment_id: string | null }>();
    // التسجيل السابق تم، لكن دفعته حُذفت من زوهو مباشرة (لا من التطبيق): يُحرَّر القفل ويُعاد الإدخال مرة واحدة.
    // هذا قفل في قاعدة التطبيق وحدها، لا إعادة لطلب كتابة في زوهو.
    let freed = false;
    if (!same && other?.state === 'done' && other.payment_id && await paymentDeleted(env, other.payment_id)) {
      await env.DB.prepare(
        "UPDATE registrations SET state = 'failed', message = ?, finished_at = COALESCE(finished_at, datetime('now')) WHERE payment_id = ? AND state = 'done'",
      ).bind('حُذفت دفعته من زوهو، فصار تسجيله من جديد ممكناً.', other.payment_id).run();
      await audit(env, user, 'register', 'ok', `${other.payment_id} / ${chq}`, 'unlocked: payment deleted in Zoho');
      try { await lock(); freed = true; } catch { /* سباق مع طلب آخر: يبقى الرفض */ }
    }
    if (!freed) {
      const state = same?.state || other?.state || 'pending';
      await audit(env, user, 'register', 'denied', `${customerId} / ${chq}`, `locked:${state}`);
      throw new HttpError(409, LOCK_MESSAGES[state] || LOCK_MESSAGES.pending);
    }
  }

  const finish = async (state: 'done' | 'failed' | 'unknown', message: string, paymentId: string | null = null) => {
    await env.DB.prepare(
      "UPDATE registrations SET state = ?, message = ?, payment_id = COALESCE(?, payment_id), finished_at = datetime('now') WHERE request_id = ?",
    ).bind(state, message, paymentId, requestId).run();
    await env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(CACHE_KEY).run();
    const result = state === 'done' ? 'ok' : state === 'failed' ? 'denied' : 'error';
    await audit(env, user, 'register', result, paymentId ? `${paymentId} / ${chq}` : `${customerId} / ${chq}`, `${state}: ${message}`);
  };
  const fail = async (status: number, message: string): Promise<never> => {
    await finish('failed', message);
    throw new HttpError(status, message);
  };

  // 3. هل الشيك مسجّل في زوهو من قبل (من خارج التطبيق)؟ وتوزيع المبلغ على الفواتير
  let lines: Allocation[];
  try {
    const dup = await zohoList<{ payment_id: string; cf_n_cheque?: string }>(env, '/customerpayments', 'customerpayments', {
      customer_id: customerId, filter_by: 'PaymentMode.Check',
    });
    if (dup.some((p) => String(p.cf_n_cheque || '').trim() === chq)) {
      return fail(409, 'شيك بهذا الرقم مسجّل من قبل لهذا الزبون في زوهو.');
    }
    lines = (await allocate(env, customerId, amount)).lines;
  } catch (e) {
    if (e instanceof HttpError) {
      if (e.status === 409) throw e;
      return fail(e.status, e.publicMessage + ' لم يُسجَّل شيء.');
    }
    return fail(502, 'تعذّر الاتصال بزوهو. لم يُسجَّل شيء، ويمكنك المحاولة مجدداً.');
  }

  // 4. إنشاء الدفعة. بعد هذا الطلب لا إعادة تلقائية أبداً.
  // تاريخ الدفعة هو تاريخ الاستلام، فيصير تاريخ ترحيلها وتطبيقها على الفواتير أيضاً
  const logLine = `${today} — تسجيل الشيك${date !== today ? ` (استُلم ${date})` : ''} من تطبيق ميداني (${user.display_name})`;
  const payment = {
    customer_id: customerId,
    payment_mode: 'Check',
    amount,
    date,
    reference_number: chq,
    account_id: dest === 'Autre Fournisseur' ? ACCOUNT_ENDORSED : ACCOUNT_CHEQUES_IN_HAND,
    location_id: loc.id,
    description: `شيك ${chq} — سجّله ${user.display_name} من تطبيق ميداني`,
    custom_fields: [
      { api_name: 'cf_n_cheque', value: chq },
      { api_name: 'cf_d_pos_vers', value: dest },
      { api_name: 'cf_5d7197', value: STATUS.IN_HAND },
      { api_name: 'cf_fffaad', value: logLine },
    ],
    invoices: lines.map((l) => ({ invoice_id: l.invoice_id, amount_applied: l.applied })),
  };

  const NO_RETRY = 'لم يصل رد واضح من زوهو بعد إرسال التسجيل. لا تعد المحاولة: ابحث عنه في «من الزبائن» بعد دقيقة وتحقق، ثم أخبر المدير.';
  let created;
  try {
    created = await zohoRequest<{ payment?: { payment_id?: string } }>(env, 'POST', '/customerpayments', { body: payment, timeoutMs: 30_000 });
  } catch (e) {
    await finish('unknown', NO_RETRY);
    if (e instanceof ZohoTimeout) throw new HttpError(504, NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  }
  if (!created.data) {
    await finish('unknown', NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  }
  if (created.data.code !== 0) {
    // زوهو رفض الطلب برمز خطأ صريح (قاعدة تحقق مثلاً)، فلم تُنشأ أي دفعة
    return fail(502, `زوهو رفض التسجيل: ${String(created.data.message || created.data.code).slice(0, 200)}`);
  }
  const pid = String(created.data.payment?.payment_id || '');
  if (!ID_RE.test(pid)) {
    await finish('unknown', NO_RETRY);
    throw new HttpError(504, NO_RETRY);
  }

  // 5. صورة الشيك مرفقاً على الدفعة. فشلها لا يلغي التسجيل.
  let warning: string | null = null;
  if (image) {
    try {
      const ext = image.type === 'image/png' ? 'png' : image.type === 'image/webp' ? 'webp' : 'jpg';
      const up = await zohoUpload(env, `/customerpayments/${pid}/attachment`, 'attachment', {
        name: `cheque-${chq}.${ext}`, type: image.type, bytes: decodeBase64(image.data),
      });
      if (!up.data || up.data.code !== 0) {
        console.error('attachment failed', up.status, up.data?.code, up.data?.message);
        warning = 'سُجّل الشيك، لكن تعذّر رفع صورته إلى زوهو.';
      }
    } catch {
      warning = 'سُجّل الشيك، لكن لم يصل رد واضح عند رفع صورته. تحقق منها في صفحة التفاصيل.';
    }
  } else {
    warning = 'سُجّل الشيك دون صورة.';
  }

  await finish('done', warning || 'تم التسجيل', pid);
  // العهدة: الشيك عند من سجّله. فشلها لا يمس التسجيل في زوهو
  if (!endorsed) await custodyOnRegister(env, user, pid).catch((e) => console.error('custody', e));

  // 6. الشيك المظهّر لمورد: دفعة المورد مباشرة بعد دفعة العميل. فشلها لا يلغي التسجيل،
  // والشيك يبقى «في الحوزة» في حساب الشيكات المظهّرة حتى يُتمّ تظهيره من صفحته.
  let endorse: { state: string; message: string; vendor_payment_id?: string } | null = null;
  if (endorsed) {
    const r = await endorseCheque(env, user, pid, vendorId, vendorName);
    endorse = { state: r.state, message: r.state === 'done' ? (r.warning || r.message) : r.message, vendor_payment_id: r.vendor_payment_id };
    if (r.state !== 'done') {
      const tail = r.state === 'unknown' ? r.message : `${r.message} أتمّ التظهير من صفحة الشيك.`;
      warning = `سُجّل الشيك، لكن لم يكتمل تظهيره للمورد: ${tail}`;
    } else if (r.warning) {
      warning = r.warning;
    }
  }
  return json({ ok: true, payment_id: pid, warning, allocated: lines.length, endorse });
}
