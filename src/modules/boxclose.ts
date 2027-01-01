import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { notifyBoxDecision, notifyBoxGap } from '../notify';
import { isTrial } from '../trial';
import { can, sectionsSql } from '../sections';
import { todayAlgiers } from './constants';
import { checkOpen, openBoxes, reconcile, recRows, recView, undoReconcile } from './boxreconcile';
import { boxOf, boxSnap, boxSnaps, dropBox, isStaffBox, linkedBox, listBoxes, toMove, type Box, type Txn } from './box';

// إقفال الصندوق آخر اليوم (بموافقة ZEKRI على الخطة يوم 29/12/2026): الموظف يعدّ ما في يده، فيُقارن برصيده في زوهو.
// العدّ يُحفظ في قاعدة التطبيق، والمطابق منه يُطابَق بعده في زوهو (boxreconcile.ts). الفرق الذي يقبله المدير يُحسب في كل إقفال بعده (carry)،
// ويزول وحده حين يطابق المعدود رصيد زوهو نفسه: سجّله المدير هناك، أو وُجد المبلغ.
// لا قفل: الموظف يسجّل بعد الإقفال، فيُطلب منه عدّ جديد. والمطلوب فقط يوم تحرّك فيه الصندوق.
// «المفروض أن يكون في يده»: الرصيد، ناقص ما سلّمه ولم يؤكده المستلم. المصروف الذي ينتظر موافقة المدير يبقى محسوباً في يده.

const REQUEST_RE = /^[a-zA-Z0-9-]{16,64}$/;
const REASON_MAX = 200;
const MAX_MOVES = 40;

const str = (v: unknown) => String(v ?? '').trim();
const round2 = (n: number) => Math.round(n * 100) / 100;
const zero = (n: number) => Math.abs(n) < 0.005;

interface Row {
  id: number; request_id: string; state: 'match' | 'diff' | 'accepted' | 'recount' | 'replaced' | 'try'; box: string; user_id: number | null; display_name: string | null;
  day: string; counted: number; book: number; given: number; carry: number; diff: number; reason: string | null; first_counted: number | null; decided_by: string | null; created_at: string;
}
type Snap = { balance: number; txns: Txn[] };

const lastRow = (env: Env, box: string) => env.DB.prepare("SELECT * FROM cash_counts WHERE box = ? AND state != 'try' ORDER BY id DESC LIMIT 1").bind(box).first<Row>();
// ما سُلّم ولم يُؤكَّد
const GIVEN = "state IN ('waiting', 'pending', 'unknown')";
const givenOf = async (env: Env, box: string) =>
  round2((await env.DB.prepare(`SELECT COALESCE(SUM(amount), 0) AS s FROM cash_handovers WHERE from_box = ? AND ${GIVEN}`).bind(box).first<number>('s')) || 0);
// الفرق المقبول الذي لم يظهر في زوهو بعد
const carryOf = (r: Row | null) => (r ? round2(r.carry + (r.state === 'accepted' ? r.diff : 0)) : 0);

const rowView = (r: Row) => ({
  id: r.id, state: r.state, by: r.display_name, day: r.day, at: r.created_at, counted: r.counted, expected: round2(r.book - r.given + r.carry), given: r.given, carry: r.carry,
  diff: r.diff, reason: r.reason, first: r.first_counted, decided_by: r.decided_by,
});

// من يُقفل: كل نشط مربوط بصندوق وقسمه مفتوح، ومنهم المدير في صندوقه (1/1/2027). والخزنتان خارج المرحلة الأولى
async function closers(env: Env): Promise<{ id: number; name: string; box: string }[]> {
  const { results } = await env.DB.prepare(`SELECT id, role, display_name, box_account, ${sectionsSql('users')} FROM users WHERE active = 1 AND box_account IS NOT NULL ORDER BY id`)
    .all<{ id: number; role: User['role']; display_name: string; box_account: string; sections: string | null }>();
  return results.filter((u) => can(u, 'box')).map((u) => ({ id: u.id, name: u.display_name, box: u.box_account }));
}

// idle: لم يتحرك قط    never: لم يُعدّ بعد    open: تحرّك بعد يوم آخر إقفال    changed: تغيّر ما قبله، أو سُجّل شيء بعد الإقفال في يومه
// وغيرها حالة آخر إقفال كما هي
type State = 'idle' | 'never' | 'open' | 'changed' | 'match' | 'diff' | 'accepted' | 'recount';
function stateOf(last: Row | null, snap: Snap, given: number): { state: State; since: string } {
  if (!last) return { state: snap.txns.length || !zero(snap.balance) ? 'never' : 'idle', since: '' };
  if (last.state === 'recount') return { state: 'recount', since: last.day };
  const after = snap.txns.filter((t) => t.date > last.day).map((t) => t.date).sort();
  if (after.length) return { state: 'open', since: after[0] };
  if (!zero(snap.balance - given - (last.book - last.given))) return { state: 'changed', since: last.day };
  return { state: last.state as State, since: '' };
}

// حالة كل صندوق من لقطته، بثلاثة استعلامات مهما كان عدد الصناديق
async function statesFor(env: Env, snaps: Map<string, Snap>) {
  const ids = JSON.stringify([...snaps.keys()]);
  const [lasts, givens] = await Promise.all([
    env.DB.prepare("SELECT c.* FROM json_each(?) b JOIN cash_counts c ON c.id = (SELECT id FROM cash_counts WHERE box = b.value AND state != 'try' ORDER BY id DESC LIMIT 1)").bind(ids).all<Row>(),
    env.DB.prepare(`SELECT from_box AS box, SUM(amount) AS s FROM cash_handovers WHERE from_box IN (SELECT value FROM json_each(?)) AND ${GIVEN} GROUP BY from_box`).bind(ids).all<{ box: string; s: number }>(),
  ]);
  const last = new Map(lasts.results.map((r) => [r.box, r]));
  const given = new Map(givens.results.map((r) => [r.box, round2(r.s)]));
  const recs = await recRows(env, [...snaps.keys()].map((box) => ({ box, count: last.get(box)?.id ?? null })));
  return new Map([...snaps].map(([box, snap]) => {
    const l = last.get(box) || null, g = given.get(box) || 0;
    const now = stateOf(l, snap, g);
    const zoho = recView(env, recs.get(box)!, l, { given: g, balance: snap.balance, current: now.state === l?.state });
    return [box, { ...now, last: l ? rowView(l) : null, zoho }];
  }));
}
const stateFor = async (env: Env, box: string, snap: Snap) => (await statesFor(env, new Map([[box, snap]]))).get(box)!;
export type CloseView = Awaited<ReturnType<typeof stateFor>>;

// في شاشة صندوق واحد. فارغ لصندوق لا يُقفله أحد
export async function closeOf(env: Env, box: string, snap: Snap): Promise<CloseView | null> {
  return (await closers(env)).some((c) => c.box === box) ? stateFor(env, box, snap) : null;
}

// حالة كل صندوق يُقفل: لشاشة المدير، وللتذكير والملخص. صندوق تعذّرت قراءة حركاته لا حالة له
export async function closeStates(env: Env, refresh = false) {
  const who = await closers(env);
  if (!who.length) return [];
  // مرة واحدة هنا: كل قراءة بعدها تجد الأرصدة نفسها محفوظة
  const { data } = await listBoxes(env, true);
  const today = todayAlgiers();
  const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const boxes = data.filter((b) => isStaffBox(b) && who.some((u) => u.box === b.id));
  const snaps = new Map<string, Snap>();
  (await boxSnaps(env, boxes, refresh)).forEach((r, i) => {
    if (r.status === 'fulfilled') snaps.set(boxes[i].id, r.value.data);
    else console.error('box close', r.reason instanceof Error ? r.reason.message : r.reason);
  });
  const states = await statesFor(env, snaps);
  return who.flatMap((u) => {
    const snap = snaps.get(u.box), close = states.get(u.box);
    if (!snap || !close) return [];
    const day = close.last?.day || '';
    const { txns } = snap;
    return [{
      ...u, close, moved: txns.some((t) => t.date === today),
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

// العدد في الرئيسية: للمدير الفروق، وللموظف إعادة عدّ طلبها المدير. وفرق صندوق المدير نفسه مقبول منه عند حفظه، فلا يُعدّ
export async function countCloses(env: Env, user: User): Promise<Response> {
  if (user.role === 'admin') return json({ n: (await env.DB.prepare("SELECT COUNT(*) AS n FROM cash_counts WHERE state = 'diff'").first<number>('n')) || 0 });
  const box = await linkedBox(env, user);
  return json({ n: box && (await lastRow(env, box))?.state === 'recount' ? 1 : 0 });
}

// ——— العدّ ———

// الصندوق من ربط المدير دائماً، لا من الطلب: لا يُقفل أحد صندوق غيره، والمدير كذلك.
// المجموع نفسه يُطلب مرتين فقط حين يظهر فرق: الأولى تعرضه، والثانية تحفظه مع السبب
export async function handleClose(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ request_id?: string; counted?: number; reason?: string; seen?: number }>(req);
  const id = str(b.request_id);
  if (!REQUEST_RE.test(id)) throw new HttpError(400, 'طلب غير صالح. أعد فتح الشاشة.');
  if (typeof b.counted !== 'number' || !Number.isFinite(b.counted) || b.counted < 0 || b.counted > 1e10) throw new HttpError(400, 'اكتب كم معك في يدك. إن لم يكن معك شيء فاكتب 0.');
  const counted = round2(b.counted);
  const reason = str(b.reason).replace(/\s+/g, ' ').slice(0, REASON_MAX);
  // الطلب نفسه وصل من قبل
  const repeated = async () => {
    const r = await env.DB.prepare('SELECT * FROM cash_counts WHERE request_id = ? AND user_id = ?').bind(id, user.id).first<Row>();
    return r ? json({ ok: true, state: r.state, diff: r.diff, repeated: true }) : null;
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
  const { balance, txns } = snap.data;
  const today = todayAlgiers();
  const base = round2(balance - given);
  // يطابق زوهو نفسه: لا يبقى فرق سابق
  const carry = zero(counted - base) ? 0 : carryOf(last);
  const diff = zero(counted - base - carry) ? 0 : round2(counted - base - carry);

  if (diff && (reason.length < 3 || typeof b.seen !== 'number' || !zero(b.seen - diff))) {
    await env.DB.prepare("INSERT INTO cash_counts (request_id, state, box, user_id, display_name, day, counted, book, given, carry, diff) VALUES (?, 'try', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind('try-' + crypto.randomUUID(), box.id, user.id, user.display_name, today, counted, balance, given, carry, diff).run();
    const [waiting, incoming] = await Promise.all([
      env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM cash_expenses WHERE box = ? AND state = 'waiting'").bind(box.id).first<number>('s'),
      env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM cash_handovers WHERE to_box = ? AND state = 'waiting'").bind(box.id).first<number>('s'),
    ]);
    const since = last && last.day < today ? last.day : '';
    const recent = txns.filter((t) => (since ? t.date > since : t.date === today));
    return json({
      ok: false, state: 'gap', diff, counted, expected: round2(base + carry), given, carry, waiting: round2(waiting || 0), incoming: round2(incoming || 0), today, changed: !!reason,
      moves: recent.slice(0, MAX_MOVES).map((t) => toMove(t)), more: recent.length > MAX_MOVES,
      // السبب المكتوب من قبل يُعرض إن بقي الفرق نفسه، وأول عدّ له سببه
      reason: !last ? 'أول عدّ للصندوق' : last.reason && last.state !== 'accepted' && zero(last.diff - diff) ? last.reason : '',
    });
  }

  const first = await env.DB.prepare("SELECT counted FROM cash_counts WHERE box = ? AND state = 'try' AND id > ? ORDER BY id LIMIT 1").bind(box.id, last?.id || 0).first<number>('counted');
  // فرق صندوق المدير: سببه يُحفظ، وهو صاحب القرار فيه، فلا ينتظر أحداً
  const own = user.role === 'admin';
  const state = !diff ? 'match' : own ? 'accepted' : 'diff';
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE cash_counts SET state = 'replaced' WHERE box = ? AND state = 'diff'").bind(box.id),
      env.DB.prepare(`INSERT INTO cash_counts (request_id, state, box, user_id, display_name, day, counted, book, given, carry, diff, reason, first_counted, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?14, CASE WHEN ?14 IS NULL THEN NULL ELSE datetime('now') END)`)
        .bind(id, state, box.id, user.id, user.display_name, today, counted, balance, given, carry, diff, diff ? reason : null, first !== null && !zero(first - counted) ? first : null, state === 'accepted' ? user.display_name : null),
    ]);
  } catch (e) {
    // ضغطة مزدوجة: الأولى حُفظت
    const r = await repeated();
    if (r) return r;
    throw e;
  }
  await audit(env, user, 'cash_count', 'ok', box.id, `عدّ ${counted} / فرق ${diff}${diff ? ' / ' + reason : ''}`);
  if (diff) {
    if (!own) await notifyBoxGap(env, user, diff, reason);
    // مطابقة اليوم قالت غير هذا العدّ، فتُلغى. إن تعذّر ذلك يبقى العدّ محفوظاً، والمدير يرى المطابقة ويتراجع عنها
    await undoReconcile(env, user, box.id, { day: today }).catch((e) => console.error('reconcile undo', e instanceof Error ? e.message : e));
  }
  return json({ ok: true, state, diff });
}

// ——— قرار المدير في الفرق ———

// قبول الفرق أو التراجع عن قبوله، وإعادة العدّ في أي إقفال ما زال آخر إقفال للصندوق. العدّ القديم لا يُحذف
const DECIDE = {
  accept: { from: "'diff'", to: 'accepted' }, unaccept: { from: "'accepted'", to: 'diff' }, recount: { from: "'diff', 'match', 'accepted'", to: 'recount' },
} as const;

export async function handleCloseDecide(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ id?: number; action?: string }>(req);
  if (user.role !== 'admin') throw new HttpError(403, 'القرار في الإقفال للمدير وحده.');
  const action = str(b.action) as keyof typeof DECIDE;
  if (!Number.isInteger(b.id) || !Object.hasOwn(DECIDE, action)) throw new HttpError(400, 'طلب غير صالح.');
  const { from, to } = DECIDE[action];
  const row = await env.DB.prepare(
    `UPDATE cash_counts SET state = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ? AND state IN (${from}) ` +
    "AND id = (SELECT MAX(c.id) FROM cash_counts c WHERE c.box = cash_counts.box AND c.state != 'try') RETURNING *")
    .bind(to, action === 'unaccept' ? null : user.display_name, b.id).first<Row>();
  if (!row) throw new HttpError(409, 'عُدّ هذا الصندوق من جديد، أو تغيّر قراره من قبل. حدّث القائمة.');
  await audit(env, user, 'cash_count.' + action, 'ok', row.box, `فرق ${row.diff} / ${row.display_name}`);
  // طُلب عدّ جديد، فلا تبقى مطابقة هذا العدّ
  let warning: string | null = null;
  if (to === 'recount') {
    try { warning = await undoReconcile(env, user, row.box, { count: row.id }); } catch (e) { warning = e instanceof HttpError ? e.publicMessage : 'تعذّر التراجع عن المطابقة في زوهو.'; }
  }
  // صاحب الصندوق الآن، ولو أقفله غيره من قبل
  const owner = (await closers(env)).find((c) => c.box === row.box)?.id;
  if (owner && owner !== user.id && to !== 'diff') await notifyBoxDecision(env, user, to, row.diff, owner);
  return json({ ok: true, state: to, warning });
}

// ——— المطابقة في زوهو ———

// آخر إقفال للصندوق مطابق، ولم يتغيّر بعده شيء، ولا فرق ولا تسليم معلّق: يُطابَق. force: المدير يعيد ما لم يكتمل أو تُراجع عنه
async function runZoho(env: Env, actor: User | null, box: Box, force = false, who?: { box: string }[]): Promise<void> {
  if (!(await checkOpen(env, box.id))) return;
  if (!(who || await closers(env)).some((c) => c.box === box.id)) return;
  const { last, zoho } = await stateFor(env, box.id, (await boxSnap(env, box)).data);
  if (last && (zoho.state === 'todo' || (force && ['failed', 'undone'].includes(zoho.state || '')))) {
    await reconcile(env, actor, { id: last.id, box: box.id, day: last.day, counted: last.counted, display_name: last.by });
  }
}

// sync: لكل واحد في صندوقه بعد العدّ (دون box)، وللمدير في أي صندوق. undo: للمدير وحده
export async function handleCloseZoho(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ action?: string; box?: string }>(req);
  const admin = user.role === 'admin';
  const action = str(b.action);
  if (!['sync', 'undo'].includes(action)) throw new HttpError(400, 'طلب غير صالح.');
  if (action === 'undo' && !admin) throw new HttpError(403, 'التراجع عن المطابقة للمدير وحده.');
  const box = admin && (b.box || action === 'undo') ? (await listBoxes(env)).data.find((x) => x.id === str(b.box) && isStaffBox(x)) : await boxOf(env, user);
  if (!box) throw new HttpError(404, 'الصندوق غير موجود في زوهو أو أُوقف.');
  if (action === 'undo') {
    const no = await undoReconcile(env, user, box.id);
    if (no) throw new HttpError(409, no);
  } else await runZoho(env, user, box, admin && !!b.box);
  const { zoho } = await stateFor(env, box.id, (await boxSnap(env, box)).data);
  return json({ ok: true, zoho });
}

// كل ساعة: ما لم يُطابَق بعد (أُغلق الهاتف، أو أُكّد التسليم بعد العدّ)، وما انقطع رده. لا طلب إلى زوهو إن لم يبقَ شيء
export async function syncCloses(env: Env): Promise<void> {
  if (isTrial(env)) return;
  const { results } = await env.DB.prepare(
    "SELECT box FROM cash_counts c WHERE state = 'match' AND carry = 0 AND id = (SELECT MAX(id) FROM cash_counts x WHERE x.box = c.box AND x.state != 'try') " +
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
