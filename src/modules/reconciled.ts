import type { Env } from '../env';
import { zohoGet } from '../zoho';

// هل دخلت هذه الحركة في مطابقة في زوهو؟ قراءة فقط.
// تفاصيل المعاملة نفسها لا تذكر المطابقة (تحقّقتُ على زوهو الحقيقي يوم 29/12/2026): القائمة وحدها تذكرها في reconcile_status.
const MAX_PAGES = 5;
interface Line { transaction_id: string; date: string; reconcile_status?: string }

// يرمي خطأ القراءة: من يحذف لا يحذف دون أن يعرف
export async function isReconciled(env: Env, account: string, txn: string, date: string): Promise<boolean> {
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await zohoGet<{ banktransactions: Line[]; page_context?: { has_more_page?: boolean } }>(env, '/banktransactions', { account_id: account, sort_column: 'date', per_page: 200, page });
    const t = r.banktransactions.find((x) => x.transaction_id === txn);
    if (t) return !!t.reconcile_status;
    const last = r.banktransactions[r.banktransactions.length - 1];
    if (!r.page_context?.has_more_page || !last || last.date < date) break;
  }
  return false;
}

export const LOCKED = 'دخلت هذه الحركة في مطابقة الصندوق في زوهو، فلا تُحذف قبل التراجع عن المطابقة.';
