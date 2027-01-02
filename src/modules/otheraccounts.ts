import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { lockOf, otherAccounts, usable } from './cashaccounts';
import { freshChart } from './expenseaccounts';

// «الحسابات الأخرى» في «الإدارة»، ثم «الحسابات» (2/1/2027، بموافقة ZEKRI): ما يحوّل إليه المدير النقد ويأخذه منه.
// للمدير وحده في كل حال: المفتاح يقرر ما يظهر له في «سلّم أو حوّل» و«أدخل من حساب» داخل كل صندوق، ولا يراها أي موظف. لا كتابة في زوهو هنا.

// جديدة في زوهو تنتظر قراره
export const newOthers = async (env: Env) => [...(await otherAccounts(env)).values()].filter((a) => !a.row.seen && usable(a.row));

async function list(env: Env, force: boolean): Promise<Response> {
  const sync = await freshChart(env, force);
  const [all, partners] = await Promise.all([otherAccounts(env),
    env.DB.prepare('SELECT display_name, partner_current, partner_advance FROM users WHERE partner_current IS NOT NULL').all<{ display_name: string; partner_current: string; partner_advance: string }>()]);
  return json({
    ok_at: sync.ok_at, problem: sync.problem,
    accounts: [...all.values()].filter((a) => a.row.active && !a.row.is_group).map((a) => {
      const lock = lockOf(a.row);
      return { id: a.id, name: a.title, code: a.row.code, group: a.group, open: a.open, lock, fresh: !a.row.seen && !lock,
        partner: partners.results.find((p) => p.partner_current === a.id || p.partner_advance === a.id)?.display_name || null };
    }),
  });
}

export async function handleOthers(req: Request, env: Env, admin: User, path: string): Promise<Response> {
  if (req.method === 'GET' && path === '/others') return list(env, new URL(req.url).searchParams.get('refresh') === '1');
  if (req.method === 'POST' && path === '/others/seen') {
    const { ids } = await readJson<{ ids?: unknown }>(req);
    await env.DB.prepare('UPDATE other_accounts SET seen = 1 WHERE seen = 0 AND account_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(Array.isArray(ids) ? ids.map(String) : [])).run();
    return json({ ok: true });
  }
  const m = path.match(/^\/others\/(\d{10,25})$/);
  if (req.method !== 'POST' || !m) throw new HttpError(404, 'غير موجود.');
  const { open } = await readJson<{ open?: unknown }>(req);
  if (typeof open !== 'boolean') throw new HttpError(400, 'طلب غير صالح.');
  const a = (await otherAccounts(env)).get(m[1]);
  if (!a || !a.row.active) throw new HttpError(404, 'هذا الحساب غير موجود في زوهو أو أُوقف. حدّث القائمة.');
  if (open && !usable(a.row)) {
    const why = a.row.is_group ? 'له حسابات فرعية، والتسجيل فيها لا فيه' : lockOf(a.row);
    await audit(env, admin, 'account.access', 'denied', a.title, why || undefined);
    throw new HttpError(403, `هذا الحساب لا يُفتح من التطبيق. ${why}.`);
  }
  await env.DB.prepare('UPDATE other_accounts SET open = ?, seen = 1 WHERE account_id = ?').bind(open ? 1 : 0, a.id).run();
  await audit(env, admin, 'account.access', 'ok', a.title, open ? 'يحوّل إليه المدير' : 'مغلق');
  return json({ ok: true });
}
