// قائمة الصندوق الواحدة (28/12/2026، بقرار ZEKRI): حركات زوهو، وعمليات التطبيق مطابقةً بها برقم الحركة.
// كل سطر يُلمس: عملية التطبيق تفتح بطاقتها (الصورة والحذف)، وحركة زوهو تفتح تفاصيلها للقراءة.
import { useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Clock } from 'lucide-react';
import { Amount, Num } from '@/components/ltr';
import { ASK_BOX, Money, PLAIN_LI, PLAIN_ROW } from '@/components/plain';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { fmtAmount, fmtDate, fmtDateTime, iso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { KV } from '@/features/cheques/pickers';
import { ExpenseCard, kindOf, type Expense } from './expense';
import { HandoverCard, type Handover } from './handover';
import { ReceiptCard, type Receipt } from './receipt';

export type Move = { id: string; date: string; in: boolean; amount: number; kind: string; type: string; what: string; note: string; balance: number; lock?: boolean };
export type Ops = { receipts: Receipt[]; handovers: Handover[]; expenses: Expense[] };
type Op = { kind: 'receipt'; x: Receipt } | { kind: 'handover'; x: Handover } | { kind: 'expense'; x: Expense };
// in: دخل أو خرج، أو null لما لم يغيّر الرصيد. at وtime: وقت التسجيل من التطبيق، وزوهو لا يعطي إلا اليوم
export type Entry = { key: string; date: string; at: string; in: boolean | null; title: string; sub: string; time: string; amount: number; badge?: string; warn?: boolean; op?: Op; move?: Move };

// اليوم بتوقيت الجزائر، من وقت التسجيل بالتوقيت العالمي
const dayOf = (at: string) => new Date(at.replace(' ', 'T') + 'Z').toLocaleDateString('en-CA', { timeZone: 'Africa/Algiers' });
const clock = (at: string) => fmtDateTime(at).split(' ')[1] || '';
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
// المصروف الشخصي تحويل في زوهو
const moveKind = (op: Op) => (op.kind === 'receipt' ? 'customer_payment' : op.kind === 'handover' || op.x.personal ? 'transfer_fund' : 'expense');
const startOf = (op: Op) => (op.kind === 'receipt' ? op.x.started_at : op.x.at);
const dateOf = (op: Op) => op.x.date || dayOf(startOf(op));
// التسليم يُسجَّل في زوهو حين يؤكَّد، وقد يكون ذلك في يوم بعده: وقته وقت التأكيد. وما حسمه المدير في يوم آخر يبقى بوقت تسليمه
const whenOf = (op: Op) => (op.kind === 'handover' && op.x.state === 'done' && op.x.done_at && dayOf(op.x.done_at) === op.x.date ? op.x.done_at : startOf(op));
const txnOf = (op: Op) => (op.kind === 'receipt' ? op.x.payment_id : op.x.txn);

// بكلام الموظف عن صندوقه، وباسم العملية للمدير
function opText(op: Op, admin: boolean): { title: string; sub: string; in: boolean } {
  if (op.kind === 'receipt') return { title: `${admin ? 'قبض' : 'قبضت'} من ${op.x.customer}`, sub: '', in: true };
  // نقص في العدّ سُجّل على صاحبه
  if (op.kind === 'expense' && op.x.gap) return { title: op.x.personal ? 'مصروف شخصي' : admin ? 'من راتبه' : 'من راتبك', sub: 'من الفرق', in: false };
  if (op.kind === 'expense') return { title: op.x.personal ? (admin ? 'مصروف شخصي' : 'مصروفي الشخصي') : op.x.salary ? (admin ? op.x.kind : `دفعت ${op.x.kind}`) : `${admin ? 'مصروف' : 'صرفت'}: ${iso(op.x.kind)}`, sub: op.x.note, in: false };
  const h = op.x;
  if (h.dir === 'in') return { title: `${h.account ? 'تحويل' : admin ? 'استلام' : 'استلمت'} من ${iso(h.from)}`, sub: h.note || '', in: true };
  return { title: h.dir === 'out' ? `${h.account ? 'تحويل' : admin ? 'تسليم' : 'سلّمت'} إلى ${iso(h.to)}` : `من ${iso(h.from)} إلى ${iso(h.to)}`, sub: h.note || '', in: false };
}
function moveText(m: Move, admin: boolean): string {
  if (!m.what) return m.type;
  const what = iso(m.what);
  if (m.kind === 'customer_payment') return `${admin ? 'قبض' : 'قبضت'} من ${what}`;
  if (m.kind === 'expense') return `${admin ? 'مصروف' : 'صرفت'}: ${what}`;
  if (m.kind === 'transfer_fund') return m.in ? `${admin ? 'استلام' : 'استلمت'} من ${what}` : `${admin ? 'تسليم' : 'سلّمت'} إلى ${what}`;
  return `${m.type}: ${what}`;
}

const BADGES: Record<string, string> = { refused: 'مرفوض', failed: 'لم يُسجَّل', unknown: 'بانتظار التحقق', pending: 'قيد التسجيل' };
const opsOf = (o: Ops): Op[] => [
  ...o.receipts.map((x): Op => ({ kind: 'receipt', x })), ...o.handovers.map((x): Op => ({ kind: 'handover', x })), ...o.expenses.map((x): Op => ({ kind: 'expense', x })),
];
const fromOp = (op: Op, admin: boolean, move?: Move): Entry => {
  const t = opText(op, admin);
  return { key: op.x.id, date: move?.date || dateOf(op), at: whenOf(op), in: t.in, title: t.title, sub: t.sub, time: clock(whenOf(op)), amount: op.x.amount, op, move,
    ...(op.kind === 'expense' && op.x.resend ? { badge: 'الصورة لم تصل', warn: true } : {}) };
};

// المسجّل أخيراً هو الأول (2/1/2027، بطلب ZEKRI). زوهو يرتّب بالتاريخ وحده، ويجمع داخل اليوم حسب نوع الحركة.
// رقم الحركة يكبر مع كل تسجيل، والوقت الأكيد من التطبيق: ما لا وقت له يأخذ وقت آخر عملية معروفة سُجّلت قبله في يومه
const byId = (a: Entry, b: Entry) => { const [x, y] = [a.move?.id || '', b.move?.id || '']; return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0); };
function newestFirst(list: Entry[]): Entry[] {
  const days = new Map<string, Entry[]>();
  for (const e of list) days.set(e.date, [...(days.get(e.date) || []), e]);
  return [...days.keys()].sort().reverse().flatMap((d) => {
    let last = '';
    const keyed = days.get(d)!.sort(byId).map((e) => {
      if (e.at && e.move && e.at > last) last = e.at;
      return { e, at: e.at || last };
    });
    return keyed.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : byId(b.e, a.e))).map((k) => k.e);
  });
}

// حركات زوهو، ومعها ما سُجّل من التطبيق ورُفض أو لم يظهر في زوهو بعد
export function buildLedger(moves: Move[], ops: Ops, admin: boolean, more: boolean): Entry[] {
  const all = opsOf(ops).filter((o) => ['done', 'refused', 'failed'].includes(o.x.state));
  const done = all.filter((o) => o.x.state === 'done');
  const byTxn = new Map(done.filter(txnOf).map((o) => [txnOf(o), o]));
  const used = new Set<Op>();
  const list = moves.map((m): Entry => {
    // ما حسمه المدير بعد انقطاع لا رقم له: يُعرف بنوعه ومبلغه ويومه، فلا يظهر مرتين
    const op = byTxn.get(m.id) || done.find((o) => !txnOf(o) && !used.has(o) && moveKind(o) === m.kind && opText(o, admin).in === m.in && near(o.x.amount, m.amount) && dateOf(o) === m.date);
    if (op) { used.add(op); return fromOp(op, admin, m); }
    return { key: m.id, date: m.date, at: '', in: m.in, title: moveText(m, admin), sub: m.note, time: '', amount: m.amount, move: m };
  });
  const oldest = more ? moves[moves.length - 1]?.date || '' : '';
  for (const o of all) {
    if (used.has(o) || dateOf(o) < oldest || (o.x.state === 'done' && !txnOf(o))) continue;
    list.push(o.x.state === 'done' ? { ...fromOp(o, admin), badge: 'لا يظهر في زوهو', warn: true } : { ...fromOp(o, admin), in: null, badge: BADGES[o.x.state] });
  }
  return newestFirst(list);
}

// ما لم ينتهِ: ما ينتظر جواب المستخدم، ثم الباقي
export function openEntries(o: Omit<Ops, 'receipts'> & { receipts?: Receipt[] }, admin: boolean): { asking: Entry[]; open: Entry[] } {
  const list = opsOf({ receipts: [], ...o }).filter((x) => ['waiting', 'pending', 'unknown'].includes(x.x.state)).sort((a, b) => (startOf(a) < startOf(b) ? 1 : startOf(a) > startOf(b) ? -1 : 0));
  const asks = (x: Op) => (x.kind === 'handover' && x.x.accept) || (x.kind === 'expense' && x.x.approve);
  const badge = (x: Op) => (x.x.state !== 'waiting' ? BADGES[x.x.state] : x.kind === 'expense' ? 'ينتظر موافقة المدير' : `ينتظر تأكيد ${x.kind === 'handover' ? x.x.confirmer : 'المدير'}`);
  return {
    asking: list.filter(asks).map((x) => ({ ...fromOp(x, admin), in: null, title: x.kind === 'expense' ? `${x.x.by || x.x.box}: ${iso(kindOf(x.x))}` : x.kind === 'handover' ? askTitle(x.x, admin) : '' })),
    open: list.filter((x) => !asks(x)).map((x) => ({ ...fromOp(x, admin), in: null, badge: badge(x), warn: true })),
  };
}
// المدير يؤكد عن صندوق لا موظف له، فيُذكر له الطرفان
const askTitle = (h: Handover, admin: boolean) => (h.dir === 'in' && !admin ? `${h.by || iso(h.from)} سلّمك نقداً` : `نقد من ${iso(h.from)} إلى ${iso(h.to)}`);

export function Asking({ e, onPick }: { e: Entry; onPick: (e: Entry, refuse?: boolean) => void }) {
  const expense = e.op?.kind === 'expense';
  return (
    <li data-ask={e.key} className={ASK_BOX}>
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{e.title}</bdi></span>
        <Money value={e.amount} className="text-base" />
      </div>
      {e.sub ? <p className="m-0 mt-1 text-sm text-muted [overflow-wrap:anywhere]"><bdi>{e.sub}</bdi></p> : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {expense ? <Button variant="primary" className="col-span-2" onClick={() => onPick(e)}>راجعه</Button> : (
          <>
            <Button variant="primary" onClick={() => onPick(e)}>استلمت</Button>
            <Button onClick={() => onPick(e, true)}>لم أستلم</Button>
          </>
        )}
      </div>
    </li>
  );
}

// دون onPick: سطر للقراءة لا يُلمس (شاشة العدّ)
export function EntryRow({ e, onPick }: { e: Entry; onPick?: (e: Entry) => void }) {
  // دخل أو خرج، أو تسليم لزميل، أو لم يغيّر الرصيد بعد
  const Icon = e.in === null ? Clock : e.op?.kind === 'handover' || (!e.op && e.move?.kind === 'transfer_fund') ? ArrowRightLeft : e.in ? ArrowDownToLine : ArrowUpFromLine;
  const inner = (
    <>
        <span className="grid size-11 flex-none place-items-center bg-tile"><Icon aria-hidden className="size-5" strokeWidth={1.8} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-snug">
          <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{e.title}</bdi></span>
          {e.time || e.sub ? <span className="flex min-w-0 items-baseline gap-2 text-sm text-muted">{e.time ? <Num>{e.time}</Num> : null}{e.sub ? <bdi className="min-w-0 truncate">{e.sub}</bdi> : null}</span> : null}
          {e.badge ? <span><Badge tone={e.warn ? 'warn' : undefined}>{e.badge}</Badge></span> : null}
        </span>
        <bdi dir="ltr" className={`ltr num whitespace-nowrap font-display text-base font-semibold ${e.in ? 'text-success' : e.in === null ? 'text-muted' : ''}`}>{(e.in === null ? '' : e.in ? '+ ' : '− ') + fmtAmount(e.amount).replace(/ DA$/, '')}</bdi>
    </>
  );
  const row = PLAIN_ROW + ' w-full text-start';
  return <li className={cn(PLAIN_LI, !onPick && 'active:bg-transparent')}>{onPick ? <button type="button" data-entry={e.op?.kind || 'zoho'} onClick={() => onPick(e)} className={row}>{inner}</button> : <div className={row}>{inner}</div>}</li>;
}

// حركة دخلت في مطابقة زوهو: لا تُحذف قبل التراجع عنها
const lockText = (admin: boolean) => `دخلت في مطابقة الصندوق في زوهو، فلا تُحذف قبل فتحها. ${admin ? 'افتح «آخر مطابقة» للتصحيح.' : 'افتح «آخر مطابقة» للتصحيح إن كانت فيها، وإلا فأخبر المدير.'}`;

export function EntryCard({ e, refuse, isAdmin, onClose }: { e: Entry; refuse?: boolean; isAdmin: boolean; onClose: (changed: boolean) => void }) {
  const lock = e.move?.lock ? lockText(isAdmin) : null;
  if (e.op?.kind === 'receipt') return <ReceiptCard key={e.key} r={{ ...e.op.x, blocker: e.op.x.blocker || lock }} onClose={onClose} />;
  if (e.op?.kind === 'handover') return <HandoverCard key={e.key} h={lock ? { ...e.op.x, remove: false, blocker: lock } : e.op.x} start={refuse ? 'refuse' : ''} onClose={onClose} />;
  if (e.op?.kind === 'expense') return <ExpenseCard key={e.key} x={lock ? { ...e.op.x, remove: false, blocker: lock } : e.op.x} isAdmin={isAdmin} onClose={onClose} />;
  return e.move ? <MoveCard m={e.move} isAdmin={isAdmin} onClose={() => onClose(false)} /> : null;
}

// حركة سُجّلت في زوهو مباشرة: للقراءة وحدها
function MoveCard({ m, isAdmin, onClose }: { m: Move; isAdmin: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const finish = () => { setOpen(false); setTimeout(onClose, CLOSE_MS); };
  return (
    <Modal open={open} onClose={finish} title={m.type}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={m.amount} className="font-display text-lg" /></KV>
        {m.what ? <KV label={m.kind === 'expense' ? 'النوع' : m.in ? 'من' : 'إلى'}><bdi>{m.what}</bdi></KV> : null}
        <KV label="التاريخ"><Num>{fmtDate(m.date)}</Num></KV>
        {m.note ? <KV label="الوصف"><bdi>{m.note}</bdi></KV> : null}
        <KV label="الرصيد بعدها"><Amount value={m.balance} /></KV>
      </dl>
      <p className="mb-0 mt-3 text-sm text-muted">{m.lock ? 'دخلت في مطابقة الصندوق في زوهو، فلا تُعدَّل قبل فتح «آخر مطابقة» للتصحيح.' : isAdmin ? 'ليست من عمليات التطبيق في آخر 30 يوماً. تُعدَّل أو تُحذف في زوهو.' : 'مسجّلة في زوهو، فلا تُحذف من هنا. إن كان فيها خطأ فأخبر المدير.'}</p>
      <ModalActions><Button onClick={finish} autoFocus>إغلاق</Button></ModalActions>
    </Modal>
  );
}
