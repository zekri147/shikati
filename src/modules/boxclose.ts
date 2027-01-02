import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { notifyBoxDecision, notifyBoxGap, notifyBoxOpened, notifyExpense } from '../notify';
import { isTrial } from '../trial';
import { todayAlgiers } from './constants';
import { checkOpen, openBoxes, reconcile, recRows, recView, undoReconcile } from './boxreconcile';
import { boxOf, boxSnap, boxSnaps, dropBox, isWork, listBoxes, toMove, type Box, type Txn } from './box';
import { keepers as closers, type Keeper } from './boxaccess';
import { admins, recordSurplus } from './cashhandover';
import { drawable, GAP_NOTE, recordShortage } from './cashexpense';
import { creditOf, payOf, PERSONAL } from './personal';
import { otherAccounts } from './cashaccounts';

// إقفال الصندوق آخر اليوم (بموافقة ZEKRI يوم 29/12/2026، والمطابقة اليومية يوم 2/1/2027): الموظف يعدّ ما في يده، فيُقارن برصيده في زوهو.
// لا يُقفل الصندوق بفرق معلّق: الفرق يُسجَّل في زوهو حتى يصير 0، ثم يُطابَق الصندوق هناك (boxreconcile.ts).
//   نقص الشريك: يسجّله بنفسه مصروفاً شخصياً على حسابه الجاري، وفوق رصيده على تسبيقه بموافقة المدير.
//   نقص الموظف: يرسله إلى المدير، فإن وافق سُجّل على حساب راتبه. والزيادة: يختار المدير الحساب الذي جاءت منه.
// بعد 3 أيام دون عدّ تتوقف «صرفت» و«سلّمت» حتى يعدّ، ويبقى «قبضت» مفتوحاً. والمدير يمدّد له يوماً، ولا يتوقف صندوقه هو.
// آخر إقفال مطابق يُفتح للتصحيح: صاحبه خلال 3 أيام، وبعدها المدير وحده.
// «المفروض أن يكون في يده»: الرصيد، ناقص ما سلّمه ولم يؤكده المستلم. المصروف الذي ينتظر موافقة المدير يبقى محسوباً في يده، فلا يُسجَّل نقص قبل حسمه.

const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
// آخر أجل للعدّ، ولفتح آخر مطابقة
const MAX_DAYS = 3;
const OPENED = 'فُتحت للتصحيح';
const HISTORY = 30;
const MAX_MOVES = 40;

const str = (v: unknown) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
const daysFrom = (iso: string) => Math.round((Date.parse(todayAlgiers()) - Date.parse(iso)) / 86_400_000);
const zero = (n: number) => Math.abs(n) < 0.005;

interface Row {
  id: number; request_id: string; state: 'match' | 'diff' | 'recount' | 'replaced' | 'try'; box: string; user_id: number | null; display_name: string | null;
  day: string; counted: number; book: number; given: number; diff: number; gap: number | null; reason: string | null; first_counted: number | null; decided_by: string | null; decided_at: string | null; created_at: string;
}
type Snap = { balance: number; txns: Txn[] };

const lastRow = (env: Env, box: string) => env.DB.prepare("SELECT * FROM cash_counts WHERE box = ? AND state != 'try' ORDER BY id DESC LIMIT 1").bind(box).first<Row>();
// ما سُلّم ولم يُؤكَّد
const GIVEN = "state IN ('waiting', 'pending', 'unknown')";
const givenOf = async (env: Env, box: string) =>
  round2((await env.DB.prepare(`SELECT COALESCE(SUM(amount), 0) AS s FROM cash_handovers WHERE from_box = ? AND ${GIVEN}`).bind(box).first<number>('s')) || 0);

const rowView = (r: Row) => ({
  id: r.id, state: r.state, by: r.display_name, day: r.day, at: r.created_at, counted: r.counted, expected: round2(r.book - r.given), given: r.given,
  // gap: الفرق كما كان قبل أن يُسجَّل فيصير 0
  diff: r.diff, gap: r.gap, first: r.first_counted, decided_by: r.decided_by, opened: r.state === 'recount' && r.reason === OPENED,
});

// من يُقفل: من معه صندوق عمل (keepers)، ومنهم المدير في صندوقه (1/1/2027). وصناديق التخزين لا تُقفل

// idle: لم يتحرك قط    never: لم يُعدّ بعد    open: تحرّك بعد يوم آخر إقفال    changed: تغيّر ما قبله، أو سُجّل شيء بعد الإقفال في يومه
// وغيرها حالة آخر إقفال كما هي
type State = 'idle' | 'never' | 'open' | 'changed' | 'match' | 'diff' | 'recount';
// since: أول يوم لم يُعدّ، ومنه تُحسب المهلة. from: اليوم الذي أخذ فيه صاحبه الصندوق
function stateOf(last: Row | null, snap: Snap, given: number, from = ''): { state: State; since: string } {
  const first = (day: string) => snap.txns.filter((t) => t.date > day && t.date >= from).map((t) => t.date).sort()[0] || '';
  if (!last) return { state: snap.txns.length || !zero(snap.balance) ? 'never' : 'idle', since: first('') };
  // المهلة من يوم الطلب أو الفتح، لا من يوم العدّ القديم
  if (last.state === 'recount') return { state: 'recount', since: (last.decided_at || last.created_at).slice(0, 10) };
  if (snap.txns.some((t) => t.date > last.day)) return { state: 'open', since: first(last.day) };
  if (!zero(snap.balance - given - (last.book - last.given))) return { state: 'changed', since: last.day > from ? last.day : from };
  return { state: last.state as State, since: '' };
}

const LATEST = (where: string) => `SELECT c.* FROM json_each(?) b JOIN cash_counts c ON c.id = (SELECT id FROM cash_counts WHERE box = b.value AND ${where} ORDER BY id DESC LIMIT 1)`;
// حالة كل صندوق من لقطته، بخمسة استعلامات مهما كان عدد الصناديق
async function statesFor(env: Env, snaps: Map<string, Snap>, who: Keeper[]) {
  const ids = JSON.stringify([...snaps.keys()]);
  const [lasts, matches, tries, givens] = await Promise.all([
    env.DB.prepare(LATEST("state != 'try'")).bind(ids).all<Row>(),
    env.DB.prepare(LATEST("state = 'match'")).bind(ids).all<Row>(),
    env.DB.prepare(LATEST("state = 'try'")).bind(ids).all<Row>(),
    env.DB.prepare(`SELECT from_box AS box, SUM(amount) AS s FROM cash_handovers WHERE from_box IN (SELECT value FROM json_each(?)) AND ${GIVEN} GROUP BY from_box`).bind(ids).all<{ box: string; s: number }>(),
  ]);
  const last = new Map(lasts.results.map((r) => [r.box, r]));
  const match = new Map(matches.results.map((r) => [r.box, r]));
  const given = new Map(givens.results.map((r) => [r.box, round2(r.s)]));
  const recs = await recRows(env, [...snaps.keys()].map((box) => ({ box, count: last.get(box)?.id ?? null })));
  const today = todayAlgiers();
  return new Map([...snaps].map(([box, snap]) => {
    const l = last.get(box) || null, g = given.get(box) || 0, m = match.get(box), k = who.find((w) => w.box === box);
    const now = stateOf(l, snap, g, k?.from);
    const zoho = recView(env, recs.get(box)!, l, { given: g, balance: snap.balance, current: now.state === l?.state });
    const days = now.since ? daysFrom(now.since) : 0;
    // عدّ اليوم ووجد فرقاً: «صرفت» و«سلّمت» مفتوحان له اليوم، ليسجّل ما نسيه ثم يعيد العدّ
    const counting = tries.results.some((t) => t.box === box && t.day === today && t.id > (l?.id || 0));
    const grace = k && k.grace >= today ? k.grace : '';
    return [box, {
      ...now, last: l ? rowView(l) : null, zoho, days, grace, who: k?.name || '', locked: days >= MAX_DAYS && !grace && !counting && !!k && !k.boss,
      // إلى هذا اليوم أُقفلت الحركات فتُخفى. يوم تغيّر بعد إقفاله يعود كله إلى القائمة
      upto: !m ? '' : ['match', 'open'].includes(now.state) ? m.day : m.day < l!.day ? m.day : addDays(m.day, -1),
    }];
  }));
}
const stateFor = async (env: Env, box: string, snap: Snap, who: Keeper[]) => (await statesFor(env, new Map([[box, snap]]), who)).get(box)!;
export type CloseView = Awaited<ReturnType<typeof stateFor>>;

// في شاشة صندوق واحد. فارغ لصندوق لا يُقفله أحد
export async function closeOf(env: Env, box: string, snap: Snap): Promise<CloseView | null> {
  const who = await closers(env);
  return who.some((c) => c.box === box) ? stateFor(env, box, snap, who) : null;
}

// قبل «صرفت» و«سلّمت» من صندوقه: 3 أيام دون عدّ توقفهما. والقبض لا يمرّ من هنا
export async function checkCounted(env: Env, user: User, box: Box): Promise<void> {
  if (user.role === 'admin') return;
  const c = await closeOf(env, box.id, (await boxSnap(env, box)).data);
  if (c?.locked) throw new HttpError(409, `لم تعدّ صندوقك منذ ${c.days} أيام. عُدّه أولاً، ثم سجّل ما خرج منه.`);
}

// حالة كل صندوق يُقفل: لشاشة المدير، وللتذكير والملخص. صندوق تعذّرت قراءة حركاته لا حالة له
export async function closeStates(env: Env, refresh = false) {
  const who = await closers(env);
  if (!who.length) return [];
  // مرة واحدة هنا: كل قراءة بعدها تجد الأرصدة نفسها محفوظة
  const { data } = await listBoxes(env, true);
  const today = todayAlgiers();
  const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const boxes = data.filter((b) => isWork(b) && who.some((u) => u.box === b.id));
  const snaps = new Map<string, Snap>();
  (await boxSnaps(env, boxes, refresh)).forEach((r, i) => {
    if (r.status === 'fulfilled') snaps.set(boxes[i].id, r.value.data);
    else console.error('box close', r.reason instanceof Error ? r.reason.message : r.reason);
  });
  const states = await statesFor(env, snaps, who);
  return who.flatMap((u) => {
    const snap = snaps.get(u.box), close = states.get(u.box);
    if (!snap || !close) return [];
    const day = close.last?.day || '';
    const { txns } = snap;
    return [{
      id: u.id, name: u.name, box: u.box, title: boxes.find((b) => b.id === u.box)!.name, close, moved: txns.some((t) => t.date === today),
      // بقي دون إقفال من يوم قبل اليوم. من لم يعدّ قط: ما تحرّك أمس وحده، فلا يُذكر كل صباح
      late: close.state === 'never' ? txns.some((t) => t.date === yesterday)
        : close.state === 'open' ? txns.some((t) => t.date > day && t.date < today) : ['changed', 'recount'].includes(close.state) && day < today,
    }];
  });
}

// فروق تنتظر قرار المدير
export async function gapRows(env: Env) {
  const [{ results }, boxes] = await Promise.all([env.DB.prepare("SELECT * FROM cash_counts WHERE state = 'diff' ORDER BY id").all<Row>(), listBoxes(env)]);
  return results.map((r) => ({ ...rowView(r), box: r.box, title: boxes.data.find((b) => b.id === r.box)?.name || `صندوق ${r.display_name || ''}`.trim() }));
}

// العدد في الرئيسية: للمدير الفروق، وللموظف إعادة عدّ طلبها المدير
export async function countCloses(env: Env, user: User): Promise<Response> {
  if (user.role === 'admin') return json({ n: (await env.DB.prepare("SELECT COUNT(*) AS n FROM cash_counts WHERE state = 'diff'").first<number>('n')) || 0 });
  return json({ n: await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM cash_counts c JOIN box_rules r ON r.account_id = c.box AND r.owner_id = ? AND r.open = 1 AND r.kind = 'work' WHERE c.state = 'recount' AND COALESCE(c.reason, '') != '" + OPENED + "' AND c.id = (SELECT MAX(id) FROM cash_counts x WHERE x.box = c.box AND x.state != 'try')")
    .bind(user.id).first<number>('n') || 0 });
}

// ——— العدّ ———

// ما يُفعل بالفرق. personal: على حساب الشريك، self إن كان له أن يسجّله بنفسه. salary: من راتب الموظف بموافقة المدير.
// surplus: زيادة يختار المدير حسابها. none: لا يُسجَّل الآن، والسبب في why
type Way = { kind: 'personal' | 'salary' | 'surplus' | 'none'; self?: boolean; title?: string; why?: string };
interface Target { to: string | null; account: string; label: string; title: string; credit: number | null; done: number; left: number; covered: boolean }

// الحساب الذي يتحمّل النقص: الجاري إن كفاه رصيده وإلا التسبيق، أو حساب راتبه. null: لا حساب له
async function targetOf(env: Env, user: number | null, amount: number): Promise<Target | null> {
  const [pay, others] = await Promise.all([payOf(env, user), otherAccounts(env)]);
  const title = (id: string) => others.get(id)?.title || '';
  const source = pay.partner?.current || pay.wage;
  if (!source) return null;
  const { credit, open, done } = await drawable(env, source, '', !pay.partner);
  const left = round2(credit - open), covered = left >= amount;
  if (!pay.partner) return { to: null, account: source, label: 'راتب', title: title(source), credit: null, done: 0, left, covered };
  const to = covered ? pay.partner.current : pay.partner.advance;
  return { to, account: source, label: PERSONAL, title: title(to), credit: covered ? credit : null, done, left, covered };
}

// طلب مصروف أو استلام لم يُحسم بعد: قد يكون هو الفرق نفسه، فلا يُسجَّل قبله
async function pendingOf(env: Env, box: string) {
  const r = await env.DB.prepare(
    "SELECT (SELECT COALESCE(SUM(amount), 0) FROM cash_expenses WHERE box = ?1 AND state = 'waiting') AS waiting, (SELECT COALESCE(SUM(amount), 0) FROM cash_handovers WHERE to_box = ?1 AND state = 'waiting') AS incoming")
    .bind(box).first<{ waiting: number; incoming: number }>();
  return { waiting: round2(r?.waiting || 0), incoming: round2(r?.incoming || 0) };
}
type Pending = Awaited<ReturnType<typeof pendingOf>>;
const blocks = (p: Pending, diff: number) => (diff < 0 ? p.waiting : p.incoming) > 0;

async function wayOf(env: Env, user: User, diff: number, p: Pending): Promise<Way> {
  const admin = user.role === 'admin';
  if (blocks(p, diff)) return { kind: 'none' };
  if (diff > 0) return { kind: 'surplus' };
  let t: Target | null;
  try { t = await targetOf(env, user.id, -diff); }
  catch (e) { return { kind: 'none', why: e instanceof HttpError ? e.publicMessage : 'تعذّرت قراءة رصيد حسابك من زوهو. أعد العدّ بعد قليل.' }; }
  if (!t) return admin ? { kind: 'none', why: 'اختر أولاً حسابك الجاري وحساب تسبيقك من صفحتك في «الموظفون»، ثم أعد العدّ.' } : { kind: 'salary', title: '' };
  if (!t.to) return { kind: 'salary', title: t.title };
  return { kind: 'personal', self: admin || t.covered, title: t.title };
}

// الصندوق من صناديقه هو وحدها، يفحصها الخادم: لا يُقفل أحد صندوق غيره، والمدير كذلك.
// المطابق يُحفظ فوراً. والفرق يُعرض أولاً، ثم يعود الطلب نفسه ومعه seen (الفرق الذي رآه) وact: ‏settle يسجّله الشريك، وsend يرسله إلى المدير
export async function handleClose(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ request_id?: string; counted?: number; act?: string; seen?: number }>(req);
  const id = str(b.request_id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  if (typeof b.counted !== 'number' || !Number.isFinite(b.counted) || b.counted < 0 || b.counted > 1e10) throw new HttpError(400, 'اكتب كم معك في يدك. إن لم يكن معك شيء فاكتب 0.');
  const counted = round2(b.counted);
  // الطلب نفسه وصل من قبل
  const repeated = async () => {
    const r = await env.DB.prepare('SELECT * FROM cash_counts WHERE request_id = ? AND user_id = ?').bind(id, user.id).first<Row>();
    return r ? json({ ok: true, state: r.state, id: r.id, diff: r.diff, repeated: true }) : null;
  };
  const again = await repeated();
  if (again) return again;

  const box = await boxOf(env, user);
  const busy = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM cash_receipts WHERE box = ?1 AND state IN ('pending', 'unknown')) + (SELECT COUNT(*) FROM cash_expenses WHERE box = ?1 AND state IN ('pending', 'unknown'))" +
    " + (SELECT COUNT(*) FROM cash_handovers WHERE (from_box = ?1 OR to_box = ?1) AND state IN ('pending', 'unknown')) AS n").bind(box.id).first<number>('n');
  if (busy) throw new HttpError(409, 'في صندوقك عملية لم تُعرف نتيجتها بعد، فلا يصحّ العدّ قبلها. يحسمها المدير من «التحقق»، ثم أقفل.');

  // رصيد وحركات طازجة من زوهو، لا المحفوظة
  await dropBox(env, box.id);
  const [snap, given, last] = await Promise.all([boxSnap(env, box), givenOf(env, box.id), lastRow(env, box.id)]);
  const { txns } = snap.data;
  let { balance } = snap.data;
  const today = todayAlgiers();
  const base = round2(balance - given);
  const diff = zero(counted - base) ? 0 : round2(counted - base);

  const seen = typeof b.seen === 'number' && zero(b.seen - diff);
  let state: 'match' | 'diff' = 'match';
  if (diff) {
    const pending = await pendingOf(env, box.id);
    const way = await wayOf(env, user, diff, pending);
    const act = !seen || way.kind === 'none' ? '' : b.act === 'settle' && way.self ? 'settle' : b.act === 'send' && !way.self ? 'send' : '';
    if (!act) {
      // العدّ نفسه عاد لأن شيئاً تغيّر: ليس عدّاً جديداً
      if (!b.act) await env.DB.prepare("INSERT INTO cash_counts (request_id, state, box, user_id, display_name, day, counted, book, given, diff) VALUES (?, 'try', ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind('try-' + crypto.randomUUID(), box.id, user.id, user.display_name, today, counted, balance, given, diff).run();
      const since = last && last.day < today ? last.day : '';
      const recent = txns.filter((t) => !t.reconcile_status && (since ? t.date > since : t.date === today));
      return json({
        ok: false, state: 'gap', diff, counted, expected: base, given, ...pending, way, today, changed: !!b.act,
        moves: recent.slice(0, MAX_MOVES).map((t) => toMove(t)), more: recent.length > MAX_MOVES,
      });
    }
    if (act === 'settle') {
      // الكتابة في زوهو أولاً: إن انقطع ردها توقف هنا، ولا يُحفظ إقفال حتى يحسمها المدير من «التحقق»
      const t = (await targetOf(env, user.id, -diff))!;
      const spent = { id: 'gap-' + id, count: null, user_id: user.id, by: user.display_name, box: { ...box, balance }, account: t.account, to: t.to, label: t.label, amount: -diff, date: today, credit: t.credit, done: t.done };
      await recordShortage(env, user, spent);
      if (user.role !== 'admin') await notifyExpense(env, user, 'done', { amount: -diff, kind: t.label, note: GAP_NOTE, to_account: t.to, display_name: user.display_name, message: null }, await admins(env));
      balance = round2(balance + diff);
    } else state = 'diff';
  }

  const first = await env.DB.prepare("SELECT counted FROM cash_counts WHERE box = ? AND state = 'try' AND id > ? ORDER BY id LIMIT 1").bind(box.id, last?.id || 0).first<number>('counted');
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE cash_counts SET state = 'replaced' WHERE box = ? AND state = 'diff'").bind(box.id),
      env.DB.prepare('INSERT INTO cash_counts (request_id, state, box, user_id, display_name, day, counted, book, given, diff, gap, first_counted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, state, box.id, user.id, user.display_name, today, counted, balance, given, state === 'diff' ? diff : 0, state === 'match' && diff ? diff : null, first !== null && !zero(first - counted) ? first : null),
    ]);
  } catch (e) {
    // ضغطة مزدوجة: الأولى حُفظت
    const r = await repeated();
    if (r) return r;
    throw e;
  }
  await audit(env, user, 'cash_count', 'ok', box.id, `عدّ ${counted} / فرق ${diff}${diff ? (state === 'diff' ? ' / أُرسل إلى المدير' : ' / سجّله عليه') : ''}`);
  const row = (await lastRow(env, box.id))!;
  if (state === 'diff') {
    if (user.role !== 'admin') await notifyBoxGap(env, box, row);
    // مطابقة اليوم قالت غير هذا العدّ، فتُلغى. إن تعذّر ذلك يبقى العدّ محفوظاً
    await undoReconcile(env, user, box.id, { day: today }).catch((e) => console.error('reconcile undo', e instanceof Error ? e.message : e));
  }
  return json({ ok: true, state, id: row.id, diff: state === 'diff' ? diff : 0 });
}

// ——— قرار المدير في الفرق ———

const IS_LAST = "id = (SELECT MAX(c.id) FROM cash_counts c WHERE c.box = cash_counts.box AND c.state != 'try')";
const gone = () => new HttpError(409, 'عُدّ هذا الصندوق من جديد، أو حُسم فرقه من قبل. حدّث القائمة.');
const adminOnly = (user: User) => { if (user.role !== 'admin') throw new HttpError(403, 'القرار في الإقفال للمدير وحده.'); };
const gapRow = async (env: Env, id: unknown) => {
  const row = Number.isInteger(id) ? await env.DB.prepare(`SELECT * FROM cash_counts WHERE id = ? AND state = 'diff' AND ${IS_LAST}`).bind(id).first<Row>() : null;
  if (!row) throw gone();
  return row;
};

// الفرق الذي رآه الموظف ما زال هو نفسه؟ نص المنع، أو null
async function staleGap(env: Env, row: Row, balance: number): Promise<string | null> {
  const [given, pending] = await Promise.all([givenOf(env, row.box), pendingOf(env, row.box)]);
  if (!zero(balance - given - (row.book - row.given))) return 'تغيّر الصندوق بعد هذا العدّ، فلم يعد الفرق كما هو. اطلب إعادة العدّ.';
  if (blocks(pending, row.diff)) return row.diff < 0 ? 'له مصروف ينتظر موافقتك، وقد يكون هو النقص. احسمه من «الصندوق»، ثم اطلب إعادة العدّ.' : 'سُلّم إليه نقد لم يؤكد استلامه، وقد يكون هو الزيادة. يؤكده أولاً، ثم اطلب إعادة العدّ.';
  return null;
}

// شاشة «فرق في صندوق»: ما يحتاجه المدير ليقرر
export async function gapDetail(env: Env, user: User, id: number): Promise<Response> {
  adminOnly(user);
  const row = await gapRow(env, id);
  const box = (await listBoxes(env)).data.find((x) => x.id === row.box);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف.');
  const [tries, snap] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM cash_counts WHERE box = ?1 AND state = 'try' AND id < ?2 AND id > COALESCE((SELECT MAX(id) FROM cash_counts WHERE box = ?1 AND state != 'try' AND id < ?2), 0)").bind(row.box, row.id).first<number>('n'),
    boxSnap(env, box, 1, true),
  ]);
  const blocked = await staleGap(env, row, snap.data.balance);
  let target: { kind: 'personal' | 'salary'; title: string; left: number } | null = null, why = '';
  if (row.diff < 0) {
    try {
      const t = await targetOf(env, row.user_id, -row.diff);
      target = t && { kind: t.to ? 'personal' : 'salary', title: t.title, left: t.left };
    } catch (e) { why = e instanceof HttpError ? e.publicMessage : 'تعذّرت قراءة رصيد حسابه من زوهو.'; }
  }
  const accounts = row.diff > 0 ? [...(await otherAccounts(env)).values()].filter((a) => a.open).map((a) => ({ id: a.id, title: a.title, group: a.group })) : [];
  return json({ ...rowView(row), box: row.box, title: box.name, user: row.user_id, own: row.user_id === user.id, tries: Math.max(1, tries || 0), target, accounts, blocked: blocked || why || null });
}

// settle: يُسجَّل الفرق في زوهو بتاريخ العدّ، فيصير 0. recount: يعدّ صاحبه من جديد. العدّ القديم لا يُحذف
export async function handleCloseDecide(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ id?: number; action?: string; account?: string }>(req);
  adminOnly(user);
  const action = str(b.action);
  if (!Number.isInteger(b.id) || !['settle', 'recount'].includes(action)) throw new HttpError(400, 'طلب غير صالح.');
  // صاحب الصندوق الآن، ولو أقفله غيره من قبل
  const tell = async (row: Row, what: 'settled' | 'recount') => {
    const owner = (await closers(env)).find((c) => c.box === row.box)?.id;
    if (owner && owner !== user.id) await notifyBoxDecision(env, user, what, row.diff, owner);
  };
  if (action === 'recount') {
    const row = await env.DB.prepare(`UPDATE cash_counts SET state = 'recount', decided_by = ?, decided_at = datetime('now') WHERE id = ? AND state = 'diff' AND ${IS_LAST} RETURNING *`).bind(user.display_name, b.id).first<Row>();
    if (!row) throw gone();
    await audit(env, user, 'cash_count.recount', 'ok', row.box, `فرق ${row.diff} / ${row.display_name}`);
    await tell(row, 'recount');
    return json({ ok: true, state: 'recount' });
  }

  const row = await gapRow(env, b.id);
  // سُجّل من قبل ولم يكتمل حفظ الإقفال بعده: يُكمل دون كتابة ثانية
  const was = await env.DB.prepare("SELECT state FROM cash_expenses WHERE count_id = ?1 AND state IN ('pending', 'unknown', 'done') UNION ALL SELECT state FROM cash_handovers WHERE count_id = ?1 AND state IN ('pending', 'unknown', 'done')").bind(row.id).first<string>('state');
  if (was && was !== 'done') throw new HttpError(409, 'سُجّل هذا الفرق ولم تُعرف نتيجته بعد. تحقق من حركات الصندوق في زوهو، ثم احسمه من «الإدارة»، ثم «التحقق».');
  if (!was) {
    await dropBox(env, row.box);
    const box = (await listBoxes(env, true)).data.find((x) => x.id === row.box);
    if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف.');
    const stale = await staleGap(env, row, box.balance);
    if (stale) throw new HttpError(409, stale);
    if (row.diff < 0) {
      const t = await targetOf(env, row.user_id, -row.diff);
      if (!t) throw new HttpError(409, `لا حساب راتب لـ ${row.display_name} في التطبيق. اختره من صفحته في «الموظفون» أولاً.`);
      await recordShortage(env, user, { id: 'gap-' + crypto.randomUUID(), count: row.id, user_id: row.user_id, by: row.display_name, box, account: t.account, to: t.to, label: t.label, amount: -row.diff, date: row.day, credit: t.credit, done: t.done });
    } else {
      const from = (await otherAccounts(env)).get(str(b.account));
      if (!from?.open) throw new HttpError(400, 'اختر الحساب الذي جاءت منه الزيادة.');
      await recordSurplus(env, user, { count: row.id, box: box.id, boxName: box.name, account: from.id, accountName: from.title, amount: row.diff, date: row.day, note: 'زيادة في عدّ الصندوق' });
    }
  }
  const r = await env.DB.prepare("UPDATE cash_counts SET state = 'match', gap = diff, diff = 0, book = ROUND(counted + given, 2), decided_by = ?, decided_at = datetime('now') WHERE id = ? AND state = 'diff'").bind(user.display_name, row.id).run();
  await audit(env, user, 'cash_count.settle', 'ok', row.box, `فرق ${row.diff} / ${row.display_name}`);
  // عدّ الموظف من جديد في اللحظة نفسها: الفرق سُجّل، وعدّه القادم يراه
  if (r.meta.changes) await tell(row, 'settled');
  return json({ ok: true, state: 'match', box: row.box });
}

// «أعطه يوماً»: يعمل اليوم وغداً، ثم يعود التوقف إن لم يعدّ
export async function handleGrace(req: Request, env: Env, user: User): Promise<Response> {
  adminOnly(user);
  const box = str((await readJson<{ box?: string }>(req)).box);
  const k = (await closers(env)).find((c) => c.box === box);
  if (!k || k.boss) throw new HttpError(404, 'هذا الصندوق ليس مع موظف. حدّث القائمة.');
  const until = addDays(todayAlgiers(), 1);
  await env.DB.prepare('UPDATE box_rules SET grace_until = ? WHERE account_id = ?').bind(until, box).run();
  await audit(env, user, 'cash_count.grace', 'ok', box, `${k.name} حتى ${until}`);
  return json({ ok: true, until });
}

// ——— آخر مطابقة: تُرى، وتُفتح للتصحيح ———

// box: للمدير أي صندوق، وللموظف أحد صناديقه (boxOf يفحص)
const closedBox = async (env: Env, user: User, box: string) => {
  const own = box && user.role !== 'admin' ? await boxOf(env, { ...user, box }) : user.role === 'admin' && box ? (await listBoxes(env)).data.find((x) => x.id === box) : await boxOf(env, user);
  if (!own) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف.');
  return own;
};
// آخر إقفال مطابق في كل يوم. التحقق من المهلة هنا وفي الفتح معاً
const openBlocker = (user: User, last: Row | null, match: Pick<Row, 'id' | 'day'>): string | null =>
  last?.id !== match.id ? 'بعدها عدّ لم يكتمل. أكمله أولاً.'
    : user.role !== 'admin' && daysFrom(match.day) > MAX_DAYS ? 'مضى عليها أكثر من 3 أيام. يفتحها المدير وحده.' : null;

export async function closeHistory(env: Env, user: User, account: string): Promise<Response> {
  const box = await closedBox(env, user, account === 'mine' ? '' : account);
  const [{ results }, last] = await Promise.all([
    env.DB.prepare("SELECT * FROM cash_counts WHERE id IN (SELECT MAX(id) FROM cash_counts WHERE box = ? AND state = 'match' GROUP BY day) ORDER BY day DESC LIMIT ?").bind(box.id, HISTORY + 1).all<Row>(), lastRow(env, box.id)]);
  return json({ box: box.id, title: box.name, days: results.map(rowView), blocker: results[0] ? openBlocker(user, last, results[0]) : null });
}

// يحذف مطابقتها في زوهو إن كانت، ثم يُطلب عدّ جديد. لا يتغيّر مبلغ ولا رصيد
export async function handleCloseOpen(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ id?: number; box?: string }>(req);
  const box = await closedBox(env, user, str(b.box));
  const last = await lastRow(env, box.id);
  if (!last || last.id !== b.id || last.state !== 'match') throw new HttpError(409, 'ليست هذه آخر مطابقة للصندوق. حدّث الشاشة.');
  const no = openBlocker(user, last, last) || await undoReconcile(env, user, box.id, { count: last.id, day: last.day });
  if (no) throw new HttpError(409, no);
  const r = await env.DB.prepare(`UPDATE cash_counts SET state = 'recount', reason = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ? AND state = 'match' AND ${IS_LAST}`).bind(OPENED, user.display_name, last.id).run();
  if (!r.meta.changes) throw new HttpError(409, 'عُدّ الصندوق من جديد. حدّث الشاشة.');
  await audit(env, user, 'cash_count.open', 'ok', box.id, `مطابقة ${last.day}`);
  const owner = (await closers(env)).find((c) => c.box === box.id)?.id;
  const to = user.role === 'admin' ? (owner && owner !== user.id ? [owner] : []) : await admins(env);
  if (to.length) await notifyBoxOpened(env, user, box, last.day, to);
  return json({ ok: true });
}

// صناديق الموظف المفتوحة الآن للتصحيح، ومعها يوم المطابقة التي قبلها: ما سجّله هو بعد ذلك اليوم يحذفه بنفسه
// (بموافقة ZEKRI يوم 2/1/2027). تنتهي بالعدّ الجديد. والمدير يحذف متى شاء، فلا يُسأل عنه
export type Reopened = Map<string, string>;
export async function reopened(env: Env, user: User): Promise<Reopened> {
  if (user.role === 'admin') return new Map();
  const { results } = await env.DB.prepare(
    "SELECT c.box, COALESCE((SELECT MAX(p.day) FROM cash_counts p WHERE p.box = c.box AND p.state = 'match' AND p.id < c.id), '') AS prev FROM box_rules r " +
    "JOIN cash_counts c ON c.id = (SELECT MAX(id) FROM cash_counts x WHERE x.box = r.account_id AND x.state != 'try') " +
    "WHERE r.owner_id = ? AND r.open = 1 AND r.kind = 'work' AND c.state = 'recount' AND c.reason = ?").bind(user.id, OPENED).all<{ box: string; prev: string }>();
  return new Map(results.map((r) => [r.box, r.prev]));
}
export const inReopened = (open: Reopened, box: string, date: string) => open.has(box) && date > open.get(box)!;

// ——— المطابقة في زوهو ———

// آخر إقفال للصندوق مطابق، ولم يتغيّر بعده شيء، ولا تسليم معلّق: يُطابَق. force: المدير يعيد ما لم يكتمل أو تُراجع عنه
async function runZoho(env: Env, actor: User | null, box: Box, force = false, list?: Keeper[]): Promise<void> {
  if (!(await checkOpen(env, box.id))) return;
  const who = list || await closers(env);
  if (!who.some((c) => c.box === box.id)) return;
  const { last, zoho } = await stateFor(env, box.id, (await boxSnap(env, box)).data, who);
  if (last && (zoho.state === 'todo' || (force && ['failed', 'undone'].includes(zoho.state || '')))) {
    await reconcile(env, actor, { id: last.id, box: box.id, day: last.day, counted: last.counted, display_name: last.by });
  }
}

// لكل واحد في صندوقه بعد العدّ (دون box)، وللمدير في أي صندوق
export async function handleCloseZoho(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ box?: string }>(req);
  const any = user.role === 'admin' && !!b.box;
  const box = any ? (await listBoxes(env)).data.find((x) => x.id === str(b.box)) : await boxOf(env, user);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف.');
  await runZoho(env, user, box, any);
  const { zoho } = await stateFor(env, box.id, (await boxSnap(env, box)).data, await closers(env));
  return json({ ok: true, zoho });
}

// كل ساعة: ما لم يُطابَق بعد (أُغلق الهاتف، أو أُكّد التسليم بعد العدّ)، وما انقطع رده. لا طلب إلى زوهو إن لم يبقَ شيء
export async function syncCloses(env: Env): Promise<void> {
  if (isTrial(env)) return;
  const { results } = await env.DB.prepare(
    "SELECT box FROM cash_counts c WHERE state = 'match' AND id = (SELECT MAX(id) FROM cash_counts x WHERE x.box = c.box AND x.state != 'try') " +
    "AND created_at >= datetime('now', '-7 days') AND NOT EXISTS (SELECT 1 FROM box_reconciliations r WHERE r.count_id = c.id)").all<{ box: string }>();
  const due = new Set([...results.map((r) => r.box), ...(await openBoxes(env))]);
  if (!due.size) return;
  const { data } = await listBoxes(env, true);
  const who = await closers(env);
  // صندوقان في المرة: لكل طلب في كلاود فلير حد من الاتصالات ومن استعلامات القاعدة. الباقي بعد ساعة
  for (const id of [...due].slice(0, 2)) {
    const box = data.find((x) => x.id === id);
    try { if (box) await runZoho(env, null, box, false, who); } catch (e) { console.error('box sync', e instanceof Error ? e.message : e); }
  }
}
