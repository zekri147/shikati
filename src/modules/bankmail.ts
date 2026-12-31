// إشعارات بنك AGB بالبريد (بطلب ZEKRI وموافقته يوم 6/12/2026): بديل رسائل البنك القصيرة التي توقفت دالتها في زوهو.
// كل رسالة من البنك فيها ملف نصي (avis de crédit أو de débit) بسطر لكل عملية. سكربت غوغل في حساب ZEKRI
// (relay/agb-bank-mail.gs) يرسل نص الملف إلى ‎/api/bank/agb برمز سري (السر BANK_MAIL_KEY في كلاود فلير).
// - تحصيل الشيك (ENCAISSEMENT CHQ): إن طابق شيكاً واحداً «مودع في البنك» في AGB بالرقم والمبلغ معاً، حصّله التطبيق
//   آلياً (collectPayment في cashin.ts): الحالة «محصّل» وسطر «تحصيل آلي عبر رسالة AGB» بتاريخ العملية في البنك،
//   فيعامله التطبيق تأكيداً من البنك (لا تراجع). اختيار ZEKRI: آلي تماماً، وغير المطابق للمراجعة.
// - التحويل الوارد (Virt…): اقتراح فقط، يحصّله المدير بنفسه (اختيار ZEKRI)، لأن الاسم قد لا يطابق العميل.
// - العمولات وغيرها: تُحفظ للعرض فقط.
// لا إعادة تلقائية بعد طلب كتابة: انقطاع الرد يجعل الإشعار «unknown» حتى يحسمه المدير في «التحقق».
import type { Env, User } from '../env';
import { HttpError, json, readJson } from '../http';
import { audit } from '../audit';
import { timingSafeEqual } from '../crypto';
import { notifySafe } from '../push';
import { money as fmt } from '../notify';
import { getView, type Cheque, type ChequesView } from './cheques';
import { collectPayment, type Actor } from './cashin';
import { DEST, STATUS } from './constants';
import { TRANSFER_BANKS } from './transfer';

const MAX_NOTICES = 60;
const MAX_TEXT = 50_000;
// تحصيلات آلية في التشغيل الواحد، حتى يبقى الطلب قصيراً وعدد الطلبات إلى زوهو محدوداً. الباقي في التشغيل التالي
const AUTO_MAX = 8;
// ما ينتظر (شيك لم يُسجَّل إيداعه بعد مثلاً) يُعاد فحصه كل ساعة تقريباً، لمدة 60 يوماً من تاريخ العملية
const RECHECK = '-50 minutes';
const RECHECK_DAYS = '-60 days';

const BANK_ACTOR: Actor = { id: null, username: 'agb-mail', display_name: 'إشعار البنك' };

// ——— قراءة الملف النصي ———

export interface NoticeLine {
  line_no: number;
  direction: 'CT' | 'DT';
  kind: 'cheque' | 'transfer' | 'other';
  label: string;
  amount: number;
  value_date: string;
  cheque_number?: string;
  party?: string;
}
export interface ParsedNotice { ref: string; op_date: string; lines: NoticeLine[] }

// سطر العملية بعرض ثابت: الوصف (35 حرفاً، وبقيته في السطر التالي بعد «-»)، ثم CT أو DT، والمبلغ بفاصل آلاف
// مسافة لا تنكسر، والعملة، وتاريخ القيمة
const OP_RE = /^(.*?)\s+(CT|DT)\s+(\d[\d   ]*[.,]\d{2})\s+([A-Z]{3})\s+VALEUR\s+(\d{2})\/(\d{2})\/(\d{4})\s*$/;
const iso = (d: string, m: string, y: string) => `${y}-${m}-${d}`;

export function parseNotice(raw: string): ParsedNotice | null {
  const text = String(raw || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const op = text.match(/DATE OPERATION\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/);
  const ref = text.match(/REF\s*:\s*(\d{5,})/);
  if (!op || !ref) return null;
  const rows = text.split('\n');
  const lines: NoticeLine[] = [];
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i].match(OP_RE);
    if (!m) continue;
    // بقية الوصف في الأسطر التالية حتى السطر الفارغ، وأول «-» فيها علامة القطع
    let rest = '';
    for (let j = i + 1; j < rows.length && rows[j].trim() && !OP_RE.test(rows[j]); j++) rest += rows[j].trim().replace(/^-/, '');
    // المرجع يتكرر في عمود الوصف وعمود المرجع: «TL-1235763TL-1235763»
    const label = (m[1] + rest).replace(/\s+/g, ' ').trim().replace(/([A-Z]{2}-\d{7})\1/g, '$1');
    const amount = Number(m[3].replace(/[\s  ]/g, '').replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0 || m[4] !== 'DZD') continue;
    const line: NoticeLine = {
      line_no: lines.length, direction: m[2] as 'CT' | 'DT', kind: 'other', label: label.slice(0, 200),
      amount: Math.round(amount * 100) / 100, value_date: iso(m[5], m[6], m[7]),
    };
    if (line.direction === 'CT' && /^ENCAISSEMENT\s+CH(?:EQUE|Q)\s/i.test(label)) {
      const n = label.match(/[A-Z]{2}-+(\d{7})(?!\d)/);
      if (n) { line.kind = 'cheque'; line.cheque_number = n[1]; }
    } else if (line.direction === 'CT' && /^VIR/i.test(label)) {
      line.kind = 'transfer';
      const who = label.split(/donneur d'ordre\s*:/i)[1] ?? label.replace(/^VIR\S*\s*/i, '');
      line.party = who.replace(/\s+\d{5,}\s*$/, '').trim().slice(0, 120) || undefined;
    }
    lines.push(line);
  }
  return { ref: ref[1], op_date: iso(op[1], op[2], op[3]), lines };
}

// ——— الاستقبال من سكربت غوغل ———

export async function handleBankIngest(req: Request, env: Env): Promise<Response> {
  const key = String(env.BANK_MAIL_KEY || '');
  if (key.length < 32) throw new HttpError(503, 'استقبال إشعارات البنك غير مفعّل.');
  const auth = req.headers.get('Authorization') || '';
  const got = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!timingSafeEqual(got, key)) {
    await audit(env, null, 'bank.ingest', 'denied', null, 'رمز غير صحيح');
    throw new HttpError(401, 'غير مصرّح.');
  }
  const b = await readJson<{ notices?: { message_id?: unknown; text?: unknown }[] }>(req);
  const list = Array.isArray(b.notices) ? b.notices : [];
  if (list.length > MAX_NOTICES) throw new HttpError(400, `أكثر من ${MAX_NOTICES} إشعاراً في طلب واحد.`);

  let lines = 0, added = 0;
  const unparsed: string[] = [];
  for (const n of list) {
    const mid = String(n.message_id ?? '').slice(0, 64);
    const text = String(n.text ?? '');
    const p = text.length <= MAX_TEXT ? parseNotice(text) : null;
    if (!p || !p.lines.length) { unparsed.push(mid); continue; }
    lines += p.lines.length;
    const res = await env.DB.batch(p.lines.map((l) => env.DB.prepare(
      'INSERT OR IGNORE INTO bank_notices (ref, line_no, message_id, kind, direction, label, cheque_number, party, amount, op_date, value_date, state) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(p.ref, l.line_no, mid || null, l.kind, l.direction, l.label, l.cheque_number ?? null, l.party ?? null,
      l.amount, p.op_date, l.value_date, l.kind === 'other' ? 'info' : 'new')));
    added += res.reduce((s, r) => s + (r.meta.changes || 0), 0);
  }
  if (added || unparsed.length) {
    await audit(env, null, 'bank.ingest', unparsed.length ? 'error' : 'ok', null,
      `${list.length} إشعار، ${added} عملية جديدة${unparsed.length ? `، لم يُقرأ: ${unparsed.join(' ')}` : ''}`);
  }
  // المعالجة لا تُفشل الاستقبال: ما حُفظ يُعالج في التشغيل التالي إن تعذّرت الآن
  let result: ProcessResult | null = null;
  try { result = await processBankNotices(env); } catch (e) { console.error('bank process', e instanceof Error ? e.message : e); }
  return json({ ok: true, notices: list.length, lines, added, unparsed: unparsed.length, result });
}

// ——— المطابقة والتحصيل ———

interface Row {
  id: number; ref: string; kind: 'cheque' | 'transfer'; state: string; cheque_number: string | null; party: string | null;
  amount: number; op_date: string; payment_id: string | null; collected: number;
}
type Decision =
  | { act: 'collect'; c: Cheque }
  | { act: 'set'; state: 'already' | 'suggest' | 'review'; reason?: string; c?: Cheque; message?: string };

export interface ProcessResult { collected: number; already: number; review: number; suggest: number; waiting: number }

const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const showDate = (d?: string) => String(d || '').slice(0, 10).split('-').reverse().join('/');

function decideCheque(r: Row, view: ChequesView, collectedNow: Set<string>): Decision {
  const num = String(r.cheque_number || '');
  const withNum = view.all.filter((c) => !c.transfer && c.cheque_number === num);
  if (!withNum.length) {
    return { act: 'set', state: 'review', reason: 'nomatch', message: `لا شيك في التطبيق بالرقم ${num}. سجّله، أو تحقق من الرقم في الإشعار. يُعاد الفحص كل ساعة.` };
  }
  const exact = withNum.filter((c) => same(c.amount, r.amount));
  if (!exact.length) {
    const c = withNum[0];
    // المحصّل من قبل بمبلغ مختلف (فرق سنتيمات مثلاً): لا شيء يُحصَّل، لكن المبلغ في زوهو قد يكون خطأ
    if (c.status === STATUS.COLLECTED) {
      return { act: 'set', state: 'review', reason: 'mismatch', c, message: `شيك ${c.customer} محصّل من قبل، لكن مبلغه في زوهو ${fmt(c.amount)} والبنك حصّل ${fmt(r.amount)}. صحّح المبلغ في زوهو إن كان خطأ، ثم أغلقه.` };
    }
    return { act: 'set', state: 'review', reason: 'mismatch', c, message: `الرقم يطابق شيك ${c.customer} لكن مبلغه ${fmt(c.amount)}، والبنك حصّل ${fmt(r.amount)}. لم يُحصَّل.` };
  }
  const dep = exact.filter((c) => c.status === STATUS.DEPOSITED && c.destination === DEST.AGB && !collectedNow.has(c.id));
  if (dep.length === 1) return { act: 'collect', c: dep[0] };
  if (dep.length > 1) {
    return { act: 'set', state: 'review', reason: 'ambiguous', message: `${dep.length} شيكات مودعة بالرقم والمبلغ نفسيهما. حصّل الصحيح منها بنفسك.` };
  }
  const col = exact.find((c) => c.status === STATUS.COLLECTED || collectedNow.has(c.id));
  if (col) return { act: 'set', state: 'already', c: col, message: 'محصّل من قبل.' };
  const hand = exact.find((c) => c.status === STATUS.IN_HAND);
  if (hand) {
    return { act: 'set', state: 'review', reason: 'not_deposited', c: hand, message: `البنك حصّله، وهو «${STATUS.IN_HAND}» في زوهو. سجّل إيداعه في AGB، فيُحصَّل آلياً بعدها.` };
  }
  const c = exact[0];
  return { act: 'set', state: 'review', reason: 'status', c, message: `حالة الشيك «${c.status || 'فارغة'}»${c.destination && c.destination !== DEST.AGB ? ` ووجهته ${c.destination}` : ''}. راجعه في زوهو.` };
}

function decideTransfer(r: Row, view: ChequesView): Decision {
  // اقتراح سابق حصّله المدير: يختفي من «بانتظار التحصيل»، وسجله في جدول التحصيل
  if (r.collected) return { act: 'set', state: 'already', message: 'حصّله المدير.' };
  const agb = TRANSFER_BANKS.AGB.label;
  const cands = view.agb_pending_collection.items.filter((c) => c.transfer === agb && same(c.amount, r.amount));
  if (cands.length === 1) {
    const c = cands[0];
    return { act: 'set', state: 'suggest', c, message: `يطابق تحويل ${c.customer} بالمبلغ. حصّله من «بانتظار التحصيل» بعد التأكد.` };
  }
  if (cands.length > 1) return { act: 'set', state: 'review', reason: 'ambiguous', message: `${cands.length} تحويلات تنتظر التحصيل بالمبلغ نفسه. حصّل الصحيح منها بنفسك.` };
  return { act: 'set', state: 'review', reason: 'nomatch', message: 'لا تحويل في AGB ينتظر التحصيل بهذا المبلغ. سجّله من «تحويل بنكي»، أو أغلقه إن لم يكن من زبون. يُعاد الفحص كل ساعة.' };
}

export async function processBankNotices(env: Env): Promise<ProcessResult> {
  const result: ProcessResult = { collected: 0, already: 0, review: 0, suggest: 0, waiting: 0 };
  // تحصيل منقطع حسمه المدير في «التحقق»: «وُجد في زوهو» يغلق الإشعار، و«لم يُنشأ» يعيده للمعالجة
  await env.DB.prepare(
    "UPDATE bank_notices SET state = 'done', handled_at = datetime('now') WHERE state = 'unknown' AND payment_id IN (SELECT payment_id FROM collections WHERE state = 'done')",
  ).run();
  await env.DB.prepare(
    "UPDATE bank_notices SET state = 'new', checked_at = NULL WHERE state = 'unknown' AND payment_id IN (SELECT payment_id FROM collections WHERE state = 'failed')",
  ).run();

  const { results } = await env.DB.prepare(
    "SELECT id, ref, kind, state, cheque_number, party, amount, op_date, payment_id, EXISTS (SELECT 1 FROM collections c WHERE c.payment_id = bank_notices.payment_id AND c.state = 'done') AS collected FROM bank_notices WHERE kind IN ('cheque', 'transfer') AND " +
    "(state = 'new' OR (state IN ('review', 'suggest') AND COALESCE(reason, '') != 'failed' AND op_date >= date('now', ?) " +
    "AND (checked_at IS NULL OR checked_at < datetime('now', ?)))) ORDER BY op_date, id LIMIT 60",
  ).bind(RECHECK_DAYS, RECHECK).all<Row>();
  if (!results.length) return result;

  const view = await getView(env, false);
  const collectedNow = new Set<string>();
  const collected: { customer: string; amount: number }[] = [];
  let newReview = 0;
  // ما لا يُحصَّل يُحفظ معاً باستعلام واحد: قد تنتظر عشرات الإشعارات، ولكل تشغيل حد من الاستعلامات.
  // ويُحفظ قبل كل تحصيل، فلا يضيع إن توقف التشغيل في وسطه
  let held: Record<string, unknown>[] = [];
  const hold = (r: Row, state: string, reason: string | null, c: { id?: string; customer?: string } | undefined, message: string | null) =>
    held.push({ id: r.id, state, reason, pid: c?.id ?? null, customer: c?.customer ?? null, message });
  const saveHeld = async () => {
    if (!held.length) return;
    const rows = JSON.stringify(held);
    held = [];
    await env.DB.prepare(
      "UPDATE bank_notices SET state = j.v->>'state', reason = j.v->>'reason', payment_id = COALESCE(j.v->>'pid', payment_id), customer = COALESCE(j.v->>'customer', customer), message = j.v->>'message', " +
      "checked_at = datetime('now'), handled_at = CASE WHEN j.v->>'state' IN ('done', 'already') THEN datetime('now') ELSE handled_at END FROM (SELECT value AS v FROM json_each(?)) j WHERE bank_notices.id = j.v->>'id'",
    ).bind(rows).run();
  };
  const save = async (...x: Parameters<typeof hold>) => { hold(...x); await saveHeld(); };

  let auto = 0;
  for (const r of results) {
    const d = r.kind === 'cheque' ? decideCheque(r, view, collectedNow) : decideTransfer(r, view);
    if (d.act === 'set') {
      hold(r, d.state, d.reason ?? null, d.c, d.message ?? null);
      if (d.state === 'review') { result.review++; if (r.state === 'new') newReview++; }
      else if (d.state === 'already') result.already++;
      else result.suggest++;
      continue;
    }
    if (auto >= AUTO_MAX) { result.waiting++; continue; }
    auto++;
    await saveHeld();
    const out = await collectPayment(env, BANK_ACTOR, d.c.id, r.op_date, { ref: r.ref, opDate: r.op_date });
    if (out.error) console.error('bank collect', out.error instanceof Error ? out.error.message : out.error);
    if (out.state === 'done') {
      collectedNow.add(d.c.id);
      collected.push({ customer: d.c.customer, amount: d.c.amount });
      result.collected++;
      await save(r, 'done', null, d.c, `حُصّل آلياً بتاريخ ${showDate(r.op_date)}.`);
    } else if (out.already) {
      result.already++;
      await save(r, 'already', null, d.c, 'محصّل من قبل.');
    } else if (out.state === 'unknown') {
      // لا إعادة: يحسمه المدير في «التحقق»، ثم يغلقه التشغيل التالي أو يعيده
      await save(r, 'unknown', null, d.c, out.message);
      newReview++;
    } else if (out.state === 'locked') {
      // تحصيل يدوي أو تشغيل آخر قيد التنفيذ الآن، أو تحصيل سابق منقطع: يُنظر فيه في التشغيل التالي
      await save(r, r.state === 'new' ? 'new' : r.state, null, d.c, out.message);
      result.waiting++;
    } else {
      await save(r, 'review', 'failed', d.c, out.message);
      result.review++;
      newReview++;
    }
  }

  await saveHeld();

  if (!collected.length && !newReview) return result;
  const admins = (await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all<{ id: number }>()).results.map((u) => u.id);
  if (collected.length) {
    const total = collected.reduce((s, c) => s + c.amount, 0);
    await notifySafe(env, admins, {
      title: 'تحصيل من إشعار البنك',
      body: collected.length === 1
        ? `حُصّل شيك ${collected[0].customer} بمبلغ ${fmt(total)} في AGB.`
        : `حُصّلت ${collected.length} شيكات مجموعها ${fmt(total)} في AGB.`,
      url: '/#cheques', tag: 'bank-collect',
    });
  }
  if (newReview) {
    await notifySafe(env, admins, {
      title: 'إشعار من البنك يحتاج مراجعتك',
      body: newReview === 1 ? 'عملية من إشعارات AGB لم تُحصَّل آلياً. راجعها في «الإدارة»، ثم «التحقق».' : `${newReview} عمليات من إشعارات AGB لم تُحصَّل آلياً. راجعها في «الإدارة»، ثم «التحقق».`,
      url: '/#admin/verify', tag: 'bank-review',
    });
  }
  return result;
}

// ——— للمدير: القائمة والحسم ———

export async function listBankNotices(env: Env): Promise<Response> {
  const cols = 'id, ref, kind, label, cheque_number, party, amount, op_date, state, reason, payment_id, customer, message, received_at, handled_at';
  const open = await env.DB.prepare(
    `SELECT ${cols} FROM bank_notices WHERE state IN ('review', 'unknown', 'suggest') ORDER BY op_date DESC, id DESC LIMIT 100`,
  ).all();
  const recent = await env.DB.prepare(
    `SELECT ${cols} FROM bank_notices WHERE state IN ('done', 'already', 'closed') ORDER BY COALESCE(handled_at, received_at) DESC, id DESC LIMIT 40`,
  ).all();
  const last = await env.DB.prepare('SELECT MAX(received_at) AS at, MAX(op_date) AS op FROM bank_notices').first<{ at: string | null; op: string | null }>();
  const month = await env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM bank_notices WHERE state = 'done' AND op_date >= date('now', 'start of month')",
  ).first<{ n: number; total: number }>();
  return json({
    configured: String(env.BANK_MAIL_KEY || '').length >= 32,
    last_received: last?.at || null, last_op: last?.op || null,
    month: { count: month?.n || 0, total: month?.total || 0 },
    open: open.results, recent: recent.results,
  });
}

// «أعد الفحص» يعيده للمعالجة الآن، و«أغلقه» يخرجه من القائمة بعد أن راجعه المدير. في قاعدة التطبيق وحدها
export async function actOnBankNotice(req: Request, env: Env, admin: User): Promise<Response> {
  const b = await readJson<{ id?: unknown; action?: unknown }>(req);
  const id = Number(b.id);
  const action = String(b.action || '');
  if (!Number.isInteger(id) || id <= 0 || !['recheck', 'close'].includes(action)) throw new HttpError(400, 'طلب غير صالح.');
  const res = action === 'close'
    ? await env.DB.prepare("UPDATE bank_notices SET state = 'closed', message = ?, handled_at = datetime('now') WHERE id = ? AND state IN ('review', 'suggest')")
      .bind(`أغلقه ${admin.display_name}.`, id).run()
    : await env.DB.prepare("UPDATE bank_notices SET state = 'new', reason = NULL, checked_at = NULL WHERE id = ? AND state IN ('review', 'suggest')")
      .bind(id).run();
  if (!res.meta.changes) throw new HttpError(409, 'تغيّرت حالة هذا الإشعار. حدّث الصفحة.');
  await audit(env, admin, `bank.${action}`, 'ok', String(id), null);
  const result = action === 'recheck' ? await processBankNotices(env) : null;
  return json({ ok: true, result });
}

// تاريخ إشعار البنك لما ينتظر التحصيل: التحويل المقترح، والشيك الذي لم يُحصَّل آلياً. للمدير في «بانتظار التحصيل»
export async function bankSeen(env: Env): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(
    "SELECT payment_id, MAX(op_date) AS d FROM bank_notices WHERE state IN ('suggest', 'review', 'unknown') AND payment_id IS NOT NULL GROUP BY payment_id",
  ).all<{ payment_id: string; d: string }>();
  return new Map(results.map((r) => [r.payment_id, r.d]));
}
