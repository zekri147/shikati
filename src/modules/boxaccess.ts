import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { LOCATIONS } from './constants';
import { boxOpen } from './boxheld';
import { isSafe, isStaffBox, listBoxes, type Box } from './box';

// التحكم في الصناديق (1/1/2027، بموافقة ZEKRI): المدير يقرر لكل صندوق صاحبه، ومن يسلّم إليه، ومن يرى رصيده، من «الإدارة»، ثم «الحسابات والصناديق».
// الصناديق وأسماؤها من زوهو دائماً، وفي القاعدة قراراته وحدها. الصندوق الذي لا قرار فيه جديد: مغلق، فلا يراه موظف حتى يقرر المدير.
// الخزنة للمدير وحده: لا صاحب لها ولا يسلّم إليها موظف، ويجوز أن يرى رصيدها من يختاره. لا كتابة في زوهو هنا.

export interface Rule { open: boolean; all: boolean; give: number[]; view: number[] }
export type Rules = Map<string, Rule>;

export async function boxRules(env: Env): Promise<Rules> {
  const [rules, users] = await env.DB.batch([
    env.DB.prepare('SELECT account_id, open, give_all FROM box_rules'),
    env.DB.prepare('SELECT account_id, user_id, can FROM box_users'),
  ]) as [D1Result<{ account_id: string; open: number; give_all: number }>, D1Result<{ account_id: string; user_id: number; can: 'give' | 'view' }>];
  const map: Rules = new Map(rules.results.map((r) => [r.account_id, { open: !!r.open, all: !!r.give_all, give: [], view: [] }]));
  for (const u of users.results) map.get(u.account_id)?.[u.can].push(u.user_id);
  return map;
}

export const isOpenBox = (rules: Rules, id: string) => !!rules.get(id)?.open;
// ما يختار منه الموظف حين يسلّم نقداً
export const givesTo = (rules: Rules, user: Pick<User, 'id'>, b: Box) => {
  const r = rules.get(b.id);
  return isStaffBox(b) && !!r?.open && (r.all || r.give.includes(user.id));
};
export const sees = (rules: Rules, user: Pick<User, 'id'>, id: string) => { const r = rules.get(id); return !!r?.open && r.view.includes(user.id); };
// المغلق يختفي من قوائم المدير أيضاً، إلا وفيه مال: المال لا يُخفى
export const shown = (rules: Rules, b: Box) => isOpenBox(rules, b.id) || b.balance !== 0;

// صناديق في زوهو تنتظر قراره
export async function newBoxes(env: Env): Promise<Box[]> {
  const [{ data }, rules] = await Promise.all([listBoxes(env), boxRules(env)]);
  return data.filter((b) => !rules.has(b.id));
}

// ——— الربط: من بطاقة الصندوق أو من صفحة الموظف، بالأسطر نفسها ———

// صندوق مغلق يُفتح حين يُربط بصاحبه، ويسلّم إليه الجميع. والمفتوح يبقى على إعداده
const openRule = (env: Env, account: string) => env.DB.prepare(
  'INSERT INTO box_rules (account_id, open, give_all) VALUES (?, 1, 1) ON CONFLICT (account_id) DO UPDATE SET open = 1, give_all = 1 WHERE open = 0').bind(account);
// صاحب الصندوق لا يسلّم إلى نفسه، ويراه دون إذن
const dropSelf = (env: Env, account: string, username: string) => env.DB.prepare('DELETE FROM box_users WHERE account_id = ? AND user_id = (SELECT id FROM users WHERE username = ?)').bind(account, username);
// باسم الدخول لا بالرقم: الموظف الجديد يُربط في الدفعة التي تُنشئه
export const linkRows = (env: Env, username: string, account: string, branch: string) => [
  env.DB.prepare('UPDATE users SET box_account = ?, branch = ? WHERE username = ?').bind(account, branch, username),
  // القسم يُفتح مع الربط: صاحب صندوق لا يرى صندوقه لا معنى له. ويُغلق بعدها من صفحة الموظف إن أراد المدير
  env.DB.prepare("INSERT OR IGNORE INTO user_sections (user_id, section) SELECT id, 'box' FROM users WHERE username = ? AND role = 'rep'").bind(username),
  openRule(env, account),
  dropSelf(env, account, username),
];
export const unlinkRows = (env: Env, user: number) => [
  env.DB.prepare('UPDATE users SET box_account = NULL, branch = NULL WHERE id = ?').bind(user),
  env.DB.prepare("DELETE FROM user_sections WHERE user_id = ? AND section = 'box'").bind(user),
];

// ——— شاشة المدير ———

interface Person { id: number; username: string; display_name: string; role: string; box_account: string | null; branch: string | null; active: number; on: number }

async function listAll(env: Env, refresh: boolean): Promise<Response> {
  const [s, rules, { results }] = await Promise.all([listBoxes(env, refresh), boxRules(env), env.DB.prepare(
    "SELECT id, username, display_name, role, box_account, branch, active, (role = 'admin' OR EXISTS (SELECT 1 FROM user_sections s WHERE s.user_id = users.id AND s.section = 'box')) AS \"on\" FROM users WHERE active = 1 OR box_account IS NOT NULL ORDER BY id").all<Person>()]);
  const reps = results.filter((u) => u.role !== 'admin' && u.active);
  const here = (ids: number[]) => ids.filter((id) => reps.some((u) => u.id === id));
  return json({
    at: s.at,
    people: results.map((u) => ({ id: u.id, name: u.display_name, admin: u.role === 'admin', active: !!u.active, box: u.box_account || '', on: !!u.on })),
    boxes: s.data.map((b) => {
      const r = rules.get(b.id);
      const owner = results.find((u) => u.box_account === b.id);
      const give = here(r?.give || []);
      return {
        id: b.id, name: b.name, code: b.code, balance: b.balance, safe: isSafe(b), fresh: !r, open: !!r?.open,
        give: r?.all ? 'all' : give.length ? 'some' : 'me', givers: give, viewers: here(r?.view || []),
        owner: owner ? owner.id : null, branch: owner?.branch || '',
      };
    }).sort((a, b) => a.code.localeCompare(b.code)),
  });
}

interface Body { open?: boolean; owner?: number | null; branch?: string; give?: string; givers?: unknown; viewers?: unknown }
const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(Number))];

async function saveBox(req: Request, env: Env, admin: User, id: string): Promise<Response> {
  const b = await readJson<Body>(req);
  const box = (await listBoxes(env)).data.find((x) => x.id === id);
  if (!box) throw new HttpError(404, 'هذا الصندوق غير موجود في زوهو أو أُوقف. حدّث القائمة.');
  if (typeof b.open !== 'boolean' || (b.open && !['me', 'some', 'all'].includes(String(b.give)))) throw new HttpError(400, 'طلب غير صالح.');
  const deny = async (message: string, status = 409): Promise<never> => { await audit(env, admin, 'box.access', 'denied', box.name, message); throw new HttpError(status, message); };
  const { results: users } = await env.DB.prepare('SELECT id, username, display_name, role, box_account, branch, active FROM users').all<Person>();
  const was = users.find((u) => u.box_account === id);
  const owner = b.open && b.owner ? users.find((u) => u.id === b.owner) : undefined;
  const branch = String(b.branch || '');

  if (isSafe(box) && b.open && (b.owner || b.give !== 'me')) return deny('الخزنة للمدير وحده: لا صاحب لها، ولا يسلّم إليها موظف.', 403);
  if (b.open && b.owner) {
    if (!owner) throw new HttpError(404, 'المستخدم غير موجود. حدّث القائمة.');
    if (!Object.hasOwn(LOCATIONS, branch)) throw new HttpError(400, 'اختر الفرع: منه يُعرف موقع مصاريفه في زوهو.');
    if (owner.id !== was?.id && !owner.active) return deny(`حساب ${owner.display_name} موقوف. فعّله أولاً.`);
    if (owner.box_account && owner.box_account !== id) return deny(`${owner.display_name} له صندوق آخر. ألغِ ربطه من بطاقة ذلك الصندوق أولاً.`);
  }
  const moved = (owner?.id || 0) !== (was?.id || 0);
  // تسليم أو مصروف لم ينتهِ يُحسم قبل أن يتغيّر صاحبه أو يُغلق
  if (moved || !b.open) {
    const n = await boxOpen(env, id);
    if (n.handovers || n.expenses) return deny(`في هذا الصندوق ${n.handovers ? 'تسليم نقد' : 'مصروف'} لم ينتهِ. احسمه من «الصندوق» أولاً، ثم غيّر صاحبه أو أغلقه.`);
  }
  const give = b.open && b.give === 'some' ? ids(b.givers).filter((x) => x !== owner?.id) : [];
  const view = b.open ? ids(b.viewers).filter((x) => x !== owner?.id) : [];
  const rep = (x: number) => users.find((u) => u.id === x && u.active && u.role !== 'admin');
  if (![...give, ...view].every(rep)) throw new HttpError(400, 'أحد الموظفين لم يعد نشطاً. حدّث القائمة.');
  if (b.open && b.give === 'some' && !give.length) throw new HttpError(400, 'اختر موظفاً واحداً على الأقل يسلّم إليه، أو اجعل التسليم لك وحدك.');

  const people = (can: string, list: number[]) => env.DB.prepare('INSERT INTO box_users (account_id, user_id, can) SELECT ?1, value, ?3 FROM json_each(?2)').bind(id, JSON.stringify(list), can);
  await env.DB.batch([
    ...(moved && was ? unlinkRows(env, was.id) : []),
    ...(owner ? (moved ? linkRows(env, owner.username, id, branch) : [env.DB.prepare('UPDATE users SET branch = ? WHERE id = ?').bind(branch, owner.id)]) : []),
    env.DB.prepare('INSERT INTO box_rules (account_id, open, give_all) VALUES (?1, ?2, ?3) ON CONFLICT (account_id) DO UPDATE SET open = ?2, give_all = ?3').bind(id, b.open ? 1 : 0, b.open && b.give === 'all' ? 1 : 0),
    env.DB.prepare('DELETE FROM box_users WHERE account_id = ?').bind(id),
    people('give', give), people('view', view),
  ]);
  const names = (list: number[]) => list.map((x) => rep(x)!.display_name).join('، ');
  await audit(env, admin, 'box.access', 'ok', box.name, !b.open ? 'مغلق' : [
    owner ? `صاحبه ${owner.display_name}، ${LOCATIONS[branch].label}` : isSafe(box) ? '' : 'دون صاحب',
    isSafe(box) ? '' : `يسلّم إليه: ${b.give === 'all' ? 'الجميع' : give.length ? names(give) : 'المدير وحده'}`, view.length ? `يرى رصيده: ${names(view)}` : ''].filter(Boolean).join('. ') || 'مفتوح');
  return json({ ok: true });
}

export async function handleBoxes(req: Request, env: Env, admin: User, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/boxes') return listAll(env, new URL(req.url).searchParams.get('refresh') === '1');
  // الجديدة التي رآها وأبقاها مغلقة
  if (req.method === 'POST' && path === '/boxes/seen') {
    const asked = (await readJson<{ ids?: unknown }>(req)).ids;
    const list = (await newBoxes(env)).filter((b) => Array.isArray(asked) && asked.includes(b.id));
    await env.DB.prepare('INSERT OR IGNORE INTO box_rules (account_id) SELECT value FROM json_each(?)').bind(JSON.stringify(list.map((b) => b.id))).run();
    for (const b of list.slice(0, 20)) await audit(env, admin, 'box.access', 'ok', b.name, 'جديد، أُبقي مغلقاً');
    return json({ ok: true });
  }
  const m = path.match(/^\/boxes\/(\d{10,25})$/);
  if (req.method === 'POST' && m) return saveBox(req, env, admin, m[1]);
  throw new HttpError(404, 'غير موجود.');
}
