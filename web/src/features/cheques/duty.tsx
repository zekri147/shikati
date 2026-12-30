// شيك الشركة للضرائب وكناس وكاسنوس (بموافقة ZEKRI يوم 28/12/2026): مصروف في زوهو من حساب البنك، لا دفعة مورد.
// الصورة والنوع والبنك والتاريخ، ثم بطاقة تأكيد. لا يُكتب شيء قبلها، ولا إعادة بعد انقطاع الرد.
// وبطاقة الشيك المسجّل في «ما دُفع لهم»: صورته، وإعادة إرسالها، والحذف.
import { useEffect, useState } from 'react';
import { Amount, Num } from '@/components/ltr';
import { RecordConfirm, RecordError, useKeep, useRecord, type FormDraft } from '@/components/record';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { PickField } from '@/features/box/pick';
import { api, errText } from '@/lib/api';
import { fmtDate, parseAmount, todayIso } from '@/lib/format';
import { Viewer } from './media';
import { BankBalance } from './outcheque';
import { KV } from './pickers';
import { useChequePhoto, type Options } from './register';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, TextLine, type Shell } from './regkit';
import type { OutCheque } from './types';

type Preview = { label: string; repeated: string | null; balance: number | null };

type Saved = { kind: { id: string; title: string } | null; amount: string; number: string; bank: string; date: string; note: string };

export function DutyForm({ shell, opts, draft, onDone }: { shell: Shell; opts: Options; draft: FormDraft<Saved>; onDone: (pid: string) => void }) {
  const banks = opts.out_banks || [];
  const kinds = opts.duty_kinds || [];
  const was = draft.start;
  const today = todayIso();
  const [kind, setKind] = useState<{ id: string; title: string } | null>(was?.kind || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [number, setNumber] = useState(was?.number || '');
  const [bank, setBank] = useState(was?.bank || '');
  const [date, setDate] = useState(was?.date || today);
  const [note, setNote] = useState(was?.note || '');
  const { image, setImage, reading, readNote, onFile } = useChequePhoto(opts.reader, 'duty', (a, n, _s, _d, duty) => {
    if (a) setAmount(a);
    if (n) setNumber(n);
    // النوع الذي اختاره المستخدم بنفسه لا تغيّره القراءة
    if (duty) setKind((cur) => cur || kinds.find((k) => k.id === duty) || null);
  });
  useKeep(draft, { kind, amount, number, bank, date, note }, !!(kind || amount || number || bank || note), image, setImage);

  const num = number.replace(/\D/g, '');
  const value = parseAmount(amount);
  const bankLabel = banks.find((b) => b.key === bank)?.label || '';
  const missing: string[] = [];
  if (!value) missing.push('المبلغ');
  if (num.length !== 7) missing.push('رقم الشيك (7 أرقام)');
  if (!kind) missing.push('النوع');
  if (!bank) missing.push('البنك');
  if (!date) missing.push('التاريخ');
  const body = { kind: kind?.id, amount: value, cheque_number: num, bank, date, note };

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, lockedText: 'محاولة التسجيل السابقة لم تُعرف نتيجتها. لا تسجّله مرة ثانية قبل أن يحسمها المدير.',
    preview: () => api<Preview>('/api/m/cheques/duty/preview', { method: 'POST', body }),
  });

  return (
    <RegisterShell {...shell} draft={draft} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} placeholder="0000000" value={number} onChange={(e) => setNumber(e.target.value)} className="text-xl tracking-[0.12em]" />
      </div>
      <PickField label="النوع" value={kind} options={kinds} placeholder="اختر الحساب كما في زوهو" onChange={setKind} />
      <SideRow label="البنك">
        <Segmented label="البنك المسحوب عليه" value={bank} onChange={setBank} options={banks.map((b) => ({ value: b.key, label: b.label }))} />
      </SideRow>
      <DateField label="تاريخ الشيك" value={date} max={today} onChange={setDate} hint="تاريخ المصروف في زوهو." />
      <TextLine label="ملاحظة (اختيارية)" maxLength={150} placeholder="مثال: الثلاثي الرابع" value={note} onChange={setNote} />
      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ التحقق…" label="سجّل الشيك" amount={value} />
      {confirm && value ? (
        <RecordConfirm<{ warning: string | null }> rec={rec} title="تأكيد شيك ضرائب أو كناس" path="/api/m/cheques/duty" label={confirm.repeated ? 'هو شيك آخر، سجّله' : 'سجّل الشيك'}
          body={{ ...body, image: image || undefined, again: !!confirm.repeated }}
          done={(r) => ({ text: r.warning || `سُجّل شيك ${num} في زوهو`, tone: r.warning ? 'warn' : 'ok' })} onDone={() => onDone('')}>
          {confirm.repeated ? <Note tone="warn" className="mt-2">في زوهو مصروف بالمبلغ نفسه لهذه الجهة بتاريخ <Num>{fmtDate(confirm.repeated)}</Num>. أكّد فقط إن كان هذا شيكاً آخر.</Note> : null}
          {image ? <img src={image} alt="صورة الشيك" className="mt-2 block max-h-[180px] w-full bg-surface-alt object-contain" /> : null}
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="المبلغ"><Amount value={value} className="font-display text-lg" /></KV>
            <KV label="النوع"><bdi>{confirm.label}</bdi></KV>
            <KV label="رقم الشيك"><Num>{num}</Num></KV>
            <KV label="البنك">{bankLabel}</KV>
            <KV label="تاريخ الشيك"><Num>{fmtDate(date)}</Num></KV>
            {note.trim() ? <KV label="ملاحظة"><bdi>{note.trim()}</bdi></KV> : null}
            {image ? null : <KV label="صورة الشيك">دون صورة</KV>}
          </dl>
          <BankBalance balance={confirm.balance} amount={value} bankLabel={bankLabel} after="بعد هذا الشيك" before="في البنك قبل تسليم الشيك" />
          <p className="text-sm text-muted">سيُنشأ في زوهو مصروف من حساب {bankLabel}. تأكد أن البيانات تطابق الشيك.</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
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
