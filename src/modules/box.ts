import type { Env, User } from '../env';
import { HttpError, json } from '../http';
import { requireSection } from '../sections';
import { cacheGet, cachePut, zohoGet } from '../zoho';
import { todayAlgiers } from './constants';
import type { AppModule } from './types';
import { countHandovers, handleHandover, handleHandoverAct, handleHandoverPreview, handleHandoverUndo, handoverBoxes, handoverRows, listHandovers } from './cashhandover';
import { countExpenses, expenseOptions, expensePhoto, expenseRows, handleExpense, handleExpenseAct, handleExpensePreview, handleExpenseUndo, listExpenses } from './cashexpense';
import { heldOf } from './boxheld';
import { closeOf, closeStates, countCloses, gapRows, handleClose, handleCloseDecide, handleCloseZoho } from './boxclose';
import { handleReceipt, handleReceiptPreview, handleReceiptUndo, listReceipts, receiptRows, searchReceiptCustomers } from './cashreceipt';

// قسم «الصندوق» (26/12/2026، بموافقة ZEKRI على الخطة): رصيد كل صندوق نقدي وحركاته، قراءة من زوهو.
// الموظف يرى صندوقه وحده، وهو ما ربطه به المدير (users.box_account). الخزنتان وصندوق الورشة للمدير وحده.
// لا كتابة في هذا الملف: القبض النقدي في cashreceipt.ts، وتسليم النقد في cashhandover.ts، والمصروف في cashexpense.ts. وإقفال اليوم في boxclose.ts، ومطابقته في زوهو في boxreconcile.ts.

// في شجرة الحسابات: 530 الخزائن، و531 صناديق الموظفين. حسابات الشيكات (511) والمقاصة (58) نوعها cash أيضاً وليست صناديق
const BOX_CODE = /^53[01]-/;
const WORKSHOP = '7418406000012813002';
const NAMES: Record<string, string> = {
  '7418406000008443015': 'خزنة الجزائر', '7418406000000811491': 'خزنة العلمة', [WORKSHOP]: 'صندوق الورشة',
};

const LIST_KEY = 'box_accounts';
const TTL = 120;
const MIN_REFRESH = 20_000;   // التحديث اليدوي لا يطلب زوهو أكثر من مرة كل 20 ثانية
const PER_PAGE = 200;

// ما يُحفظ من كل حركة: رد زوهو فيه عشرات الحقول التي لا تُعرض
const slim = (t: Txn): Txn => ({
  transaction_id: t.transaction_id, date: t.date, amount: t.amount, transaction_type: t.transaction_type, transaction_type_formatted: t.transaction_type_formatted,
  debit_or_credit: t.debit_or_credit, payee: t.payee, offset_account_name: t.offset_account_name, offset_account_code: t.offset_account_code,
  reference_number: t.reference_number, description: t.description, running_balance: t.running_balance,
  reconcile_status: t.reconcile_status,
});

export interface Box { id: string; code: string; name: string; balance: number }
export interface Move { id: string; date: string; in: boolean; amount: number; type: string; what: string; note: string; balance: number; lock: boolean }
export interface Txn {
  transaction_id: string; date: string; amount: number; transaction_type: string; transaction_type_formatted?: string; debit_or_credit: string;
  payee?: string; offset_account_name?: string; offset_account_code?: string; reference_number?: string; description?: string; running_balance?: number;
  // فارغ، أو in_progress في مسودة، أو reconciled
  reconcile_status?: string;
}

// صندوق يصلح لموظف: لا خزنة ولا الورشة
export const isStaffBox = (b: Box) => b.code.startsWith('531-') && b.id !== WORKSHOP;

type Snap<T> = { at: number; data: T };
async function cached<T>(env: Env, key: string, refresh: boolean, load: () => Promise<T>): Promise<Snap<T>> {
  const raw = await cacheGet(env, key);
  if (raw) {
    const s = JSON.parse(raw) as Snap<T>;
    if (!refresh || Date.now() - s.at < MIN_REFRESH) return s;
  }
  const s = { at: Date.now(), data: await load() };
  await cachePut(env, key, JSON.stringify(s), TTL);
  return s;
}

export const listBoxes = (env: Env, refresh = false) => cached<Box[]>(env, LIST_KEY, refresh, async () => {
  const r = await zohoGet<{ bankaccounts: { account_id: string; account_name: string; account_code?: string; account_type: string; balance: number | string }[] }>(
    env, '/bankaccounts', { filter_by: 'Status.Active', per_page: 200 });
  return r.bankaccounts.filter((a) => a.account_type === 'cash' && BOX_CODE.test(a.account_code || ''))
    .map((a) => ({ id: a.account_id, code: a.account_code!, name: a.account_name, balance: Number(a.balance) || 0 }));
});

// بعد كل قبض أو حذف: الأرصدة وحركات الصندوق تُقرأ من جديد
export const dropBox = (env: Env, id: string) =>
  env.DB.prepare('DELETE FROM cache WHERE key = ? OR key LIKE ?').bind(LIST_KEY, `box_moves:${id}:%`).run();

// الحساب المربوط بالمستخدم. من ربط المدير وحده، لا من الطلب أبداً
export async function linkedBox(env: Env, user: User): Promise<string> {
  const row = await env.DB.prepare('SELECT box_account FROM users WHERE id = ?').bind(user.id).first<{ box_account: string | null }>();
  return row?.box_account || '';
}

// صندوق المستخدم للكتابة فيه
export async function boxOf(env: Env, user: User): Promise<Box> {
  const id = await linkedBox(env, user);
  if (!id) throw new HttpError(409, 'لم يُربط صندوقك بحسابك بعد. اطلب من المدير ربطه من «المستخدمون».');
  const box = (await listBoxes(env)).data.find((b) => b.id === id);
  if (!box || !isStaffBox(box)) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');
  return box;
}

// أسماء أنواع المصاريف بالعربية، برمز الحساب. ما ليس هنا يظهر باسمه في زوهو
const KINDS: Record<string, string> = {
  '604-01': 'عمالة خارجية', '607': 'مشتريات متفرقة', '607-01': 'لوازم المكتب', '607-02': 'لوازم المخزن', '607-03': 'معدات صغيرة', '607-04': 'لوازم سكن العمال',
  '607-05': 'ماء وغاز وخدمات', '607-06': 'وجبات', '607-07': 'وقود', '607-08': 'كهرباء', '613': 'إيجار', '613-01': 'إيجار معرض الجزائر', '613-02': 'إيجار معرض العلمة',
  '613-03': 'إيجار مخزن العلمة', '613-04': 'كراء الرافعة', '613-05': 'إيجار سكن العمال', '615': 'صيانة وتصليح', '615-01': 'صيانة المحل',
  '622': 'أتعاب وعمولات', '622-01': 'أتعاب قانونية وموثّق', '622-02': 'عمولة أرباح', '622-03': 'عمولة وساطة',
  '623': 'تسويق', '623-01': 'إشهار', '623-02': 'تغليف وتصميم', '623-03': 'هدايا وعلاقات الزبائن', '623-04': 'إشهار', '623-05': 'عيّنات مجانية',
  '624': 'نقل وتوصيل', '624-01': 'شركات التوصيل', '624-02': 'نقل البضاعة', '625': 'سفر وموقف سيارات', '625-01': 'سفر ومهمات', '625-02': 'موقف سيارات',
  '626': 'اتصالات واشتراكات', '626-01': 'إنترنت وهاتف', '626-02': 'خدمات رقمية', '627': 'مصاريف بنكية', '627-03': 'مصاريف مالية', '627-04': 'مصاريف بنكية',
  '62V': 'مصاريف السيارات', '631': 'أجور', '631-11': 'منحة الوجبات', '64': 'ضرائب ورسوم', '64-01': 'ضرائب', '64-02': 'رسم التكوين', '658': 'مصاريف أخرى', '658-99': 'غير مصنّف',
};
const CAR_KIND: Record<string, string> = { A: 'تأمين سيارة', C: 'وقود سيارة', E: 'صيانة سيارة', V: 'قسيمة سيارة' };
const tail = (name: string) => (name.split(/\s+[–-]\s+/).slice(1).join(' ').replace(/\s*\(.*\)$/, '') || name).trim();

// اسم الحساب المقابل كما يفهمه الموظف: نوع المصروف، أو صندوق، أو حساب شريك
function accountText(code: string, name: string, boxes: Map<string, string>): string {
  if (boxes.has(name)) return boxes.get(name)!;
  if (KINDS[code]) return KINDS[code];
  // الرمز 615-02 لحسابين في زوهو، فيُفرَّق بينهما بالاسم
  if (code === '615-02') return /after-sales/i.test(name) ? 'خدمة ما بعد البيع' : 'صيانة المعدات';
  const car = code.match(/^62V-\d\d([ACEV])/);
  if (car) return `${CAR_KIND[car[1]]} (${name.split(/\s+[–-]\s+/)[0]})`;
  if (/^631-/.test(code)) return `${/^bonus/i.test(name) ? 'منحة' : 'أجرة'} (${tail(name)})`;
  if (/^45[56]-/.test(code)) return `حساب الشريك (${tail(name)})`;
  return name;
}

export function toMove(t: Txn, boxes: Map<string, string>): Move {
  const isIn = t.debit_or_credit === 'debit';
  const off = accountText(t.offset_account_code || '', t.offset_account_name || '', boxes);
  const payee = (t.payee || '').trim();
  const partner = /^45[56]-/.test(t.offset_account_code || '');
  const TYPES: Record<string, [string, string]> = {
    customer_payment: ['قبض من زبون', payee], vendor_payment: ['دفع لمورد', payee], expense: [partner ? 'سحب شريك' : 'مصروف', off],
    transfer_fund: [isIn ? 'تحويل من' : 'تحويل إلى', off], deposit: ['إيداع', off || payee], vendorpayment_refund: ['استرداد من مورد', payee],
    vendor_credit_refund: ['استرداد من مورد', payee], payment_refund: ['إرجاع لزبون', payee], creditnote_refund: ['إرجاع لزبون', payee],
    expense_refund: ['استرداد مصروف', off], owner_drawings: ['سحب شريك', off], owner_contribution: ['مساهمة شريك', off], journal: ['قيد محاسبي', off],
    opening_balance: ['رصيد افتتاحي', ''], sales_without_invoices: ['بيع دون فاتورة', payee || off],
  };
  const [type, what] = TYPES[t.transaction_type] || ['حركة أخرى', payee || off || t.transaction_type_formatted || ''];
  return {
    id: t.transaction_id, date: t.date, in: isIn, amount: Number(t.amount) || 0, type, what,
    note: [t.reference_number, t.description].map((x) => (x || '').trim()).filter(Boolean).join(' · ').slice(0, 200), balance: Number(t.running_balance) || 0, lock: !!t.reconcile_status,
  };
}

// الموظف المربوط بكل صندوق
export async function holders(env: Env): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare('SELECT box_account, display_name FROM users WHERE box_account IS NOT NULL').all<{ box_account: string; display_name: string }>();
  return new Map(results.map((r) => [r.box_account, r.display_name]));
}
export const titleOf = (b: Box, who: Map<string, string>) => NAMES[b.id] || (who.has(b.id) ? `صندوق ${who.get(b.id)}` : b.name);

// ما لم ينتهِ: يظهر فوق الصناديق في شاشة المدير
const isOpen = (x: { state: string }) => ['waiting', 'pending', 'unknown'].includes(x.state);

async function handleList(env: Env, user: User, refresh: boolean): Promise<Response> {
  // حالة إقفال كل صندوق أولاً: تقرأ الأرصدة والحركات معاً، فتكون القائمة بعدها بالأرصدة نفسها
  const closes = await closeStates(env, refresh);
  const [s, who, handovers, expenses, gaps] = await Promise.all([listBoxes(env, refresh), holders(env), handoverRows(env, user), expenseRows(env, user), gapRows(env)]);
  return json({
    at: s.at, today: todayAlgiers(), handovers: handovers.filter(isOpen), expenses: expenses.filter(isOpen), gaps,
    boxes: s.data.map((b) => ({ id: b.id, title: titleOf(b, who), zoho: b.name, balance: b.balance, close: closes.find((c) => c.box === b.id)?.close || null, group: b.code.startsWith('530-') ? 'safe' : who.has(b.id) ? 'staff' : 'other' }))
      // السالب أولاً، ثم الأكبر رصيداً
      .sort((a, b) => Number(b.balance < 0) - Number(a.balance < 0) || b.balance - a.balance),
  });
}

// الرصيد والحركات يُجلبان معاً، فلا يخالف الرصيد آخر حركة
export const boxSnap = (env: Env, box: Box, page = 1, refresh = false) => cached(env, `box_moves:${box.id}:${page}`, refresh, async () => {
  const [accounts, r] = await Promise.all([
    listBoxes(env, page === 1),
    zohoGet<{ banktransactions: Txn[]; page_context?: { has_more_page?: boolean } }>(env, '/banktransactions', { account_id: box.id, sort_column: 'date', per_page: PER_PAGE, page }),
  ]);
  return { balance: accounts.data.find((b) => b.id === box.id)?.balance ?? box.balance, txns: r.banktransactions.map(slim), more: !!r.page_context?.has_more_page };
});

async function handleMoves(req: Request, env: Env, user: User): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const asked = q.get('account') || '';
  const page = Number(q.get('page') || '1');
  if (!Number.isInteger(page) || page < 1 || page > 50) throw new HttpError(400, 'الصفحة غير صالحة.');
  const refresh = q.get('refresh') === '1' && page === 1;
  let id = asked;
  if (user.role !== 'admin') {
    // الحساب من ربط المدير وحده، لا من الطلب: طلب صندوق آخر يُرفض
    id = await linkedBox(env, user);
    if (asked && asked !== id) throw new HttpError(403, 'هذا الصندوق ليس لك.');
    if (!id) return json({ linked: false });
  }
  const list = await listBoxes(env);
  const box = list.data.find((b) => b.id === id);
  if (!box || (user.role !== 'admin' && !isStaffBox(box))) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');

  const snap = await boxSnap(env, box, page, refresh);
  const who = await holders(env);
  const names = new Map(list.data.map((b) => [b.name, titleOf(b, who)]));
  const { balance, txns, more } = snap.data;
  // عمليات التطبيق في هذا الصندوق، حيّةً من القاعدة: تطابقها الواجهة بحركات زوهو برقم الحركة، فتصير قائمة واحدة
  const [held, receipts, handovers, expenses, close] = page > 1 ? [] : await Promise.all([heldOf(env, id), receiptRows(env, user, id), handoverRows(env, user, id), expenseRows(env, user, id), closeOf(env, id, snap.data)]);
  return json({
    held, receipts, handovers, expenses, close,
    linked: true, at: snap.at, today: todayAlgiers(), id, title: user.role === 'admin' ? titleOf(box, who) : 'صندوقي',
    balance, more, moves: txns.map((t) => toMove(t, names)),
  });
}

// سطر الرئيسية: رصيد صندوق الموظف، وللمدير مجموع الخزائن والصناديق
async function handleStatus(env: Env, user: User): Promise<Response> {
  if (user.role === 'admin') return json({ linked: true, balance: Math.round((await listBoxes(env)).data.reduce((t, b) => t + b.balance, 0) * 100) / 100 });
  if (!(await linkedBox(env, user))) return json({ linked: false });
  return json({ linked: true, balance: (await boxOf(env, user)).balance });
}

export const boxModule: AppModule = {
  id: 'box',
  title: 'الصندوق',
  roles: ['admin', 'rep'],
  async handle(req, env, user, subpath) {
    requireSection(user, 'box');
    if (req.method === 'GET' && subpath === '/moves') return handleMoves(req, env, user);
    if (req.method === 'GET' && subpath === '/status') return handleStatus(env, user);
    if (req.method === 'GET' && subpath === '/list') {
      if (user.role !== 'admin') throw new HttpError(403, 'كل الصناديق للمدير وحده.');
      return handleList(env, user, new URL(req.url).searchParams.get('refresh') === '1');
    }
    // القبض النقدي من عميل، والتراجع عنه (cashreceipt.ts)
    if (req.method === 'GET' && subpath === '/receipt/customers') return searchReceiptCustomers(env, new URL(req.url).searchParams.get('q') || '');
    if (req.method === 'POST' && subpath === '/receipt/preview') return handleReceiptPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/receipt') return handleReceipt(req, env, user);
    if (req.method === 'GET' && subpath === '/receipts') return listReceipts(env, user);
    if (req.method === 'POST' && subpath === '/receipts/undo') return handleReceiptUndo(req, env, user);
    // تسليم النقد بين الصناديق: التسليم، ثم التأكيد أو الرفض أو الإلغاء، والحذف للمدير (cashhandover.ts)
    if (req.method === 'GET' && subpath === '/handover/boxes') return handoverBoxes(env, user);
    if (req.method === 'POST' && subpath === '/handover/preview') return handleHandoverPreview(req, env, user);
    if (req.method === 'POST' && subpath === '/handover') return handleHandover(req, env, user);
    if (req.method === 'GET' && subpath === '/handovers') return listHandovers(env, user);
    if (req.method === 'GET' && subpath === '/handovers/count') return countHandovers(env, user);
    if (req.method === 'POST' && subpath === '/handovers/act') return handleHandoverAct(req, env, user);
    if (req.method === 'POST' && subpath === '/handovers/undo') return handleHandoverUndo(req, env, user);
    // المصروف من صندوق الموظف: التسجيل، وموافقة المدير فوق الحد، والحذف (cashexpense.ts)
    if (req.method === 'GET' && subpath === '/expense/options') return expenseOptions(env, user);
    if (req.method === 'POST' && subpath === '/expense/preview') return handleExpensePreview(req, env, user);
    if (req.method === 'POST' && subpath === '/expense') return handleExpense(req, env, user);
    if (req.method === 'GET' && subpath === '/expense/photo') return expensePhoto(env, user, new URL(req.url).searchParams.get('id') || '');
    if (req.method === 'GET' && subpath === '/expenses') return listExpenses(env, user);
    if (req.method === 'GET' && subpath === '/expenses/count') return countExpenses(env, user);
    if (req.method === 'POST' && subpath === '/expenses/act') return handleExpenseAct(req, env, user);
    if (req.method === 'POST' && subpath === '/expenses/undo') return handleExpenseUndo(req, env, user);
    // إقفال اليوم: عدّ الموظف، وقرار المدير في الفرق (boxclose.ts)
    if (req.method === 'POST' && subpath === '/close') return handleClose(req, env, user);
    if (req.method === 'POST' && subpath === '/close/decide') return handleCloseDecide(req, env, user);
    // مطابقته في زوهو، والتراجع عنها (boxreconcile.ts)
    if (req.method === 'POST' && subpath === '/close/zoho') return handleCloseZoho(req, env, user);
    if (req.method === 'GET' && subpath === '/close/count') return countCloses(env, user);
    throw new HttpError(404, 'غير موجود.');
  },
};
