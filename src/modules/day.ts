// «نشاط اليوم» للمدير (29/12/2026): ما سجّله كل موظف في يوم واحد، وما وصل من الزبائن في أيام أسبوعه.
// من سجلات العمليات في قاعدة التطبيق وحدها: لا طلب إلى زوهو، فلا يظهر ما سُجّل في زوهو مباشرة.
// ما رُفض أو حُذف لا يُعدّ، والتراجع والتعديل في قسمهما من سجل العمليات.
import type { Env } from '../env';
import { HttpError, json } from '../http';
import { todayAlgiers } from './constants';

// الوقت في القاعدة بتوقيت غرينتش، والجزائر تسبقه بساعة طول السنة
const LOCAL = "date(started_at, '+1 hour')";
const FROM = "datetime(?1, '-1 hour')";
const TO = "datetime(?1, '+23 hours')";
const LIVE = "state IN ('done', 'unknown', 'pending', 'waiting')";

// in: وصل من زبون    bank: إلى البنك أو تحصيل    out: خرج من مال الشركة    move: بين الصناديق
type Flow = 'in' | 'bank' | 'out' | 'move';
const SOURCES: { kind: string; flow: Flow; table: string; party: string; ref: string; place: string }[] = [
  { kind: 'register', flow: 'in', table: 'registrations', party: 'customer', ref: 'cheque_number', place: 'NULL' },
  { kind: 'transfer', flow: 'in', table: 'transfers', party: 'customer', ref: 'NULL', place: 'bank' },
  { kind: 'cash_receipt', flow: 'in', table: 'cash_receipts', party: 'customer', ref: 'NULL', place: 'NULL' },
  { kind: 'deposit', flow: 'bank', table: 'deposits', party: 'customer', ref: 'cheque_number', place: "CASE WHEN state != 'done' THEN NULL WHEN message LIKE '%للرستمية%' OR message LIKE '%التسليم%' THEN 'ROSTOMIA' ELSE 'AGB' END" },
  { kind: 'collect', flow: 'bank', table: 'collections', party: 'customer', ref: 'cheque_number', place: 'NULL' },
  // المظهّر شيك زبون سُلّم لمورد: لم يخرج من البنك ولا من الصندوق، لكنه دفع للمورد
  { kind: 'endorse', flow: 'out', table: 'endorsements', party: 'vendor', ref: 'cheque_number', place: 'NULL' },
  { kind: 'outcheque', flow: 'out', table: 'out_cheques', party: 'vendor', ref: 'cheque_number', place: 'bank' },
  { kind: 'vendor_transfer', flow: 'out', table: 'vendor_transfers', party: 'vendor', ref: 'NULL', place: 'bank' },
  { kind: 'duty_cheque', flow: 'out', table: 'duty_cheques', party: 'char(8296) || kind || char(8297)', ref: 'cheque_number', place: 'bank' },
  { kind: 'cash_expense', flow: 'out', table: 'cash_expenses', party: "char(8296) || kind || char(8297) || CASE WHEN note != '' THEN '، ' || note ELSE '' END", ref: 'NULL', place: 'NULL' },
  { kind: 'cash_handover', flow: 'move', table: 'cash_handovers', party: "char(8296) || from_name || char(8297) || ' إلى ' || char(8296) || to_name || char(8297)", ref: 'NULL', place: 'NULL' },
];

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
// الأسبوع من السبت إلى الجمعة
const weekStart = (iso: string) => addDays(iso, -((new Date(iso + 'T12:00:00Z').getUTCDay() + 1) % 7));

interface Op { kind: string; flow: Flow; at: string; user_id: number | null; who: string | null; party: string | null; ref: string | null; place: string | null; amount: number | null; state: string }

export async function handleDay(req: Request, env: Env): Promise<Response> {
  const today = todayAlgiers();
  const date = new URL(req.url).searchParams.get('date') || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || date > today) throw new HttpError(400, 'اختر يوماً لا يكون بعد اليوم.');
  const start = weekStart(date);

  const [day, week, fixes, users] = await Promise.all([
    env.DB.batch<Op>(SOURCES.map((s) => env.DB.prepare(
      `SELECT '${s.kind}' AS kind, '${s.flow}' AS flow, started_at AS at, user_id, display_name AS who, ${s.party} AS party, ${s.ref} AS ref, ${s.place} AS place, amount, state ` +
      `FROM ${s.table} WHERE started_at >= ${FROM} AND started_at < ${TO} AND ${LIVE} ORDER BY started_at DESC LIMIT 300`,
    ).bind(date))),
    env.DB.prepare(
      `SELECT d, SUM(amount) AS total FROM (${SOURCES.filter((s) => s.flow === 'in').map((s) =>
        `SELECT ${LOCAL} AS d, amount FROM ${s.table} WHERE state = 'done' AND started_at >= ${FROM} AND started_at < datetime(?1, '+167 hours')`).join(' UNION ALL ')}) GROUP BY d`,
    ).bind(start).all<{ d: string; total: number }>(),
    env.DB.prepare(
      'SELECT a.at, a.action, a.details, a.user_id, COALESCE(u.display_name, a.username) AS who FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ' +
      `WHERE a.at >= ${FROM} AND a.at < ${TO} AND a.result = 'ok' AND (a.action LIKE 'undo.%' OR a.action IN ('edit', 'edit.outcheque', 'stuck.resolve', 'cash_handover.refuse', 'cash_expense.refuse')) ORDER BY a.id DESC LIMIT 100`,
    ).bind(date).all(),
    env.DB.prepare("SELECT id, display_name FROM users WHERE active = 1 AND role = 'rep' ORDER BY display_name").all<{ id: number; display_name: string }>(),
  ]);

  const ops = day.flatMap((r) => r.results || []).sort((a, b) => (a.at < b.at ? 1 : -1));
  const names = new Map(users.results.map((u) => [u.id, u.display_name]));
  const busy = new Set(ops.map((o) => o.user_id));
  const totals = new Map(week.results.map((w) => [w.d, w.total]));
  return json({
    date, today,
    week: Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => ({ date: d, total: Math.round((totals.get(d) || 0) * 100) / 100 })),
    // الاسم الحالي للموظف إن غيّره المدير بعد العملية
    ops: ops.map((o) => ({ ...o, who: (o.user_id !== null && names.get(o.user_id)) || o.who || '—' })),
    fixes: fixes.results,
    idle: users.results.filter((u) => !busy.has(u.id)).map((u) => u.display_name),
  });
}
