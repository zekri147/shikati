// العمليات «بانتظار التحقق» للمدير (بطلب ZEKRI يوم 24/11/2026، بعد المراجعة الشاملة):
// كل كتابة في زوهو لها سجل في القاعدة هو أيضاً قفلها. إن انقطع الرد بعد الإرسال صار السجل «unknown»،
// وإن توقف الخادم وسط الطلب بقي «pending». في الحالتين يبقى القفل حتى يحسمه المدير بعد التحقق في زوهو.
// قبل هذا كان للإيداع وحده زر تحرير، فبقي التسجيل والتظهير وشيك المورد والتحويل مقفلة دون طريق.
// في قاعدة التطبيق وحدها: لا طلب إلى زوهو، ولا إعادة لأي كتابة.
import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { CACHE_KEY } from './constants';
import { settleOutOp } from './outedit';
import { settleRec } from './boxreconcile';
import { SALARY } from './salary';

// القفل «قيد التنفيذ» أقدم من هذا يُعامل كالمنقطع، كما في الإيداع
const STALE_PENDING_SEC = 300;
const STALE = `-${STALE_PENDING_SEC} seconds`;

type Kind = 'deposit' | 'collect' | 'register' | 'endorse' | 'outcheque' | 'transfer' | 'vendor_transfer' | 'cash_receipt' | 'cash_handover' | 'cash_expense' | 'duty_cheque' | 'out_op' | 'box_reconcile';

interface KindDef {
  table: string;
  key: string;
  label: string;
  // ما يتحقق منه المدير في زوهو قبل الحسم
  check: string;
  // الأعمدة الموحّدة للعرض
  select: string;
  // «أُنشئ في زوهو» ممكن؟ الإيداع لا: سجله المنتهي يحتاج معرّف المعاملة البنكية
  canDone: boolean;
  // نص الجوابين حين لا يصف «وُجد» و«لم يُنشأ» العملية
  yes?: string;
  no?: string;
}

const KINDS: Record<Kind, KindDef> = {
  deposit: {
    table: 'deposits', key: 'payment_id', label: 'إيداع', canDone: false,
    check: 'افتح الدفعة في زوهو: هل لها إيداع في البنك؟ حرّر القفل فقط إن لم يُنشأ، أو بعد تصحيحه يدوياً.',
    select: "payment_id AS key, display_name, customer AS party, cheque_number AS ref, amount, message, state, started_at, payment_id",
  },
  // التحصيل اليدوي أو التراجع عنه: الحالة في زوهو تقول ما حدث
  collect: {
    table: 'collections', key: 'payment_id', label: 'تحصيل يدوي', canDone: true,
    check: 'افتح الشيك في زوهو: إن كانت حالته «محصّل» فاختر «وُجد في زوهو»، وإن كانت «مودع في البنك» فحرّر القفل.',
    select: "payment_id AS key, display_name, customer AS party, cheque_number AS ref, amount, message, state, started_at, payment_id",
  },
  register: {
    table: 'registrations', key: 'request_id', label: 'تسجيل شيك', canDone: true,
    check: 'ابحث في دفعات الزبون في زوهو عن رقم الشيك: هل أُنشئت الدفعة؟',
    select: "request_id AS key, display_name, customer AS party, cheque_number AS ref, amount, message, state, started_at, payment_id",
  },
  endorse: {
    table: 'endorsements', key: 'payment_id', label: 'تظهير لمورد', canDone: true,
    check: 'ابحث في دفعات المورد في زوهو عن رقم الشيك والمبلغ: هل أُنشئت دفعة المورد؟ وهل حالة الشيك «سُلّم للمورد»؟',
    select: "payment_id AS key, display_name, vendor AS party, cheque_number AS ref, amount, message, state, started_at, payment_id",
  },
  outcheque: {
    table: 'out_cheques', key: 'request_id', label: 'شيك لمورد', canDone: true,
    check: 'ابحث في دفعات المورد في زوهو عن رقم الشيك: هل أُنشئت الدفعة؟',
    select: "request_id AS key, display_name, vendor AS party, cheque_number AS ref, amount, message, state, started_at, vendor_payment_id AS payment_id",
  },
  transfer: {
    table: 'transfers', key: 'request_id', label: 'تحويل من زبون', canDone: true,
    check: 'ابحث في دفعات الزبون في زوهو عن التحويل بالمبلغ والتاريخ والمرجع: هل أُنشئت الدفعة؟ وهل لها إيداع في البنك؟ (تحويل الرستمية يُسجَّل في حسابها مباشرة دون إيداع.) إن بقيت في الحوزة دون إيداع فاحذفها أو أودعها في زوهو قبل الحسم.',
    select: "request_id AS key, display_name, customer AS party, reference AS ref, amount, message, state, started_at, payment_id",
  },
  vendor_transfer: {
    table: 'vendor_transfers', key: 'request_id', label: 'تحويل لمورد', canDone: true,
    check: 'ابحث في دفعات المورد في زوهو عن التحويل بالمبلغ والتاريخ والمرجع: هل أُنشئت الدفعة؟',
    select: "request_id AS key, display_name, vendor AS party, reference AS ref, amount, message, state, started_at, payment_id",
  },
  cash_receipt: {
    table: 'cash_receipts', key: 'request_id', label: 'قبض نقدي', canDone: true,
    check: 'ابحث في دفعات الزبون في زوهو عن دفعة نقدية بهذا المبلغ وهذا اليوم في صندوق الموظف: هل أُنشئت؟',
    select: "request_id AS key, display_name, customer AS party, NULL AS ref, amount, message, state, started_at, payment_id",
  },
  cash_handover: {
    table: 'cash_handovers', key: 'request_id', label: 'تسليم نقد', canDone: true,
    check: 'ابحث في حركات الصندوق في زوهو عن تحويل بهذا المبلغ في هذا اليوم: هل أُنشئ؟ إن لم يُنشأ، يُسجَّل التسليم من جديد.',
    select: "request_id AS key, display_name, char(8296) || from_name || char(8297) || ' ← ' || char(8296) || to_name || char(8297) AS party, NULL AS ref, amount, message, state, started_at, txn_id AS payment_id",
  },
  cash_expense: {
    table: 'cash_expenses', key: 'request_id', label: 'مصروف نقدي', canDone: true,
    check: 'ابحث في حركات الصندوق في زوهو عن مصروف بهذا المبلغ في هذا اليوم: هل أُنشئ؟ إن وُجد فأضف صورة الوصل هناك. وإن لم يُنشأ، يسجّله الموظف من جديد.',
    select: "request_id AS key, display_name, box_name || '، ' || char(8296) || kind || char(8297) AS party, NULL AS ref, amount, message, state, started_at, expense_id AS payment_id, " +
      `CASE WHEN to_account IS NOT NULL THEN 'مصروف شخصي' WHEN account_id = '${SALARY.account}' OR count_id IS NOT NULL THEN 'راتب' END AS label, ` +
      `CASE WHEN to_account IS NOT NULL THEN 'ابحث في حركات الصندوق في زوهو عن تحويل إلى حساب الشريك بهذا المبلغ في هذا اليوم: هل أُنشئ؟ إن لم يُنشأ، يسجّله الموظف من جديد.' ` +
      `WHEN account_id = '${SALARY.account}' OR count_id IS NOT NULL THEN 'ابحث في حركات الصندوق في زوهو عن مصروف راتب بهذا المبلغ في هذا اليوم: هل أُنشئ؟ إن لم يُنشأ، يسجّله الموظف من جديد.' END AS "check"`,
  },
  duty_cheque: {
    table: 'duty_cheques', key: 'request_id', label: 'شيك ضرائب أو كناس', canDone: true,
    check: 'ابحث في مصاريف البنك في زوهو عن رقم الشيك في المرجع: هل أُنشئ المصروف؟ إن وُجد فأضف صورة الشيك هناك.',
    select: "request_id AS key, display_name, char(8296) || kind || char(8297) AS party, cheque_number AS ref, amount, message, state, started_at, expense_id AS payment_id",
  },
  // يحسمها التطبيق وحده بعد دقائق بقراءة زوهو. تبقى هنا إن تعذّرت القراءة
  box_reconcile: {
    table: 'box_reconciliations', key: 'key', label: 'مطابقة صندوق', canDone: true, yes: 'تمّت في زوهو', no: 'لم تتم',
    check: 'يتحقق منها التطبيق وحده كل ساعة. إن بقيت، فافتح مطابقات الصندوق في زوهو.',
    select: "key, display_name, 'صندوق ' || display_name AS party, NULL AS ref, closing AS amount, message, state, started_at, NULL AS payment_id, " +
      "CASE op WHEN 'undo' THEN 'تراجع عن مطابقة صندوق' ELSE 'مطابقة صندوق' END AS label, " +
      "'يتحقق منها التطبيق وحده كل ساعة. إن بقيت، فافتح مطابقات الصندوق في زوهو: ' || CASE op WHEN 'undo' THEN 'هل اختفت المطابقة التي تنتهي يوم ' ELSE 'هل فيها مطابقة مكتملة تنتهي يوم ' END || char(8294) || strftime('%d/%m/%Y', end_date) || char(8297) || '؟' AS \"check\"",
  },
  // تعديل شيك الشركة الصادر أو حذفه: العنوان وما يُتحقق منه حسب العملية
  out_op: {
    table: 'out_cheque_ops', key: 'payment_id', label: 'شيك صادر', canDone: true, yes: 'تمّت العملية في زوهو', no: 'لم تتم',
    check: 'افتح دفعات المورد في زوهو وتحقق من الشيك.',
    select: "payment_id AS key, display_name, vendor AS party, cheque_number AS ref, amount, message, state, started_at, payment_id, " +
      "CASE kind WHEN 'delete' THEN 'حذف شيك صادر' ELSE 'تعديل شيك صادر' END AS label, " +
      "CASE kind WHEN 'delete' THEN 'افتح دفعات المورد في زوهو: هل اختفت دفعة هذا الشيك؟ إن اختفت فقد تمّ الحذف.' " +
      "ELSE 'افتح دفعة هذا الشيك في زوهو: هل صارت بالقيم الجديدة؟ التعديل المطلوب: ' || COALESCE(summary, 'غير معروف') END AS \"check\"",
  },
};

const WHERE = "(state = 'unknown' OR (state = 'pending' AND started_at < datetime('now', ?)))";

interface Row {
  key: string; display_name: string | null; party: string | null; ref: string | null; amount: number | null;
  message: string | null; state: string; started_at: string; payment_id: string | null;
  label?: string; check?: string;
}

// العدد وحده، لملخص المدير الصباحي
export async function countStuck(env: Env): Promise<number> {
  const each = Object.values(KINDS).map((d) => `(SELECT COUNT(*) FROM ${d.table} WHERE ${WHERE.replace('?', '?1')})`);
  return (await env.DB.prepare(`SELECT ${each.join(' + ')} AS n`).bind(STALE).first<number>('n')) || 0;
}

export async function listStuck(env: Env): Promise<Response> {
  const items: (Row & { kind: Kind; label: string; check: string; can_done: boolean; yes: string; no: string })[] = [];
  for (const [kind, d] of Object.entries(KINDS) as [Kind, KindDef][]) {
    const { results } = await env.DB.prepare(`SELECT ${d.select} FROM ${d.table} WHERE ${WHERE} ORDER BY started_at DESC LIMIT 50`)
      .bind(STALE).all<Row>();
    for (const r of results || []) {
      items.push({ ...r, kind, label: r.label || d.label, check: r.check || d.check, can_done: d.canDone, yes: d.yes || 'وُجد في زوهو', no: d.no || 'لم يُنشأ' });
    }
  }
  items.sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
  return json({ items });
}

// الحسم: «لم يُنشأ شيء» يحرّر القفل فتصح محاولة جديدة، و«أُنشئ في زوهو» يغلقه كعملية تمت فيبقى الشيك محمياً من التكرار
export async function resolveStuck(req: Request, env: Env, admin: User): Promise<Response> {
  const b = await readJson<{ kind?: string; key?: string; outcome?: string }>(req);
  const kind = String(b.kind || '') as Kind;
  const d = KINDS[kind];
  const key = String(b.key || '');
  const outcome = String(b.outcome || '');
  if (!d || !/^[A-Za-z0-9_-]{6,64}$/.test(key)) throw new HttpError(400, 'طلب غير صالح.');
  if (outcome !== 'failed' && !(outcome === 'done' && d.canDone)) throw new HttpError(400, 'طلب غير صالح.');

  const note = outcome === 'done'
    ? `حسمه ${admin.display_name}: ${d.yes || 'وُجد في زوهو'}.`
    : `حسمه ${admin.display_name}: ${d.no || 'لم يُنشأ'} في زوهو، فحُرّر القفل.`;
  // الإيداع: حذف السجل كما كان التحرير من قبل. الباقي: تغيير الحالة مع بقاء السجل للتاريخ
  const res = kind === 'deposit'
    ? await env.DB.prepare(`DELETE FROM deposits WHERE payment_id = ? AND ${WHERE}`).bind(key, STALE).run()
    : await env.DB.prepare(`UPDATE ${d.table} SET state = ?, message = ?, finished_at = datetime('now') WHERE ${d.key} = ? AND ${WHERE}`)
      .bind(outcome, note, key, STALE).run();
  if (!res.meta.changes) throw new HttpError(409, 'لم تعد هذه العملية بانتظار التحقق. حدّث الصفحة.');
  if (kind === 'box_reconcile') await settleRec(env, key);
  if (kind === 'out_op') await settleOutOp(env, key, outcome as 'done' | 'failed');
  await env.DB.prepare('DELETE FROM cache WHERE key = ?').bind(CACHE_KEY).run();
  await audit(env, admin, kind === 'deposit' ? 'deposit.release' : 'stuck.resolve', 'ok', `${d.table} / ${key}`, `${outcome}: ${note}`);
  return json({ ok: true });
}
