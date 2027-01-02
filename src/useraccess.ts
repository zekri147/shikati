import type { Env, User } from './env';
import { HttpError, json, readJson } from './http';
import { audit } from './audit';
import { LOCATIONS } from './modules/constants';
import { isSafe, isStaffBox, listBoxes, type Box } from './modules/box';
import { boxRules, linkRows } from './modules/boxaccess';
import { otherAccounts, usable, type CashAccount } from './modules/cashaccounts';
import { openable } from './modules/expenseaccounts';
import { isAdvance, isCurrent } from './modules/personal';
import { openDefaults } from './sections';

// صفحة الموظف (1/1/2027، بموافقة ZEKRI): كل ما يراه ويسجّل فيه في مكان واحد، ونموذج الموظف الجديد «يعمل مثل».
// لا إذن خاص بها: تقرأ وتغيّر الأسطر نفسها التي تغيّرها بطاقة الحساب وبطاقة الصندوق (expense_account_users و box_users).
// ما هو للجميع أو مغلق يتغيّر من بطاقته وحدها، لأن تغييره يمسّ غير هذا الموظف. لا كتابة في زوهو هنا.

type Who = Pick<User, 'id' | 'username' | 'display_name' | 'role'> & { box_account: string | null; active: number; branch: string | null; partner_current: string | null; partner_advance: string | null; pays_salary: number };
const find = (env: Env, id: number) => env.DB.prepare('SELECT id, username, display_name, role, box_account, branch, active, partner_current, partner_advance, pays_salary FROM users WHERE id = ?').bind(id).first<Who>();

// GET /api/admin/users/:id/access
export async function userAccess(env: Env, id: number): Promise<Response> {
  const u = await find(env, id);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود.');
  const [accounts, mine, rules, list, seen, others] = await Promise.all([
    openable(env),
    env.DB.prepare('SELECT account_id FROM expense_account_users WHERE user_id = ?').bind(id).all<{ account_id: string }>(),
    boxRules(env),
    // زوهو لا يرد: تبقى الأقسام والحسابات، ويُقال إن الصناديق لم تُقرأ
    listBoxes(env).then((s) => s.data, () => null),
    env.DB.prepare("SELECT at FROM audit_log WHERE user_id = ? AND action = 'login' AND result = 'ok' ORDER BY id DESC LIMIT 1").bind(id).first<{ at: string }>(),
    otherAccounts(env),
  ]);
  const own = new Set(mine.results.map((r) => r.account_id));
  const box = list?.find((b) => b.id === u.box_account);
  const pick = (ok: (code: string) => boolean) => partnerAccounts(others, ok).map((a) => ({ id: a.id, name: a.title }));
  return json({
    last_login: seen?.at || '',
    box: u.box_account ? { id: u.box_account, name: box?.name || '', balance: box?.balance ?? null, branch: u.branch || '' } : null,
    // المصروف الشخصي والراتب (2/1/2027): stale حسابه صار أباً أو أُوقف في زوهو، فلا يُسجَّل حتى يختار المدير غيره
    personal: u.partner_current && u.partner_advance ? {
      current: u.partner_current, advance: u.partner_advance, name: others.get(u.partner_current)?.title || '',
      stale: [u.partner_current, u.partner_advance].some((x) => { const a = others.get(x); return !a || !usable(a.row); }),
    } : null,
    salary: !!u.pays_salary, currents: pick(isCurrent), advances: pick(isAdvance),
    accounts: accounts.map((a) => ({ id: a.account_id, name: a.name, group: a.parent_name, all: a.access === 'all', on: a.access === 'all' || own.has(a.account_id) })),
    boxes: list && list.filter((b) => rules.get(b.id)?.open && b.id !== u.box_account).map((b) => {
      const r = rules.get(b.id)!;
      return { id: b.id, name: b.name, safe: isSafe(b), all: !isSafe(b) && r.all, give: !isSafe(b) && (r.all || r.give.includes(id)), view: r.view.includes(id) };
    }),
  });
}

// POST /api/admin/users/:id/access { kind, id, on }
export async function setUserAccess(req: Request, env: Env, admin: User, uid: number): Promise<Response> {
  const b = await readJson<{ kind?: string; id?: string; on?: boolean }>(req);
  const u = await find(env, uid);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود.');
  if (u.role === 'admin') throw new HttpError(400, 'المدير له كل الصناديق والحسابات المفتوحة دائماً.');
  if (!u.active) throw new HttpError(409, `حساب ${u.display_name} موقوف. فعّله أولاً.`);
  const id = String(b.id || '');
  if (typeof b.on !== 'boolean' || !['account', 'give', 'view'].includes(String(b.kind))) throw new HttpError(400, 'طلب غير صالح.');
  const say = (name: string, what: string) => audit(env, admin, b.kind === 'account' ? 'account.access' : 'box.access', 'ok', name, `${u.display_name}: ${what}`);

  if (b.kind === 'account') {
    const a = (await openable(env)).find((x) => x.account_id === id);
    if (!a) throw new HttpError(409, 'هذا الحساب مغلق الآن. افتحه من «الحسابات والصناديق».');
    if (a.access === 'all') throw new HttpError(409, 'هذا الحساب للجميع. غيّره من «الحسابات والصناديق».');
    await env.DB.prepare(b.on ? 'INSERT OR IGNORE INTO expense_account_users (account_id, user_id) VALUES (?, ?)' : 'DELETE FROM expense_account_users WHERE account_id = ? AND user_id = ?').bind(id, uid).run();
    await say(a.name, b.on ? 'يصرف فيه' : 'لا يصرف فيه');
    return json({ ok: true });
  }
  const [{ data }, rules] = await Promise.all([listBoxes(env), boxRules(env)]);
  const box = data.find((x) => x.id === id);
  const rule = rules.get(id);
  if (!box || !rule?.open) throw new HttpError(409, 'هذا الصندوق مغلق الآن. افتحه من «الحسابات والصناديق».');
  if (id === u.box_account) throw new HttpError(400, 'هذا صندوقه هو.');
  if (b.kind === 'give' && isSafe(box)) throw new HttpError(403, 'الخزنة للمدير وحده: لا يسلّم إليها موظف.');
  if (b.kind === 'give' && rule.all) throw new HttpError(409, 'هذا الصندوق يسلّم إليه الجميع. غيّره من «الحسابات والصناديق».');
  await env.DB.prepare(b.on ? 'INSERT OR IGNORE INTO box_users (account_id, user_id, can) VALUES (?, ?, ?)' : 'DELETE FROM box_users WHERE account_id = ? AND user_id = ? AND can = ?').bind(id, uid, b.kind).run();
  await say(box.name, b.kind === 'give' ? (b.on ? 'يسلّم إليه' : 'لا يسلّم إليه') : b.on ? 'يرى رصيده' : 'لا يرى رصيده');
  return json({ ok: true });
}

// ——— المصروف الشخصي ودفع الراتب (2/1/2027، بموافقة ZEKRI) ———

const partnerAccounts = (others: Map<string, CashAccount>, ok: (code: string) => boolean) => [...others.values()].filter((a) => usable(a.row) && ok(a.row.code));

// POST /api/admin/users/:id/pay: { current, advance } لحسابيه (فارغان: لا مصروف شخصي)، أو { salary } لدفع الراتب
export async function setUserPay(req: Request, env: Env, admin: User, uid: number): Promise<Response> {
  const b = await readJson<{ current?: unknown; advance?: unknown; salary?: unknown }>(req);
  const u = await find(env, uid);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود.');
  if (u.role === 'admin') throw new HttpError(400, 'المدير يدفع الراتب ويسحب لشريك من «سلّم أو حوّل نقداً».');
  if (!u.active) throw new HttpError(409, `حساب ${u.display_name} موقوف. فعّله أولاً.`);
  if (typeof b.salary === 'boolean') {
    await env.DB.prepare('UPDATE users SET pays_salary = ? WHERE id = ?').bind(b.salary ? 1 : 0, uid).run();
    await audit(env, admin, 'user.pay', 'ok', u.username, b.salary ? 'يدفع راتب سمير' : 'لا يدفع راتب سمير');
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
// «يعمل مثل»: أقسامه، وحساباته المحددة، ومن يسلّم إليهم. ورؤية صندوق غير صندوقه، والمصروف الشخصي، ودفع الراتب لا تُنسخ: تُمنح بالاسم وحده
export async function startRows(env: Env, username: string, b: Start): Promise<{ rows: D1PreparedStatement[]; note: string }> {
  const account = String(b.account || '');
  const branch = String(b.branch || '');
  const peer = b.like ? await find(env, Number(b.like)) : null;
  if (b.like && (!peer || peer.role !== 'rep' || !peer.active)) throw new HttpError(400, 'اختر موظفاً نشطاً يعمل مثله.');
  let box: Box | undefined;
  if (account) {
    if (!Object.hasOwn(LOCATIONS, branch)) throw new HttpError(400, 'اختر فرعه: منه يُعرف موقع مصاريفه في زوهو.');
    box = (await listBoxes(env)).data.find((x) => x.id === account);
    if (!box || !isStaffBox(box)) throw new HttpError(400, 'هذا الحساب ليس صندوق موظف.');
    const taken = await env.DB.prepare('SELECT display_name FROM users WHERE box_account = ?').bind(account).first<{ display_name: string }>();
    if (taken) throw new HttpError(409, `هذا الصندوق مربوط بـ ${taken.display_name}. اختر صندوقاً آخر.`);
  }
  const me = '(SELECT id FROM users WHERE username = ?1)';
  const rows: D1PreparedStatement[] = [];
  if (peer) rows.push(
    // الصندوق يُفتح مع ربطه وحده
    env.DB.prepare(`INSERT OR IGNORE INTO user_sections (user_id, section) SELECT ${me}, section FROM user_sections WHERE user_id = ?2 AND section != 'box'`).bind(username, peer.id),
    env.DB.prepare(`INSERT INTO expense_account_users (account_id, user_id) SELECT account_id, ${me} FROM expense_account_users WHERE user_id = ?2`).bind(username, peer.id),
    env.DB.prepare(`INSERT INTO box_users (account_id, user_id, can) SELECT account_id, ${me}, can FROM box_users WHERE user_id = ?2 AND can = 'give'`).bind(username, peer.id),
  );
  else rows.push(openDefaults(env, username));
  if (box) {
    // صندوق لم يُفتح بعد: يسلّم إليه من يسلّم إلى زميله، قبل أن يفتحه الربط للجميع
    if (peer?.box_account) rows.push(
      env.DB.prepare("DELETE FROM box_users WHERE account_id = ?1 AND NOT EXISTS (SELECT 1 FROM box_rules WHERE account_id = ?1 AND open = 1)").bind(box.id),
      env.DB.prepare("INSERT INTO box_users (account_id, user_id, can) SELECT ?1, user_id, can FROM box_users WHERE account_id = ?2 AND can = 'give' AND NOT EXISTS (SELECT 1 FROM box_rules WHERE account_id = ?1 AND open = 1)").bind(box.id, peer.box_account),
      env.DB.prepare('INSERT INTO box_rules (account_id, open, give_all) SELECT ?1, 1, give_all FROM box_rules WHERE account_id = ?2 ON CONFLICT (account_id) DO UPDATE SET open = 1, give_all = excluded.give_all WHERE open = 0').bind(box.id, peer.box_account),
    );
    rows.push(...linkRows(env, username, box.id, branch));
  }
  return { rows, note: [peer ? `مثل ${peer.display_name}` : '', box ? `${box.name}، ${LOCATIONS[branch].label}` : ''].filter(Boolean).join('، ') };
}
