// تسليم النقد بين الصناديق (بموافقة ZEKRI يوم 26/12/2026): من يسلّم يختار المستلم والمبلغ، والمستلم يؤكد أو يرفض من «تسليمات النقد».
// لا شيء في زوهو قبل التأكيد. والمدير يسلّم من الخزنتين وإليهما مباشرة، ويحذف المسجّل.
// لا إعادة بعد انقطاع الرد: لا نعرف إن كان زوهو أنشأ التحويل.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { Amount, Num } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, FormError, Note, RefreshButton, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions, Sheet, SheetOption } from '@/components/ui/dialog';
import { api, errText, isCutOff, isRefused, type Me } from '@/lib/api';
import { fmtDate, fmtDateTime, isoAddDays, longDate, newRequestId, parseAmount } from '@/lib/format';
import { goTo, replaceHash } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { placeHash } from '@/lib/places';
import { KV } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell } from '@/features/cheques/regkit';
import { useBoxData } from './BoxModule';

const LIST = '#box/handovers';

type Option = { id: string; title: string; confirmer?: string | null; safe?: boolean; mine?: boolean; balance?: number };
type Boxes = { from: { id: string; balance: number; held: number; available: number } | null; boxes: Option[] };
type Preview = { from: string; to: string; direct: boolean; confirmer: string | null; held: number; balance: number; after: number; to_after: number | null };

// اختيار صندوق من لوحة سفلية، بخط سفلي كباقي حقول التسجيل
function BoxField({ label, value, options, placeholder, onChange }: { label: string; value: Option | null; options: Option[]; placeholder: string; onChange: (o: Option) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <span className="block text-sm text-muted">{label}</span>
      <button type="button" data-pick={label} aria-label={`${label}: ${value?.title || placeholder}`} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-between gap-3 border-b-2 border-foreground text-start text-base active:bg-surface-alt">
        {value ? <span className="font-semibold"><bdi>{value.title}</bdi></span> : <span className="text-muted">{placeholder}</span>}
        <ChevronDown aria-hidden className="size-5 flex-none text-soft" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={label} action={<Button variant="ghost" onClick={() => setOpen(false)}>إغلاق</Button>}>
        {options.map((o) => (
          <SheetOption key={o.id} selected={o.id === value?.id} label={<bdi>{o.title}</bdi>}
            meta={o.balance !== undefined ? <Amount value={o.balance} /> : o.confirmer ? null : 'يؤكده المدير'}
            onClick={() => { onChange(o); setOpen(false); }} />
        ))}
        {options.length ? null : <p className="px-4 text-base text-muted">لا صندوق آخر يُسلَّم إليه.</p>}
      </Sheet>
    </div>
  );
}

export function HandoverForm({ me }: { me: Me }) {
  const isAdmin = me.user.role === 'admin';
  const [data, setData] = useState<Boxes | null>(null);
  const [from, setFrom] = useState<Option | null>(null);
  const [to, setTo] = useState<Option | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  useEffect(() => { document.title = 'تسليم نقد'; window.scrollTo(0, 0); api<Boxes>('/api/m/box/handover/boxes').then(setData).catch((e) => setError(errText(e))); }, []);
  useFixedBottom(112, true);

  const value = parseAmount(amount);
  const missing: string[] = [];
  if (isAdmin && !from) missing.push('من أين');
  if (!to) missing.push(isAdmin ? 'إلى أين' : 'المستلم');
  if (!value) missing.push('المبلغ');
  const body = { from: from?.id, to: to?.id, amount: value, note };

  // للمدير: أحد الطرفين خزنة، أو يسلّم من صندوقه هو إلى موظف
  const targets = (data?.boxes || []).filter((b) => !isAdmin || (b.id !== from?.id && (!from || from.safe || from.mine || b.safe)));

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    if (locked.current) { setError('المحاولة السابقة لم تُعرف نتيجتها. لا تعد المحاولة قبل أن تُحسم من «التحقق».'); return; }
    setChecking(true);
    try { setConfirm(await api<Preview>('/api/m/box/handover/preview', { method: 'POST', body })); }
    catch (e) { setError(errText(e)); } finally { setChecking(false); }
  }

  const mine = data?.from;
  return (
    <RegisterShell title="تسليم نقد" onClose={() => goTo(placeHash('box'))}
      top={<div className="mb-0 mt-4 text-base text-on-dark-muted">
        {isAdmin ? <p className="m-0">من خزنة أو إليها. يُسجَّل في زوهو فور تأكيدك، بتاريخ اليوم.</p> : (
          <>
            <p className="m-0">يبقى المبلغ في صندوقك حتى يؤكد المستلم أنه وصله.</p>
            {mine ? <p className="m-0 mt-2">المتاح في صندوقك <Amount value={mine.available} className="font-semibold text-white" />{mine.held ? <span className="block text-sm">في تسليم لم ينتهِ بعد <Amount value={mine.held} /></span> : null}</p> : null}
          </>
        )}
      </div>}>
      {isAdmin ? <BoxField label="من" placeholder="اختر الخزنة أو الصندوق" value={from} options={data?.boxes || []} onChange={(o) => { setFrom(o); if (to && (to.id === o.id || !(o.safe || o.mine || to.safe))) setTo(null); }} /> : null}
      <BoxField label={isAdmin ? 'إلى' : 'المستلم'} placeholder={isAdmin ? 'اختر الخزنة أو الصندوق' : 'اختر لمن سلّمت النقد'} value={to} options={targets} onChange={setTo} />
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      <label className="flex flex-col gap-0.5 text-sm text-muted">ملاحظة (اختيارية)
        <input dir="auto" autoComplete="off" maxLength={100} value={note} onChange={(e) => setNote(e.target.value)}
          className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4" />
      </label>
      {error ? <FormError>{error}</FormError> : null}
      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ قراءة الرصيد…" label="سلّم النقد" amount={value} onSubmit={submit} />
      {confirm && value ? (
        <HandoverConfirm requestId={requestId} body={body} amount={value} note={note.trim()} p={confirm} onClose={(done, cut) => {
          setConfirm(null);
          if (cut) locked.current = true;
          if (done) { toast(confirm.direct ? 'سُجّل التسليم في زوهو' : `سُلّم، وينتظر تأكيد ${confirm.confirmer || 'المدير'}`); replaceHash(LIST); }
        }} />
      ) : null}
    </RegisterShell>
  );
}

function HandoverConfirm({ requestId, body, amount, note, p, onClose }: {
  requestId: React.MutableRefObject<string>; body: object; amount: number; note: string; p: Preview; onClose: (done: boolean, cut: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (done: boolean) => { setOpen(false); setTimeout(() => onClose(done, cut), CLOSE_MS); };
  async function run() {
    setBusy(true); setFailed('');
    try {
      await api('/api/m/box/handover', { method: 'POST', body: { ...body, request_id: requestId.current } });
      setBusy(false);
      finish(true);
    } catch (e) {
      setFailed(errText(e));
      // تسليم الموظف لا يكتب في زوهو: معرّف الطلب نفسه يمنع التكرار، فتصح إعادة المحاولة بعد انقطاع الشبكة
      if (isCutOff(e) && p.direct) setCut(true);
      if (isRefused(e)) requestId.current = newRequestId();
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={() => finish(false)} busy={busy} title="تأكيد تسليم نقد">
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={amount} className="font-display text-lg" /></KV>
        <KV label="من"><bdi>{p.from}</bdi></KV>
        <KV label="إلى"><bdi>{p.to}</bdi></KV>
        {note ? <KV label="ملاحظة"><bdi>{note}</bdi></KV> : null}
        <KV label={p.direct ? 'يبقى في الأول' : 'يبقى لك بعده'}><Amount value={p.after} /></KV>
        {p.to_after !== null ? <KV label="يصير في الثاني"><Amount value={p.to_after} /></KV> : null}
      </dl>
      <p className="text-sm text-muted">{p.direct
        ? 'يُسجَّل تحويل واحد في زوهو بتاريخ اليوم، دون انتظار تأكيد.'
        : `عُدّ النقد مع المستلم. يصل إشعار إلى ${p.confirmer || 'المدير'} ليؤكد، وتستطيع إلغاءه قبل ذلك.`}</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : 'سلّم النقد'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(false)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}

// ——— تسليمات النقد: ما ينتظر التأكيد أولاً، ثم آخر 30 يوماً ———
type Handover = {
  id: string; state: 'waiting' | 'pending' | 'done' | 'refused' | 'failed' | 'unknown'; from: string; to: string; dir: 'in' | 'out' | ''; amount: number; note: string | null;
  by: string | null; confirmer: string; confirmed_by: string | null; at: string; date: string | null; accept: boolean; cancel: boolean; remove: boolean; message: string | null; blocker: string | null;
};
const STATE: Record<Handover['state'], string> = { waiting: 'ينتظر التأكيد', pending: 'قيد التسجيل', done: '', refused: 'مرفوض', failed: 'لم يُسجَّل', unknown: 'بانتظار التحقق' };
const nameOf = (h: Handover) => (h.dir === 'out' ? 'إلى ' + h.to : h.dir === 'in' ? 'من ' + h.from : `من ${h.from} إلى ${h.to}`);
// اليوم بتوقيت الجزائر، من وقت التسجيل بالتوقيت العالمي
const dayOf = (h: Handover) => h.date || new Date(h.at.replace(' ', 'T') + 'Z').toLocaleDateString('en-CA', { timeZone: 'Africa/Algiers' });

export function HandoverList({ me }: { me: Me }) {
  const { data, at, error, busy, load } = useBoxData<{ at: number; today: string; handovers: Handover[] }>('box-handovers:' + me.user.username, '/api/m/box/handovers');
  const [picked, setPicked] = useState<Handover | null>(null);
  useEffect(() => { document.title = 'تسليمات النقد'; window.scrollTo(0, 0); }, []);
  // إشعار تسليم وصل والقائمة مفتوحة
  useEffect(() => { const f = () => load(true); window.addEventListener('mydani:push', f); return () => window.removeEventListener('mydani:push', f); }, [load]);

  const all = data?.handovers || [];
  const incoming = all.filter((h) => h.accept);
  const open = all.filter((h) => !h.accept && ['waiting', 'pending', 'unknown'].includes(h.state));
  const groups: { date: string; items: Handover[] }[] = [];
  for (const h of all.filter((x) => ['done', 'refused', 'failed'].includes(x.state)).sort((a, b) => (dayOf(a) < dayOf(b) ? 1 : dayOf(a) > dayOf(b) ? -1 : 0))) {
    const d = dayOf(h); const g = groups[groups.length - 1];
    if (g?.date === d) g.items.push(h); else groups.push({ date: d, items: [h] });
  }
  const section = (title: string, items: Handover[], key = title) => items.length ? (
    <section key={key} className="mt-4">
      <h2 className="m-0 mb-2 text-base font-bold">{title}</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((h) => (
          <li key={h.id}>
            <button type="button" data-handover={h.id} onClick={() => setPicked(h)} className={`flex min-h-[64px] w-full items-center gap-3 bg-surface px-4 py-3 text-start text-foreground active:bg-surface-alt ${h.accept ? 'border-s-4 border-warning' : ''}`}>
              <span className="flex min-w-0 flex-1 flex-col gap-1 leading-snug">
                <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{nameOf(h)}</bdi></span>
                <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                  <Num>{fmtDateTime(h.at)}</Num>
                  {h.state === 'done' || h.accept ? null : <Badge tone={h.state === 'waiting' ? undefined : 'warn'}>{STATE[h.state]}</Badge>}
                </span>
              </span>
              <Amount value={h.amount} className="whitespace-nowrap font-display text-base font-semibold" />
              <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      <ScreenHead title="تسليمات النقد" up="box" />
      {!data ? (error ? <ErrorBox>{error}</ErrorBox> : <SkeletonList rows={5} />) : (
        <>
          <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
            <div className="min-w-0 text-sm text-muted" aria-live="polite">{incoming.length ? <span className="font-semibold text-foreground">{incoming.length === 1 ? 'تسليم واحد ينتظر تأكيدك' : `ينتظر تأكيدك: ${incoming.length}`}</span> : 'لا شيء ينتظر تأكيدك'}</div>
            <RefreshButton busy={busy} loadedAt={at} onClick={() => load(true)} />
          </div>
          {section('ينتظر تأكيدك', incoming)}
          {section(me.user.role === 'admin' ? 'لم ينتهِ بعد' : 'سلّمته ولم ينتهِ بعد', open)}
          {groups.map((g) => section((g.date === data.today ? 'اليوم، ' : g.date === isoAddDays(data.today, -1) ? 'أمس، ' : '') + longDate(g.date), g.items, g.date))}
          {all.length ? null : <div className="mt-4"><Empty>لا تسليمات في آخر 30 يوماً. سلّم من «تسليم نقد» في قسم «الصندوق».</Empty></div>}
        </>
      )}
      {picked ? <HandoverCard key={picked.id} h={picked} onClose={(changed) => { setPicked(null); if (changed) load(true); }} /> : null}
    </>
  );
}

// بطاقة التسليم: تأكيد المستلم أو رفضه، أو إلغاء من سلّم، أو حذف المدير
function HandoverCard({ h, onClose }: { h: Handover; onClose: (changed: boolean) => void }) {
  const [asking, setAsking] = useState<'' | 'refuse' | 'cancel' | 'delete'>('');
  // زر التأكيد يظهر مكان الأول: لا يُقبل قبل لحظة، حتى لا تنفّذه لمسة مزدوجة
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: 'accept' | 'refuse' | 'cancel' | 'delete') {
    setBusy(action); setFailed('');
    try {
      if (action === 'delete') toast((await api('/api/m/box/handovers/undo', { method: 'POST', body: { id: h.id } })).message);
      else {
        await api('/api/m/box/handovers/act', { method: 'POST', body: { id: h.id, action } });
        toast(action === 'accept' ? 'أُكّد الاستلام ودخل المبلغ الصندوق' : action === 'refuse' ? 'رُفض الاستلام، وبقي المبلغ عند من سلّمه' : 'أُلغي التسليم');
      }
      setBusy('');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  const TITLES = { '': h.accept ? 'هل وصلك هذا النقد؟' : 'تسليم نقد', refuse: 'رفض الاستلام', cancel: 'إلغاء التسليم', delete: 'حذف التسليم' };
  const ASK = {
    refuse: { text: `لم يصلك المبلغ، أو وصلك ناقصاً. يبقى في ${h.from}، ويصل إشعار إلى ${h.by || 'من سلّمه'}.`, ok: 'لم أستلمه', busy: 'جارٍ الرفض…' },
    cancel: { text: `يبقى المبلغ في ${h.from}، ولا يُسجَّل شيء في زوهو.`, ok: 'ألغِ التسليم', busy: 'جارٍ الإلغاء…' },
    delete: { text: `يعود المبلغ إلى ${h.from}. الحذف في زوهو نهائي، ويُسجَّل باسمك.`, ok: 'احذف التسليم', busy: 'جارٍ الحذف…' },
  };
  const ask = asking ? ASK[asking] : null;
  const notes: Record<Handover['state'], string | null> = {
    waiting: h.accept ? null : `ينتظر أن يؤكده ${h.confirmer}.`, pending: 'يُسجَّل الآن في زوهو. حدّث القائمة بعد قليل.', done: h.blocker,
    refused: `رفضه ${h.confirmed_by || 'المستلم'}، فبقي المبلغ في ${h.from}.`, failed: 'لم يُسجَّل في زوهو، فبقي المبلغ في الصندوق الأول.',
    unknown: 'لم تُعرف نتيجته. يتحقق منه المدير في زوهو، ثم يحسمه من «الإدارة»، ثم «التحقق». لا تسلّمه مرة ثانية.',
  };
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={TITLES[asking]}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={h.amount} className="font-display text-lg" /></KV>
        <KV label="من"><bdi>{h.from}</bdi></KV>
        <KV label="إلى"><bdi>{h.to}</bdi></KV>
        <KV label="سلّمه">{h.by}</KV>
        {h.state === 'done' && h.confirmed_by !== h.by ? <KV label="أكّده">{h.confirmed_by}</KV> : null}
        {h.state === 'done' && h.date ? <KV label="تاريخه في زوهو"><Num>{fmtDate(h.date)}</Num></KV> : null}
        {h.note ? <KV label="ملاحظة"><bdi>{h.note}</bdi></KV> : null}
      </dl>
      {h.accept && !asking && !failed ? <p className="text-base">عُدّ المبلغ أولاً. بعد التأكيد يدخل {h.to} ويُسجَّل في زوهو بتاريخ اليوم.</p> : null}
      {notes[h.state] && !asking ? <Note tone={h.state === 'unknown' ? 'warn' : undefined} className="mt-3">{notes[h.state]}</Note> : null}
      {h.message && !failed && !asking ? <Note tone="warn" className="mt-3">{h.state === 'waiting' ? 'آخر محاولة: ' : ''}{h.message}</Note> : null}
      {ask ? <Note tone="warn" className="mt-3 text-base">{ask.text}</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {ask && !failed ? (
        <ModalActions>
          <Button variant="danger" disabled={!!busy || !ready} onClick={() => run(asking as 'refuse' | 'cancel' | 'delete')}>{busy ? ask.busy : ask.ok}</Button>
          <Button disabled={!!busy} onClick={() => setAsking('')} autoFocus>رجوع</Button>
        </ModalActions>
      ) : failed || !(h.accept || h.cancel || h.remove) ? (
        <ModalActions><Button disabled={!!busy} onClick={() => finish(!!failed)} autoFocus>إغلاق</Button></ModalActions>
      ) : h.accept ? (
        <ModalActions>
          <Button variant="primary" disabled={!!busy} onClick={() => run('accept')}>{busy ? 'جارٍ التسجيل…' : 'استلمت المبلغ'}</Button>
          <Button disabled={!!busy} onClick={() => setAsking('refuse')}>لم أستلمه…</Button>
        </ModalActions>
      ) : (
        <ModalActions>
          <Button variant="danger" onClick={() => setAsking(h.cancel ? 'cancel' : 'delete')}>{h.cancel ? 'إلغاء التسليم…' : 'حذف التسليم…'}</Button>
          <Button onClick={() => finish(false)} autoFocus>إغلاق</Button>
        </ModalActions>
      )}
    </Modal>
  );
}
