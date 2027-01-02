import type { Env, User } from './env';
import { HttpError, json, readJson } from './http';
import { audit } from './audit';
import { LOCATIONS } from './modules/constants';
import { listBoxes, type Box } from './modules/box';
import { linkRows } from './modules/boxaccess';
import { otherAccounts, usable, type CashAccount } from './modules/cashaccounts';
import { openable } from './modules/expenseaccounts';
import { isAdvance, isCurrent } from './modules/personal';
import { openDefaults } from './sections';

// صفحة الموظف (1/1/2027، بموافقة ZEKRI): كل ما يراه ويسجّل فيه في مكان واحد، ونموذج الموظف الجديد «يعمل مثل».
// لا إذن خاص بها (2/1/2027): ما يتغيّر من صفحته هو نفسه ما يتغيّر من صفحة الحساب أو الصندوق. صناديقه تُحفظ بـ ‎/boxes/:id (boxaccess.ts). لا كتابة في زوهو هنا.

type Who = Pick<User, 'id' | 'username' | 'display_name' | 'role'> & { active: number; branch: string | null; partner_current: string | null; partner_advance: string | null; salary_account: string | null; pays_salary: number };
const find = (env: Env, id: number) => env.DB.prepare('SELECT id, username, display_name, role, branch, active, partner_current, partner_advance, salary_account, pays_salary FROM users WHERE id = ?').bind(id).first<Who>();

// GET /api/admin/users/:id/access
export async function userAccess(env: Env, id: number): Promise<Response> {
  const u = await find(env, id);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود.');
  const [accounts, mine, list, seen, others] = await Promise.all([
    openable(env),
    env.DB.prepare('SELECT account_id FROM expense_account_users WHERE user_id = ?').bind(id).all<{ account_id: string }>(),
    // زوهو لا يرد: تبقى الأقسام والحسابات، ويُقال إن الصناديق لم تُقرأ
    listBoxes(env).then((s) => s.data, () => null),
    env.DB.prepare("SELECT at FROM audit_log WHERE user_id = ? AND action = 'login' AND result = 'ok' ORDER BY id DESC LIMIT 1").bind(id).first<{ at: string }>(),
    otherAccounts(env),
  ]);
  const own = new Set(mine.results.map((r) => r.account_id));
  const pick = (ok: (code: string) => boolean) => partnerAccounts(others, ok).map((a) => ({ id: a.id, name: a.title }));
  return json({
    last_login: seen?.at || '',
    branch: u.branch || '',
    // المصروف الشخصي والراتب (2/1/2027): stale حسابه صار أباً أو أُوقف في زوهو، فلا يُسجَّل حتى يختار المدير غيره
    personal: u.partner_current && u.partner_advance ? {
      current: u.partner_current, advance: u.partner_advance, name: others.get(u.partner_current)?.title || '',
      stale: [u.partner_current, u.partner_advance].some((x) => { const a = others.get(x); return !a || !usable(a.row); }),
    } : null,
    // حساب راتبه هو: عليه يُسجَّل نقص صندوقه بعد موافقة المدير
    wage: u.salary_account ? { id: u.salary_account, name: others.get(u.salary_account)?.title || '', stale: !wageAccounts(others).some((a) => a.id === u.salary_account) } : null,
    wages: wageAccounts(others).map((a) => ({ id: a.id, name: a.title })),
    salary: !!u.pays_salary, currents: pick(isCurrent), advances: pick(isAdvance),
    accounts: accounts.map((a) => ({ id: a.account_id, name: a.name, group: a.parent_name, all: a.access === 'all', on: a.access === 'all' || (a.access === 'some' && own.has(a.account_id)) })),
    boxes: list && list.map((b) => ({ id: b.id, name: b.name, code: b.code, kind: b.kind, owner: b.owner })).sort((x, y) => x.code.localeCompare(y.code)),
  });
}

// POST /api/admin/users/:id/access { id, on }: حساب مصروف يسجّل فيه أو لا
export async function setUserAccess(req: Request, env: Env, admin: User, uid: number): Promise<Response> {
  const b = await readJson<{ id?: string; on?: boolean }>(req);
  const u = await find(env, uid);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود.');
  if (u.role === 'admin') throw new HttpError(400, 'المدير يسجّل في كل الحسابات دائماً.');
  if (!u.active) throw new HttpError(409, `حساب ${u.display_name} موقوف. فعّله أولاً.`);
  if (typeof b.on !== 'boolean') throw new HttpError(400, 'طلب غير صالح.');
  const a = (await openable(env)).find((x) => x.account_id === String(b.id || ''));
  if (!a) throw new HttpError(409, 'هذا الحساب لا يُفتح من التطبيق، أو أُوقف في زوهو. حدّث الشاشة.');
  if (b.on && a.access === 'all') return json({ ok: true });
  // كان مغلقاً: لا يعود معه من بقي اسمه من قبل. وكان للجميع وأُطفئ له: يبقى لزملائه بأسمائهم
  await env.DB.batch([
    ...(a.access === 'some' ? [] : [env.DB.prepare('DELETE FROM expense_account_users WHERE account_id = ?').bind(a.account_id)]),
    ...(a.access === 'all' ? [env.DB.prepare("INSERT INTO expense_account_users (account_id, user_id) SELECT ?1, id FROM users WHERE active = 1 AND role != 'admin' AND id != ?2").bind(a.account_id, uid)] : []),
    env.DB.prepare(b.on ? 'INSERT OR IGNORE INTO expense_account_users (account_id, user_id) VALUES (?, ?)' : 'DELETE FROM expense_account_users WHERE account_id = ? AND user_id = ?').bind(a.account_id, uid),
    env.DB.prepare("UPDATE expense_accounts SET access = 'some', seen = 1 WHERE account_id = ?").bind(a.account_id),
  ]);
  await audit(env, admin, 'account.access', 'ok', a.name, `${u.display_name}: ${b.on ? 'يصرف فيه' : 'لا يصرف فيه'}`);
  return json({ ok: true });
}

// ——— المصروف الشخصي ودفع الراتب (2/1/2027، بموافقة ZEKRI) ———

const partnerAccounts = (others: Map<string, CashAccount>, ok: (code: string) => boolean) => [...others.values()].filter((a) => usable(a.row) && ok(a.row.code));

const wageAccounts = (others: Map<string, CashAccount>) => [...others.values()].filter((a) => usable(a.row) && a.row.code.startsWith('421-'));

// POST /api/admin/users/:id/pay: { current, advance } لحسابيه (فارغان: لا مصروف شخصي)، أو { salary } لدفع الراتب، أو { wage } لحساب راتبه هو (فارغ: لا حساب)
export async function setUserPay(req: Request, env: Env, admin: User, uid: number): Promise<Response> {
  const b = await readJson<{ current?: unknown; advance?: unknown; salary?: unknown; wage?: unknown }>(req);
  const u = await find(env, uid);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود.');
  if (!u.active) throw new HttpError(409, `حساب ${u.display_name} موقوف. فعّله أولاً.`);
  if (typeof b.salary === 'boolean') {
    if (u.role === 'admin') throw new HttpError(400, 'المدير يدفع الراتب من «سلّم أو حوّل نقداً».');
    await env.DB.prepare('UPDATE users SET pays_salary = ? WHERE id = ?').bind(b.salary ? 1 : 0, uid).run();
    await audit(env, admin, 'user.pay', 'ok', u.username, b.salary ? 'يدفع راتب سمير' : 'لا يدفع راتب سمير');
    return json({ ok: true });
  }
  if (typeof b.wage === 'string') {
    if (u.role === 'admin') throw new HttpError(400, 'لا راتب للمدير: نقص صندوقه على حسابه الجاري.');
    const a = b.wage ? wageAccounts(await otherAccounts(env)).find((x) => x.id === b.wage) : null;
    if (b.wage && !a) throw new HttpError(400, 'اختر حساب راتبه من القائمة.');
    const who = a ? await env.DB.prepare('SELECT display_name FROM users WHERE id != ? AND salary_account = ?').bind(uid, a.id).first<string>('display_name') : null;
    if (who) throw new HttpError(409, `هذا حساب راتب ${who}. اختر حساباً آخر.`);
    await env.DB.prepare('UPDATE users SET salary_account = ? WHERE id = ?').bind(a?.id || null, uid).run();
    await audit(env, admin, 'user.pay', 'ok', u.username, a ? `حساب راتبه: ${a.title}` : 'لا حساب راتب');
    return json({ ok: true });
  }
  if (typeof b.current !== 'string') throw new HttpError(400, 'طلب غير صالح.');
  const current = b.current, advance = current ? String(b.advance || '') : '';
  const others = await otherAccounts(env);
  if (current && !partnerAccounts(others, isCurrent).some((a) => a.id === current)) throw new HttpError(400, 'اختر حسابه الجاري من القائمة.');
  if (current && !partnerAccounts(others, isAdvance).some((a) => a.id === advance)) throw new HttpError(400, 'اختر حساب تسبيقه من القائمة.');
  // ما ينتظر الموافقة أو انقطع رده مربوط بالحساب القديم
  if ((current || null) !== u.partner_current || (advance || null) !== u.partner_advance) {
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM cash_expenses WHERE user_id = ? AND to_account IS NOT NULL AND state IN ('waiting', 'pending', 'unknown')").bind(uid).first<number>('n');
    if (open) throw new HttpError(409, `لـ ${u.display_name} مصروف شخصي لم ينتهِ بعد. وافق عليه أو ارفضه أو احسمه أولاً، ثم غيّر حسابيه.`);
  }
  // الحسابان لشريك واحد: ما يُحسب على شريك لا يسجّله غيره
  const taken = current ? await env.DB.prepare('SELECT display_name FROM users WHERE id != ?1 AND (partner_current = ?2 OR partner_advance = ?3)').bind(uid, current, advance).first<{ display_name: string }>() : null;
  if (taken) throw new HttpError(409, `أحد الحسابين مربوط بـ ${taken.display_name}. أوقف مصروفه الشخصي أولاً.`);
  await env.DB.prepare('UPDATE users SET partner_current = ?, partner_advance = ? WHERE id = ?').bind(current || null, advance || null, uid).run();
  await audit(env, admin, 'user.pay', 'ok', u.username, current ? `مصروف شخصي: ${others.get(current)!.title}، ${others.get(advance)!.title}` : 'لا مصروف شخصي');
  return json({ ok: true });
}

// ——— موظف جديد ———

export interface Start { like?: unknown; account?: unknown; branch?: unknown }
// ما يُنشأ مع الحساب في الدفعة نفسها (batch)، فلا يبقى موظف بنصف أذوناته. الموظف يُعرف باسم دخوله لأن رقمه لم يُعرف بعد.
// «يعمل مثل»: أقسامه وحساباته المحددة. والمصروف الشخصي ودفع الراتب لا يُنسخان: يُمنحان بالاسم وحده
export async function startRows(env: Env, username: string, b: Start): Promise<{ rows: D1PreparedStatement[]; note: string }> {
  const account = String(b.account || '');
  const branch = String(b.branch || '');
  const peer = b.like ? await find(env, Number(b.like)) : null;
  if (b.like && (!peer || peer.role !== 'rep' || !peer.active)) throw new HttpError(400, 'اختر موظفاً نشطاً يعمل مثله.');
  let box: Box | undefined;
  if (account) {
    if (!Object.hasOwn(LOCATIONS, branch)) throw new HttpError(400, 'اختر فرعه: منه يُعرف موقع مصاريفه في زوهو.');
    box = (await listBoxes(env)).data.find((x) => x.id === account);
    if (!box || box.kind === 'store') throw new HttpError(400, 'اختر صندوق عمل.');
    if (box.owner) throw new HttpError(409, 'هذا الصندوق مع موظف آخر. اختر صندوقاً آخر.');
  }
  const me = '(SELECT id FROM users WHERE username = ?1)';
  const rows: D1PreparedStatement[] = [];
  if (peer) rows.push(
    // الصندوق يُفتح مع أول صندوق له وحده
    env.DB.prepare(`INSERT OR IGNORE INTO user_sections (user_id, section) SELECT ${me}, section FROM user_sections WHERE user_id = ?2 AND section != 'box'`).bind(username, peer.id),
    env.DB.prepare(`INSERT INTO expense_account_users (account_id, user_id) SELECT account_id, ${me} FROM expense_account_users WHERE user_id = ?2`).bind(username, peer.id),
  );
  else rows.push(openDefaults(env, username));
  if (box) rows.push(...linkRows(env, username, box.id, branch));
  return { rows, note: [peer ? `مثل ${peer.display_name}` : '', box ? `${box.name}، ${LOCATIONS[branch].label}` : ''].filter(Boolean).join('، ') };
}
