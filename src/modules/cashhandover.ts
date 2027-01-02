import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { zohoRequest } from '../zoho';
import { isReconciled, LOCKED } from './reconciled';
import { audit } from '../audit';
import { notifyCash } from '../notify';
import { todayAlgiers } from './constants';
import { heldOf, heldSql, writingOf } from './boxheld';
import { otherAccounts } from './cashaccounts';
import { boxOf, dropBox, isStore, isWork, listBoxes, shown, type Box } from './box';
import { keepers, ownBoxes } from './boxaccess';
import { checkCounted } from './boxclose';

// تسليم النقد بين الصناديق (بموافقة ZEKRI يوم 26/12/2026): الموظف يسلّم من صندوقه، والمستلم يؤكد أو يرفض.
// لا شيء في زوهو قبل التأكيد، ثم تحويل واحد بين الصندوقين (transfer_fund) بتاريخ يوم الاستلام.
// والتسليم ممكن إلى كل صندوق عمل (2/1/2027، boxaccess.ts). صناديق التخزين يحرّكها المدير وحده: يسلّم منها وإليها دون انتظار تأكيد. وصندوق العمل الذي لا أحد معه يؤكد المدير استلامه.
// ومن له صندوقا عمل يسلّم بينهما فوراً: هو من يسلّم وهو من يستلم.
// بعد التأكيد لا يحذف التحويل إلا المدير، ويُمنع إن كان يجعل صندوق المستلم بالسالب.
// ومنذ 30/12/2026 (بموافقة ZEKRI): المدير وحده يحوّل أيضاً بين صندوق أو خزنة وحساب آخر في زوهو، مما فتحه من «الحسابات» (cashaccounts.ts)، فوراً دون تأكيد.
// القواعد نفسها: قفل في القاعدة قبل أي طلب، ولا إعادة تلقائية بعد إرسال طلب الإنشاء أو الحذف.

const ID_RE = /^\d{10,25}$/;
const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
const NOTE_MAX = 100;

const str = (v: unknown) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const nameOf = (x: Box | { title: string }) => ('title' in x ? x.title : x.name);

interface Row {
  request_id: string; state: string; user_id: number | null; display_name: string | null; from_box: string; from_name: string; to_box: string; to_name: string;
  amount: number; note: string | null; confirmed_by: string | null; date: string | null; txn_id: string | null; message: string | null; created_at: string; finished_at: string | null;
}
const COLS = 'request_id, state, user_id, display_name, from_box, from_name, to_box, to_name, amount, note, confirmed_by, date, txn_id, message, created_at, finished_at';
const getRow = (env: Env, id: string) => env.DB.prepare(`SELECT ${COLS} FROM cash_handovers WHERE request_id = ?`).bind(id).first<Row>();

// من يؤكد استلام كل صندوق: من معه الصندوق (boxaccess.ts). غيره يؤكده المدير
export const confirmers = async (env: Env) => new Map((await keepers(env)).map((k) => [k.box, { id: k.id, name: k.name }]));
const confirms = (user: User, toBox: string, who: Map<string, { id: number }>) => {
  const c = who.get(toBox);
  return c ? c.id === user.id : user.role === 'admin';
};

// رصيد طازج من زوهو، لا المحفوظ
export async function freshBoxes(env: Env, ...ids: string[]): Promise<Box[]> {
  for (const id of ids) await dropBox(env, id);
  return (await listBoxes(env, true)).data;
}

// ——— الصناديق التي يختار منها ———

export async function handoverBoxes(env: Env, user: User): Promise<Response> {
  const who = await confirmers(env);
  if (user.role === 'admin') {
    const [list, others] = await Promise.all([listBoxes(env), otherAccounts(env)]);
    const boxes = list.data.filter(shown);
    // صندوقه هو: يسلّم منه من شاشته كما يسلّم الموظف
    const mine = boxes.filter((b) => b.owner === user.id && isWork(b));
    const own = mine.find((b) => b.id === user.box) || (mine.length === 1 ? mine[0] : undefined);
    const held = own ? await heldOf(env, own.id) : 0;
    return json({
      from: own ? { id: own.id, balance: own.balance, held, available: round2(own.balance - held) } : null,
      boxes: boxes.map((b) => ({ id: b.id, title: b.name, store: isStore(b), work: isWork(b), mine: b.owner === user.id && isWork(b), closed: b.kind === 'closed', confirmer: who.get(b.id)?.name || null, balance: b.balance }))
        .sort((a, b) => Number(b.store) - Number(a.store)),
      accounts: [...others.values()].filter((a) => a.open).map((a) => ({ id: a.id, title: a.title, group: a.group, account: true })),
    });
  }
  const mine = await boxOf(env, user);
  const [{ data }, held] = await Promise.all([listBoxes(env), heldOf(env, mine.id)]);
  return json({
    from: { id: mine.id, balance: mine.balance, held, available: round2(mine.balance - held) },
    // كل صندوق عمل. وأرصدة الزملاء لا تُرسل
    boxes: data.filter((b) => isWork(b) && b.id !== mine.id).map((b) => ({ id: b.id, title: b.name, confirmer: who.get(b.id)?.name || null }))
      .sort((a, b) => Number(!!b.confirmer) - Number(!!a.confirmer)),
  });
}

// ——— الطلب: من أين وإلى أين وكم، ومن المسموح له ———

interface Body { request_id?: string; from?: string; to?: string; amount?: number; note?: string }

async function readPlan(env: Env, user: User, b: Body) {
  const amount = round2(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) throw new HttpError(400, 'المبلغ غير صالح.');
  const note = str(b.note).replace(/\s+/g, ' ').slice(0, NOTE_MAX) || null;
  const admin = user.role === 'admin';
  // الموظف: من صندوقه دائماً، لا من الطلب
  const own = admin ? null : await boxOf(env, user);
  const [who, others] = await Promise.all([confirmers(env), admin ? otherAccounts(env) : null]);
  if (own) await checkCounted(env, user, own);
  const boxes = await freshBoxes(env, own?.id || str(b.from));
  // الحسابات الأخرى للمدير وحده، ولا رصيد لها هنا
  const find = (id: string) => boxes.find((x) => x.id === id) || others?.get(id);
  const from = find(own?.id || str(b.from));
  const to = find(str(b.to));
  if (!from) throw new HttpError(400, admin ? 'اختر من أين يخرج النقد.' : 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');
  if (!to) throw new HttpError(400, 'اختر لمن تسلّم النقد.');
  if (!admin && !('code' in to && isWork(to))) throw new HttpError(403, 'لا تسلّم إلى هذا الصندوق. أعد فتح الشاشة واختر من القائمة، أو اسأل المدير.');
  // المغلق يُفرغ ولا يُملأ
  if ('code' in to && to.kind === 'closed') throw new HttpError(409, 'هذا الصندوق مغلق. افتحه أولاً من «الإدارة»، ثم «الصناديق».');
  for (const x of [from, to]) if (!('code' in x) && !x.open) throw new HttpError(409, 'هذا الحساب مغلق. افتحه أولاً من «الإدارة»، ثم «الحسابات».');
  if (from.id === to.id) throw new HttpError(400, 'اختر طرفين مختلفين.');
  if (!('code' in from) || !('code' in to)) {
    if (!('code' in from) && !('code' in to)) throw new HttpError(400, 'اختر صندوقاً أو خزنة في أحد الطرفين. التحويل بين حسابين آخرين يُسجَّل في زوهو.');
    const held = 'code' in from ? await heldOf(env, from.id) : 0;
    return { amount, note, from, to, fromName: nameOf(from), toName: nameOf(to), direct: true, account: true, held, balance: 'code' in from ? from.balance : null,
      available: 'code' in from ? round2(from.balance - held) : null, toBalance: 'code' in to ? to.balance : null, confirmer: who.get(to.id) || null };
  }
  // دون انتظار تأكيد: المدير حين يكون أحد الطرفين للتخزين، وكل واحد بين صندوقيه هو. وبين صندوقي عمل يسلّم كل واحد من صندوقه، وبالتأكيد
  const store = admin && (isStore(from) || isStore(to));
  if (!store && !(from.owner === user.id && isWork(from))) throw new HttpError(400, 'اختر صندوق تخزين في أحد الطرفين. التسليم بين موظفين يبدأ من هاتف من يسلّم، ويؤكده المستلم.');
  const direct = store || to.owner === user.id;
  const held = await heldOf(env, from.id);
  return { amount, note, from, to, fromName: from.name, toName: to.name, direct, account: false, held, balance: from.balance, available: round2(from.balance - held), toBalance: to.balance, confirmer: who.get(to.id) || null };
}

const shortText = (p: { held: number }) =>
  p.held > 0 ? 'المبلغ أكبر من المتاح في الصندوق: جزء من رصيده في تسليم أو مصروف لم ينتهِ بعد.' : 'المبلغ أكبر من رصيد الصندوق.';

export async function handleHandoverPreview(req: Request, env: Env, user: User): Promise<Response> {
  const p = await readPlan(env, user, await readJson<Body>(req));
  if (p.available !== null && p.available < p.amount) throw new HttpError(409, shortText(p));
  return json({ from: p.fromName, to: p.toName, direct: p.direct, account: p.account, confirmer: p.confirmer?.name || null, held: p.held, balance: p.balance,
    after: p.available === null ? null : round2(p.available - p.amount), to_after: p.direct && p.toBalance !== null ? round2(p.toBalance + p.amount) : null });
}

// ——— الكتابة في زوهو: السجل في الحالة pending من قبل ———

// back: الحالة بعد رفض صريح. التسليم المؤكَّد يعود إلى الانتظار فيعيد المستلم التأكيد، وتسليم المدير المباشر ينتهي
async function execute(env: Env, user: User, row: Row, back: 'waiting' | 'failed', date = todayAlgiers()): Promise<Response> {
  const id = row.request_id;
  const finish = async (state: string, message: string, txn: string | null = null) => {
    await env.DB.prepare(
      `UPDATE cash_handovers SET state = ?, message = ?, date = ?, confirmed_by = ?, txn_id = ?, finished_at = ${state === 'waiting' ? 'NULL' : "datetime('now')"} WHERE request_id = ? AND state = 'pending'`,
    ).bind(state, message, state === 'waiting' ? null : date, state === 'waiting' ? null : user.display_name, txn, id).run();
    if (state === 'done' || state === 'unknown') { await dropBox(env, row.from_box); await dropBox(env, row.to_box); }
    await audit(env, user, 'cash_handover', state === 'done' ? 'ok' : state === 'unknown' ? 'error' : 'denied', `${txn || id} / ${row.amount}`, `${state}: ${row.from_name} ← ${row.to_name}: ${message}`);
  };
  const fail = async (status: number, message: string): Promise<never> => { await finish(back, message); throw new HttpError(status, message); };

  // 1. الرصيد من جديد: قد يكون الموظف صرف أو سلّم بعد أن سجّل التسليم. يُطرح ما هو قيد الكتابة في تسليم آخر
  let boxes: Box[];
  try { boxes = await freshBoxes(env, row.from_box, row.to_box); }
  catch { return fail(502, 'تعذّرت قراءة رصيد الصندوق من زوهو. لم يُسجَّل شيء، ويمكنك المحاولة مجدداً.'); }
  const from = boxes.find((b) => b.id === row.from_box);
  const known = await otherAccounts(env);
  const other = known.has(row.from_box) || known.has(row.to_box);
  if (!(from || known.has(row.from_box)) || !(known.has(row.to_box) || boxes.some((b) => b.id === row.to_box))) return fail(409, 'أحد الصندوقين غير موجود في زوهو أو أُوقف. لم يُسجَّل شيء.');
  const others = from ? await writingOf(env, row.from_box, id) : 0;
  if (from && round2(from.balance - others) < row.amount) {
    return fail(409, others > 0 ? `في ${row.from_name} تسليم أو مصروف آخر لم تُعرف نتيجته بعد، والباقي لا يكفي. لم يُسجَّل شيء.` : `رصيد ${row.from_name} لم يعد يكفي لهذا المبلغ. لم يُسجَّل شيء.`);
  }

  // 2. التحويل. بعد هذا الطلب لا إعادة تلقائية أبداً
  const NO_RETRY = user.role === 'admin'
    ? 'لم يصل رد واضح من زوهو بعد إرسال التحويل. لا تعد المحاولة: تحقق من حركات الصندوق في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».'
    : 'لم يصل رد واضح، فلا نعرف هل سُجّل التسليم. لا تعد المحاولة: أخبر المدير بالمبلغ ومن سلّمك.';
  const unknown = async (): Promise<never> => { await finish('unknown', NO_RETRY); throw new HttpError(504, NO_RETRY); };
  let r;
  try {
    r = await zohoRequest<{ banktransaction?: { transaction_id?: string } }>(env, 'POST', '/banktransactions', { timeoutMs: 30_000, body: {
      transaction_type: 'transfer_fund',
      from_account_id: row.from_box,
      to_account_id: row.to_box,
      amount: row.amount,
      date,
      description: `${other ? 'تحويل نقد: سجّله' : 'تسليم نقد: سلّمه'} ${row.display_name}${user.id === row.user_id ? '' : `، وأكّد استلامه ${user.display_name}`}، من تطبيق ميداني${row.note ? ` — ${row.note}` : ''}`,
    } });
  } catch { return unknown(); }
  if (!r.data) return unknown();
  if (r.data.code !== 0) return fail(502, `زوهو رفض التحويل: ${str(r.data.message || r.data.code).slice(0, 200)}`);
  const txn = str(r.data.banktransaction?.transaction_id);
  if (!ID_RE.test(txn)) return unknown();
  await finish('done', 'تم التسجيل', txn);
  return json({ ok: true, state: 'done' });
}

// ——— التسليم ———

export async function handleHandover(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<Body>(req);
  const id = str(b.request_id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  // الطلب نفسه وصل من قبل (ضغط مزدوج أو إعادة من الهاتف): يُجاب بحالته
  const again = await getRow(env, id);
  if (again) {
    if (again.user_id === user.id && (again.state === 'waiting' || again.state === 'done')) return json({ ok: true, state: again.state, repeated: true });
    throw new HttpError(409, 'هذه المحاولة سُجّلت من قبل. راجعها في «الصندوق».');
  }
  const p = await readPlan(env, user, b);

  // إدخال ذرّي بشرط المتاح: تسليمان معاً لا يتجاوزان الرصيد. ما يخرج من حساب آخر لا حد له هنا
  let added = 0;
  try {
    added = (await env.DB.prepare(
      `INSERT INTO cash_handovers (request_id, state, user_id, display_name, from_box, from_name, to_box, to_name, amount, note)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
       WHERE ROUND(?11 - (${heldSql('?5', '?1')}), 2) >= ?9`,
    ).bind(id, p.direct ? 'pending' : 'waiting', user.id, user.display_name, p.from.id, p.fromName, p.to.id, p.toName, p.amount, p.note, p.balance ?? 1e15).run()).meta.changes;
  } catch {
    await audit(env, user, 'cash_handover', 'denied', `${p.to.id} / ${p.amount}`, 'locked');
    throw new HttpError(409, `المبلغ نفسه مسلَّم إلى ${p.toName} ولم ينتهِ بعد. راجعه في «الصندوق» قبل أن تسلّمه مرة ثانية.`);
  }
  if (!added) throw new HttpError(409, shortText(p));
  const row = (await getRow(env, id))!;
  if (p.direct) {
    const res = await execute(env, user, row, 'failed');
    await notifyCash(env, user, 'direct', row, [p.confirmer?.id, (await confirmers(env)).get(p.from.id)?.id]);
    return res;
  }
  await audit(env, user, 'cash_handover', 'ok', `${id} / ${p.amount}`, `waiting: ${p.fromName} ← ${p.toName}`);
  await notifyCash(env, user, 'give', row, p.confirmer ? [p.confirmer.id] : await admins(env));
  return json({ ok: true, state: 'waiting' });
}

// زيادة في عدّ صندوق (2/1/2027، بموافقة ZEKRI): المدير يختار الحساب الذي جاء منه النقد، فيُحوَّل منه إلى الصندوق بتاريخ العدّ (boxclose.ts).
// الفهرس cash_handovers_count يمنع تسجيل الفرق مرتين
export async function recordSurplus(env: Env, admin: User, x: { count: number; box: string; boxName: string; account: string; accountName: string; amount: number; date: string; note: string }): Promise<void> {
  const id = 'gap-' + crypto.randomUUID();
  try {
    await env.DB.prepare("INSERT INTO cash_handovers (request_id, state, user_id, display_name, from_box, from_name, to_box, to_name, amount, note, count_id) VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, admin.id, admin.display_name, x.account, x.accountName, x.box, x.boxName, x.amount, x.note, x.count).run();
  } catch { throw new HttpError(409, 'هذا الفرق يُسجَّل الآن، أو سُجّل من قبل. حدّث القائمة.'); }
  await execute(env, admin, (await getRow(env, id))!, 'failed', x.date);
}

export const admins = async (env: Env) => (await env.DB.prepare("SELECT id FROM users WHERE active = 1 AND role = 'admin'").all<{ id: number }>()).results.map((u) => u.id);

// ——— التأكيد والرفض والإلغاء ———

export async function handleHandoverAct(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ id?: string; action?: string }>(req);
  const id = str(b.id);
  const action = str(b.action);
  if (!REQUEST_RE.test(id) || !['accept', 'refuse', 'cancel'].includes(action)) throw new HttpError(400, 'طلب غير صالح.');
  const row = await getRow(env, id);
  const mine = !!row && (action === 'cancel' ? row.user_id === user.id || user.role === 'admin' : confirms(user, row.to_box, await confirmers(env)));
  if (!row || (!mine && user.role !== 'admin')) throw new HttpError(404, 'هذا التسليم غير موجود.');
  if (!mine) throw new HttpError(403, 'المستلم وحده يؤكد هذا التسليم أو يرفضه.');
  const gone = () => new HttpError(409, 'تغيّرت حالة هذا التسليم. حدّث القائمة.');

  if (action !== 'accept') {
    const state = action === 'refuse' ? 'refused' : 'cancelled';
    const r = await env.DB.prepare("UPDATE cash_handovers SET state = ?, confirmed_by = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'waiting'")
      .bind(state, user.display_name, id).run();
    if (!r.meta.changes) throw gone();
    await audit(env, user, 'cash_handover.' + action, 'ok', `${id} / ${row.amount}`, `${row.from_name} ← ${row.to_name}`);
    if (row.user_id && row.user_id !== user.id) await notifyCash(env, user, action === 'refuse' ? 'refuse' : 'cancel', row, [row.user_id]);
    return json({ ok: true, state });
  }

  // القفل: الأول وحده ينقله إلى pending، فلا يُكتب التحويل مرتين
  const r = await env.DB.prepare("UPDATE cash_handovers SET state = 'pending', started_at = datetime('now'), message = NULL WHERE request_id = ? AND state = 'waiting'").bind(id).run();
  if (!r.meta.changes) {
    const now = await getRow(env, id);
    if (now?.state === 'done') return json({ ok: true, state: 'done', repeated: true });
    throw now?.state === 'pending' ? new HttpError(409, 'تأكيد هذا التسليم قيد التنفيذ الآن. انتظر قليلاً ثم حدّث القائمة.') : gone();
  }
  const res = await execute(env, user, row, 'waiting');
  if (row.user_id && row.user_id !== user.id) await notifyCash(env, user, 'accept', row, [row.user_id]);
  return res;
}

// ——— القائمة والعدد ———

// ما ينتظر تأكيد هذا المستخدم
async function incoming(env: Env, user: User): Promise<Row[]> {
  const [{ results }, who] = await Promise.all([
    env.DB.prepare(`SELECT ${COLS} FROM cash_handovers WHERE state = 'waiting' ORDER BY created_at`).all<Row>(), confirmers(env)]);
  return results.filter((r) => confirms(user, r.to_box, who));
}
export const countHandovers = async (env: Env, user: User) => json({ n: (await incoming(env, user)).length });

function deleteBlocker(user: User, r: Row): string | null {
  if (r.state !== 'done') return null;
  if (user.role !== 'admin') return 'سُجّل في زوهو. إن كان فيه خطأ فاطلب من المدير حذفه.';
  return r.txn_id ? null : 'حسمه المدير بعد انقطاع، فلا يُحذف من التطبيق. احذفه في زوهو مباشرة.';
}

// في صندوق واحد (شاشة الصندوق)، أو كل ما يراه المستخدم. «dir» من جهة ذلك الصندوق
export async function handoverRows(env: Env, user: User, only?: string) {
  const admin = user.role === 'admin';
  // والمدير في قائمة كل الصناديق لا جهة له: يُذكر له الطرفان
  const ours = only ? [only] : admin ? [] : (await ownBoxes(env, user.id)).map((b) => b.id);
  // المعلّق دائماً مهما قدُم، والباقي 30 يوماً. الموظف يرى ما خرج من صندوقه أو دخله، وما سجّله هو
  const stmt = env.DB.prepare(
    `SELECT ${COLS} FROM cash_handovers WHERE (state IN ('waiting', 'pending', 'unknown') OR (state IN ('done', 'refused', 'failed') AND created_at >= datetime('now', '-30 days')))` +
    `${only ? ' AND (from_box = ?1 OR to_box = ?1)' : admin ? '' : ' AND (from_box IN (SELECT value FROM json_each(?1)) OR to_box IN (SELECT value FROM json_each(?1)) OR user_id = ?2)'} ORDER BY created_at DESC LIMIT 200`);
  const [{ results }, who, others] = await Promise.all([(only ? stmt.bind(only) : admin ? stmt : stmt.bind(JSON.stringify(ours), user.id)).all<Row>(), confirmers(env), otherAccounts(env)]);
  return results.map((r) => {
      const accept = r.state === 'waiting' && confirms(user, r.to_box, who);
      return {
        account: others.has(r.from_box) || others.has(r.to_box),
        id: r.request_id, txn: r.txn_id, state: r.state, from: r.from_name, to: r.to_name, dir: ours.includes(r.from_box) ? 'out' : ours.includes(r.to_box) ? 'in' : '',
        amount: r.amount, note: r.note, by: r.display_name, confirmer: who.get(r.to_box)?.name || 'المدير', confirmed_by: r.confirmed_by, at: r.created_at, done_at: r.finished_at, date: r.date,
        accept, cancel: r.state === 'waiting' && (admin || r.user_id === user.id), remove: admin && r.state === 'done' && !!r.txn_id,
        // نص رفض زوهو أو نقص الرصيد في آخر محاولة تأكيد
        message: r.state === 'waiting' || r.state === 'failed' ? r.message : null,
        blocker: deleteBlocker(user, r),
      };
  });
}
export const listHandovers = async (env: Env, user: User) => json({ at: Date.now(), today: todayAlgiers(), handovers: await handoverRows(env, user) });

// ——— الحذف: للمدير وحده ———

interface Txn { transaction_type?: string; from_account_id?: string; to_account_id?: string; amount?: number; date?: string; imported_transactions?: unknown[]; status?: string }

export async function handleHandoverUndo(req: Request, env: Env, user: User): Promise<Response> {
  const id = str((await readJson<{ id?: string }>(req)).id);
  if (user.role !== 'admin') throw new HttpError(403, 'حذف التسليم المسجّل للمدير وحده.');
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح.');
  const row = await getRow(env, id);
  const deny = async (status: number, message: string): Promise<never> => {
    await audit(env, user, 'undo.cash_handover', 'denied', id, message);
    throw new HttpError(status, message);
  };
  if (!row || row.state !== 'done') return deny(404, 'هذا التسليم غير مسجّل، أو حُذف من قبل.');
  const blocker = deleteBlocker(user, row);
  if (blocker || !row.txn_id) return deny(403, blocker || 'لا يُحذف من التطبيق.');
  const markDeleted = async (message: string) => {
    await env.DB.prepare("UPDATE cash_handovers SET state = 'deleted', message = ?, finished_at = datetime('now') WHERE request_id = ? AND state = 'done'").bind(message, id).run();
    await dropBox(env, row.from_box);
    await dropBox(env, row.to_box);
  };

  // 1. التحويل من جديد: ما زال كما سُجّل، دون مطابقة
  const r = await zohoRequest<{ banktransaction?: Txn }>(env, 'GET', `/banktransactions/${row.txn_id}`, { timeoutMs: 15_000 }).catch(() => null);
  if (r && (r.status === 404 || r.data?.code === 1002)) {
    await markDeleted('حُذف تحويله من زوهو مباشرة.');
    return json({ ok: true, message: 'هذا التسليم محذوف من زوهو من قبل، فأُزيل من القائمة.' });
  }
  const t = r?.data?.banktransaction;
  if (!r?.data || r.data.code !== 0 || !t) return deny(502, 'تعذّرت قراءة التحويل من زوهو. لم يُحذف شيء.');
  if (t.transaction_type !== 'transfer_fund' || str(t.from_account_id) !== row.from_box || str(t.to_account_id) !== row.to_box || !same(Number(t.amount), row.amount) || t.date !== row.date) {
    return deny(409, 'تغيّر هذا التحويل في زوهو بعد تسجيله، فلا يُحذف من التطبيق. راجعه هناك.');
  }
  if ((t.imported_transactions || []).length || ['matched', 'reconciled'].includes(str(t.status))) return deny(409, 'التحويل مطابَق في زوهو، فلا يُحذف من التطبيق.');

  const others = await otherAccounts(env);
  let locked;
  try { locked = (await Promise.all([row.from_box, row.to_box].filter((x) => others.get(x)?.bank ?? true).map((x) => isReconciled(env, x, row.txn_id!, row.date!)))).some(Boolean); } catch { return deny(502, 'تعذّرت قراءة حركات الصندوق من زوهو. لم يُحذف شيء.'); }
  if (locked) return deny(409, LOCKED);

  // المطابقة للصناديق والبنوك وحدها. وما دخل حساباً آخر لا يُفحص رصيده
  // 2. صندوق المستلم يبقى موجباً بعد الحذف، مع ما سلّمه منه ولم ينتهِ
  let boxes: Box[];
  try { boxes = await freshBoxes(env, row.from_box, row.to_box); } catch { return deny(502, 'تعذّرت قراءة رصيد الصندوق من زوهو. لم يُحذف شيء.'); }
  const to = boxes.find((b) => b.id === row.to_box);
  if (!to && !others.has(row.to_box)) return deny(409, 'صندوق المستلم غير موجود في زوهو أو أُوقف.');
  if (to && round2(to.balance - await heldOf(env, to.id)) < row.amount) return deny(409, `المبلغ لم يعد كله في ${row.to_name}، فحذف التسليم يجعله بالسالب. لم يُحذف شيء.`);

  // 3. الحذف. لا إعادة تلقائية
  const cut = async (): Promise<never> => {
    await dropBox(env, row.from_box);
    await dropBox(env, row.to_box);
    await audit(env, user, 'undo.cash_handover', 'error', row.txn_id, 'unknown');
    throw new HttpError(504, 'لم يصل رد واضح من زوهو على الحذف. حدّث القائمة، ثم افتح التسليم من جديد: إن حُذف فعلاً فسيُزال منها.');
  };
  let d;
  try { d = await zohoRequest(env, 'DELETE', `/banktransactions/${row.txn_id}`, { timeoutMs: 30_000 }); } catch { return cut(); }
  if (!d.data) return cut();
  if (d.data.code !== 0) return deny(502, `زوهو رفض الحذف: ${str(d.data.message || d.data.code).slice(0, 200)}`);
  await markDeleted(`حذفه ${user.display_name}`);
  await audit(env, user, 'undo.cash_handover', 'ok', `${row.txn_id} / ${row.amount}`, `${row.from_name} ← ${row.to_name}`);
  return json({ ok: true, message: others.has(row.from_box) ? 'حُذف التحويل، وخرج المبلغ من الصندوق.' : 'حُذف التسليم، وعاد المبلغ إلى الصندوق الأول.' });
}
