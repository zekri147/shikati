import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { cacheGet, cachePut, zohoRequest } from '../zoho';
import { audit } from '../audit';
import { isOther, othersSync } from './cashaccounts';

// حسابات المصروف النقدي (1/1/2027، بموافقة ZEKRI): القائمة من زوهو، والمدير يقرر من يسجّل في كل حساب من «الإدارة»، ثم «الحسابات والصناديق».
// الحساب الجديد في زوهو يدخل مغلقاً، ولا يظهر للموظف حتى يُفتح. والاسم المتغيّر يتغيّر هنا، والموقوف في زوهو يختفي.
// النموذج يقرأ من القاعدة وحدها، فلا يتوقف إن تعذّرت قراءة شجرة الحسابات. قراءة فقط من زوهو.

// حسابات السيارات يختارها الموظف بعد «Vehicle Expenses»، ومعها الوقود الذي ليس لسيارة معيّنة وإن كان في زوهو خارج المجموعة
const CARS = '7418406000000260428';
const NO_CAR_FUEL = '7418406000000235558';

// لا يُفتح من الهاتف أبداً: حساباتٌ يكتبها زوهو أو المحاسبة، ومصروف نقدي فيها يفسد الكلفة أو الميزانية. يتغيّر هنا في الشيفرة وحدها
const BY_TYPE: Record<string, string> = { cost_of_goods_sold: 'كلفة البضاعة: يكتبها زوهو من الفواتير', other_expense: 'قيد محاسبي، لا مصروف نقدي' };
const BY_ID: Record<string, string> = {
  '7418406000000032023': 'حساب متوقف: لا يُستعمل',                 // 467 Client Cash Advances - DO NOT USE
  '7418406000000072001': 'خصم المشتريات: من فواتير الموردين',      // 609 Purchase Discounts
  '7418406000000845500': 'قيد محاسبي، لا مصروف نقدي',              // 652 Gain or Loss on Asset Disposal
  '7418406000000000439': 'قيد محاسبي، لا مصروف نقدي',              // 654 Bad Debt
  '7418406000000035005': 'دون تصنيف: يُختار حساب محدد بدله',        // 658-99 Uncategorized
  '7418406000000308015': 'قيد محاسبي، لا مصروف نقدي',              // 681 Depreciation Expense
  '7418406000012814002': 'قيد محاسبي، لا مصروف نقدي',              // 681-AT Workshop Depreciation
  '7418406000012788236': 'حساب وسيط للورشة، رصيده صفر',            // 631-AT Workshop Labor Clearing
};
const lockOf = (a: { account_id: string; type: string }): string | null => BY_ID[a.account_id] || BY_TYPE[a.type] || null;

type Access = 'closed' | 'all' | 'some';
interface Row {
  account_id: string; name: string; code: string; type: string; parent_id: string; parent_name: string; access: Access; hint: string; seen: number;
}
const COLS = 'a.account_id, a.name, a.code, a.type, a.parent_id, a.parent_name, a.access, a.hint, a.seen';
// حساب الأب مغلق دائماً ولا يُعرض: لا يُسجَّل إلا في فروعه (قاعدة ZEKRI يوم 1/1/2027).
// والأب هو الحساب الأول وحده (2/1/2027): حساب فرعي تحته فرع آخر ليس أباً، فيُسجَّل فيه كغيره
const LIVE = 'a.active = 1 AND a.is_group = 0';
const ID_RE = /^\d{10,25}$/;
const HINT_MAX = 80;
const str = (v: unknown) => String(v ?? '').trim();

// ——— ما يسجّل فيه المستخدم ———

const isCar = (a: Row) => a.parent_id === CARS || a.account_id === NO_CAR_FUEL;

// المدير في كل حساب مفتوح، ولو كان مفتوحاً لموظفين محددين
export async function accountsFor(env: Env, user: User): Promise<Row[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${COLS} FROM expense_accounts a WHERE ${LIVE} AND (a.access = 'all' OR (a.access = 'some' AND (?1 OR EXISTS (SELECT 1 FROM expense_account_users u WHERE u.account_id = a.account_id AND u.user_id = ?2)))) ` +
    'ORDER BY a.pos IS NULL, a.pos, a.code, a.name',
  ).bind(user.role === 'admin' ? 1 : 0, user.id).all<Row>();
  return results.filter((a) => !lockOf(a));
}

// الأنواع كما يعرضها النموذج: «Vehicle Expenses» نوع واحد في مكان أول سيارة، وحساباته بعده
export const VEHICLE = 'vehicle';
export async function kindsFor(env: Env, user: User) {
  const list = await accountsFor(env, user);
  const one = (a: Row) => ({ id: a.account_id, title: a.name, hint: a.hint || null });
  const cars = list.filter(isCar);
  const kinds: { id: string; title: string; hint: string | null; cars: ReturnType<typeof one>[] | null }[] = list.filter((a) => !isCar(a)).map((a) => ({ ...one(a), cars: null }));
  // الثاني بعد الأكثر استعمالاً، كما كان
  if (cars.length) kinds.splice(1, 0, { id: VEHICLE, title: cars.find((a) => a.parent_id === CARS)?.parent_name || 'Vehicle Expenses', hint: 'Fuel / Maintenance', cars: cars.map(one) });
  return kinds;
}

// الحساب الذي طلبه المستخدم، إن كان مفتوحاً له الآن: الخادم يفحص، لا الشاشة وحدها
export async function accountOf(env: Env, user: User, kind: string, car: string): Promise<{ id: string; name: string }> {
  if (!kind) throw new HttpError(400, 'اختر نوع المصروف.');
  if (kind === VEHICLE && !car) throw new HttpError(400, 'اختر السيارة.');
  const a = (await accountsFor(env, user)).find((x) => x.account_id === (kind === VEHICLE ? car : kind));
  if (!a) throw new HttpError(403, 'هذا الحساب غير مفتوح لك. أعد فتح الشاشة واختر النوع من جديد، أو اسأل المدير.');
  return { id: a.account_id, name: a.name };
}

// كل ما فتحه المدير، للجميع أو لمحددين: لصفحة الموظف
export const openable = async (env: Env) =>
  (await env.DB.prepare(`SELECT ${COLS} FROM expense_accounts a WHERE ${LIVE} AND a.access != 'closed' ORDER BY a.code, a.name`).all<Row>()).results.filter((a) => !lockOf(a));

// طلب ينتظر الموافقة وأُغلق حسابه بعده، أو أُوقف في زوهو
export async function stillOpen(env: Env, id: string): Promise<boolean> {
  const a = await env.DB.prepare(`SELECT ${COLS} FROM expense_accounts a WHERE ${LIVE} AND a.access != 'closed' AND a.account_id = ?`).bind(id).first<Row>();
  return !!a && !lockOf(a);
}

// ——— القراءة من زوهو ———

interface ZAccount { account_id?: string; account_name?: string; account_code?: string; account_type?: string; parent_account_id?: string; parent_account_name?: string; is_active?: boolean; is_child_present?: boolean; is_system_account?: boolean }
type Problem = '' | 'denied' | 'failed';
interface Sync { at: number; ok_at: number; problem: Problem }

const SYNC_KEY = 'expense_accounts:sync';
// الرمز 57 يجعل التطبيق يجدّد رمز زوهو، وعدد التجديدات محدود: لا تُعاد القراءة وحدها عند كل فتح للشاشة
const SYNC_EVERY: Record<Problem, number> = { '': 10 * 60_000, failed: 10 * 60_000, denied: 24 * 3600_000 };
const YEAR = 365 * 86_400;
const TYPES = ['expense', ...Object.keys(BY_TYPE)];

const lastSync = async (env: Env): Promise<Sync> => JSON.parse((await cacheGet(env, SYNC_KEY)) || 'null') || { at: 0, ok_at: 0, problem: '' };

// القائمة كاملة أو لا شيء: قائمة ناقصة تُخفي حسابات مفتوحة عن الموظفين. قراءة واحدة للمصاريف وللحسابات الأخرى (2/1/2027)
async function readChart(env: Env): Promise<ZAccount[] | Problem> {
  const all: ZAccount[] = [];
  for (let page = 1; page <= 5; page++) {
    const r = await zohoRequest<{ chartofaccounts?: ZAccount[]; page_context?: { has_more_page?: boolean } }>(env, 'GET', '/chartofaccounts',
      { params: { filter_by: 'AccountType.Active', per_page: 200, page }, timeoutMs: 15_000 }).catch(() => null);
    if (r?.data?.code !== 0 || !Array.isArray(r.data.chartofaccounts)) {
      console.error('chart of accounts', r?.status, r?.data?.code, r?.data?.message);
      return r?.data?.code === 57 ? 'denied' : 'failed';
    }
    all.push(...r.data.chartofaccounts);
    if (!r.data.page_context?.has_more_page) {
      const list = all.filter((a) => ID_RE.test(str(a.account_id)) && str(a.account_name) && a.is_active !== false);
      return list.some((a) => TYPES.includes(str(a.account_type))) ? list : 'failed';
    }
  }
  return 'failed';
}

export async function syncAccounts(env: Env): Promise<Sync> {
  const was = await lastSync(env);
  let chart = await readChart(env);
  const typed = (ok: (type: string) => boolean) => (typeof chart === 'string' ? [] : chart.filter((a) => ok(str(a.account_type))));
  // نصف القائمة اختفى دفعة واحدة: الأرجح رد ناقص من زوهو، لا حسابات أُوقفت
  if (typeof chart !== 'string') {
    const had = (await env.DB.prepare('SELECT (SELECT COUNT(*) FROM expense_accounts WHERE active = 1) AS spend, (SELECT COUNT(*) FROM other_accounts WHERE active = 1) AS other').first<{ spend: number; other: number }>())!;
    const got = { spend: typed((t) => TYPES.includes(t)).length, other: typed(isOther).length };
    if (got.spend * 2 < had.spend || got.other * 2 < had.other) { console.error('chart of accounts: short list', JSON.stringify({ got, had })); chart = 'failed'; }
  }
  if (typeof chart === 'string') {
    const s = { at: Date.now(), ok_at: was.ok_at, problem: chart };
    await cachePut(env, SYNC_KEY, JSON.stringify(s), YEAR);
    return s;
  }
  const parents = new Set(chart.map((a) => str(a.parent_account_id)));
  const row = (a: ZAccount) => ({
    id: str(a.account_id), name: str(a.account_name), code: str(a.account_code), type: str(a.account_type), pid: str(a.parent_account_id), pname: str(a.parent_account_name),
    grp: !str(a.parent_account_id) && (a.is_child_present || parents.has(str(a.account_id))) ? 1 : 0, sys: a.is_system_account ? 1 : 0,
  });
  const data = JSON.stringify(typed((t) => TYPES.includes(t)).map(row).map((a) => ({ ...a, calm: a.grp || lockOf({ account_id: a.id, type: a.type }) ? 1 : 0 })));
  // أول قراءة: كل ما في زوهو قديم، فلا يُعلَن أنه جديد. وما لم يعد في القائمة أُوقف أو حُذف، ويبقى قرار المدير محفوظاً إن عاد
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO expense_accounts (account_id, name, code, type, parent_id, parent_name, is_group, seen)
       SELECT value ->> 'id', value ->> 'name', value ->> 'code', value ->> 'type', value ->> 'pid', value ->> 'pname', value ->> 'grp',
         CASE WHEN value ->> 'calm' OR NOT EXISTS (SELECT 1 FROM expense_accounts WHERE type != '') THEN 1 ELSE 0 END
       FROM json_each(?1) WHERE true
       ON CONFLICT (account_id) DO UPDATE SET name = excluded.name, code = excluded.code, type = excluded.type, parent_id = excluded.parent_id, parent_name = excluded.parent_name, is_group = excluded.is_group, active = 1`,
    ).bind(data),
    env.DB.prepare("UPDATE expense_accounts SET active = 0 WHERE active = 1 AND account_id NOT IN (SELECT value ->> 'id' FROM json_each(?1))").bind(data),
    // مفتوح صار أباً: يُغلق، فلا يعود مفتوحاً وحده إن حُذفت فروعه
    env.DB.prepare('DELETE FROM expense_account_users WHERE account_id IN (SELECT account_id FROM expense_accounts WHERE is_group = 1)'),
    env.DB.prepare("UPDATE expense_accounts SET access = 'closed' WHERE is_group = 1 AND access != 'closed'"),
    ...othersSync(env, typed(isOther).map(row)),
  ]);
  const s: Sync = { at: Date.now(), ok_at: Date.now(), problem: '' };
  await cachePut(env, SYNC_KEY, JSON.stringify(s), YEAR);
  return s;
}

// حين يفتح المدير الشاشة أو يحدّثها
export async function freshChart(env: Env, force: boolean): Promise<Sync> {
  const sync = await lastSync(env);
  return force || Date.now() - sync.at > SYNC_EVERY[sync.problem] ? syncAccounts(env) : sync;
}

// ——— شاشة المدير: «الإدارة»، ثم «الحسابات والصناديق» ———

// حسابات جديدة في زوهو تنتظر قراره
export const newAccounts = async (env: Env) =>
  (await env.DB.prepare(`SELECT ${COLS} FROM expense_accounts a WHERE ${LIVE} AND a.seen = 0 ORDER BY a.account_id`).all<Row>()).results.filter((a) => !lockOf(a));

async function listAccounts(env: Env, force: boolean): Promise<Response> {
  const sync = await freshChart(env, force);
  const [list, allowed, people] = await env.DB.batch([
    env.DB.prepare(`SELECT ${COLS} FROM expense_accounts a WHERE ${LIVE} ORDER BY a.code, a.name`),
    env.DB.prepare('SELECT account_id, user_id FROM expense_account_users'),
    env.DB.prepare("SELECT id, display_name, box_account FROM users WHERE active = 1 AND role != 'admin' ORDER BY id"),
  ]) as [D1Result<Row>, D1Result<{ account_id: string; user_id: number }>, D1Result<{ id: number; display_name: string; box_account: string | null }>];
  const here = new Set(people.results.map((p) => p.id));
  return json({
    ok_at: sync.ok_at, problem: sync.problem, hint_max: HINT_MAX,
    people: people.results.map((p) => ({ id: p.id, name: p.display_name, box: !!p.box_account })),
    accounts: list.results.map((a) => {
      const lock = lockOf(a);
      const users = allowed.results.filter((x) => x.account_id === a.account_id && here.has(x.user_id)).map((x) => x.user_id);
      return {
        id: a.account_id, name: a.name, code: a.code, group: a.parent_name, access: lock ? 'closed' : a.access === 'some' && !users.length ? 'me' : a.access, hint: a.hint, lock, fresh: !a.seen && !lock,
        users,
      };
    }),
  });
}

// المدير يسجّل في كل مفتوح، فـ«له وحده» حساب لمحددين لم يُختر فيه أحد (يُحفظ some بلا أسماء). ويُطلب باسمه me، فلا يُفتح له وحده سهواً
const STATE: Record<Access | 'me', string> = { closed: 'مغلق', me: 'للمدير وحده', all: 'للجميع', some: 'لموظفين محددين' };

async function saveAccount(req: Request, env: Env, admin: User, id: string): Promise<Response> {
  const b = await readJson<{ access?: string; users?: unknown; hint?: string }>(req);
  const access = str(b.access) as Access | 'me';
  if (!(access in STATE)) throw new HttpError(400, 'طلب غير صالح.');
  const a = await env.DB.prepare(`SELECT ${COLS} FROM expense_accounts a WHERE ${LIVE} AND a.account_id = ?`).bind(id).first<Row>();
  if (!a) throw new HttpError(404, 'هذا الحساب غير موجود في زوهو أو أُوقف. حدّث القائمة.');
  const lock = lockOf(a);
  if (lock) {
    await audit(env, admin, 'account.access', 'denied', a.name, lock);
    throw new HttpError(403, `هذا الحساب لا يُفتح من التطبيق. ${lock}.`);
  }
  const asked = access === 'some' && Array.isArray(b.users) ? [...new Set(b.users.map(Number))] : [];
  const { results: who } = asked.length
    ? await env.DB.prepare("SELECT id, display_name FROM users WHERE active = 1 AND role != 'admin' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(asked)).all<{ id: number; display_name: string }>()
    : { results: [] };
  if (who.length !== asked.length) throw new HttpError(400, 'أحد الموظفين لم يعد نشطاً. حدّث القائمة.');
  if (access === 'some' && !who.length) throw new HttpError(400, 'اختر موظفاً واحداً على الأقل، أو اجعل الحساب مغلقاً.');
  const hint = str(b.hint).replace(/\s+/g, ' ').slice(0, HINT_MAX);
  await env.DB.batch([
    env.DB.prepare('UPDATE expense_accounts SET access = ?, hint = ?, seen = 1 WHERE account_id = ?').bind(access === 'me' ? 'some' : access, hint, id),
    env.DB.prepare('DELETE FROM expense_account_users WHERE account_id = ?').bind(id),
    env.DB.prepare('INSERT INTO expense_account_users (account_id, user_id) SELECT ?1, value FROM json_each(?2)').bind(id, JSON.stringify(who.map((w) => w.id))),
  ]);
  await audit(env, admin, 'account.access', 'ok', a.name, STATE[access] + (who.length ? `: ${who.map((w) => w.display_name).join('، ')}` : ''));
  return json({ ok: true });
}

export async function handleAccounts(req: Request, env: Env, admin: User, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/accounts') return listAccounts(env, new URL(req.url).searchParams.get('refresh') === '1');
  // الجديدة التي رآها وأبقاها مغلقة
  if (req.method === 'POST' && path === '/accounts/seen') {
    const { ids } = await readJson<{ ids?: unknown }>(req);
    await env.DB.prepare('UPDATE expense_accounts SET seen = 1 WHERE seen = 0 AND account_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(Array.isArray(ids) ? ids.map(str) : [])).run();
    return json({ ok: true });
  }
  const m = path.match(/^\/accounts\/(\d{10,25})$/);
  if (req.method === 'POST' && m) return saveAccount(req, env, admin, m[1]);
  throw new HttpError(404, 'غير موجود.');
}
