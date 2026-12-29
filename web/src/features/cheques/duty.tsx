// شيك الشركة للضرائب وكناس وكاسنوس (بموافقة ZEKRI يوم 28/12/2026): مصروف في زوهو من حساب البنك، لا دفعة مورد.
// الصورة والنوع والبنك والتاريخ، ثم بطاقة تأكيد. لا يُكتب شيء قبلها، ولا إعادة بعد انقطاع الرد.
// وبطاقة الشيك المسجّل في «ما دُفع لهم»: صورته، وإعادة إرسالها، والحذف.
import { useEffect, useRef, useState } from 'react';
import { Amount, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { PickField } from '@/features/box/pick';
import { api, errText, isCutOff, isRefused } from '@/lib/api';
import { fmtDate, newRequestId, parseAmount, todayIso } from '@/lib/format';
import { Viewer } from './media';
import { BankBalance } from './outcheque';
import { KV } from './pickers';
import { useChequePhoto, type Options } from './register';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, type Shell } from './regkit';
import type { OutCheque } from './types';

type Preview = { label: string; repeated: string | null; balance: number | null };

export function DutyForm({ shell, opts, onDone }: { shell: Shell; opts: Options; onDone: () => void }) {
  const banks = opts.out_banks || [];
  const kinds = opts.duty_kinds || [];
  const today = todayIso();
  const [kind, setKind] = useState<{ id: string; title: string } | null>(null);
  const [amount, setAmount] = useState('');
  const [number, setNumber] = useState('');
  const [bank, setBank] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  const errRef = useRef<HTMLDivElement>(null);
  const { image, reading, readNote, onFile } = useChequePhoto(opts.reader, 'duty', (a, n, _s, _d, duty) => {
    if (a) setAmount(a);
    if (n) setNumber(n);
    // النوع الذي اختاره المستخدم بنفسه لا تغيّره القراءة
    if (duty) setKind((cur) => cur || kinds.find((k) => k.id === duty) || null);
  });

  const digits = number.replace(/\D/g, '');
  const value = parseAmount(amount);
  const missing: string[] = [];
  if (!value) missing.push('المبلغ');
  if (digits.length !== 7) missing.push('رقم الشيك (7 أرقام)');
  if (!kind) missing.push('النوع');
  if (!bank) missing.push('البنك');
  if (!date) missing.push('التاريخ');
  const body = { kind: kind?.id, amount: value, cheque_number: digits, bank, date, note };

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    const show = (t: string) => { setError(t); setTimeout(() => errRef.current?.scrollIntoView({ block: 'center' }), 0); };
    if (locked.current) { show('محاولة التسجيل السابقة لم تُعرف نتيجتها. لا تسجّله مرة ثانية قبل أن يحسمها المدير.'); return; }
    setChecking(true);
    try {
      setConfirm(await api<Preview>('/api/m/cheques/duty/preview', { method: 'POST', body }));
    } catch (e) { show(errText(e)); } finally { setChecking(false); }
  }

  return (
    <RegisterShell {...shell} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} placeholder="0000000" value={number} onChange={(e) => setNumber(e.target.value)} className="text-xl tracking-[0.12em]" />
      </div>
      <PickField label="النوع" value={kind} options={kinds} placeholder="اختر الحساب كما في زوهو" onChange={setKind} />
      <SideRow label="البنك">
        <Segmented label="البنك المسحوب عليه" value={bank} onChange={setBank} options={banks.map((b) => ({ value: b.key, label: b.label }))} />
      </SideRow>
      <DateField label="تاريخ الشيك" value={date} max={today} onChange={setDate} hint="تاريخ المصروف في زوهو." />
      <label className="flex flex-col gap-0.5 text-sm text-muted">ملاحظة (اختيارية)
        <input dir="auto" autoComplete="off" maxLength={150} placeholder="مثال: الثلاثي الرابع" value={note} onChange={(e) => setNote(e.target.value)}
          className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4 placeholder:text-soft" />
      </label>
      <div ref={errRef}>{error ? <FormError>{error}</FormError> : null}</div>
      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ التحقق…" label="سجّل الشيك" amount={value} onSubmit={submit} />
      {confirm ? (
        <DutyConfirm requestId={requestId} body={{ ...body, image: image || undefined }} amount={value || 0} chq={digits} date={date} note={note.trim()} image={image}
          bankLabel={banks.find((b) => b.key === bank)?.label || ''} p={confirm} onClose={(done, cut) => {
            setConfirm(null);
            if (cut) locked.current = true;
            if (done) { toast(done.warning || `سُجّل شيك ${digits} في زوهو`, done.warning ? 'warn' : 'ok'); onDone(); }
          }} />
      ) : null}
    </RegisterShell>
  );
}

type Saved = { warning: string | null };
function DutyConfirm({ requestId, body, amount, chq, date, note, image, bankLabel, p, onClose }: {
  requestId: React.MutableRefObject<string>; body: object; amount: number; chq: string; date: string; note: string; image: string; bankLabel: string; p: Preview;
  onClose: (done: Saved | null, cut: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (done: Saved | null) => { setOpen(false); setTimeout(() => onClose(done, cut), CLOSE_MS); };
  async function run() {
    setBusy(true); setFailed('');
    try {
      const r = await api<Saved>('/api/m/cheques/duty', { method: 'POST', body: { ...body, request_id: requestId.current, again: !!p.repeated } });
      setBusy(false);
      finish(r);
    } catch (e) {
      setFailed(errText(e));
      // لا إعادة: لا نعرف إن كان زوهو أنشأ المصروف
      if (isCutOff(e)) setCut(true);
      if (isRefused(e)) requestId.current = newRequestId();
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={() => finish(null)} busy={busy} title="تأكيد شيك ضرائب أو كناس">
      {p.repeated ? <Note tone="warn" className="mt-2">في زوهو مصروف بالمبلغ نفسه لهذه الجهة بتاريخ <Num>{fmtDate(p.repeated)}</Num>. أكّد فقط إن كان هذا شيكاً آخر.</Note> : null}
      {image ? <img src={image} alt="صورة الشيك" className="mt-2 block max-h-[180px] w-full bg-surface-alt object-contain" /> : null}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={amount} className="font-display text-lg" /></KV>
        <KV label="النوع"><bdi>{p.label}</bdi></KV>
        <KV label="رقم الشيك"><Num>{chq}</Num></KV>
        <KV label="البنك">{bankLabel}</KV>
        <KV label="تاريخ الشيك"><Num>{fmtDate(date)}</Num></KV>
        {note ? <KV label="ملاحظة"><bdi>{note}</bdi></KV> : null}
        {image ? null : <KV label="صورة الشيك">دون صورة</KV>}
      </dl>
      <BankBalance balance={p.balance} amount={amount} bankLabel={bankLabel} after="بعد هذا الشيك" before="في البنك قبل تسليم الشيك" />
      <p className="text-sm text-muted">سيُنشأ في زوهو مصروف من حساب {bankLabel}. تأكد أن البيانات تطابق الشيك.</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : p.repeated ? 'هو شيك آخر، سجّله' : 'سجّل الشيك'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(null)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}

export function DutyCard({ c, onClose }: { c: OutCheque; onClose: (changed: boolean) => void }) {
  const d = c.duty!;
  const [asking, setAsking] = useState(false);
  // زر التأكيد يظهر مكان الأول: لا يُقبل قبل لحظة، حتى لا تنفّذه لمسة مزدوجة
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [busy, setBusy] = useState<'' | 'photo' | 'delete'>('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const [view, setView] = useState(false);
  const [noPhoto, setNoPhoto] = useState(false);
  const photo = d.photo !== 'none' ? `/api/m/cheques/duty/photo?id=${encodeURIComponent(c.id)}` : null;
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: 'photo' | 'delete') {
    setBusy(action); setFailed('');
    try {
      toast((await api('/api/m/cheques/duty/act', { method: 'POST', body: { id: c.id, action } })).message);
      setBusy('');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={asking ? 'حذف الشيك' : 'شيك ضرائب أو كناس'}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={c.amount} className="font-display text-lg" /></KV>
        <KV label="النوع"><bdi>{c.vendor}</bdi></KV>
        <KV label="رقم الشيك"><Num>{c.cheque_number}</Num></KV>
        <KV label="البنك">{c.bank}</KV>
        <KV label="تاريخ الشيك"><Num>{fmtDate(c.date)}</Num></KV>
        {d.note ? <KV label="ملاحظة"><bdi>{d.note}</bdi></KV> : null}
        {d.by ? <KV label="سجّله">{d.by}</KV> : null}
        {photo ? null : <KV label="صورة الشيك">دون صورة</KV>}
      </dl>
      {photo && !asking ? noPhoto ? <p className="text-sm text-muted">تعذّر تحميل صورة الشيك.</p> : (
        <button type="button" onClick={() => setView(true)} className="mt-3 block w-full" aria-label="تكبير صورة الشيك">
          <img src={photo} alt="صورة الشيك" onError={() => setNoPhoto(true)} className="block max-h-[180px] min-h-20 w-full border border-line bg-surface-alt object-contain" />
        </button>
      ) : null}
      {d.state !== 'done' ? <Note tone="warn" className="mt-3">{d.state === 'pending' ? 'يُسجَّل الآن في زوهو. حدّث القائمة بعد قليل.' : 'لم تُعرف نتيجة تسجيله. يتحقق منه المدير في زوهو، ثم يحسمه من «الإدارة»، ثم «التحقق». لا تسجّله مرة ثانية.'}</Note> : null}
      {d.blocker && !asking ? <Note className="mt-3">{d.blocker}</Note> : null}
      {d.resend && !asking ? <Note tone="warn" className="mt-3">الشيك مسجَّل، وصورته لم تصل إلى زوهو.</Note> : null}
      {asking ? <Note tone="warn" className="mt-3 text-base">يُحذف المصروف من زوهو نهائياً، ويُسجَّل الحذف باسمك. ثم تستطيع تسجيل الشيك من جديد برقمه.</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {asking && !failed ? (
        <ModalActions>
          <Button variant="danger" disabled={!!busy || !ready} onClick={() => run('delete')}>{busy ? 'جارٍ الحذف…' : 'احذف الشيك'}</Button>
          <Button disabled={!!busy} onClick={() => setAsking(false)}>رجوع</Button>
        </ModalActions>
      ) : (
        <>
          {d.resend && !failed ? <Button className="mt-3 w-full" disabled={!!busy} onClick={() => run('photo')}>{busy === 'photo' ? 'جارٍ الإرسال…' : 'أعد إرسال الصورة'}</Button> : null}
          <ModalActions>
            {d.remove && !failed ? <Button variant="danger" disabled={!!busy} onClick={() => setAsking(true)}>حذف الشيك…</Button> : null}
            <Button disabled={!!busy} onClick={() => finish(!!failed)} autoFocus>إغلاق</Button>
          </ModalActions>
        </>
      )}
      <Viewer title="صورة الشيك" src={view ? photo : null} onClose={() => setView(false)} />
    </Modal>
  );
}
