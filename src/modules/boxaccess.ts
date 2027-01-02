import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { can, sectionsSql } from '../sections';
import { LOCATIONS, todayAlgiers } from './constants';
import { boxOpen } from './boxheld';
import { listBoxes, type Box } from './box';

// التحكم في الصناديق (2/1/2027، بموافقة ZEKRI على الصورة): المدير يجيب عن سؤالين لكل صندوق: ما نوعه؟ ومع من؟
// للعمل: قبض ومصروف وتسليم. للتخزين: يدخله المال ويخرج منه فقط، ويحرّكه المدير وحده. والمغلق لا يراه موظف ولا يُسلَّم إليه.
// لكل صندوق شخص واحد أو لا أحد، وللموظف صندوق أو أكثر. الأسماء من زوهو دائماً، والصندوق الذي لا قرار فيه جديد: مغلق حتى يقرر.
// من «الصناديق» أو من صفحة الموظف، بالأسطر نفسها. لا كتابة في زوهو هنا.

export type Kind = 'work' | 'store' | 'closed';
export interface Rule { kind: Kind; owner: number | null; fresh: boolean }
export const NEW_BOX: Rule = { kind: 'closed', owner: null, fresh: true };

export async function boxRules(env: Env): Promise<Map<string, Rule>> {
  const { results } = await env.DB.prepare('SELECT account_id, open, kind, owner_id FROM box_rules').all<{ account_id: string; open: number; kind: 'work' | 'store'; owner_id: number | null }>();
  return new Map(results.map((r) => [r.account_id, { kind: r.open ? r.kind : 'closed', owner: r.open ? r.owner_id : null, fresh: false }]));
}

// من يعمل في كل صندوق عمل: نشط وقسمه مفتوح. هو من يؤكد الاستلام ويُقفل، ومن لا أحد معه يؤكد المدير ما يصله
// from وgrace: مهلة العدّ (boxclose.ts). boss: المدير في صندوقه
export interface Keeper { id: number; name: string; box: string; boss: boolean; from: string; grace: string }
export async function keepers(env: Env): Promise<Keeper[]> {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.role, u.display_name, r.account_id AS box, r.count_from, r.grace_until, ${sectionsSql('u')} FROM box_rules r JOIN users u ON u.id = r.owner_id WHERE r.open = 1 AND r.kind = 'work' AND u.active = 1 ORDER BY u.id, r.account_id`)
    .all<{ id: number; role: User['role']; display_name: string; box: string; count_from: string | null; grace_until: string | null; sections: string | null }>();
  return results.filter((u) => can(u, 'box')).map((u) => ({ id: u.id, name: u.display_name, box: u.box, boss: u.role === 'admin', from: u.count_from || '', grace: u.grace_until || '' }));
}

// صناديق المستخدم، صناديق العمل أولاً
export const ownBoxes = async (env: Env, id: number) =>
  (await env.DB.prepare("SELECT account_id AS id, kind FROM box_rules WHERE owner_id = ? AND open = 1 ORDER BY kind = 'store', account_id").bind(id).all<{ id: string; kind: 'work' | 'store' }>()).results;

// صناديق في زوهو تنتظر قراره
export const newBoxes = async (env: Env): Promise<Box[]> => (await listBoxes(env)).data.filter((b) => b.fresh);

// القسم يُفتح مع أول صندوق: صاحب صندوق لا يراه لا معنى له. ويُغلق مع آخر صندوق
const openSection = (env: Env, username: string) =>
  env.DB.prepare("INSERT OR IGNORE INTO user_sections (user_id, section) SELECT id, 'box' FROM users WHERE username = ? AND role = 'rep'").bind(username);
// باسم الدخول لا بالرقم: الموظف الجديد يأخذ صندوقه في الدفعة التي تُنشئه. والمغلق يصير للعمل
export const linkRows = (env: Env, username: string, account: string, branch: string) => [
  env.DB.prepare('UPDATE users SET branch = ? WHERE username = ?').bind(branch, username),
  env.DB.prepare(
    "INSERT INTO box_rules (account_id, open, owner_id, count_from) SELECT ?1, 1, id, ?3 FROM users WHERE username = ?2 ON CONFLICT (account_id) DO UPDATE SET count_from = ?3, grace_until = NULL, owner_id = excluded.owner_id, kind = CASE WHEN open = 1 THEN kind ELSE 'work' END, open = 1")
    .bind(account, username, todayAlgiers()),
  openSection(env, username),
];

// ——— شاشة المدير ———

interface Person { id: number; username: string; display_name: string; role: string; branch: string | null; active: number }

async function listAll(env: Env, admin: User, refresh: boolean): Promise<Response> {
  const [s, { results }] = await Promise.all([listBoxes(env, refresh), env.DB.prepare(
    "SELECT id, username, display_name, role, branch, active FROM users WHERE active = 1 OR id IN (SELECT owner_id FROM box_rules WHERE open = 1) ORDER BY id").all<Person>()]);
  return json({
    at: s.at,
    people: results.map((u) => ({ id: u.id, name: u.display_name, me: u.id === admin.id, active: !!u.active, branch: u.branch || '' })).sort((a, b) => Number(b.me) - Number(a.me)),
    boxes: s.data.map(({ id, name, code, balance, kind, owner, fresh }) => ({ id, name, code, balance, kind, owner, fresh })).sort((a, b) => a.code.localeCompare(b.code)),
  });
}

const KIND: Record<Kind, string> = { work: 'للعمل', store: 'للتخزين', closed: 'مغلق' };

async function saveBox(req: Request, env: Env, admin: User, id: string): Promise<Response> {
  const b = await readJson<{ kind?: string; owner?: number | null; branch?: string }>(req);
  const box = (await listBoxes(env)).data.find((x) => x.id === id);
  if (!box) throw new HttpError(404, 'هذا الصندوق غير موجود في زوهو أو أُوقف. حدّث القائمة.');
  const kind = String(b.kind) as Kind;
  if (!Object.hasOwn(KIND, kind)) throw new HttpError(400, 'طلب غير صالح.');
  const deny = async (message: string): Promise<never> => { await audit(env, admin, 'box.access', 'denied', box.name, message); throw new HttpError(409, message); };
  const person = (uid: number) => env.DB.prepare('SELECT id, username, display_name, role, branch, active FROM users WHERE id = ?').bind(uid).first<Person>();
  const owner = kind !== 'closed' && b.owner ? await person(Number(b.owner)) : null;
  if (kind !== 'closed' && b.owner && !owner) throw new HttpError(404, 'المستخدم غير موجود. حدّث القائمة.');
  const moved = (owner?.id ?? null) !== box.owner;
  if (owner && moved && !owner.active) return deny(`حساب ${owner.display_name} موقوف. فعّله أولاً.`);
  const branch = String(b.branch || owner?.branch || '');
  // الفرع على الموظف: يُسأل عنه مرة، حين يأخذ أول صندوق عمل
  if (owner && (kind === 'work' || branch) && !Object.hasOwn(LOCATIONS, branch)) throw new HttpError(400, `اختر فرع ${owner.display_name}: منه يُعرف موقع مصاريفه في زوهو.`);
  // تسليم أو مصروف لم ينتهِ يُحسم قبل أن يتغيّر صاحبه أو نوعه
  if (moved || kind !== box.kind) {
    const n = await boxOpen(env, [id]);
    if (n.handovers || n.expenses) return deny(`في هذا الصندوق ${n.handovers ? 'تسليم نقد' : 'مصروف'} لم ينتهِ. احسمه من «الصندوق» أولاً، ثم غيّره.`);
  }
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO box_rules (account_id, open, kind, owner_id, count_from) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (account_id) DO UPDATE SET open = ?2, kind = ?3, owner_id = ?4${moved || kind !== box.kind ? ', count_from = ?5, grace_until = NULL' : ''}`)
      .bind(id, kind === 'closed' ? 0 : 1, kind === 'closed' ? 'work' : kind, owner?.id ?? null, todayAlgiers()),
    ...(owner && branch ? [env.DB.prepare('UPDATE users SET branch = ? WHERE id = ?').bind(branch, owner.id)] : []),
    // الصاحب نفسه بتغيير آخر لا يُفتح له قسم أغلقه المدير
    ...(owner && moved ? [openSection(env, owner.username)] : []),
    ...(moved && box.owner ? [env.DB.prepare("DELETE FROM user_sections WHERE user_id = ?1 AND section = 'box' AND NOT EXISTS (SELECT 1 FROM box_rules WHERE owner_id = ?1 AND open = 1)").bind(box.owner)] : []),
  ]);
  await audit(env, admin, 'box.access', 'ok', box.name, [KIND[kind], kind === 'closed' ? '' : owner ? `مع ${owner.display_name}` : 'لا أحد معه'].filter(Boolean).join('، '));
  return json({ ok: true });
}

export async function handleBoxes(req: Request, env: Env, admin: User, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/boxes') return listAll(env, admin, new URL(req.url).searchParams.get('refresh') === '1');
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
