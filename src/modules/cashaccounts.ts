import type { Env } from '../env';

// الحسابات الأخرى: ما ليس صندوقاً ولا مصروفاً (الشركاء والأجور والبنوك والديون والزكاة والمدفوع مسبقاً).
// المدير وحده يحوّل إليها النقد من صندوق أو خزنة، أو يأخذه منها (بموافقة ZEKRI يوم 30/12/2026).
// ومنذ 2/1/2027 تُقرأ من زوهو إلى other_accounts، ويفتحها ويغلقها من «الإدارة»، ثم «الحسابات والصناديق» (otheraccounts.ts).
// الاسم كما في زوهو دون ترجمة. ولا يُحذف سطر: تحويل قديم إلى حساب أُغلق بعده يبقى معروفاً.

export interface OtherRow { account_id: string; name: string; code: string; type: string; parent_id: string; parent_name: string; is_group: number; system: number; open: number; seen: number; active: number }

// الأنواع التي يصح أن يدخلها نقد أو يخرج منها تحويلاً. رأس المال والأصول الثابتة والمخزون وديون الزبائن والموردين ليست منها
const TYPES = ['bank', 'other_current_liability', 'other_liability', 'long_term_liability', 'other_current_asset', 'other_asset'];

// لا يُفتح من التطبيق أبداً: ما يكتبه زوهو بنفسه، والحسابات الوسيطة (58 و471)، وتسبيقات الموردين (409) لأنها من دفعات المورد
export const lockOf = (a: Pick<OtherRow, 'code' | 'system'>): string | null =>
  a.system ? 'يكتبه زوهو بنفسه' : /^(58|471)/.test(a.code) ? 'حساب وسيط للمحاسبة' : /^409/.test(a.code) ? 'تسبيق مورد: من دفعات المورد' : null;
// حساب الأب، أي الأول وحده، لا يُسجَّل فيه (قاعدة ZEKRI يوم 1/1 و2/1/2027)، والموقوف في زوهو يختفي
export const usable = (a: OtherRow) => !!a.active && !a.is_group && !lockOf(a);

// المجموعة من رمز الحساب، فيدخل الحساب الجديد في مكانه وحده. والترتيب ترتيب القائمة
const GROUPS: [string, RegExp][] = [
  ['الشركاء', /^(45[56]|457-0[12])/], ['الأجور', /^42/], ['البنوك', /^512/], ['ديون وسلف', /^46/], ['الزكاة والصدقة', /^457/], ['مدفوع مسبقاً', /^486/], ['نقد في مكان آخر', /^5/],
];
const REST = 'حسابات أخرى';
const groupOf = (a: OtherRow) => GROUPS.find(([, re]) => re.test(a.code))?.[0] || REST;
const place = (a: OtherRow) => { const i = GROUPS.findIndex(([, re]) => re.test(a.code)); return i < 0 ? GROUPS.length : i; };

// bank: المطابقة للصناديق والبنوك وحدها
export interface CashAccount { id: string; title: string; group: string; bank: boolean; open: boolean; row: OtherRow }
export async function otherAccounts(env: Env): Promise<Map<string, CashAccount>> {
  const { results } = await env.DB.prepare('SELECT account_id, name, code, type, parent_id, parent_name, is_group, system, open, seen, active FROM other_accounts').all<OtherRow>();
  return new Map(results.sort((a, b) => place(a) - place(b) || a.code.localeCompare(b.code) || a.name.localeCompare(b.name))
    .map((a) => [a.account_id, { id: a.account_id, title: a.name, group: groupOf(a), bank: a.type === 'bank', open: !!a.open && usable(a), row: a }]));
}

// ——— المزامنة: من القراءة نفسها التي تجلب حسابات المصاريف (expenseaccounts.ts) ———

export interface ChartRow { id: string; name: string; code: string; type: string; pid: string; pname: string; grp: number; sys: number }
export const isOther = (type: string) => TYPES.includes(type);

// الجديد مغلق، ويُنبَّه إليه المدير إن كان مما يُفتح
export function othersSync(env: Env, chart: ChartRow[]): D1PreparedStatement[] {
  const data = JSON.stringify(chart.map((a) => ({ ...a, calm: a.grp || lockOf({ code: a.code, system: a.sys }) ? 1 : 0 })));
  return [
    env.DB.prepare(
      `INSERT INTO other_accounts (account_id, name, code, type, parent_id, parent_name, is_group, system, seen)
       SELECT value ->> 'id', value ->> 'name', value ->> 'code', value ->> 'type', value ->> 'pid', value ->> 'pname', value ->> 'grp', value ->> 'sys', value ->> 'calm' FROM json_each(?1) WHERE true
       ON CONFLICT (account_id) DO UPDATE SET name = excluded.name, code = excluded.code, type = excluded.type, parent_id = excluded.parent_id, parent_name = excluded.parent_name, is_group = excluded.is_group, system = excluded.system, active = 1`,
    ).bind(data),
    env.DB.prepare("UPDATE other_accounts SET active = 0 WHERE active = 1 AND account_id NOT IN (SELECT value ->> 'id' FROM json_each(?1))").bind(data),
    // مفتوح صار أباً: يُغلق، ولا يعود مفتوحاً وحده
    env.DB.prepare('UPDATE other_accounts SET open = 0 WHERE is_group = 1 AND open = 1'),
  ];
}
