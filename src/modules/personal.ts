import type { Env } from '../env';
import { zohoRequest } from '../zoho';
import { HttpError } from '../http';
import { isReconciled, LOCKED } from './reconciled';
import type { Removed } from './zohoexpense';

// المصروف الشخصي لأمين وإسماعيل (بموافقة ZEKRI يوم 1/1/2027): سحب شريك، فلا يمسّ مصاريف الشركة.
// تحويل (transfer_fund) من صندوقه إلى حسابه الجاري (455) إن كفاه رصيده كله، وإلا فالمبلغ كله إلى تسبيقه (456) بعد موافقة المدير.
// التسجيل والموافقة والقفل في cashexpense.ts، وهنا ما يُقرأ ويُكتب في زوهو. لا إعادة تلقائية بعد الإنشاء أو الحذف.

export const PERSONAL = 'شخصي';

// بالصندوق لا باسم المستخدم: الربط يختاره المدير وحده
const PARTNERS: Record<string, { current: string; advance: string }> = {
  '7418406000000000361': { current: '7418406000001453651', advance: '7418406000001380096' },   // Amine: 455-01 و456-01
  '7418406000000260478': { current: '7418406000001453904', advance: '7418406000001380080' },   // Smail: 455-07 و456-05
};
export const partnerOf = (box: string): { current: string; advance: string } | undefined => PARTNERS[box];

const ID_RE = /^\d{10,25}$/;
const str = (v: unknown) => String(v ?? '').trim();

// ما للشريك في حسابه الجاري: موجب إن كان له، وسالب إن كان عليه (تحقّقتُ من الإشارة في زوهو الحقيقي يوم 1/1/2027).
// العنوان الأول لا يذكره توثيق زوهو، فإن رُفض تُقرأ شجرة الحسابات، وتحتاج الصلاحية ZohoBooks.accountants.READ
// what: اسم الحساب كما يُقال للموظف. ويُقرأ بها أيضاً ما بقي من راتب سمير (salary.ts)
export async function creditOf(env: Env, account: string, what = 'الحساب الجاري'): Promise<number> {
  const a = await zohoRequest<{ bank_balance?: { balance?: unknown } }>(env, 'GET', `/bankaccounts/${account}/balance`, { timeoutMs: 15_000 }).catch(() => null);
  const direct = a?.data?.code === 0 ? a.data.bank_balance?.balance : undefined;
  if (typeof direct === 'number') return direct;
  console.error('partner balance', a?.status, a?.data?.code, a?.data?.message);
  const c = await zohoRequest<{ chartofaccounts?: { account_id: string; current_balance?: unknown }[] }>(env, 'GET', '/chartofaccounts',
    { params: { filter_by: 'AccountType.Liability', showbalance: 'true', per_page: 200 }, timeoutMs: 15_000 }).catch(() => null);
  const listed = c?.data?.code === 0 ? c.data.chartofaccounts?.find((x) => x.account_id === account)?.current_balance : undefined;
  if (typeof listed === 'number') return listed;
  console.error('partner balance: chart', c?.status, c?.data?.code, c?.data?.message);
  throw new HttpError(502, c?.data?.code === 57
    ? `رمز زوهو لا يسمح بقراءة رصيد ${what}. لم يُسجَّل شيء. يجدّد المدير الرمز أولاً.`
    : `تعذّرت قراءة رصيد ${what} من زوهو. لم يُسجَّل شيء، ويمكنك المحاولة مجدداً.`);
}

export async function createDrawing(env: Env, x: { box: string; to: string; amount: number; date: string; description: string }): Promise<{ id: string } | { refused: string } | { unknown: true }> {
  let r;
  try {
    r = await zohoRequest<{ banktransaction?: { transaction_id?: string } }>(env, 'POST', '/banktransactions', { timeoutMs: 30_000, body: {
      transaction_type: 'transfer_fund', from_account_id: x.box, to_account_id: x.to, amount: x.amount, date: x.date, description: x.description } });
  } catch { return { unknown: true }; }
  if (!r.data) return { unknown: true };
  if (r.data.code !== 0) return { refused: `زوهو رفض التحويل: ${str(r.data.message || r.data.code).slice(0, 200)}` };
  const id = str(r.data.banktransaction?.transaction_id);
  return ID_RE.test(id) ? { id } : { unknown: true };
}

interface Txn { transaction_type?: string; from_account_id?: string; to_account_id?: string; amount?: number; date?: string; imported_transactions?: unknown[]; status?: string }

// التحويل من جديد أولاً: ما زال كما سُجّل، دون مطابقة
export async function removeDrawing(env: Env, x: { txn: string; box: string; to: string; amount: number; date: string }): Promise<Removed> {
  const refused = (status: number, message: string): Removed => ({ is: 'refused', status, message });
  const r = await zohoRequest<{ banktransaction?: Txn }>(env, 'GET', `/banktransactions/${x.txn}`, { timeoutMs: 15_000 }).catch(() => null);
  if (r && (r.status === 404 || r.data?.code === 1002)) return { is: 'gone' };
  const t = r?.data?.code === 0 ? r.data.banktransaction : null;
  if (!t) return refused(502, 'تعذّرت قراءة المصروف من زوهو. لم يُحذف شيء.');
  if (t.transaction_type !== 'transfer_fund' || str(t.from_account_id) !== x.box || str(t.to_account_id) !== x.to || Math.abs(Number(t.amount) - x.amount) >= 0.005 || t.date !== x.date) {
    return refused(409, 'تغيّر هذا المصروف في زوهو بعد تسجيله، فلا يُحذف من التطبيق. أخبر المدير.');
  }
  if ((t.imported_transactions || []).length || ['matched', 'reconciled'].includes(str(t.status))) return refused(409, LOCKED);
  try { if (await isReconciled(env, x.box, x.txn, x.date)) return refused(409, LOCKED); } catch { return refused(502, 'تعذّرت قراءة حركات الصندوق من زوهو. لم يُحذف شيء.'); }
  let d;
  try { d = await zohoRequest(env, 'DELETE', `/banktransactions/${x.txn}`, { timeoutMs: 30_000 }); } catch { return { is: 'unknown' }; }
  if (!d.data) return { is: 'unknown' };
  if (d.data.code !== 0) return refused(502, `زوهو رفض الحذف: ${str(d.data.message || d.data.code).slice(0, 200)}`);
  return { is: 'deleted' };
}
