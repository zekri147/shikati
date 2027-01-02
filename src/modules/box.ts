import type { Env, User } from '../env';
import { HttpError, json } from '../http';
import { requireSection } from '../sections';
import { cacheGetMany, cachePutMany, zohoGet } from '../zoho';
import { todayAlgiers } from './constants';
import type { AppModule } from './types';
import { countHandovers, handleHandover, handleHandoverAct, handleHandoverPreview, handleHandoverUndo, handoverBoxes, handoverRows, listHandovers } from './cashhandover';
import { countExpenses, expenseOptions, expensePhoto, expenseRows, handleExpense, handleExpenseAct, handleExpensePreview, handleExpenseUndo, listExpenses, salaryOwed } from './cashexpense';
import { heldOf } from './boxheld';
import { boxRules, NEW_BOX, ownBoxes, type Rule } from './boxaccess';
import { closeHistory, closeOf, closeStates, countCloses, gapDetail, gapRows, handleClose, handleCloseDecide, handleCloseOpen, handleCloseZoho, handleGrace } from './boxclose';
import { handleReceipt, handleReceiptPreview, handleReceiptUndo, listReceipts, receiptRows, searchReceiptCustomers } from './cashreceipt';

// قسم «الصندوق» (26/12/2026، بموافقة ZEKRI على الخطة): رصيد كل صندوق نقدي وحركاته، قراءة من زوهو.
// الموظف يرى صناديقه وحدها، وهي ما أعطاه المدير (boxaccess.ts). ومن له أكثر من صندوق يختار منها، وكل طلب يحمل ما اختاره (2/1/2027).
// والمدير له صندوق أيضاً (1/1/2027): يسجّل فيه ما يسجّله الموظف في صندوقه.
// لا كتابة في هذا الملف: القبض النقدي في cashreceipt.ts، وتسليم النقد في cashhandover.ts، والمصروف في cashexpense.ts. وإقفال اليوم في boxclose.ts، ومطابقته في زوهو في boxreconcile.ts.

// في شجرة الحسابات: 530 الخزائن، و531 صناديق الموظفين. حسابات الشيكات (511) والمقاصة (58) نوعها cash أيضاً وليست صناديق
const BOX_CODE = /^53[01]-/;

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

interface ZohoBox { id: string; code: string; name: string; balance: number }
// ومعه قرار المدير فيه: نوعه ومع من هو
export type Box = ZohoBox & Rule;
export interface Move { id: string; date: string; in: boolean; amount: number; kind: string; type: string; what: string; note: string; balance: number; lock: boolean }
export interface Txn {
  transaction_id: string; date: string; amount: number; transaction_type: string; transaction_type_formatted?: string; debit_or_credit: string;
  payee?: string; offset_account_name?: string; offset_account_code?: string; reference_number?: string; description?: string; running_balance?: number;
  // فارغ، أو in_progress في مسودة، أو reconciled
  reconcile_status?: string;
}

export const isStore = (b: Box) => b.kind === 'store';
export const isWork = (b: Box) => b.kind === 'work';
// المغلق يختفي من قوائم المدير أيضاً، إلا وفيه مال: المال لا يُخفى
export const shown = (b: Box) => b.kind !== 'closed' || b.balance !== 0;

type Snap<T> = { at: number; data: T };
// عدة مفاتيح بقراءة واحدة وحفظ واحد. ما تعذّر جلبه لا يوقف غيره
async function cachedMany<T>(env: Env, keys: string[], refresh: boolean, load: (i: number) => Promise<T>): Promise<PromiseSettledResult<Snap<T>>[]> {
  const saved = await cacheGetMany(env, keys);
  const fresh: [string, string][] = [];
  const all = await Promise.allSettled(keys.map(async (key, i) => {
    const raw = saved.get(key);
    if (raw) {
      const s = JSON.parse(raw) as Snap<T>;
      if (!refresh || Date.now() - s.at < MIN_REFRESH) return s;
    }
    const s = { at: Date.now(), data: await load(i) };
    fresh.push([key, JSON.stringify(s)]);
    return s;
  }));
  await cachePutMany(env, fresh, TTL);
  return all;
}
async function cached<T>(env: Env, key: string, refresh: boolean, load: () => Promise<T>): Promise<Snap<T>> {
  const [r] = await cachedMany(env, [key], refresh, load);
  if (r.status === 'rejected') throw r.reason;
  return r.value;
}

const zohoBoxes = (env: Env, refresh: boolean) => cached<ZohoBox[]>(env, LIST_KEY, refresh, async () => {
  const r = await zohoGet<{ bankaccounts: { account_id: string; account_name: string; account_code?: string; account_type: string; balance: number | string }[] }>(
    env, '/bankaccounts', { filter_by: 'Status.Active', per_page: 200 });
  return r.bankaccounts.filter((a) => a.account_type === 'cash' && BOX_CODE.test(a.account_code || ''))
    .map((a) => ({ id: a.account_id, code: a.account_code!, name: a.account_name, balance: Number(a.balance) || 0 }));
});
// الأرصدة محفوظة دقيقتين، وقرارات المدير من القاعدة في كل مرة: ما أغلقه يسري من الطلب التالي
export async function listBoxes(env: Env, refresh = false): Promise<Snap<Box[]>> {
  const [s, rules] = await Promise.all([zohoBoxes(env, refresh), boxRules(env)]);
  return { at: s.at, data: s.data.map((b) => ({ ...b, ...(rules.get(b.id) || NEW_BOX) })) };
}

// بعد كل قبض أو حذف: الأرصدة وحركات الصندوق تُقرأ من جديد
export const dropBox = (env: Env, id: string) =>
  env.DB.prepare('DELETE FROM cache WHERE key = ? OR key LIKE ?').bind(LIST_KEY, `box_moves:${id}:%`).run();

// الصندوق الذي يقرأه المستخدم: ما اختاره إن كان له، وإلا أول صناديقه
export async function linkedBox(env: Env, user: User): Promise<string> {
  const list = await ownBoxes(env, user.id);
  return (list.find((b) => b.id === user.box) || list[0])?.id || '';
}

// وللكتابة فيه: بلا تخمين. من له صندوقا عمل ولم يختر، أو اختار ما لم يعد له، لا يُكتب له شيء
export async function boxOf(env: Env, user: User): Promise<Box> {
  const list = await ownBoxes(env, user.id);
  if (!list.length) throw new HttpError(409, user.role === 'admin' ? 'لا صندوق معك. اختر صندوقك من «الإدارة»، ثم «الصناديق».' : 'لا صندوق معك. اطلب من المدير أن يعطيك صندوقك.');
  const work = list.filter((b) => b.kind === 'work');
  const mine = user.box ? list.find((b) => b.id === user.box) : work.length === 1 ? work[0] : work.length ? null : list[0];
  if (mine === null) throw new HttpError(409, 'لك أكثر من صندوق. ارجع إلى «الصندوق»، واختر الصندوق أولاً.');
  if (!mine) throw new HttpError(403, 'هذا الصندوق لم يعد لك. ارجع إلى «الصندوق» واختر من جديد.');
  if (mine.kind !== 'work') throw new HttpError(409, 'هذا الصندوق للتخزين: لا قبض فيه ولا مصروف.');
  const box = (await listBoxes(env)).data.find((b) => b.id === mine.id);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');
  return box;
}

// أنواع الحركات وأسماء الحسابات والصناديق كما هي في زوهو، دون ترجمة (بطلب ZEKRI يوم 29/12/2026).
// kind: النوع للشيفرة، وtype: اسمه المعروض. الطرف في الدفعات زبون أو مورد، وفي غيرها الحساب المقابل
const PARTY = /payment|creditnote|vendor_credit|sales_without/;
export function toMove(t: Txn): Move {
  const off = (t.offset_account_name || '').trim();
  const payee = (t.payee || '').trim();
  return {
    id: t.transaction_id, date: t.date, in: t.debit_or_credit === 'debit', amount: Number(t.amount) || 0, kind: t.transaction_type,
    type: t.transaction_type_formatted || t.transaction_type, what: PARTY.test(t.transaction_type) ? payee || off : off || payee,
    note: [t.reference_number, t.description].map((x) => (x || '').trim()).filter(Boolean).join(' · ').slice(0, 200), balance: Number(t.running_balance) || 0, lock: !!t.reconcile_status,
  };
}

// ما لم ينتهِ: يظهر فوق الصناديق في شاشة المدير
const isOpen = (x: { state: string }) => ['waiting', 'pending', 'unknown'].includes(x.state);

async function handleList(env: Env, user: User, refresh: boolean): Promise<Response> {
  // حالة إقفال كل صندوق أولاً: تقرأ الأرصدة والحركات معاً، فتكون القائمة بعدها بالأرصدة نفسها
  const closes = await closeStates(env, refresh);
  const [s, handovers, expenses, gaps] = await Promise.all([listBoxes(env, refresh), handoverRows(env, user), expenseRows(env, user), gapRows(env)]);
  return json({
    at: s.at, today: todayAlgiers(), handovers: handovers.filter(isOpen), expenses: expenses.filter(isOpen), gaps,
    boxes: s.data.filter(shown).map((b) => ({ id: b.id, title: b.name, balance: b.balance, closed: b.kind === 'closed', store: isStore(b), close: closes.find((c) => c.box === b.id)?.close || null, group: b.owner === user.id ? 'mine' : isStore(b) ? 'store' : b.owner ? 'staff' : 'other' }))
      // السالب أولاً، ثم الأكبر رصيداً
      .sort((a, b) => Number(b.balance < 0) - Number(a.balance < 0) || b.balance - a.balance),
  });
}

// الرصيد والحركات يُجلبان معاً، فلا يخالف الرصيد آخر حركة
const movesKey = (box: Box, page: number) => `box_moves:${box.id}:${page}`;
async function loadMoves(env: Env, box: Box, page: number, balances: Promise<Box[]>) {
  const [accounts, r] = await Promise.all([
    balances,
    zohoGet<{ banktransactions: Txn[]; page_context?: { has_more_page?: boolean } }>(env, '/banktransactions', { account_id: box.id, sort_column: 'date', per_page: PER_PAGE, page }),
  ]);
  return { balance: accounts.find((b) => b.id === box.id)?.balance ?? box.balance, txns: r.banktransactions.map(slim), more: !!r.page_context?.has_more_page };
}
export const boxSnap = (env: Env, box: Box, page = 1, refresh = false) =>
  cached(env, movesKey(box, page), refresh, () => loadMoves(env, box, page, listBoxes(env, page === 1).then((s) => s.data)));

// أول صفحة لكل صندوق معاً. الصناديق من ‎listBoxes(env, true)‎ قُرئت الآن، فأرصدتها هي الطازجة
export const boxSnaps = (env: Env, boxes: Box[], refresh: boolean) =>
  cachedMany(env, boxes.map((b) => movesKey(b, 1)), refresh, (i) => loadMoves(env, boxes[i], 1, Promise.resolve(boxes)));

async function handleMoves(req: Request, env: Env, user: User): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const asked = q.get('account') || '';
  const page = Number(q.get('page') || '1');
  if (!Number.isInteger(page) || page < 1 || page > 50) throw new HttpError(400, 'الصفحة غير صالحة.');
  const refresh = q.get('refresh') === '1' && page === 1;
  // «mine»: المدير في صندوقه، كما يرى الموظف صندوقه. والموظف لا يطلب إلا صناديقه
  const own = user.role !== 'admin' || asked === 'mine';
  let id = asked;
  if (own) {
    const pick = asked === 'mine' ? '' : asked;
    id = await linkedBox(env, pick ? { ...user, box: pick } : user);
    if (pick && id !== pick) throw new HttpError(403, 'هذا الصندوق ليس لك.');
    if (!id) return json({ linked: false });
  }
  const list = await listBoxes(env);
  const box = list.data.find((b) => b.id === id);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف. أخبر المدير.');

  const snap = await boxSnap(env, box, page, refresh);
  const { balance, txns, more } = snap.data;
  const moves = txns.map((t) => toMove(t));
  // كل صناديقه: يختار منها في أعلى الشاشة إن كانت أكثر من واحد
  const mine = own && page === 1 ? list.data.filter((b) => b.owner === user.id).map((b) => ({ id: b.id, title: b.name })) : undefined;
  // عمليات التطبيق في هذا الصندوق، حيّةً من القاعدة: تطابقها الواجهة بحركات زوهو برقم الحركة، فتصير قائمة واحدة
  const [held, receipts, handovers, expenses, close] = page > 1 ? [] : await Promise.all([heldOf(env, id), receiptRows(env, user, id), handoverRows(env, user, id), expenseRows(env, user, id), closeOf(env, id, snap.data)]);
  return json({
    held, receipts, handovers, expenses, close, mine,
    linked: true, at: snap.at, today: todayAlgiers(), id, title: box.name, store: isStore(box), closed: box.kind === 'closed',
    balance, more, moves,
  });
}

// سطر الرئيسية: رصيد صناديق الموظف، وللمدير مجموع الخزائن والصناديق
async function handleStatus(env: Env, user: User): Promise<Response> {
  const { data } = await listBoxes(env);
  const list = user.role === 'admin' ? data : data.filter((b) => b.owner === user.id);
  return json(list.length ? { linked: true, n: list.length, balance: Math.round(list.reduce((t, b) => t + b.balance, 0) * 100) / 100 } : { linked: false });
}

export const boxModule: AppModule = {
  id: 'box',
  title: 'الصندوق',
  roles: ['admin', 'rep'],
  async handle(req, env, me, subpath) {
    requireSection(me, 'box');
    const user = { ...me, box: req.headers.get('X-Box') || undefined };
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
    if (req.method === 'GET' && subpath === '/expense/salary') return salaryOwed(env, user);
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
    if (req.method === 'GET' && subpath === '/close/gap') return gapDetail(env, user, Number(new URL(req.url).searchParams.get('id')));
    if (req.method === 'POST' && subpath === '/close/grace') return handleGrace(req, env, user);
    // آخر مطابقة وما قبلها، وفتح آخرها للتصحيح
    if (req.method === 'GET' && subpath === '/close/history') return closeHistory(env, user, new URL(req.url).searchParams.get('account') || '');
    if (req.method === 'POST' && subpath === '/close/open') return handleCloseOpen(req, env, user);
    // مطابقته في زوهو (boxreconcile.ts)
    if (req.method === 'POST' && subpath === '/close/zoho') return handleCloseZoho(req, env, user);
    if (req.method === 'GET' && subpath === '/close/count') return countCloses(env, user);
    throw new HttpError(404, 'غير موجود.');
  },
};
