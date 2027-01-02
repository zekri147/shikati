import type { Env, User } from '../env';
import { HttpError } from '../http';
import { audit } from '../audit';
import { isTrial } from '../trial';
import { zohoGet, zohoRequest } from '../zoho';
import { boxSnap, boxSnaps, dropBox, listBoxes, type Txn } from './box';

// مطابقة الصندوق في زوهو (بموافقة ZEKRI يوم 29/12/2026): العدّ المطابق يُنشئ مطابقة من آخر مطابقة إلى يوم العدّ، ورصيدها ما عُدّ.
// الخطوات على زوهو الحقيقي: مسودة (save)، ثم مراجعة مجموعها، ثم الإقفال (reconcile). والتراجع حذفها، ولا يُحذف إلا آخر مطابقة.
// لا يغيّر ذلك مبلغاً ولا رصيداً. والتطبيق لا يمسّ مطابقة سجّلها المدير في زوهو مباشرة، ولا مسودة مفتوحة هناك.
// لا إعادة بعد انقطاع: يصير السطر «unknown»، ثم يُقرأ زوهو (قراءة لا كتابة) ليُعرف ما حدث.
// القواعد: فرق لم يُسجَّل لا يُطابَق؛ وتسليم لم يُؤكَّد يؤجّلها. المستدعي في boxclose.ts.

const round2 = (n: number) => Math.round(n * 100) / 100;
const zero = (n: number) => Math.abs(n) < 0.005;
const str = (v: unknown) => String(v ?? '').trim();
const addDay = (iso: string) => new Date(Date.parse(iso + 'T12:00:00Z') + 86_400_000).toISOString().slice(0, 10);
const signed = (t: { amount: number; debit_or_credit: string }) => (t.debit_or_credit === 'debit' ? 1 : -1) * (Number(t.amount) || 0);

// صندوق تأخرت مطابقته أكثر من هذا: يحتاج نقطة بداية يضعها المدير، لا مطابقة آلية لأشهر من الحركات
const MAX_DAYS = 45;
const MAX_MOVES = 80;
const MAX_PAYMENTS = 20;   // لكل دفعة طلب قراءة، وللطلب الواحد في كلاود فلير حد
const MAX_PAGES = 3;
// انقطع الرد قبل أقل من هذا: ربما ما زال زوهو ينفّذ
const SETTLE_SEC = 180;

export interface Count { id: number; box: string; day: string; counted: number; display_name: string | null }
interface Rec { reconciliation_id: string; start_date: string; end_date: string; closing_balances: number | string; status: string; is_last_reconcile?: boolean }
interface Row {
  key: string; box: string; count_id: number; state: 'pending' | 'done' | 'covered' | 'failed' | 'unknown' | 'undone'; op: 'create' | 'undo'; why: string | null; message: string | null;
  reconciliation_id: string | null; start_date: string | null; end_date: string | null; closing: number | null; moves: number | null; display_name: string | null; undone_by: string | null; started_at: string; age: number;
}
const COLS = "*, CAST((julianday('now') - julianday(started_at)) * 86400 AS INTEGER) AS age";

export type Why = 'start' | 'manual' | 'draft' | 'sum' | 'refused' | 'read';
const TEXT: Record<Exclude<Why, 'refused'>, string> = {
  start: 'لا مطابقة قريبة في زوهو يبدأ منها هذا الصندوق. طابقه مرة واحدة هناك، ثم يكمل التطبيق وحده.',
  manual: 'هذا اليوم مطابَق في زوهو من قبل، وبعده حركات جديدة. تدخل في مطابقة الإقفال القادم.',
  draft: 'في زوهو مطابقة مفتوحة لهذا الصندوق لم تكتمل. أكملها أو احذفها هناك.',
  sum: 'الحركات غير المطابَقة في زوهو لا توصل إلى المبلغ المعدود. راجع مطابقات هذا الصندوق هناك.',
  read: 'تعذّرت قراءة زوهو، فلم يُكتب شيء.',
};
const AUTO = { id: null, username: 'box-close' };
const CUT = 'لم يصل رد واضح من زوهو. لا يُعاد الطلب، ويتحقق التطبيق مما حدث بالقراءة.';

const path = (box: string, id = '') => `/bankaccounts/${box}/reconciliations${id && '/' + id}`;
// الأحدث أولاً. النهاية تحسم الترتيب، لا يوم التسجيل
const listRecs = async (env: Env, box: string) =>
  (await zohoGet<{ reconciliations?: Rec[] }>(env, path(box))).reconciliations?.sort((a, b) => (a.end_date < b.end_date ? 1 : a.end_date > b.end_date ? -1 : 0)) || [];
const isDraft = (r: Rec) => r.status !== 'reconciled';
const closingOf = (r: Rec) => round2(Number(r.closing_balances) || 0);

const set = (env: Env, key: string, state: Row['state'], x: { why?: string | null; message?: string | null; id?: string | null } = {}) =>
  env.DB.prepare("UPDATE box_reconciliations SET state = ?, why = ?, message = ?, reconciliation_id = COALESCE(?, reconciliation_id), finished_at = datetime('now') WHERE key = ?")
    .bind(state, x.why ?? null, x.message ?? null, x.id ?? null, key).run();

// حُذفت المطابقة من زوهو: ومعها ما اكتفى بها من عدّ بعدها في يومها (covered)
const undone = (env: Env, r: Pick<Row, 'key' | 'box' | 'end_date'>, message: string) => env.DB.prepare(
  "UPDATE box_reconciliations SET state = 'undone', op = 'create', message = ?, finished_at = datetime('now') WHERE key = ? OR (box = ? AND state = 'covered' AND end_date = ?)").bind(message, r.key, r.box, r.end_date).run();

// ما في قاعدتنا كما هو في زوهو: ما حُذف هناك مباشرة، وما انقطع رده ثم ظهر أو لم يظهر
async function settle(env: Env, box: string, recs: Rec[]): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT ${COLS} FROM box_reconciliations WHERE box = ? AND state IN ('done', 'pending', 'unknown')`).bind(box).all<Row>();
  for (const r of results) {
    const known = recs.find((x) => x.reconciliation_id === r.reconciliation_id);
    if (r.state === 'done') {
      if (r.reconciliation_id && !known) await undone(env, r, 'حُذفت في زوهو مباشرة.');
      continue;
    }
    if (r.age < SETTLE_SEC) continue;
    if (r.op === 'undo') {
      if (known) await env.DB.prepare("UPDATE box_reconciliations SET state = 'done', op = 'create', message = NULL WHERE key = ?").bind(r.key).run();
      else await undone(env, r, `فتحها ${r.undone_by || 'المدير'} للتصحيح.`);
      continue;
    }
    // الإنشاء: بمعرّفها إن وصل، وإلا بفترتها ورصيدها
    const hit = known || recs.find((x) => x.start_date === r.start_date && x.end_date === r.end_date && r.closing !== null && zero(closingOf(x) - r.closing));
    if (hit && !isDraft(hit)) await set(env, r.key, 'done', { id: hit.reconciliation_id });
    // مسودة بقيت منا: يُحفظ معرّفها، فتُحذف قبل المحاولة القادمة
    else await set(env, r.key, 'failed', { why: 'refused', message: 'انقطع الرد، وتحقق التطبيق: لم تكتمل المطابقة في زوهو.', id: hit?.reconciliation_id });
  }
}

const openRow = (env: Env, box: string) => env.DB.prepare(`SELECT ${COLS} FROM box_reconciliations WHERE box = ? AND state IN ('pending', 'unknown')`).bind(box).first<Row>();
// آخر مطابقة أنشأها التطبيق وما زالت في زوهو
const liveRow = (env: Env, box: string) => env.DB.prepare(`SELECT ${COLS} FROM box_reconciliations WHERE box = ? AND state = 'done' ORDER BY end_date DESC, started_at DESC LIMIT 1`).bind(box).first<Row>();

// ما يلزم لعرض حالة كل صندوق، لكل الصناديق باستعلام واحد: المفتوح، وآخر سطر لآخر عدّ، وآخر مطابقة باقية
export type RecRows = { open?: Row; row?: Row; live?: Row };
export async function recRows(env: Env, boxes: { box: string; count: number | null }[]): Promise<Map<string, RecRows>> {
  const { results } = await env.DB.prepare(
    `WITH b AS (SELECT value->>'box' AS id, value->>'count' AS cid FROM json_each(?)), pick AS (` +
    "SELECT 'open' AS part, r.key FROM b JOIN box_reconciliations r ON r.box = b.id AND r.state IN ('pending', 'unknown') " +
    "UNION ALL SELECT 'row', (SELECT key FROM box_reconciliations WHERE count_id = b.cid ORDER BY rowid DESC LIMIT 1) FROM b " +
    "UNION ALL SELECT 'live', (SELECT key FROM box_reconciliations WHERE box = b.id AND state = 'done' ORDER BY end_date DESC, started_at DESC LIMIT 1) FROM b) " +
    `SELECT pick.part, ${COLS.replace('*', 'r.*')} FROM pick JOIN box_reconciliations r ON r.key = pick.key`).bind(JSON.stringify(boxes)).all<Row & { part: keyof RecRows }>();
  const out = new Map<string, RecRows>(boxes.map((b) => [b.box, {}]));
  for (const { part, ...r } of results) out.get(r.box)![part] = r;
  return out;
}

// ——— الكتابة في زوهو. «cut»: انقطع الرد ———
type Sent<T> = { is: 'ok'; data: T } | { is: 'cut' } | { is: 'refused'; message: string };
async function send<T>(env: Env, method: 'POST' | 'PUT' | 'DELETE', p: string, body?: unknown): Promise<Sent<T>> {
  let r;
  try { r = await zohoRequest<T>(env, method, p, { body, timeoutMs: 30_000 }); } catch { return { is: 'cut' }; }
  if (!r.data) return { is: 'cut' };
  // حُذفت من قبل: المطلوب حاصل
  if (method === 'DELETE' && r.data.code === 1002) return { is: 'ok', data: r.data };
  return r.data.code === 0 ? { is: 'ok', data: r.data } : { is: 'refused', message: r.data.code === 57 ? 'رمز زوهو لا يسمح بالمطابقة بعد. يلزم تجديده بالصلاحية الجديدة.' : r.data.code === -1 ? str(r.data.message) : `زوهو رفض: ${str(r.data.message || r.data.code).slice(0, 200)}` };
}

// المعرّف الذي يقبله زوهو في المطابقة: الدفعة المربوطة بفواتير تُرسل بأسطرها، لا بمعرّفها (وإلا الخطأ 1043)
async function idsOf(env: Env, t: Txn): Promise<string[]> {
  const kind = t.transaction_type === 'customer_payment' ? { p: 'customerpayments', key: 'payment', list: 'invoices', id: 'invoice_payment_id' }
    : t.transaction_type === 'vendor_payment' ? { p: 'vendorpayments', key: 'vendorpayment', list: 'bills', id: 'bill_payment_id' } : null;
  if (!kind) return [t.transaction_id];
  const r = await zohoGet<Record<string, Record<string, Record<string, unknown>[]> | undefined>>(env, `/${kind.p}/${t.transaction_id}`);
  const lines = r[kind.key]?.[kind.list] || [];
  const ids = lines.map((x) => str(x[kind.id])).filter(Boolean);
  const applied = round2(lines.reduce((s, x) => s + (Number(x.amount_applied) || 0), 0));
  // ما لم يُربط من الدفعة يبقى باسمها. مجموع المسودة يكشف أي خطأ قبل الإقفال
  return ids.length && zero(applied - Number(t.amount)) ? ids : [...ids, t.transaction_id];
}

// ——— المطابقة ———

// العدّ المطابق: يُنشئ مطابقته إن لم توجد. المستدعي يتأكد أنه آخر عدّ، دون فرق ولا تسليم معلّق، وأن الصندوق لم يتغيّر بعده
export async function reconcile(env: Env, actor: User | null, c: Count): Promise<void> {
  // 1. القفل أولاً
  const key = 'rec-' + crypto.randomUUID();
  try {
    await env.DB.prepare("INSERT INTO box_reconciliations (key, box, count_id, state, end_date, closing, display_name) VALUES (?, ?, ?, 'pending', ?, ?, ?)")
      .bind(key, c.box, c.id, c.day, c.counted, c.display_name).run();
  } catch { return; }   // مطابقة أخرى جارية، أو تنتظر التحقق
  const fail = async (why: Why, message?: string, id?: string) => {
    const text = message || TEXT[why as keyof typeof TEXT];
    await set(env, key, 'failed', { why, message: text, id });
    await audit(env, actor || AUTO, 'box_reconcile', 'denied', c.box, text);
  };
  const cut = async (id?: string) => {
    await set(env, key, 'unknown', { message: CUT, id });
    await audit(env, actor || AUTO, 'box_reconcile', 'error', c.box, 'unknown');
  };

  let start = '';
  let ids: string[] = [];
  let moves = 0;
  const drop: { id: string; end: string; key?: string }[] = [];
  try {
    // 2. نقطة البداية: آخر مطابقة في زوهو. ما أنشأه التطبيق في اليوم نفسه يُستبدل
    const recs = await listRecs(env, c.box);
    await settle(env, c.box, recs);
    const mine = new Map((await env.DB.prepare("SELECT key, reconciliation_id FROM box_reconciliations WHERE box = ? AND reconciliation_id IS NOT NULL AND state != 'undone'").bind(c.box)
      .all<{ key: string; reconciliation_id: string }>()).results.map((r) => [r.reconciliation_id, r.key]));
    await dropBox(env, c.box);
    const box = (await listBoxes(env, true)).data.find((b) => b.id === c.box);
    if (!box) return fail('read');
    const [snap1] = await boxSnaps(env, [box], false);
    if (snap1.status === 'rejected') throw snap1.reason;
    const first = snap1.value.data;
    if (!zero(first.balance - c.counted)) return fail('sum', 'تغيّر رصيد الصندوق بعد العدّ. يُطابَق مع الإقفال القادم.');
    const last0 = recs.find((r) => !isDraft(r));
    let fresh = first.txns.filter((t) => !t.reconcile_status);
    if (last0 && !fresh.length && !recs.some(isDraft) && zero(closingOf(last0) - c.counted)) {
      await env.DB.prepare("UPDATE box_reconciliations SET start_date = ?, end_date = ? WHERE key = ?").bind(last0.start_date, last0.end_date, key).run();
      await set(env, key, 'covered');
      return;
    }
    for (const r of recs) {
      const own = mine.get(r.reconciliation_id);
      if (isDraft(r)) { if (!own) return fail('draft'); drop.push({ id: r.reconciliation_id, end: r.end_date }); }
      else if (own && r.end_date >= c.day) drop.push({ id: r.reconciliation_id, end: r.end_date, key: own });
      else break;
    }
    const gone = new Set(drop.map((d) => d.id));
    const last = recs.find((r) => !gone.has(r.reconciliation_id));
    if (!last || Date.parse(c.day) - Date.parse(last.end_date) > MAX_DAYS * 86_400_000) return fail('start');
    if (last.end_date >= c.day) return fail('manual');
    start = addDay(last.end_date);

    // 3. ما استُبدل يُحذف قبل القراءة الأخيرة، فتعود حركاته غير مطابَقة
    for (const d of drop) {
      const r = await send(env, 'DELETE', path(c.box, d.id));
      if (r.is === 'cut') return cut();
      if (r.is === 'refused') return fail('refused', r.message);
      if (d.key) await undone(env, { key: d.key, box: c.box, end_date: d.end }, 'حلّت محلها مطابقة العدّ الجديد.');
      else await env.DB.prepare('UPDATE box_reconciliations SET reconciliation_id = NULL WHERE box = ? AND reconciliation_id = ?').bind(c.box, d.id).run();
    }
    let snap = first;
    if (drop.length) { await dropBox(env, c.box); snap = (await boxSnap(env, box)).data; fresh = snap.txns.filter((t) => !t.reconcile_status); }
    // 4. آخر مطابقة + غير المطابَق = المعدود. صفحة أخرى فقط إن لم يكتمل المجموع
    const sum = () => round2(closingOf(last) + fresh.reduce((s, t) => s + signed(t), 0));
    for (let page = 2; !zero(sum() - c.counted) && snap.more && page <= MAX_PAGES; page++) {
      snap = (await boxSnap(env, box, page)).data;
      fresh.push(...snap.txns.filter((t) => !t.reconcile_status));
    }
    const pays = fresh.filter((t) => ['customer_payment', 'vendor_payment'].includes(t.transaction_type)).length;
    if (fresh.length > MAX_MOVES || pays > MAX_PAYMENTS) return fail('start');
    if (!zero(sum() - c.counted) || fresh.some((t) => t.date > c.day)) return fail('sum');
    ids = (await Promise.all(fresh.map((t) => idsOf(env, t)))).flat();
    moves = fresh.length;
  } catch (e) {
    console.error('reconcile read', e instanceof Error ? e.message : e);
    return fail('read');
  }
  await env.DB.prepare('UPDATE box_reconciliations SET start_date = ?, moves = ? WHERE key = ?').bind(start, moves, key).run();

  // 5. المسودة، ثم مراجعة مجموعها كما قرأه زوهو
  const body = { start_date: start, end_date: c.day, closing_balance: c.counted, transactions_to_be_reconciled: ids };
  const made = await send<{ reconciliation?: { reconciliation_id: string; opening_balance?: number; opening_balance_debit_or_credit?: string; transactions?: { amount: number; debit_or_credit: string }[] } }>(
    env, 'POST', path(c.box), { ...body, save_option: 'save' });
  if (made.is === 'cut') return cut();
  if (made.is === 'refused') return fail('refused', made.message);
  const draft = made.data.reconciliation;
  if (!draft?.reconciliation_id) return cut();
  const total = round2((draft.opening_balance_debit_or_credit === 'credit' ? -1 : 1) * Math.abs(Number(draft.opening_balance) || 0) + (draft.transactions || []).reduce((s, t) => s + signed(t), 0));
  // المسودة لا تبقى إن لم تكتمل. معرّفها يبقى في السطر إن تعذّر حذفها، فتُحذف قبل المحاولة القادمة
  const abandon = async (why: Why, message?: string) => {
    const d = await send(env, 'DELETE', path(c.box, draft.reconciliation_id));
    return d.is === 'cut' ? cut(draft.reconciliation_id) : fail(why, message, d.is === 'ok' ? undefined : draft.reconciliation_id);
  };
  if (!zero(total - c.counted)) return abandon('sum');

  // 6. الإقفال
  const closed = await send(env, 'PUT', path(c.box, draft.reconciliation_id), { ...body, save_option: 'reconcile' });
  if (closed.is === 'cut') return cut(draft.reconciliation_id);
  if (closed.is === 'refused') return abandon('refused', closed.message);
  await set(env, key, 'done', { id: draft.reconciliation_id });
  await dropBox(env, c.box);
  await audit(env, actor || AUTO, 'box_reconcile', 'ok', c.box, `${start} إلى ${c.day} / ${moves} حركة / ${c.counted}`);
}

// ——— التراجع ———

// حذف آخر مطابقة أنشأها التطبيق. يعيد سبب المنع، أو null إن حُذفت
export async function undoReconcile(env: Env, actor: User, box: string, only?: { count?: number; day?: string }): Promise<string | null> {
  // only: مطابقة هذا العدّ وحده. وما انقطع رده يُحسم أولاً، فقد يكون هو نفسه
  const other = async () => { const l = await liveRow(env, box); return !l || !((only!.count && l.count_id === only!.count) || (only!.day && l.end_date === only!.day)); };
  if (only && !(await openRow(env, box)) && await other()) return null;
  const recs = await listRecs(env, box);
  await settle(env, box, recs);
  if (await openRow(env, box)) return 'مطابقة هذا الصندوق تنتظر التحقق. حاول بعد دقائق.';
  if (only && await other()) return null;
  const live = await liveRow(env, box);
  if (!live) return only ? null : 'لا مطابقة من التطبيق لهذا الصندوق، أو حُذفت في زوهو.';
  if (!live.reconciliation_id) return 'حُسمت هذه المطابقة بعد انقطاع دون معرّفها، فتراجع عنها في زوهو مباشرة.';
  if (recs.some((r) => r.reconciliation_id !== live.reconciliation_id && r.end_date > live.end_date!)) return 'بعدها مطابقة أحدث سُجّلت في زوهو مباشرة. تراجع عن الأحدث هناك أولاً.';
  // القفل: السطر نفسه يصير «قيد التنفيذ»
  const lock = await env.DB.prepare("UPDATE box_reconciliations SET state = 'pending', op = 'undo', undone_by = ?, started_at = datetime('now') WHERE key = ? AND state = 'done'").bind(actor.display_name, live.key).run().catch(() => null);
  if (!lock?.meta.changes) return 'مطابقة هذا الصندوق تُعدَّل الآن. حدّث الشاشة.';
  const r = await send(env, 'DELETE', path(box, live.reconciliation_id));
  await dropBox(env, box);
  if (r.is === 'cut') {
    await set(env, live.key, 'unknown', { message: CUT });
    await audit(env, actor, 'undo.box_reconcile', 'error', box, 'unknown');
    throw new HttpError(504, 'لم يصل رد واضح من زوهو على التراجع. يتحقق التطبيق مما حدث بعد دقائق.');
  }
  if (r.is === 'refused') {
    await env.DB.prepare("UPDATE box_reconciliations SET state = 'done', op = 'create', undone_by = NULL WHERE key = ?").bind(live.key).run();
    await audit(env, actor, 'undo.box_reconcile', 'denied', box, r.message);
    return r.message;
  }
  await undone(env, live, `فتحها ${actor.display_name} للتصحيح.`);
  await audit(env, actor, 'undo.box_reconcile', 'ok', box, `${live.start_date} إلى ${live.end_date} / ${live.closing}`);
  return null;
}

// ما انقطع رده: يُقرأ زوهو فيُحسم. قراءة وحدها
export async function checkOpen(env: Env, box: string): Promise<boolean> {
  if (!(await openRow(env, box))) return true;
  await settle(env, box, await listRecs(env, box));
  return !(await openRow(env, box));
}
export const openBoxes = async (env: Env) => (await env.DB.prepare("SELECT box FROM box_reconciliations WHERE state IN ('pending', 'unknown')").all<{ box: string }>()).results.map((r) => r.box);

// حسم المدير من «التحقق»: التراجع الذي تمّ حذفٌ، والذي لم يتم مطابقةٌ باقية
export const settleRec = (env: Env, key: string) =>
  env.DB.prepare("UPDATE box_reconciliations SET state = CASE state WHEN 'done' THEN 'undone' ELSE 'done' END, op = 'create' WHERE key = ? AND op = 'undo' AND state IN ('done', 'failed')").bind(key).run();

// ——— العرض ———

export type RecView = {
  // todo: تُطابَق الآن    waits: تنتظر تأكيد تسليم    وغيرها حالة السطر
  state: 'todo' | 'waits' | Row['state'] | null; why: string | null; message: string | null;
  live: { start: string | null; end: string | null; closing: number | null; moves: number | null; by: string | null; at: string } | null;
};
// current: لم يتغيّر الصندوق بعد آخر إقفال
export function recView(env: Env, { open, row, live }: RecRows, last: { state: string; counted: number } | null, now: { given: number; balance: number; current: boolean }): RecView {
  const state = (): RecView['state'] => {
    if (open) return open.state;
    if (!last || last.state !== 'match' || !now.current) return null;
    if (row) return row.state;
    if (!zero(now.given)) return 'waits';
    return zero(now.balance - last.counted) && !isTrial(env) ? 'todo' : null;
  };
  return {
    state: state(), why: (open || row)?.why || null, message: (open || row)?.message || null,
    live: live ? { start: live.start_date, end: live.end_date, closing: live.closing, moves: live.moves, by: live.display_name, at: live.started_at } : null,
  };
}
