import type { Env } from '../env';
import { zohoFetchRaw, zohoRequest, zohoUpload } from '../zoho';
import { isReconciled, LOCKED } from './reconciled';
import { HttpError } from '../http';
import { decodeBase64 } from './register';

// المصروف في زوهو، مشترك بين المصروف النقدي (cashexpense.ts) وشيك الضرائب وكناس (dutycheque.ts):
// إنشاؤه، وصورة وصله، وحذفه. لا إعادة تلقائية بعد طلب الإنشاء أو الحذف.

const ID_RE = /^\d{10,25}$/;
const str = (v: unknown) => String(v ?? '').trim();
type Table = 'cash_expenses' | 'duty_cheques';

export interface ZExpense {
  expense_id?: string; paid_through_account_id?: string; account_id?: string; account_name?: string; total?: number; amount?: number; date?: string; status?: string;
  reference_number?: string; description?: string; expense_receipt_name?: string; imported_transactions?: unknown[];
}

// refused: رفض صريح فلم يُنشأ شيء. unknown: لا نعرف
export async function createExpense(env: Env, body: Record<string, unknown>): Promise<{ id: string } | { refused: string } | { unknown: true }> {
  let r;
  try { r = await zohoRequest<{ expense?: { expense_id?: string } }>(env, 'POST', '/expenses', { timeoutMs: 30_000, body }); }
  catch { return { unknown: true }; }
  if (!r.data) return { unknown: true };
  if (r.data.code === 57) return { refused: 'رمز زوهو لا يسمح بتسجيل المصاريف بعد. لم يُسجَّل شيء. يجدّد المدير الرمز أولاً.' };
  if (r.data.code !== 0) return { refused: `زوهو رفض المصروف: ${str(r.data.message || r.data.code).slice(0, 200)}` };
  const id = str(r.data.expense?.expense_id);
  return ID_RE.test(id) ? { id } : { unknown: true };
}

// ——— الصورة: محفوظة في expense_photos حتى تصل إلى زوهو ———

export const dropPhoto = (env: Env, id: string) => env.DB.prepare('DELETE FROM expense_photos WHERE request_id = ?').bind(id).run();

// الوصل واحد لكل مصروف في زوهو، فإعادة إرساله لا تكرّر شيئاً.
// زوهو قد يرد بالنجاح دون أن يحفظ الصورة، فيُقرأ المصروف بعدها
export async function sendPhoto(env: Env, table: Table, id: string, expense: string): Promise<boolean> {
  try {
    const img = await env.DB.prepare('SELECT type, data FROM expense_photos WHERE request_id = ?').bind(id).first<{ type: string; data: string }>();
    if (!img) return false;
    const up = await zohoUpload(env, `/expenses/${expense}/receipt`, 'receipt', { name: `recu-${expense}.${img.type === 'image/png' ? 'png' : 'jpg'}`, type: img.type, bytes: decodeBase64(img.data) });
    if (up.data?.code !== 0) { console.error('expense receipt failed', up.status, up.data?.code, up.data?.message); return false; }
    const r = await zohoRequest<{ expense?: ZExpense }>(env, 'GET', `/expenses/${expense}`, { timeoutMs: 15_000 });
    if (r.data?.code !== 0 || !str(r.data.expense?.expense_receipt_name)) return false;
    await env.DB.batch([
      env.DB.prepare(`UPDATE ${table} SET photo = 'sent' WHERE request_id = ?`).bind(id),
      env.DB.prepare('DELETE FROM expense_photos WHERE request_id = ?').bind(id),
    ]);
    return true;
  } catch (e) {
    console.error('expense receipt', e instanceof Error ? e.message : e);
    return false;
  }
}

export async function photoResponse(env: Env, row: { request_id: string; photo: string; expense_id: string | null }): Promise<Response> {
  const out = (body: BodyInit | null, type: string) => new Response(body, {
    headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' } });
  const img = await env.DB.prepare('SELECT type, data FROM expense_photos WHERE request_id = ?').bind(row.request_id).first<{ type: string; data: string }>();
  if (img) return out(decodeBase64(img.data), img.type);
  if (row.photo !== 'sent' || !row.expense_id) throw new HttpError(404, 'لا صورة لهذا المصروف.');
  const res = await zohoFetchRaw(env, `/expenses/${row.expense_id}/receipt`).catch(() => null);
  const type = (res?.headers.get('Content-Type') || '').toLowerCase().split(';')[0].trim();
  if (!res || !res.ok || !/^(image\/(jpeg|png)|application\/octet-stream)$/.test(type)) {
    await res?.body?.cancel();
    throw new HttpError(502, 'تعذّر تحميل الصورة من زوهو.');
  }
  return out(res.body, type.startsWith('image/') ? type : 'image/jpeg');
}

// ——— الحذف: المصروف من جديد أولاً، وما زال كما سُجّل دون مطابقة ———

export type Removed = { is: 'gone' | 'deleted' | 'unknown' } | { is: 'refused'; status: number; message: string };
export async function removeExpense(env: Env, x: { expense_id: string; paid_through: string; amount: number; date: string }): Promise<Removed> {
  const refused = (status: number, message: string): Removed => ({ is: 'refused', status, message });
  const r = await zohoRequest<{ expense?: ZExpense }>(env, 'GET', `/expenses/${x.expense_id}`, { timeoutMs: 15_000 }).catch(() => null);
  if (r && (r.status === 404 || r.data?.code === 1002)) return { is: 'gone' };
  const z = r?.data?.code === 0 ? r.data.expense : null;
  if (!z) return refused(502, 'تعذّرت قراءة المصروف من زوهو. لم يُحذف شيء.');
  if (str(z.paid_through_account_id) !== x.paid_through || Math.abs((Number(z.total ?? z.amount) || 0) - x.amount) >= 0.005 || str(z.date) !== x.date) {
    return refused(409, 'تغيّر هذا المصروف في زوهو بعد تسجيله، فلا يُحذف من التطبيق. أخبر المدير.');
  }
  if ((z.imported_transactions || []).length || ['matched', 'reconciled', 'invoiced'].includes(str(z.status))) return refused(409, 'هذا المصروف مطابَق في زوهو أو مربوط بفاتورة، فلا يُحذف من التطبيق.');
  try { if (await isReconciled(env, x.paid_through, x.expense_id, x.date)) return refused(409, LOCKED); } catch { return refused(502, 'تعذّرت قراءة حركات الحساب من زوهو. لم يُحذف شيء.'); }
  let d;
  try { d = await zohoRequest(env, 'DELETE', `/expenses/${x.expense_id}`, { timeoutMs: 30_000 }); } catch { return { is: 'unknown' }; }
  if (!d.data) return { is: 'unknown' };
  if (d.data.code !== 0) return refused(502, `زوهو رفض الحذف: ${str(d.data.message || d.data.code).slice(0, 200)}`);
  return { is: 'deleted' };
}
