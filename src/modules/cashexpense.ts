import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoFetchRaw, zohoGet, zohoRequest, zohoUpload } from '../zoho';
import { audit } from '../audit';
import { notifyExpense } from '../notify';
import { todayAlgiers } from './constants';
import { boxOf, dropBox, holders, titleOf } from './box';
import { heldOf, heldSql, writingOf } from './boxheld';
import { admins, freshBoxes } from './cashhandover';
import { parseImage } from './ocr';
import { decodeBase64 } from './register';

// المصروف النقدي من صندوق الموظف (بموافقة ZEKRI يوم 26/12/2026): مصروف واحد في زوهو، ثم صورة وصله عليه.
// الصندوق من ربط المدير، والتاريخ يوم التسجيل، والموقع من الصندوق: لا يختار الموظف شيئاً منها.
// حتى LIMIT يُسجَّل فوراً. وفوقه ينتظر موافقة المدير: لا شيء في زوهو، والمبلغ محجوز من المتاح في الصندوق.
// الموظف يحذف مصروفه في يومه، والمدير متى شاء.
// القواعد نفسها: قفل في القاعدة قبل أي طلب، ولا إعادة تلقائية بعد إرسال طلب الإنشاء أو الحذف.

export const LIMIT = 20_000;       // حد ZEKRI
const PHOTO_FROM = 5_000;          // فوقه صورة الوصل إجبارية
const NOTE_MIN = 3;
const NOTE_MAX = 150;
const PHOTO_MAX = 1_900_000;       // سطر القاعدة لا يتجاوز 2 ميغابايت

const ID_RE = /^\d{10,25}$/;
const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;

const ELEULMA = '7418406000000093098';
const ALGER = '7418406000000093289';
// صندوقا أمين وإسماعيل في الجزائر، والباقي في العلمة، كما تُسجَّل مصاريفهم في زوهو
const ALGER_BOXES = new Set(['7418406000000000361', '7418406000000260478']);

// الأنواع بالعربية وحساب كل منها في زوهو، الأكثر استعمالاً أولاً.
// ليس هنا عمداً: سحب الشركاء والأجور والإيجار والأصول والضرائب، تبقى في زوهو
interface Kind { id: string; title: string; account?: string; cars?: 'fuel' | 'repair'; hint?: string }
const KINDS: Kind[] = [
  { id: 'goods', title: 'نقل السلع', account: '7418406000001347255' },
  { id: 'fuel', title: 'وقود', cars: 'fuel', hint: 'اختر السيارة' },
  { id: 'delivery', title: 'شركات التوصيل', account: '7418406000000260750' },
  { id: 'clark', title: 'كراء الكلارك', account: '7418406000000570274' },
  { id: 'repair', title: 'صيانة سيارة أو رافعة', cars: 'repair', hint: 'اختر السيارة' },
  { id: 'housing', title: 'لوازم سكن العمال', account: '7418406000013574302' },
  { id: 'phone', title: 'إنترنت وهاتف', account: '7418406000000260862' },
  { id: 'meals', title: 'وجبات', account: '7418406000001155054' },
  { id: 'office', title: 'لوازم المكتب', account: '7418406000000260734' },
  { id: 'warehouse', title: 'لوازم المخزن', account: '7418406000000260742' },
  { id: 'water', title: 'ماء وغاز وخدمات', account: '7418406000000260726' },
  { id: 'power', title: 'كهرباء', account: '7418406000001134477' },
  { id: 'premises', title: 'صيانة المحل', account: '7418406000013547252' },
  { id: 'devices', title: 'تصليح هاتف أو حاسوب', account: '7418406000014365012' },
  { id: 'travel', title: 'سفر ومهمات', account: '7418406000000811905' },
  { id: 'parking', title: 'موقف سيارات', account: '7418406000000996119' },
  { id: 'gifts', title: 'هدايا العملاء', account: '7418406000000260870' },
  { id: 'service', title: 'خدمة ما بعد البيع', account: '7418406000009849062' },
  { id: 'packaging', title: 'تغليف وتصميم', account: '7418406000000260854' },
  { id: 'tools', title: 'أدوات صغيرة', account: '7418406000013566296', hint: 'حتى 30,000 دج للقطعة' },
];
const CARS: { id: string; title: string; fuel?: string; repair?: string }[] = [
  { id: 'scudo', title: 'سكودو', fuel: '7418406000000260782', repair: '7418406000000260790' },
  { id: 'coolray', title: 'كولراي', fuel: '7418406000002900470', repair: '7418406000002900478' },
  { id: 'coxi', title: 'كوكسي', fuel: '7418406000000260798', repair: '7418406000000260806' },
  { id: 'geely', title: 'جيلي', fuel: '7418406000013585022', repair: '7418406000013570600' },
  { id: 'vms', title: 'سيارة VMS', fuel: '7418406000007213590', repair: '7418406000007213594' },
  { id: 'hyster', title: 'رافعتنا (هيستر)', fuel: '7418406000001879130', repair: '7418406000001879138' },
  { id: 'none', title: 'ليس لسيارة', fuel: '7418406000000235558' },
];
const CAR_WORD = { fuel: 'وقود', repair: 'صيانة' };

const str = (v: unknown) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

interface Row {
  request_id: string; state: string; user_id: number | null; display_name: string | null; box: string; box_name: string; account_id: string; kind: string;
  amount: number; note: string; date: string; again: number; photo: 'none' | 'held' | 'sent'; decided_by: string | null; expense_id: string | null; message: string | null; created_at: string;
}
const COLS = 'request_id, state, user_id, display_name, box, box_name, account_id, kind, amount, note, date, again, photo, decided_by, expense_id, message, created_at';
const getRow = (env: Env, id: string) => env.DB.prepare(`SELECT ${COLS} FROM cash_expenses WHERE request_id = ?`).bind(id).first<Row>();
const dropPhoto = (env: Env, id: string) => env.DB.prepare('DELETE FROM expense_photos WHERE request_id = ?').bind(id).run();

function repOnly(user: User) {
  if (user.role === 'admin') throw new HttpError(403, 'المصروف يسجّله الموظف من صندوقه.');
}

// ——— ما يحتاجه النموذج: الأنواع والسيارات والمتاح ———

export async function expenseOptions(env: Env, user: User): Promise<Response> {
  repOnly(user);
  const box = await boxOf(env, user);
  const held = await heldOf(env, box.id);
  return json({
    available: round2(box.balance - held), held, limit: LIMIT, photo_from: PHOTO_FROM, note_min: NOTE_MIN,
    kinds: KINDS.map((k) => ({ id: k.id, title: k.title, hint: k.hint || null, cars: k.cars ? CARS.filter((c) => c[k.cars!]).map((c) => ({ id: c.id, title: c.title })) : null })),
  });
}

// ——— الطلب ———

interface Body { request_id?: string; amount?: number; kind?: string; car?: string; note?: string; image?: string; again?: boolean }

// مصروف بالمبلغ نفسه في الصندوق اليوم: من حركاته في زوهو، ومما ينتظر الموافقة هنا
async function sameToday(env: Env, box: string, amount: number, date: string): Promise<number> {
  const [r, waiting] = await Promise.all([
    zohoGet<{ banktransactions?: { date: string; amount: number; transaction_type: string }[] }>(env, '/banktransactions', { account_id: box, sort_column: 'date', per_page: 200, page: 1 }),
    env.DB.prepare("SELECT COUNT(*) AS n FROM cash_expenses WHERE box = ? AND date = ? AND ABS(amount - ?) < 0.005 AND state = 'waiting'").bind(box, date, amount).first<number>('n'),
  ]);
  return (r.banktransactions || []).filter((t) => t.transaction_type === 'expense' && t.date === date && same(Number(t.amount), amount)).length + (waiting || 0);
}

async function readPlan(env: Env, user: User, b: Body) {
  repOnly(user);
  const amount = round2(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  const kind = KINDS.find((k) => k.id === str(b.kind));
  if (!kind) throw new HttpError(400, 'اختر نوع المصروف.');
  const car = kind.cars ? CARS.find((c) => c.id === str(b.car) && c[kind.cars!]) : null;
  if (kind.cars && !car) throw new HttpError(400, 'اختر السيارة.');
  const account = kind.cars ? car![kind.cars]! : kind.account!;
  const label = kind.cars ? (car!.id === 'none' ? CAR_WORD[kind.cars] : `${CAR_WORD[kind.cars]} ${car!.title}`) : kind.title;
  const note = str(b.note).replace(/\s+/g, ' ').slice(0, NOTE_MAX);
  if (note.length < NOTE_MIN) throw new HttpError(400, 'اكتب وصف المصروف: ماذا دفعت ولمن.');
  const own = await boxOf(env, user);
  const [boxes, names] = await Promise.all([freshBoxes(env, own.id), holders(env)]);
  const box = boxes.find((x) => x.id === own.id);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');
  const held = await heldOf(env, box.id);
  const available = round2(box.balance - held);
  if (available < amount) throw short(held);
  const date = todayAlgiers();
  return { amount, account, label, note, box, boxName: titleOf(box, names), held, available, date, approval: amount > LIMIT, repeated: await sameToday(env, box.id, amount, date) };
}
const short = (held: number) => new HttpError(409, held > 0
  ? 'المبلغ أكبر من المتاح في صندوقك: جزء من رصيده في تسليم أو مصروف لم ينتهِ بعد.' : 'المبلغ أكبر من رصيد صندوقك. لا يُسجَّل مصروف بنقد ليس فيه.');

export async function handleExpensePreview(req: Request, env: Env, user: User): Promise<Response> {
  const p = await readPlan(env, user, await readJson<Body>(req));
  return json({ label: p.label, approval: p.approval, repeated: p.repeated, after: round2(p.available - p.amount) });
}

export async function handleExpense(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<Body>(req);
  repOnly(user);
  const id = str(b.request_id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  const again = await getRow(env, id);
  if (again) {
    if (again.user_id === user.id && (again.state === 'waiting' || again.state === 'done')) return json({ ok: true, state: again.state, repeated: true, warning: null });
    throw new HttpError(409, 'هذه المحاولة سُجّلت من قبل. راجعها في «الصندوق».');
  }
  const image = b.image ? parseImage(b.image) : null;
  if (image && image.type === 'image/webp') throw new HttpError(400, 'صيغة الصورة غير مقبولة.');
  if (image && image.data.length > PHOTO_MAX) throw new HttpError(413, 'صورة الوصل كبيرة. صوّرها من جديد.');
  const p = await readPlan(env, user, b);
  if (p.amount > PHOTO_FROM && !image) throw new HttpError(400, 'صوّر الوصل: الصورة إجبارية فوق 5,000 دج.');
  // المبلغ نفسه مرتين في اليوم ممكن، لكنه بتأكيد صريح في البطاقة
  if (p.repeated && b.again !== true) throw new HttpError(409, 'في صندوقك اليوم مصروف بالمبلغ نفسه. إن كان مصروفاً آخر فأعد فتح البطاقة وأكّده.');

  // القفل: إدخال ذرّي بشرط المتاح، والصورة معه في المعاملة نفسها
  let added = 0;
  try {
    const insert = env.DB.prepare(
      `INSERT INTO cash_expenses (request_id, state, user_id, display_name, box, box_name, account_id, kind, amount, note, date, again, photo)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE ROUND(?14 - (${heldSql('?5', '?1')}), 2) >= ?9`,
    ).bind(id, p.approval ? 'waiting' : 'pending', user.id, user.display_name, p.box.id, p.boxName, p.account, p.label, p.amount, p.note, p.date, p.repeated ? 1 : 0, image ? 'held' : 'none', p.box.balance);
    const photo = image && env.DB.prepare('INSERT INTO expense_photos (request_id, type, data) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM cash_expenses WHERE request_id = ?1)').bind(id, image.type, image.data);
    added = (await env.DB.batch(photo ? [insert, photo] : [insert]))[0].meta.changes;
  } catch (e) {
    console.error('expense insert', e instanceof Error ? e.message : e);
    await audit(env, user, 'cash_expense', 'denied', `${p.label} / ${p.amount}`, 'locked');
    throw new HttpError(409, 'هذا المصروف نفسه مسجَّل ولم ينتهِ بعد. راجعه في «الصندوق» قبل أن تسجّله مرة ثانية.');
  }
  if (!added) throw short(1);
  const row = (await getRow(env, id))!;
  if (!p.approval) return execute(env, user, row, 'failed');
  await audit(env, user, 'cash_expense', 'ok', `${id} / ${p.amount}`, `waiting: ${p.boxName}: ${p.label}: ${p.note}`);
  await notifyExpense(env, user, 'ask', row, await admins(env));
  return json({ ok: true, state: 'waiting', warning: null });
}

// ——— الكتابة في زوهو: السجل في الحالة pending من قبل ———

// back: الحالة بعد رفض صريح. الموافَق عليه يعود إلى الانتظار، والمباشر ينتهي فيسجّله الموظف من جديد
async function execute(env: Env, user: User, row: Row, back: 'waiting' | 'failed'): Promise<Response> {
  const id = row.request_id;
  const approved = back === 'waiting';
  const finish = async (state: string, message: string, expense: string | null = null) => {
    await env.DB.prepare(
      `UPDATE cash_expenses SET state = ?, message = ?, decided_by = ?, expense_id = ?, finished_at = ${state === 'waiting' ? 'NULL' : "datetime('now')"} WHERE request_id = ? AND state = 'pending'`,
    ).bind(state, message, approved && state !== 'waiting' ? user.display_name : null, expense, id).run();
    if (state === 'failed') await dropPhoto(env, id);
    if (state === 'done' || state === 'unknown') await dropBox(env, row.box);
    await audit(env, user, 'cash_expense', state === 'done' ? 'ok' : state === 'unknown' ? 'error' : 'denied', `${expense || id} / ${row.amount}`, `${state}: ${row.box_name}: ${row.kind}: ${message}`);
  };
  const fail = async (status: number, message: string): Promise<never> => { await finish(back, message); throw new HttpError(status, message); };

  // 1. بعد الموافقة: الرصيد من جديد، فقد يكون الصندوق نقص بعد أن سُجّل الطلب
  if (approved) {
    let balance: number | undefined;
    try { balance = (await freshBoxes(env, row.box)).find((x) => x.id === row.box)?.balance; }
    catch { return fail(502, 'تعذّرت قراءة رصيد الصندوق من زوهو. لم يُسجَّل شيء، ويمكنك المحاولة مجدداً.'); }
    if (balance === undefined) return fail(409, 'الصندوق غير موجود في زوهو أو أُوقف. لم يُسجَّل شيء.');
    if (round2(balance - await writingOf(env, row.box, id)) < row.amount) return fail(409, `رصيد ${row.box_name} لم يعد يكفي لهذا المصروف. لم يُسجَّل شيء.`);
  }

  // 2. المصروف. بعد هذا الطلب لا إعادة تلقائية أبداً
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد إرسال المصروف. لا تعد المحاولة: تحقق من حركات الصندوق في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».'
    : 'لم يصل رد واضح، فلا نعرف هل سُجّل المصروف. لا تعد المحاولة: أخبر المدير بالمبلغ والنوع.';
  const unknown = async (): Promise<never> => { await finish('unknown', NO_RETRY); throw new HttpError(504, NO_RETRY); };
  let r;
  try {
    r = await zohoRequest<{ expense?: { expense_id?: string } }>(env, 'POST', '/expenses', { timeoutMs: 30_000, body: {
      account_id: row.account_id,
      paid_through_account_id: row.box,
      date: row.date,
      amount: row.amount,
      location_id: ALGER_BOXES.has(row.box) ? ALGER : ELEULMA,
      description: `${row.note} — سجّله ${row.display_name}${approved ? `، ووافق عليه ${user.display_name}` : ''}، من تطبيق ميداني`,
    } });
  } catch { return unknown(); }
  if (!r.data) return unknown();
  if (r.data.code === 57) return fail(502, 'رمز زوهو لا يسمح بتسجيل المصاريف بعد. لم يُسجَّل شيء. يجدّد المدير الرمز أولاً.');
  if (r.data.code !== 0) return fail(502, `زوهو رفض المصروف: ${str(r.data.message || r.data.code).slice(0, 200)}`);
  const expense = str(r.data.expense?.expense_id);
  if (!ID_RE.test(expense)) return unknown();
  await finish('done', 'تم التسجيل', expense);

  // 3. صورة الوصل. فشلها لا يلغي المصروف: تبقى محفوظة هنا ويُعاد إرسالها من بطاقته
  const sent = row.photo === 'none' || await sendPhoto(env, id, expense);
  return json({ ok: true, state: 'done', warning: sent ? null : 'سُجّل المصروف، لكن صورة الوصل لم تصل إلى زوهو. أعد إرسالها من بطاقته.' });
}

// الوصل واحد لكل مصروف في زوهو، فإعادة إرساله لا تكرّر شيئاً.
// زوهو قد يرد بالنجاح دون أن يحفظ الصورة، فيُقرأ المصروف بعدها
async function sendPhoto(env: Env, id: string, expense: string): Promise<boolean> {
  try {
    const img = await env.DB.prepare('SELECT type, data FROM expense_photos WHERE request_id = ?').bind(id).first<{ type: string; data: string }>();
    if (!img) return false;
    const up = await zohoUpload(env, `/expenses/${expense}/receipt`, 'receipt', { name: `recu-${expense}.${img.type === 'image/png' ? 'png' : 'jpg'}`, type: img.type, bytes: decodeBase64(img.data) });
    if (up.data?.code !== 0) { console.error('expense receipt failed', up.status, up.data?.code, up.data?.message); return false; }
    const r = await zohoRequest<{ expense?: ZExpense }>(env, 'GET', `/expenses/${expense}`, { timeoutMs: 15_000 });
    if (r.data?.code !== 0 || !str(r.data.expense?.expense_receipt_name)) return false;
    await env.DB.batch([
      env.DB.prepare("UPDATE cash_expenses SET photo = 'sent' WHERE request_id = ?").bind(id),
      env.DB.prepare('DELETE FROM expense_photos WHERE request_id = ?').bind(id),
    ]);
    return true;
  } catch (e) {
    console.error('expense receipt', e instanceof Error ? e.message : e);
    return false;
  }
}

// ——— الموافقة والرفض والإلغاء، وإعادة إرسال الصورة ———

export async function handleExpenseAct(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ id?: string; action?: string; reason?: string }>(req);
  const id = str(b.id);
  const action = str(b.action);
  if (!REQUEST_RE.test(id) || !['approve', 'refuse', 'cancel', 'photo'].includes(action)) throw new HttpError(400, 'طلب غير صالح.');
  const row = await getRow(env, id);
  const admin = user.role === 'admin';
  if (!row || (!admin && row.user_id !== user.id)) throw new HttpError(404, 'هذا المصروف غير موجود.');
  if (!admin && (action === 'approve' || action === 'refuse')) throw new HttpError(403, 'الموافقة للمدير وحده.');
  const gone = () => new HttpError(409, 'تغيّرت حالة هذا المصروف. حدّث القائمة.');

  if (action === 'photo') {
    if (row.state !== 'done' || !row.expense_id || row.photo !== 'held') throw gone();
    if (!(await sendPhoto(env, id, row.expense_id))) throw new HttpError(502, 'لم تصل الصورة إلى زوهو. حاول بعد قليل.');
    await audit(env, user, 'cash_expense.photo', 'ok', row.expense_id, row.kind);
    return json({ ok: true, state: 'done' });
  }

  if (action !== 'approve') {
    const reason = action === 'refuse' ? str(b.reason).replace(/\s+/g, ' ').slice(0, 100) || null : null;
    const state = action === 'refuse' ? 'refused' : 'cancelled';
    const r = await env.DB.prepare("UPDATE cash_expenses SET state = ?, decided_by = ?, message = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'waiting'")
      .bind(state, user.display_name, reason, id).run();
    if (!r.meta.changes) throw gone();
    await dropPhoto(env, id);
    await audit(env, user, 'cash_expense.' + action, 'ok', `${id} / ${row.amount}`, `${row.box_name}: ${row.kind}${reason ? `: ${reason}` : ''}`);
    if (state === 'refused' && row.user_id) await notifyExpense(env, user, 'refuse', { ...row, message: reason }, [row.user_id]);
    return json({ ok: true, state });
  }

  // القفل: الأول وحده ينقله إلى pending، فلا يُكتب المصروف مرتين
  const r = await env.DB.prepare("UPDATE cash_expenses SET state = 'pending', started_at = datetime('now'), message = NULL WHERE request_id = ? AND state = 'waiting'").bind(id).run();
  if (!r.meta.changes) {
    const now = await getRow(env, id);
    if (now?.state === 'done') return json({ ok: true, state: 'done', repeated: true, warning: null });
    throw now?.state === 'pending' ? new HttpError(409, 'تسجيل هذا المصروف قيد التنفيذ الآن. انتظر قليلاً ثم حدّث القائمة.') : gone();
  }
  const res = await execute(env, user, row, 'waiting');
  if (row.user_id) await notifyExpense(env, user, 'approve', row, [row.user_id]);
  return res;
}

// ——— القائمة والعدد والصورة ———

// ما ينتظر موافقة المدير
export const countExpenses = async (env: Env, user: User) => json({
  n: user.role === 'admin' ? (await env.DB.prepare("SELECT COUNT(*) AS n FROM cash_expenses WHERE state = 'waiting'").first<number>('n')) || 0 : 0,
});

function undoBlocker(user: User, r: Row): string | null {
  if (r.state !== 'done') return null;
  if (!r.expense_id) return 'حسمه المدير بعد انقطاع، فلا يُحذف من التطبيق. حذفه في زوهو مباشرة.';
  if (user.role === 'admin') return null;
  if (r.user_id !== user.id) return 'تحذف ما سجّلته أنت فقط.';
  return r.date === todayAlgiers() ? null : 'تحذف المصروف في يومه فقط. اطلب ذلك من المدير.';
}

// في صندوق واحد (شاشة الصندوق)، أو كل ما يراه المستخدم
export async function expenseRows(env: Env, user: User, box?: string) {
  const admin = user.role === 'admin';
  // المعلّق دائماً مهما قدُم، والباقي 30 يوماً. ما رفضه زوهو فوراً رآه الموظف في بطاقته، فلا يظهر إلا ما حسمه المدير
  const stmt = env.DB.prepare(
    `SELECT ${COLS} FROM cash_expenses WHERE (state IN ('waiting', 'pending', 'unknown') OR (created_at >= datetime('now', '-30 days') AND (state IN ('done', 'refused') OR (state = 'failed' AND message LIKE 'حسمه%'))))` +
    `${box ? ' AND box = ?1' : admin ? '' : ' AND user_id = ?1'} ORDER BY created_at DESC LIMIT 200`);
  const { results } = await (box ? stmt.bind(box) : admin ? stmt : stmt.bind(user.id)).all<Row>();
  return results.map((r) => ({
      id: r.request_id, txn: r.expense_id, state: r.state, kind: r.kind, amount: r.amount, note: r.note, by: r.display_name, box: r.box_name, date: r.date, at: r.created_at, again: !!r.again, photo: r.photo,
      decided_by: r.decided_by, approve: admin && r.state === 'waiting', cancel: !admin && r.state === 'waiting' && r.user_id === user.id, remove: r.state === 'done' && !undoBlocker(user, r),
      resend: r.state === 'done' && !!r.expense_id && r.photo === 'held' && (admin || r.user_id === user.id),
      message: r.state === 'waiting' || r.state === 'refused' ? r.message : null, blocker: undoBlocker(user, r),
  }));
}
export const listExpenses = async (env: Env, user: User) => json({ at: Date.now(), today: todayAlgiers(), expenses: await expenseRows(env, user) });

export async function expensePhoto(env: Env, user: User, id: string): Promise<Response> {
  const row = REQUEST_RE.test(id) ? await getRow(env, id) : null;
  if (!row || (user.role !== 'admin' && row.user_id !== user.id) || row.photo === 'none') throw new HttpError(404, 'لا صورة لهذا المصروف.');
  const out = (body: BodyInit | null, type: string) => new Response(body, {
    headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' } });
  const img = await env.DB.prepare('SELECT type, data FROM expense_photos WHERE request_id = ?').bind(id).first<{ type: string; data: string }>();
  if (img) return out(decodeBase64(img.data), img.type);
  if (row.photo !== 'sent' || !row.expense_id) throw new HttpError(404, 'لا صورة لهذا المصروف.');
  const res = await zohoFetchRaw(env, `/expenses/${row.expense_id}/receipt`).catch(() => null);
  const type = (res?.headers.get('Content-Type') || '').toLowerCase().split(';')[0].trim();
  if (!res || !res.ok || !/^(image\/(jpeg|png)|application\/octet-stream)$/.test(type)) {
    await res?.body?.cancel();
    throw new HttpError(502, 'تعذّر تحميل صورة الوصل من زوهو.');
  }
  return out(res.body, type.startsWith('image/') ? type : 'image/jpeg');
}

// ——— الحذف ———

interface ZExpense { paid_through_account_id?: string; total?: number; amount?: number; date?: string; status?: string; expense_receipt_name?: string; imported_transactions?: unknown[] }

export async function handleExpenseUndo(req: Request, env: Env, user: User): Promise<Response> {
  const id = str((await readJson<{ id?: string }>(req)).id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح.');
  const row = await getRow(env, id);
  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, 'undo.cash_expense', 'denied', id, message);
    throw new HttpError(status, message);
  };
  if (!row || row.state !== 'done' || (user.role !== 'admin' && row.user_id !== user.id)) return deny(404, 'هذا المصروف غير مسجّل، أو حُذف من قبل.');
  const blocker = undoBlocker(user, row);
  if (blocker || !row.expense_id) return deny(403, blocker || 'لا يُحذف من التطبيق.');
  const markDeleted = async (message: string) => {
    await env.DB.prepare("UPDATE cash_expenses SET state = 'deleted', message = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'done'").bind(message, id).run();
    await dropPhoto(env, id);
    await dropBox(env, row.box);
  };

  // 1. المصروف من جديد: ما زال كما سُجّل، دون مطابقة
  const r = await zohoRequest<{ expense?: ZExpense }>(env, 'GET', `/expenses/${row.expense_id}`, { timeoutMs: 15_000 }).catch(() => null);
  if (r && (r.status === 404 || r.data?.code === 1002)) {
    await markDeleted('حُذف من زوهو مباشرة.');
    return json({ ok: true, message: 'هذا المصروف محذوف من زوهو من قبل، فأُزيل من القائمة.' });
  }
  const x = r?.data?.code === 0 ? r.data.expense : null;
  if (!x) return deny(502, 'تعذّرت قراءة المصروف من زوهو. لم يُحذف شيء.');
  if (str(x.paid_through_account_id) !== row.box || !same(Number(x.total ?? x.amount) || 0, row.amount) || str(x.date) !== row.date) {
    return deny(409, 'تغيّر هذا المصروف في زوهو بعد تسجيله، فلا يُحذف من التطبيق. أخبر المدير.');
  }
  if ((x.imported_transactions || []).length || ['matched', 'reconciled', 'invoiced'].includes(str(x.status))) return deny(409, 'هذا المصروف مطابَق في زوهو أو مربوط بفاتورة، فلا يُحذف من التطبيق.');

  // 2. الحذف. لا إعادة تلقائية بعد الطلب
  const cut = async (): Promise<never> => {
    await dropBox(env, row.box);
    await audit(env, user, 'undo.cash_expense', 'error', row.expense_id, 'unknown');
    throw new HttpError(504, 'لم يصل رد واضح من زوهو على الحذف. حدّث القائمة، ثم افتح المصروف من جديد: إن حُذف فعلاً فسيُزال منها.');
  };
  let d;
  try { d = await zohoRequest(env, 'DELETE', `/expenses/${row.expense_id}`, { timeoutMs: 30_000 }); } catch { return cut(); }
  if (!d.data) return cut();
  if (d.data.code !== 0) return deny(502, `زوهو رفض الحذف: ${str(d.data.message || d.data.code).slice(0, 200)}`);
  await markDeleted(`حذفه ${user.display_name}`);
  await audit(env, user, 'undo.cash_expense', 'ok', `${row.expense_id} / ${row.amount}`, `${row.box_name}: ${row.kind}`);
  return json({ ok: true, message: 'حُذف المصروف من زوهو، وعاد المبلغ إلى الصندوق.' });
}

// كل ساعة مع المهمة المجدولة: صور عمليات انتهت دون أن تُرسل، ولم يبقَ لها استعمال
export const cleanPhotos = (env: Env) => env.DB.prepare(
  "DELETE FROM expense_photos WHERE request_id IN (SELECT request_id FROM cash_expenses WHERE state NOT IN ('waiting', 'pending', 'unknown') AND (state != 'done' OR expense_id IS NULL OR finished_at < datetime('now', '-30 days')))").run();
