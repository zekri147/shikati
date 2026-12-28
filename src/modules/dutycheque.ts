import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoGet } from '../zoho';
import { audit } from '../audit';
import { todayAlgiers } from './constants';
import { canEndorse } from './endorse';
import { parseImage } from './ocr';
import { dutyTaken, FREE } from './dutynumber';
import { bankBalance, OUT_BANKS } from './outcheque';
import { chequeDigits, vendorCheques, type OutCheque } from './outgoing';
import { createExpense, dropPhoto, photoResponse, removeExpense, sendPhoto, type ZExpense } from './zohoexpense';

// شيك الشركة للضرائب وكناس وكاسنوس (بموافقة ZEKRI يوم 28/12/2026): مصروف في زوهو من حساب البنك، لا دفعة مورد.
// في قسم «الموردون» للمدير ولمن فُتح له. رقم الشيك في المرجع دائماً، والموقع العلمة كما تُسجَّل هذه المصاريف في زوهو.
// المدير يحذفه متى شاء، ومن سجّله في يوم تسجيله. لا تعديل: يُحذف ويُسجَّل من جديد.
// القواعد نفسها: قفل في القاعدة قبل طلب الكتابة، ولا إعادة تلقائية بعده. ضرائب الورشة وكناسها خارج هذا.

const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
const ELEULMA = '7418406000000093098';
const NOTE_MAX = 150;
const PHOTO_MAX = 1_900_000;     // سطر القاعدة لا يتجاوز 2 ميغابايت
const REPEAT_DAYS = 45;          // كناس كل ثلاثي بالمبلغ نفسه، فالتنبيه أقصر من ثلاثي

// الحسابات كما في شجرة حسابات زوهو. name: قائمة المصاريف في زوهو تعيد اسم الحساب دون معرّفه. re: من اسم المستفيد على الشيك، اقتراحاً يغيّره المستخدم
const KINDS = [
  { id: 'tax', title: 'ضرائب وطوابع وغرامات', account: '7418406000000260838', name: 'Government Taxes', re: /imp[oôó]t|recette|receveur|tr[ée]sor|fisc|D\.?G\.?I\b|C\.?P\.?I\b|ضرائب|الضراي|خزينة/i },
  { id: 'training', title: 'ضريبة التكوين', account: '7418406000001633207', name: 'Training Tax (Tax Formation)', re: /formation|تكوين/i },
  { id: 'cnas', title: 'كناس (العمال)', account: '7418406000001633247', name: 'CNAS – Smail', re: /C\.?\s?N\.?\s?A\.?\s?S\b(?!\w)|كناس/i },
  { id: 'casnos', title: 'كاسنوس (تقرت)', account: '7418406000003447043', name: 'CASNOS – Touggourt', re: /CASNOS|كاسنوس/i },
];
export const dutyKinds = () => KINDS.map((k) => ({ id: k.id, title: k.title }));
export const dutyFromPayee = (payee: string | null) => (payee && KINDS.slice().reverse().find((k) => k.re.test(payee))?.id) || null;

const str = (v: unknown) => String(v ?? '').trim();
interface Row {
  request_id: string; state: string; user_id: number | null; display_name: string | null; kind: string; account_id: string; bank: string; cheque_number: string;
  amount: number; note: string; date: string; photo: string; expense_id: string | null; message: string | null; day: string;
}
// day: يوم التسجيل بتوقيت الجزائر
const COLS = "request_id, state, user_id, display_name, kind, account_id, bank, cheque_number, amount, note, date, photo, expense_id, message, date(started_at, '+1 hour') AS day";
const getRow = (env: Env, id: string) => env.DB.prepare(`SELECT ${COLS} FROM duty_cheques WHERE request_id = ?`).bind(id).first<Row>();

function allow(user: User) {
  if (!canEndorse(user)) throw new HttpError(403, 'شيكات الضرائب وكناس يسجّلها المدير ومن فُتح له قسم «الموردون».');
}

interface Body { request_id?: string; kind?: string; amount?: number; cheque_number?: string; bank?: string; date?: string; note?: string; image?: string; again?: boolean }

// التحقق من المدخلات، ثم من أن الشيك غير مسجّل في زوهو من خارج التطبيق. لا كتابة
async function readPlan(env: Env, b: Body) {
  const kind = KINDS.find((k) => k.id === str(b.kind));
  const amount = Math.round(Number(b.amount) * 100) / 100;
  const chq = str(b.cheque_number);
  const bankKey = str(b.bank);
  const bank = Object.hasOwn(OUT_BANKS, bankKey) ? OUT_BANKS[bankKey] : null;
  const today = todayAlgiers();
  const date = str(b.date);
  const note = str(b.note).replace(/\s+/g, ' ').slice(0, NOTE_MAX);
  if (!kind) throw new HttpError(400, 'اختر النوع.');
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  if (!/^\d{7}$/.test(chq) || chq === '0000000') throw new HttpError(400, 'رقم الشيك يجب أن يكون 7 أرقام.');
  if (!bank) throw new HttpError(400, 'اختر البنك.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) throw new HttpError(400, 'تاريخ الشيك غير صالح: لا يكون بعد اليوم.');

  const [list, outs] = await Promise.all([
    zohoGet<{ expenses?: ZExpense[] }>(env, '/expenses', { paid_through_account_id: bank.account, sort_column: 'date', per_page: 200 }),
    vendorCheques(env),
  ]);
  const digits = chequeDigits(chq);
  const expenses = list.expenses || [];
  // الرقم في زوهو مرة في المرجع ومرة في الوصف: «CHQ 7250403» و«chq 196467»
  const has = (x: ZExpense) => (`${str(x.reference_number)} ${str(x.description)}`.match(/\d+/g) || []).some((n) => chequeDigits(n) === digits);
  if (expenses.some(has)) throw new HttpError(409, `شيك ${chq} من ${bank.label} مسجّل من قبل مصروفاً في زوهو.`);
  const vendor = outs.find((o) => o.kind === 'company' && o.bank === bank.label && chequeDigits(o.cheque_number) === digits);
  if (vendor) throw new HttpError(409, `شيك ${chq} من ${bank.label} مسجّل من قبل للمورد ${vendor.vendor}.`);
  // المبلغ نفسه للجهة نفسها قبل مدة قصيرة: قد يكون الشيك نفسه سُجّل دون رقمه
  const gap = (x: ZExpense) => Math.abs(Date.parse(str(x.date)) - Date.parse(date)) / 86_400_000;
  const twin = expenses.find((x) => str(x.account_name) === kind.name && Math.abs((Number(x.total ?? x.amount) || 0) - amount) < 0.005 && gap(x) <= REPEAT_DAYS)
    || await env.DB.prepare("SELECT date FROM duty_cheques WHERE state = 'done' AND account_id = ? AND ABS(amount - ?) < 0.005 AND ABS(julianday(date) - julianday(?)) <= ? LIMIT 1")
      .bind(kind.account, amount, date, REPEAT_DAYS).first<{ date: string }>();
  return { kind, amount, chq, bankKey, bank, date, note, repeated: twin ? str(twin.date) : null };
}

export async function handleDutyPreview(req: Request, env: Env, user: User): Promise<Response> {
  allow(user);
  const p = await readPlan(env, await readJson<Body>(req));
  return json({ label: p.kind.title, repeated: p.repeated, balance: await bankBalance(env, p.bank.account) });
}

const LOCKED: Record<string, string> = {
  pending: 'تسجيل هذا الشيك قيد التنفيذ الآن. انتظر قليلاً ثم حدّث القائمة.',
  done: 'شيك بهذا الرقم من هذا البنك مسجّل من قبل من التطبيق.',
  unknown: 'محاولة سابقة لتسجيل هذا الشيك لم تُعرف نتيجتها. يحسمها المدير من «الإدارة»، ثم «التحقق».',
};

export async function handleDuty(req: Request, env: Env, user: User): Promise<Response> {
  allow(user);
  const b = await readJson<Body>(req);
  const id = str(b.request_id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  const before = await getRow(env, id);
  if (before) {
    if (before.user_id === user.id && before.state === 'done') return json({ ok: true, repeated: true, warning: null });
    throw new HttpError(409, LOCKED[before.state] || 'هذه المحاولة انتهت من قبل. أعد فتح الشاشة.');
  }
  const image = b.image ? parseImage(b.image) : null;
  if (image && image.type === 'image/webp') throw new HttpError(400, 'صيغة الصورة غير مقبولة.');
  if (image && image.data.length > PHOTO_MAX) throw new HttpError(413, 'صورة الشيك كبيرة. صوّرها من جديد.');
  const p = await readPlan(env, b);
  if (p.repeated && b.again !== true) throw new HttpError(409, 'سُجّل قبل مدة قصيرة مصروف بالمبلغ نفسه لهذه الجهة. إن كان شيكاً آخر فأعد فتح البطاقة وأكّده.');

  // 1. القفل: إدخال ذرّي، ورقم الشيك غير محجوز لشيك مورد. والصورة معه في المعاملة نفسها
  let added = 0;
  try {
    const insert = env.DB.prepare(
      `INSERT INTO duty_cheques (request_id, state, user_id, display_name, kind, account_id, bank, cheque_number, amount, note, date, photo)
       SELECT ?1, 'pending', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11 WHERE NOT EXISTS (SELECT 1 FROM out_cheques WHERE bank = ?6 AND cheque_number = ?7 AND state != 'failed')`,
    ).bind(id, user.id, user.display_name, p.kind.title, p.kind.account, p.bankKey, p.chq, p.amount, p.note, p.date, image ? 'held' : 'none');
    const photo = image && env.DB.prepare('INSERT INTO expense_photos (request_id, type, data) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM duty_cheques WHERE request_id = ?1)').bind(id, image.type, image.data);
    added = (await env.DB.batch(photo ? [insert, photo] : [insert]))[0].meta.changes;
  } catch (e) {
    console.error('duty insert', e instanceof Error ? e.message : e);
  }
  if (!added) {
    const other = await env.DB.prepare(dutyTaken('?', '?')).bind(p.bankKey, p.chq).first<{ state: string }>();
    await audit(env, user, 'duty_cheque', 'denied', `${p.bankKey} / ${p.chq}`, 'locked');
    throw new HttpError(409, LOCKED[other?.state || 'done']);
  }

  // 2. المصروف. بعد هذا الطلب لا إعادة تلقائية أبداً
  const finish = async (state: 'done' | 'failed' | 'unknown', message: string, expense: string | null = null) => {
    await env.DB.prepare("UPDATE duty_cheques SET state = ?, message = ?, expense_id = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'pending'").bind(state, message, expense, id).run();
    if (state === 'failed') await dropPhoto(env, id);
    await audit(env, user, 'duty_cheque', state === 'done' ? 'ok' : state === 'failed' ? 'denied' : 'error', `${expense || id} / ${p.bankKey} ${p.chq}`, `${state}: ${p.kind.title}: ${p.amount}: ${message}`);
  };
  const r = await createExpense(env, {
    account_id: p.kind.account,
    paid_through_account_id: p.bank.account,
    date: p.date,
    amount: p.amount,
    location_id: ELEULMA,
    reference_number: p.chq,
    description: `${p.kind.title}${p.note ? `، ${p.note}` : ''} — شيك ${p.chq} من ${p.bank.field}، سجّله ${user.display_name} من تطبيق ميداني`,
  });
  if ('refused' in r) { await finish('failed', r.refused); throw new HttpError(502, r.refused); }
  if ('unknown' in r) {
    const text = `لم يصل رد واضح من زوهو بعد إرسال المصروف. لا تعد المحاولة: ${user.role === 'admin' ? 'تحقق من مصاريف البنك في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».' : 'أخبر المدير برقم الشيك.'}`;
    await finish('unknown', text);
    throw new HttpError(504, text);
  }
  await finish('done', 'تم التسجيل', r.id);

  // 3. صورة الشيك. فشلها لا يلغي المصروف: تبقى محفوظة هنا ويُعاد إرسالها من بطاقته
  const sent = !image || await sendPhoto(env, 'duty_cheques', id, r.id);
  return json({ ok: true, warning: sent ? null : 'سُجّل الشيك، لكن صورته لم تصل إلى زوهو. أعد إرسالها من بطاقته.' });
}

// ——— في قائمة «ما دُفع لهم» ———

function undoBlocker(user: User, r: Row): string | null {
  if (r.state !== 'done') return null;
  if (!r.expense_id) return 'حسمه المدير بعد انقطاع، فلا يُحذف من التطبيق. حذفه في زوهو مباشرة.';
  if (user.role === 'admin') return null;
  if (r.user_id !== user.id) return 'تحذف ما سجّلته أنت فقط.';
  return r.day === todayAlgiers() ? null : 'تحذف الشيك في يوم تسجيله فقط. اطلب ذلك من المدير.';
}

export interface DutyInfo { state: string; note: string; by: string | null; photo: string; remove: boolean; resend: boolean; blocker: string | null }
export async function dutyList(env: Env, user: User): Promise<(OutCheque & { duty: DutyInfo })[]> {
  const { results } = await env.DB.prepare(`SELECT ${COLS} FROM duty_cheques WHERE state NOT IN ${FREE} ORDER BY date DESC LIMIT 1000`).all<Row>();
  return results.map((r) => {
    const blocker = undoBlocker(user, r);
    return {
      id: r.request_id, vendor: r.kind, amount: r.amount, date: r.date, cheque_number: r.cheque_number, kind: 'duty', bank: OUT_BANKS[r.bank]?.label || r.bank, status: '', location: 'العلمة',
      duty: { state: r.state, note: r.note, by: r.display_name, photo: r.photo, remove: r.state === 'done' && !blocker, resend: r.state === 'done' && !!r.expense_id && r.photo === 'held', blocker },
    };
  });
}

export async function dutyPhoto(env: Env, user: User, id: string): Promise<Response> {
  allow(user);
  const row = REQUEST_RE.test(id) ? await getRow(env, id) : null;
  if (!row || row.photo === 'none') throw new HttpError(404, 'لا صورة لهذا الشيك.');
  return photoResponse(env, row);
}

export async function handleDutyAct(req: Request, env: Env, user: User): Promise<Response> {
  allow(user);
  const b = await readJson<{ id?: string; action?: string }>(req);
  const id = str(b.id);
  if (!REQUEST_RE.test(id) || !['photo', 'delete'].includes(str(b.action))) throw new HttpError(400, 'طلب غير صالح.');
  const row = await getRow(env, id);
  if (b.action === 'photo') {
    if (row?.state !== 'done' || !row.expense_id || row.photo !== 'held') throw new HttpError(409, 'تغيّرت حالة هذا الشيك. حدّث القائمة.');
    if (!(await sendPhoto(env, 'duty_cheques', id, row.expense_id))) throw new HttpError(502, 'لم تصل الصورة إلى زوهو. حاول بعد قليل.');
    await audit(env, user, 'duty_cheque.photo', 'ok', row.expense_id, row.kind);
    return json({ ok: true, message: 'وصلت الصورة إلى زوهو' });
  }

  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, 'undo.duty_cheque', 'denied', id, message);
    throw new HttpError(status, message);
  };
  if (row?.state !== 'done') return deny(404, 'هذا الشيك غير مسجّل، أو حُذف من قبل.');
  const blocker = undoBlocker(user, row);
  if (blocker || !row.expense_id) return deny(403, blocker || 'لا يُحذف من التطبيق.');
  const r = await removeExpense(env, { expense_id: row.expense_id, paid_through: OUT_BANKS[row.bank]?.account || '', amount: row.amount, date: row.date });
  if (r.is === 'refused') return deny(r.status, r.message);
  if (r.is === 'unknown') {
    await audit(env, user, 'undo.duty_cheque', 'error', row.expense_id, 'unknown');
    throw new HttpError(504, 'لم يصل رد واضح من زوهو على الحذف. افتح الشيك من جديد واحذفه: إن حُذف فعلاً فسيُزال من القائمة.');
  }
  await env.DB.prepare("UPDATE duty_cheques SET state = 'deleted', message = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'done'")
    .bind(r.is === 'gone' ? 'حُذف من زوهو مباشرة.' : `حذفه ${user.display_name}`, id).run();
  await dropPhoto(env, id);
  await audit(env, user, 'undo.duty_cheque', 'ok', `${row.expense_id} / ${row.bank} ${row.cheque_number}`, `${row.kind}: ${row.amount}`);
  return json({ ok: true, message: r.is === 'gone' ? 'هذا المصروف محذوف من زوهو من قبل، فأُزيل من القائمة.' : 'حُذف الشيك من زوهو، وتحرر رقمه.' });
}
