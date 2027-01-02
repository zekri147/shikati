import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoGet } from '../zoho';
import { audit } from '../audit';
import { notifyExpense } from '../notify';
import { LOCATIONS, todayAlgiers } from './constants';
import { boxOf, dropBox, type Box, type Txn } from './box';
import { checkCounted, inReopened, reopened, type Reopened } from './boxclose';
import { heldOf, heldSql, writingOf } from './boxheld';
import { admins, freshBoxes } from './cashhandover';
import { parseImage } from './ocr';
import { otherAccounts } from './cashaccounts';
import { createDrawing, creditOf, partnerCredit, payOf, PERSONAL, removeDrawing } from './personal';
import { accountOf, kindsFor, stillOpen } from './expenseaccounts';
import { owedToSamir, SALARY } from './salary';
import { createExpense, dropPhoto, photoResponse, removeExpense, sendPhoto } from './zohoexpense';

// المصروف النقدي من صندوق الموظف (بموافقة ZEKRI يوم 26/12/2026): مصروف واحد في زوهو، ثم صورة وصله عليه.
// الصندوق من ربط المدير، والتاريخ يوم التسجيل، والموقع من فرعه: لا يختار الموظف شيئاً منها.
// حتى LIMIT يُسجَّل فوراً. وفوقه ينتظر موافقة المدير: لا شيء في زوهو، والمبلغ محجوز من المتاح في الصندوق.
// الموظف يحذف مصروفه في يومه أو بعد فتح مطابقته للتصحيح، والمدير متى شاء.
// والمدير يصرف من صندوقه المربوط به (1/1/2027، بطلب ZEKRI): فوراً مهما بلغ، فلا أحد فوقه يوافق. وصورة الوصل لازمة له كغيره.
// والمصروف الشخصي لمن اختاره المدير (1/1/2027) يمر من هنا أيضاً، لكنه تحويل إلى حساب الشريك (personal.ts)، ورصيد حسابه الجاري مكان LIMIT.
// والمدير كذلك في صندوقه (2/1/2027، بطلب ZEKRI): لا موافقة فوقه، فما لا يكفيه رصيده الجاري يذهب فوراً إلى تسبيقه.
// وراتب سمير كذلك (1/1/2027): مصروف على ما علينا له (salary.ts)، وما بقي له مكان LIMIT.
// القواعد نفسها: قفل في القاعدة قبل أي طلب، ولا إعادة تلقائية بعد إرسال طلب الإنشاء أو الحذف.

export const LIMIT = 20_000;       // حد ZEKRI
const PHOTO_FROM = 5_000;          // فوقه صورة الوصل إجبارية
const NOTE_MIN = 3;
const NOTE_MAX = 150;
const PHOTO_MAX = 1_900_000;       // سطر القاعدة لا يتجاوز 2 ميغابايت

const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;

// أنواع المصروف حساباته في زوهو بأسمائها، والمدير يفتحها ويغلقها من «الإدارة» (1/1/2027): القائمة والفحص في expenseaccounts.ts.
// والموقع من فرع صاحب الصندوق (users.branch)، يختاره المدير حين يعطيه أول صندوق
const branchOf = async (env: Env, box: string): Promise<string | undefined> =>
  LOCATIONS[(await env.DB.prepare('SELECT u.branch FROM box_rules r JOIN users u ON u.id = r.owner_id WHERE r.account_id = ?').bind(box).first<string>('branch')) || '']?.id;
const NO_BRANCH = 'لم يُحدَّد فرع صاحب هذا الصندوق. لم يُسجَّل شيء. يحدده المدير من صفحته في «الموظفون».';

const str = (v: unknown) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

interface Row {
  request_id: string; state: string; user_id: number | null; display_name: string | null; box: string; box_name: string; account_id: string; kind: string;
  amount: number; note: string; date: string; again: number; photo: 'none' | 'held' | 'sent'; decided_by: string | null; to_account: string | null; count_id: number | null; expense_id: string | null; message: string | null; created_at: string;
}
const COLS = 'request_id, state, user_id, display_name, box, box_name, account_id, kind, amount, note, date, again, photo, decided_by, to_account, count_id, expense_id, message, created_at';
const getRow = (env: Env, id: string) => env.DB.prepare(`SELECT ${COLS} FROM cash_expenses WHERE request_id = ?`).bind(id).first<Row>();

// ——— ما يحتاجه النموذج: الأنواع والسيارات والمتاح ———

export async function expenseOptions(env: Env, user: User): Promise<Response> {
  const box = await boxOf(env, user);
  const [held, kinds, pay] = await Promise.all([heldOf(env, box.id), kindsFor(env, user), payOf(env, user.id)]);
  return json({
    available: round2(box.balance - held), held, limit: user.role === 'admin' ? null : LIMIT, photo_from: PHOTO_FROM, note_min: NOTE_MIN, personal: !!pay.partner, salary: pay.salary,
    kinds,
  });
}

// ما بقي لسمير الآن: يُقرأ حين يختار الموظف الراتب، فلا ينتظره من يسجّل مصروفاً آخر
export async function salaryOwed(env: Env, user: User): Promise<Response> {
  await boxOf(env, user);
  if (!(await payOf(env, user.id)).salary) throw notPayer();
  const { credit, open } = await drawable(env, SALARY.account);
  return json({ owed: Math.max(0, round2(credit - open)) });
}
const notPayer = () => new HttpError(403, 'الراتب لا يُسجَّل من صندوقك. اسأل المدير.');

// ——— الطلب ———

interface Body { request_id?: string; amount?: number; kind?: string; car?: string; note?: string; image?: string; again?: boolean }

// مصروف بالمبلغ نفسه في الصندوق اليوم: من حركاته في زوهو، ومما ينتظر الموافقة هنا. والشخصي يُقارن بما خرج إلى حسابات الشركاء، مصروفاً كان أو تحويلاً
async function sameToday(env: Env, box: string, amount: number, date: string, personal: boolean): Promise<number> {
  const [r, waiting] = await Promise.all([
    zohoGet<{ banktransactions?: Txn[] }>(env, '/banktransactions', { account_id: box, sort_column: 'date', per_page: 200, page: 1 }),
    env.DB.prepare("SELECT COUNT(*) AS n FROM cash_expenses WHERE box = ? AND date = ? AND ABS(amount - ?) < 0.005 AND state = 'waiting'").bind(box, date, amount).first<number>('n'),
  ]);
  return (r.banktransactions || []).filter((t) => (personal ? t.debit_or_credit === 'credit' && /^45[56]-/.test(t.offset_account_code || '') : t.transaction_type === 'expense') && t.date === date && same(Number(t.amount), amount)).length + (waiting || 0);
}

async function readPlan(env: Env, user: User, b: Body) {
  const admin = user.role === 'admin';
  const amount = round2(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  const personal = str(b.kind) === 'personal';
  const salary = str(b.kind) === 'salary';
  const account = personal || salary ? null : await accountOf(env, user, str(b.kind), str(b.car));
  const label = account?.name || (salary ? SALARY.kind : PERSONAL);
  // الراتب اسمه يكفيه، فلا وصف له
  const note = salary ? '' : str(b.note).replace(/\s+/g, ' ').slice(0, NOTE_MAX);
  if (!salary && note.length < NOTE_MIN) throw new HttpError(400, 'اكتب وصف المصروف: ماذا دفعت ولمن.');
  const own = await boxOf(env, user);
  await checkCounted(env, user, own);
  const pay = personal || salary ? await payOf(env, user.id) : null;
  const partner = personal ? pay?.partner : undefined;
  if (personal && !partner) throw new HttpError(403, 'المصروف الشخصي غير مفتوح لك. اسأل المدير.');
  if (salary && !pay?.salary) throw notPayer();
  if (!personal && !(await branchOf(env, own.id))) throw new HttpError(409, NO_BRANCH);
  const box = (await freshBoxes(env, own.id)).find((x) => x.id === own.id);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');
  const held = await heldOf(env, box.id);
  const available = round2(box.balance - held);
  if (available < amount) throw short(held);
  const date = todayAlgiers();
  const base = { amount, label, note, box, boxName: box.name, held, available, date, repeated: await sameToday(env, box.id, amount, date, personal) };
  const source = salary ? SALARY.account : partner?.current;
  if (!source) return { ...base, account: account!.id, to: null, credit: null, done: 0, owed: null, approval: !admin && amount > LIMIT };
  const { credit, open, done } = await drawable(env, source);
  const left = round2(credit - open);
  const covered = left >= amount;
  const limits = { account: source, credit: covered ? credit : null, done, approval: !admin && !covered };
  if (!partner) return { ...base, ...limits, to: null, owed: Math.max(0, left) };
  // المبلغ كله في حساب واحد: الجاري إن كفاه رصيده، وإلا التسبيق بعد الموافقة
  return { ...base, ...limits, to: covered ? partner.current : partner.advance, owed: null };
}
// رصيد الحساب الذي يحدّ المبلغ (الجاري للشريك، أو راتب سمير)، وما خرج منه من التطبيق من كل الصناديق: open لا يُعرف بعد هل ظهر في الرصيد (قيد الكتابة، أو انقطع رده)، وdone ما سُجّل.
// يُقرأ السجل قبل الرصيد: ما انتهى بينهما يُطرح مرتين على الأكثر، ولا يضيع
export async function drawable(env: Env, account: string, except = '', wage = false) {
  const s = await env.DB.prepare(
    "SELECT COALESCE(SUM(CASE WHEN state != 'done' THEN amount END), 0) AS open, COALESCE(SUM(CASE WHEN state = 'done' THEN amount END), 0) AS done FROM cash_expenses WHERE COALESCE(to_account, account_id) = ? AND request_id != ? AND state IN ('pending', 'unknown', 'done')",
  ).bind(account, except).first<{ open: number; done: number }>();
  return { credit: await (account === SALARY.account ? owedToSamir(env) : wage ? creditOf(env, account, 'حساب الراتب') : partnerCredit(env, account)), open: s?.open || 0, done: s?.done || 0 };
}
const short = (held: number) => new HttpError(409, held > 0
  ? 'المبلغ أكبر من المتاح في صندوقك: جزء من رصيده في تسليم أو مصروف لم ينتهِ بعد.' : 'المبلغ أكبر من رصيد صندوقك. لا يُسجَّل مصروف بنقد ليس فيه.');

export async function handleExpensePreview(req: Request, env: Env, user: User): Promise<Response> {
  const p = await readPlan(env, user, await readJson<Body>(req));
  // الحساب الذي يدخله مصروف المدير الشخصي: يراه قبل التأكيد، فلا أحد بعده يراجعه
  const onto = user.role === 'admin' && p.to ? (await otherAccounts(env)).get(p.to)?.title || null : null;
  return json({ label: p.label, approval: p.approval, repeated: p.repeated, owed: p.owed, onto, after: round2(p.available - p.amount) });
}

const insertRow = (env: Env, x: { id: string; state: 'waiting' | 'pending'; user_id: number | null; by: string | null; box: Pick<Box, 'id' | 'name' | 'balance'>; account: string; label: string; amount: number; note: string; date: string;
  again: boolean; photo: 'held' | 'none'; to: string | null; credit: number | null; done: number; count: number | null }) => env.DB.prepare(
  `INSERT INTO cash_expenses (request_id, state, user_id, display_name, box, box_name, account_id, kind, amount, note, date, again, photo, to_account, count_id)
   SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?15, ?19 WHERE ROUND(?14 - (${heldSql('?5', '?1')}), 2) >= ?9
     AND (?16 IS NULL OR ROUND(?16 - (SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE COALESCE(to_account, account_id) = ?18 AND state IN ('pending', 'unknown'))
       - MAX(0, (SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE COALESCE(to_account, account_id) = ?18 AND state = 'done') - ?17), 2) >= ?9)`,
).bind(x.id, x.state, x.user_id, x.by, x.box.id, x.box.name, x.account, x.label, x.amount, x.note, x.date, x.again ? 1 : 0, x.photo, x.box.balance, x.to, x.credit, x.done, x.to || x.account, x.count);

// نقص في عدّ الصندوق (2/1/2027، بموافقة ZEKRI): على حساب الشريك كمصروفه الشخصي، أو على حساب راتب الموظف بعد موافقة المدير. المستدعي في boxclose.ts.
// القفل والكتابة كما في كل مصروف، والفهرس cash_expenses_count يمنع تسجيل الفرق مرتين
export const GAP_NOTE = 'نقص في عدّ الصندوق';
export async function recordShortage(env: Env, actor: User, x: { id: string; count: number | null; user_id: number | null; by: string | null; box: Box; account: string; to: string | null; label: string; amount: number; date: string; credit: number | null; done: number }): Promise<void> {
  let added = 0;
  try {
    added = (await insertRow(env, { ...x, state: 'pending', note: GAP_NOTE, again: false, photo: 'none' }).run()).meta.changes;
  } catch { throw new HttpError(409, 'هذا الفرق يُسجَّل الآن، أو سُجّل من قبل. حدّث القائمة.'); }
  if (!added) throw new HttpError(409, 'تغيّر الصندوق أو الحساب قبل التسجيل، فلم يُسجَّل شيء. أعد العدّ.');
  await execute(env, actor, (await getRow(env, x.id))!, 'failed');
}

export async function handleExpense(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<Body>(req);
  const id = str(b.request_id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  const again = await getRow(env, id);
  if (again) {
    if (again.user_id === user.id && (again.state === 'waiting' || again.state === 'done')) return json({ ok: true, state: again.state, repeated: true, warning: null });
    throw new HttpError(409, 'هذه المحاولة سُجّلت من قبل. راجعها في «الصندوق».');
  }
  // الشخصي والراتب: حدّهما رصيد حساب، وبلا صورة وصل
  const limited = ['personal', 'salary'].includes(str(b.kind));
  const image = b.image && !limited ? parseImage(b.image) : null;
  if (image && image.type === 'image/webp') throw new HttpError(400, 'صيغة الصورة غير مقبولة.');
  if (image && image.data.length > PHOTO_MAX) throw new HttpError(413, 'صورة الوصل كبيرة. صوّرها من جديد.');
  const p = await readPlan(env, user, b);
  if (p.amount > PHOTO_FROM && !image && !limited) throw new HttpError(400, 'صوّر الوصل: الصورة إجبارية فوق 5,000 دج.');
  // المبلغ نفسه مرتين في اليوم ممكن، لكنه بتأكيد صريح في البطاقة
  if (p.repeated && b.again !== true) throw new HttpError(409, 'في صندوقك اليوم مصروف بالمبلغ نفسه. إن كان مصروفاً آخر فأعد فتح البطاقة وأكّده.');

  // القفل: إدخال ذرّي بشرط المتاح (والفوري من الشخصي والراتب بشرط ما بقي في حسابه أيضاً: طلبان معاً لا يتجاوزانه، ولو من صندوقين)، والصورة معه في المعاملة نفسها
  let added = 0;
  try {
    const insert = insertRow(env, { id, state: p.approval ? 'waiting' : 'pending', user_id: user.id, by: user.display_name, box: p.box, account: p.account, label: p.label, amount: p.amount, note: p.note, date: p.date,
      again: !!p.repeated, photo: image ? 'held' : 'none', to: p.to, credit: p.credit, done: p.done, count: null });
    const photo = image && env.DB.prepare('INSERT INTO expense_photos (request_id, type, data) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM cash_expenses WHERE request_id = ?1)').bind(id, image.type, image.data);
    added = (await env.DB.batch(photo ? [insert, photo] : [insert]))[0].meta.changes;
  } catch (e) {
    console.error('expense insert', e instanceof Error ? e.message : e);
    await audit(env, user, 'cash_expense', 'denied', `${p.label} / ${p.amount}`, 'locked');
    throw new HttpError(409, 'هذا المصروف نفسه مسجَّل ولم ينتهِ بعد. راجعه في «الصندوق» قبل أن تسجّله مرة ثانية.');
  }
  if (!added) throw limited ? new HttpError(409, 'تغيّر المتاح لك قبل التسجيل، فلم يُسجَّل شيء. أعد المحاولة.') : short(1);
  const row = (await getRow(env, id))!;
  if (!p.approval) {
    const res = await execute(env, user, row, 'failed');
    if (limited && user.role !== 'admin') await notifyExpense(env, user, 'done', row, await admins(env));
    return res;
  }
  await audit(env, user, 'cash_expense', 'ok', `${id} / ${p.amount}`, `waiting: ${p.boxName}: ${p.label}: ${p.note}`);
  await notifyExpense(env, user, 'ask', row, await admins(env));
  return json({ ok: true, state: 'waiting', warning: null });
}

// ——— الكتابة في زوهو: السجل في الحالة pending من قبل ———

// back: الحالة بعد رفض صريح. الموافَق عليه يعود إلى الانتظار، والمباشر ينتهي فيسجّله الموظف من جديد
async function execute(env: Env, user: User, row: Row, back: 'waiting' | 'failed'): Promise<Response> {
  const id = row.request_id;
  const approved = back === 'waiting';
  // المدير يسجّل عن الموظف: وافق على طلبه، أو على أن يُحسب نقص صندوقه من راتبه
  const decider = user.id !== row.user_id ? user.display_name : null;
  const personal = !!row.to_account;
  let to = row.to_account;
  const finish = async (state: string, message: string, expense: string | null = null) => {
    await env.DB.prepare(
      `UPDATE cash_expenses SET state = ?, message = ?, decided_by = ?, to_account = ?, expense_id = ?, finished_at = ${state === 'waiting' ? 'NULL' : "datetime('now')"} WHERE request_id = ? AND state = 'pending'`,
    ).bind(state, message, state !== 'waiting' ? decider : null, to, expense, id).run();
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
    // ورصيد حسابه الجاري من جديد: منه يُعرف الحساب، وقد تغيّر منذ الطلب. يُحفظ قبل الكتابة، فيعرفه من يتحقق بعد انقطاع
    const partner = personal ? (await payOf(env, row.user_id)).partner : undefined;
    if (!personal && row.account_id !== SALARY.account && !(await stillOpen(env, row.account_id))) return fail(409, `حساب ${row.kind} أُوقف في زوهو، أو لم يعد يُسجَّل فيه. لم يُسجَّل شيء. ارفض الطلب.`);
    if (personal && !partner) return fail(409, `لا حساب شريك صالحاً لـ ${row.display_name}. لم يُسجَّل شيء. اختره من صفحته في «الموظفون»، أو ارفض الطلب.`);
    if (partner) {
      try {
        const { credit, open } = await drawable(env, partner.current, id);
        to = round2(credit - open) >= row.amount ? partner.current : partner.advance;
      }
      catch (e) { return fail(502, e instanceof HttpError ? e.publicMessage : 'تعذّرت قراءة رصيد الحساب الجاري من زوهو. لم يُسجَّل شيء.'); }
      await env.DB.prepare("UPDATE cash_expenses SET to_account = ? WHERE request_id = ? AND state = 'pending'").bind(to, id).run();
    }
  }

  const location = personal ? undefined : await branchOf(env, row.box);
  if (!personal && !location) return fail(409, NO_BRANCH);

  // 2. المصروف، أو التحويل إلى حساب الشريك. بعد هذا الطلب لا إعادة تلقائية أبداً
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد إرسال المصروف. لا تعد المحاولة: تحقق من حركات الصندوق في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».'
    : 'لم يصل رد واضح، فلا نعرف هل سُجّل المصروف. لا تعد المحاولة: أخبر المدير بالمبلغ والنوع.';
  const by = `${row.note || row.kind} — سجّله ${row.display_name}${decider ? `، ووافق عليه ${decider}` : ''}، من تطبيق ميداني`;
  const r = to ? await createDrawing(env, { box: row.box, to, amount: row.amount, date: row.date, description: `مصروف شخصي: ${by}` }) : await createExpense(env, {
    account_id: row.account_id,
    paid_through_account_id: row.box,
    date: row.date,
    amount: row.amount,
    location_id: location,
    description: by,
  });
  if ('unknown' in r) { await finish('unknown', NO_RETRY); throw new HttpError(504, NO_RETRY); }
  if ('refused' in r) return fail(502, r.refused);
  const expense = r.id;
  await finish('done', 'تم التسجيل', expense);

  // 3. صورة الوصل. فشلها لا يلغي المصروف: تبقى محفوظة هنا ويُعاد إرسالها من بطاقته
  const sent = row.photo === 'none' || await sendPhoto(env, 'cash_expenses', id, expense);
  return json({ ok: true, state: 'done', warning: sent ? null : 'سُجّل المصروف، لكن صورة الوصل لم تصل إلى زوهو. أعد إرسالها من بطاقته.' });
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
    if (!(await sendPhoto(env, 'cash_expenses', id, row.expense_id))) throw new HttpError(502, 'لم تصل الصورة إلى زوهو. حاول بعد قليل.');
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

function undoBlocker(user: User, r: Row, open: Reopened): string | null {
  if (r.state !== 'done') return null;
  if (!r.expense_id) return 'حسمه المدير بعد انقطاع، فلا يُحذف من التطبيق. حذفه في زوهو مباشرة.';
  if (user.role === 'admin') return null;
  if (r.user_id !== user.id) return 'تحذف ما سجّلته أنت فقط.';
  if (r.count_id && !r.to_account) return 'نقص في صندوقك وافق المدير أن يُحسب من راتبك. حذفه للمدير وحده.';
  return r.date === todayAlgiers() || inReopened(open, r.box, r.date) ? null : 'مضى يومه، ومطابقته غير مفتوحة للتصحيح. اطلب حذفه من المدير.';
}

// في صندوق واحد (شاشة الصندوق)، أو كل ما يراه المستخدم
export async function expenseRows(env: Env, user: User, box?: string) {
  const admin = user.role === 'admin';
  // المعلّق دائماً مهما قدُم، والباقي 30 يوماً. ما رفضه زوهو فوراً رآه الموظف في بطاقته، فلا يظهر إلا ما حسمه المدير
  const stmt = env.DB.prepare(
    `SELECT ${COLS} FROM cash_expenses WHERE (state IN ('waiting', 'pending', 'unknown') OR (created_at >= datetime('now', '-30 days') AND (state IN ('done', 'refused') OR (state = 'failed' AND message LIKE 'حسمه%'))))` +
    `${box ? ' AND box = ?1' : admin ? '' : ' AND user_id = ?1'} ORDER BY created_at DESC LIMIT 200`);
  const [{ results }, others, open] = await Promise.all([(box ? stmt.bind(box) : admin ? stmt : stmt.bind(user.id)).all<Row>(), admin ? otherAccounts(env) : null, reopened(env, user)]);
  return results.map((r) => ({
      id: r.request_id, txn: r.expense_id, personal: !!r.to_account, salary: r.account_id === SALARY.account || (!!r.count_id && !r.to_account), gap: !!r.count_id || r.note === GAP_NOTE, account: (r.to_account && others?.get(r.to_account)?.title) || null, state: r.state, kind: r.kind, amount: r.amount, note: r.note, by: r.display_name, box: r.box_name, date: r.date, at: r.created_at, again: !!r.again, photo: r.photo,
      decided_by: r.decided_by, approve: admin && r.state === 'waiting', cancel: !admin && r.state === 'waiting' && r.user_id === user.id, remove: r.state === 'done' && !undoBlocker(user, r, open),
      resend: r.state === 'done' && !!r.expense_id && r.photo === 'held' && (admin || r.user_id === user.id),
      message: r.state === 'waiting' || r.state === 'refused' ? r.message : null, blocker: undoBlocker(user, r, open),
  }));
}
export const listExpenses = async (env: Env, user: User) => json({ at: Date.now(), today: todayAlgiers(), expenses: await expenseRows(env, user) });

export async function expensePhoto(env: Env, user: User, id: string): Promise<Response> {
  const row = REQUEST_RE.test(id) ? await getRow(env, id) : null;
  if (!row || (user.role !== 'admin' && row.user_id !== user.id) || row.photo === 'none') throw new HttpError(404, 'لا صورة لهذا المصروف.');
  return photoResponse(env, row);
}

// ——— الحذف ———

export async function handleExpenseUndo(req: Request, env: Env, user: User): Promise<Response> {
  const id = str((await readJson<{ id?: string }>(req)).id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح.');
  const row = await getRow(env, id);
  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, 'undo.cash_expense', 'denied', id, message);
    throw new HttpError(status, message);
  };
  if (!row || row.state !== 'done' || (user.role !== 'admin' && row.user_id !== user.id)) return deny(404, 'هذا المصروف غير مسجّل، أو حُذف من قبل.');
  const blocker = undoBlocker(user, row, await reopened(env, user));
  if (blocker || !row.expense_id) return deny(403, blocker || 'لا يُحذف من التطبيق.');
  const markDeleted = async (message: string) => {
    await env.DB.prepare("UPDATE cash_expenses SET state = 'deleted', message = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'done'").bind(message, id).run();
    await dropPhoto(env, id);
    await dropBox(env, row.box);
  };

  const r = row.to_account
    ? await removeDrawing(env, { txn: row.expense_id, box: row.box, to: row.to_account, amount: row.amount, date: row.date })
    : await removeExpense(env, { expense_id: row.expense_id, paid_through: row.box, amount: row.amount, date: row.date });
  if (r.is === 'gone') {
    await markDeleted('حُذف من زوهو مباشرة.');
    return json({ ok: true, message: 'هذا المصروف محذوف من زوهو من قبل، فأُزيل من القائمة.' });
  }
  if (r.is === 'refused') return deny(r.status, r.message);
  if (r.is === 'unknown') {
    await dropBox(env, row.box);
    await audit(env, user, 'undo.cash_expense', 'error', row.expense_id, 'unknown');
    throw new HttpError(504, 'لم يصل رد واضح من زوهو على الحذف. حدّث القائمة، ثم افتح المصروف من جديد: إن حُذف فعلاً فسيُزال منها.');
  }
  await markDeleted(`حذفه ${user.display_name}`);
  await audit(env, user, 'undo.cash_expense', 'ok', `${row.expense_id} / ${row.amount}`, `${row.box_name}: ${row.kind}`);
  return json({ ok: true, message: 'حُذف المصروف من زوهو، وعاد المبلغ إلى الصندوق.' });
}

// كل بضع ساعات مع المهمة المجدولة (CHORES في notify.ts): صور عمليات انتهت دون أن تُرسل، ولم يبقَ لها استعمال
const doneWith = (table: string, live: string) => `SELECT request_id FROM ${table} WHERE state NOT IN (${live}) AND (state != 'done' OR expense_id IS NULL OR finished_at < datetime('now', '-30 days'))`;
export const cleanPhotos = (env: Env) => env.DB.prepare(
  `DELETE FROM expense_photos WHERE request_id IN (${doneWith('cash_expenses', "'waiting', 'pending', 'unknown'")} UNION ${doneWith('duty_cheques', "'pending', 'unknown'")})`).run();
