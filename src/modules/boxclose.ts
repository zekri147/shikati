import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { notifyBoxDecision, notifyBoxGap } from '../notify';
import { can, sectionsSql } from '../sections';
import { todayAlgiers } from './constants';
import { boxOf, boxSnap, dropBox, holders, isStaffBox, linkedBox, listBoxes, titleOf, toMove, type Txn } from './box';

// إقفال الصندوق آخر اليوم (بموافقة ZEKRI على الخطة يوم 29/12/2026): الموظف يعدّ ما في يده، فيُقارن برصيده في زوهو.
// المرحلة الأولى في قاعدة التطبيق وحدها: لا كتابة في زوهو. الفرق الذي يقبله المدير يُحسب في كل إقفال بعده (carry)،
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
const givenOf = async (env: Env, box: string) =>
  round2((await env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM cash_handovers WHERE from_box = ? AND state IN ('waiting', 'pending', 'unknown')").bind(box).first<number>('s')) || 0);
// الفرق المقبول الذي لم يظهر في زوهو بعد
const carryOf = (r: Row | null) => (r ? round2(r.carry + (r.state === 'accepted' ? r.diff : 0)) : 0);

const rowView = (r: Row) => ({
  id: r.id, state: r.state, by: r.display_name, day: r.day, at: r.created_at, counted: r.counted, expected: round2(r.book - r.given + r.carry), given: r.given, carry: r.carry,
  diff: r.diff, reason: r.reason, first: r.first_counted, decided_by: r.decided_by,
});

// من يُقفل: الموظف النشط المربوط بصندوق وقسمه مفتوح. المدير لا يُقفل، والخزنتان خارج المرحلة الأولى
async function closers(env: Env): Promise<{ id: number; name: string; box: string }[]> {
  const { results } = await env.DB.prepare(`SELECT id, role, display_name, box_account, ${sectionsSql('users')} FROM users WHERE active = 1 AND role = 'rep' AND box_account IS NOT NULL ORDER BY id`)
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

async function stateFor(env: Env, box: string, snap: Snap) {
  const [last, given] = await Promise.all([lastRow(env, box), givenOf(env, box)]);
  return { ...stateOf(last, snap, given), last: last ? rowView(last) : null };
}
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
  const all = await Promise.all(who.map(async (u) => {
    const b = data.find((x) => x.id === u.box);
    if (!b || !isStaffBox(b)) return null;
    try {
      const { txns, balance } = (await boxSnap(env, b, 1, refresh)).data;
      const close = await stateFor(env, u.box, { txns, balance });
      const day = close.last?.day || '';
      const yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);
      return {
        ...u, close, moved: txns.some((t) => t.date === today),
        // بقي دون إقفال من يوم قبل اليوم. من لم يعدّ قط: ما تحرّك أمس وحده، فلا يُذكر كل صباح
        late: close.state === 'never' ? txns.some((t) => t.date === yesterday)
          : close.state === 'open' ? txns.some((t) => t.date > day && t.date < today) : ['changed', 'recount'].includes(close.state) && day < today,
      };
    } catch (e) {
      console.error('box close', e instanceof Error ? e.message : e);
      return null;
    }
  }));
  return all.filter((x): x is NonNullable<typeof x> => !!x);
}

// فروق تنتظر قرار المدير
export async function gapRows(env: Env) {
  const [{ results }, who] = await Promise.all([env.DB.prepare("SELECT * FROM cash_counts WHERE state = 'diff' ORDER BY id").all<Row>(), holders(env)]);
  return results.map((r) => ({ ...rowView(r), box: r.box, title: `صندوق ${who.get(r.box) || r.display_name || ''}`.trim() }));
}

// العدد في الرئيسية: للمدير الفروق، وللموظف إعادة عدّ طلبها المدير
export async function countCloses(env: Env, user: User): Promise<Response> {
  if (user.role === 'admin') return json({ n: (await env.DB.prepare("SELECT COUNT(*) AS n FROM cash_counts WHERE state = 'diff'").first<number>('n')) || 0 });
  const box = await linkedBox(env, user);
  return json({ n: box && (await lastRow(env, box))?.state === 'recount' ? 1 : 0 });
}

// ——— العدّ ———

// المجموع نفسه يُطلب مرتين فقط حين يظهر فرق: الأولى تعرضه، والثانية تحفظه مع السبب
export async function handleClose(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ request_id?: string; counted?: number; reason?: string; seen?: number }>(req);
  const id = str(b.request_id);
  if (user.role === 'admin') throw new HttpError(403, 'الموظف وحده يُقفل صندوقه.');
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
    const [names, waiting, incoming] = await Promise.all([
      holders(env),
      env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM cash_expenses WHERE box = ? AND state = 'waiting'").bind(box.id).first<number>('s'),
      env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM cash_handovers WHERE to_box = ? AND state = 'waiting'").bind(box.id).first<number>('s'),
    ]);
    const boxes = new Map((await listBoxes(env)).data.map((x) => [x.name, titleOf(x, names)]));
    const since = last && last.day < today ? last.day : '';
    const recent = txns.filter((t) => (since ? t.date > since : t.date === today));
    return json({
      ok: false, state: 'gap', diff, counted, expected: round2(base + carry), given, carry, waiting: round2(waiting || 0), incoming: round2(incoming || 0), today, changed: !!reason,
      moves: recent.slice(0, MAX_MOVES).map((t) => toMove(t, boxes)), more: recent.length > MAX_MOVES,
      // السبب المكتوب من قبل يُعرض إن بقي الفرق نفسه، وأول عدّ له سببه
      reason: !last ? 'أول عدّ للصندوق' : last.reason && last.state !== 'accepted' && zero(last.diff - diff) ? last.reason : '',
    });
  }

  const first = await env.DB.prepare("SELECT counted FROM cash_counts WHERE box = ? AND state = 'try' AND id > ? ORDER BY id LIMIT 1").bind(box.id, last?.id || 0).first<number>('counted');
  const state = diff ? 'diff' : 'match';
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE cash_counts SET state = 'replaced' WHERE box = ? AND state = 'diff'").bind(box.id),
      env.DB.prepare('INSERT INTO cash_counts (request_id, state, box, user_id, display_name, day, counted, book, given, carry, diff, reason, first_counted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, state, box.id, user.id, user.display_name, today, counted, balance, given, carry, diff, diff ? reason : null, first !== null && !zero(first - counted) ? first : null),
    ]);
  } catch (e) {
    // ضغطة مزدوجة: الأولى حُفظت
    const r = await repeated();
    if (r) return r;
    throw e;
  }
  await audit(env, user, 'cash_count', 'ok', box.id, `عدّ ${counted} / فرق ${diff}${diff ? ' / ' + reason : ''}`);
  if (diff) await notifyBoxGap(env, user, diff, reason);
  return json({ ok: true, state, diff });
}

// ——— قرار المدير في الفرق ———

export async function handleCloseDecide(req: Request, env: Env, user: User): Promise<Response> {
  const b = await readJson<{ id?: number; action?: string }>(req);
  if (user.role !== 'admin') throw new HttpError(403, 'القرار في الفرق للمدير وحده.');
  if (!Number.isInteger(b.id) || !['accept', 'recount'].includes(str(b.action))) throw new HttpError(400, 'طلب غير صالح.');
  const state = b.action === 'accept' ? 'accepted' : 'recount';
  const row = await env.DB.prepare("UPDATE cash_counts SET state = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ? AND state = 'diff' RETURNING *")
    .bind(state, user.display_name, b.id).first<Row>();
  if (!row) throw new HttpError(409, 'عُدّ هذا الصندوق من جديد، أو حُسم فرقه من قبل. حدّث القائمة.');
  await audit(env, user, 'cash_count.' + b.action, 'ok', row.box, `فرق ${row.diff} / ${row.display_name}`);
  // صاحب الصندوق الآن، ولو أقفله غيره من قبل
  const owner = (await closers(env)).find((c) => c.box === row.box)?.id;
  if (owner) await notifyBoxDecision(env, user, state, row.diff, owner);
  return json({ ok: true, state });
}
