// شيك منّا لمورد (للمدير وحده): شيك الشركة الصادر من أحد بنوكها، يُسجَّل دفعة مورد بطريقة «شيك»
// موزّعة آلياً على أقدم فواتير المورد، وحالته «سُلّم للمورد». ليس تظهيراً لشيك عميل.
// لا يُكتب شيء في زوهو قبل «سجّل دفعة المورد» في بطاقة التأكيد، ولا إعادة بعد انقطاع الرد.
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff, isRefused } from '@/lib/api';
import { fmtDate, newRequestId, parseAmount, todayIso } from '@/lib/format';
import { AllocList, KV, PartyPicker, type Party, type Suggest } from './pickers';
import { useChequePhoto, type Options } from './register';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, type Shell } from './regkit';
import type { Line } from './types';

type Preview = { lines: Line[]; unused: number; balance: number | null };
type Form = {
  image: string; vendor: Party; amount: number; cheque_number: string;
  bank: string; bankLabel: string; location: string; locationLabel: string; date: string;
};

// المورد والموقع من الشاشة الأم، فيبقيان عند التبديل بين الشيك والتحويل
export function OutChequeForm({ shell, opts, vendor, setVendor, location, setLocation, onDone }: {
  shell: Shell; opts: Options; vendor: Party | null; setVendor: (p: Party | null) => void;
  location: string; setLocation: (v: string) => void; onDone: (pid: string) => void;
}) {
  const banks = opts.out_banks || [];
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [amount, setAmount] = useState('');
  const [number, setNumber] = useState('');
  const [bank, setBank] = useState(banks[0]?.key || '');
  const today = todayIso();
  const [date, setDate] = useState(today);
  const [error, setError] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  const errRef = useRef<HTMLDivElement>(null);
  const { image, reading, readNote, onFile } = useChequePhoto(opts.reader, 'out', (a, n, s) => { if (a) setAmount(a); if (n) setNumber(n); setSuggest(s); });

  const digits = number.replace(/\D/g, '');
  const missing: string[] = [];
  if (!vendor) missing.push('المورد');
  if (!parseAmount(amount)) missing.push('المبلغ');
  if (digits.length !== 7) missing.push('رقم الشيك');
  if (!date) missing.push('التاريخ');
  if (!bank) missing.push('البنك');
  if (!location) missing.push('الموقع');

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    const show = (t: string) => { setError(t); setTimeout(() => errRef.current?.scrollIntoView({ block: 'center' }), 0); };
    const problems: string[] = [];
    if (digits === '0000000') problems.push('رقم الشيك 7 أرقام');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) problems.push('تاريخ التسليم لا يكون بعد اليوم');
    if (problems.length) { show(problems.join('، ') + '.'); return; }
    if (locked.current) { show('محاولة التسجيل السابقة لم تُعرف نتيجتها. تحقق من دفعات الموردين في زوهو قبل أي محاولة.'); return; }
    setChecking(true);
    try {
      setConfirm(await api<Preview>('/api/m/cheques/register/out/preview', { method: 'POST', body: { vendor_id: vendor!.id, amount: parseAmount(amount), bank } }));
    } catch (e) {
      show(errText(e));
    } finally {
      setChecking(false);
    }
  }

  const form: Form | null = vendor ? {
    image, vendor, amount: parseAmount(amount) || 0, cheque_number: digits,
    bank, bankLabel: banks.find((b) => b.key === bank)?.label || '', location,
    locationLabel: opts.locations.find((l) => l.key === location)?.label || '', date,
  } : null;

  return (
    <RegisterShell {...shell} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      {/* كشيك العميل: المبلغ والرقم كبيران تحت الصورة */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} placeholder="0000000" value={number} onChange={(e) => setNumber(e.target.value)} className="text-xl tracking-[0.12em]" />
      </div>

      <div><span className="block text-sm text-muted">المورد</span><PartyPicker kind="vendor" value={vendor} onChange={setVendor} suggest={suggest} underline /></div>

      <DateField label="تاريخ تسليم الشيك" value={date} max={today} onChange={setDate} hint="تاريخ الدفعة في زوهو." />

      <SideRow label="البنك">
        <Segmented label="البنك المسحوب عليه" value={bank} onChange={setBank} options={banks.map((b) => ({ value: b.key, label: b.label }))} />
      </SideRow>
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <div ref={errRef}>{error ? <FormError>{error}</FormError> : null}</div>

      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ حساب التوزيع…" label="سجّل شيك المورد" amount={parseAmount(amount)} onSubmit={submit} />

      {confirm && form ? (
        <OutConfirm requestId={requestId} form={form} preview={confirm} onClose={(res, cut) => {
          setConfirm(null);
          if (cut) locked.current = true;
          if (res) {
            toast(res.warning || `سُجّل شيك ${form.cheque_number} للمورد ${form.vendor.name}`, res.warning ? 'warn' : 'ok');
            setTimeout(() => onDone(res.vendor_payment_id), 0);
          }
        }} />
      ) : null}
    </RegisterShell>
  );
}

function OutConfirm({ requestId, form, preview, onClose }: { requestId: React.MutableRefObject<string>; form: Form; preview: Preview; onClose: (res: any, cut: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (res: any) => {
    setOpen(false);
    setTimeout(() => onClose(res, cut), res ? 450 : 0);
  };

  async function run() {
    setBusy(true);
    setFailed('');
    try {
      const res = await api('/api/m/cheques/register/out', { method: 'POST', body: {
        request_id: requestId.current, vendor_id: form.vendor.id, vendor: form.vendor.name, amount: form.amount,
        cheque_number: form.cheque_number, bank: form.bank, location: form.location, date: form.date, image: form.image || undefined,
      } });
      setBusy(false);
      finish(res);
    } catch (e) {
      setFailed(errText(e));
      // لا إعادة: لا نعرف إن كان زوهو أنشأ دفعة المورد
      if (isCutOff(e)) setCut(true);
      if (isRefused(e)) requestId.current = newRequestId();
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(null)} busy={busy} title="تأكيد شيك صادر لمورد">
      {form.image ? <img src={form.image} alt="صورة الشيك" className="mt-1 block max-h-[260px] w-full bg-surface-alt object-contain" />
        : <div className="flex items-center justify-center bg-surface-alt p-4 text-sm text-soft">دون صورة</div>}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المورد">{form.vendor.name}</KV>
        <KV label="المبلغ"><Amount value={form.amount} /></KV>
        <KV label="رقم الشيك"><Num>{form.cheque_number}</Num></KV>
        <KV label="البنك">{form.bankLabel}</KV>
        <KV label="الموقع">{form.locationLabel}</KV>
        <KV label="تاريخ التسليم"><Num>{fmtDate(form.date)}</Num></KV>
      </dl>
      <h3 className="mb-1 mt-3 text-base">التوزيع على فواتير المورد</h3>
      <AllocList lines={preview.lines} emptyText="لا فواتير غير مدفوعة لهذا المورد." />
      {preview.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={preview.unused} className="font-semibold" /> رصيداً مسبقاً عند المورد.</Note> : null}
      <BankBalance balance={preview.balance} amount={form.amount} bankLabel={form.bankLabel} after="بعد هذا الشيك" before="في البنك قبل تسليم الشيك" />
      <p className="text-sm text-muted">ستُنشأ في زوهو دفعة مورد من حساب {form.bankLabel} بحالة «سُلّم للمورد». تأكد أن البيانات تطابق الشيك.</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : 'سجّل دفعة المورد'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(null)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}

// رصيد البنك في زوهو قبل دفعة المورد وبعدها، للشيك وللتحويل: تحذير دون منع (اختيار ZEKRI يوم 29/11/2026).
// رصيد الدفاتر في زوهو قد يختلف عن كشف البنك، فالقرار للمستخدم.
export function BankBalance({ balance, amount, bankLabel, after: afterLabel, before }: { balance: number | null; amount: number; bankLabel: string; after: string; before: string }) {
  if (balance === null) {
    return <Note tone="warn" className="mb-2 mt-3">تعذّرت قراءة رصيد {bankLabel} من زوهو. تأكد من الرصيد {before}.</Note>;
  }
  const after = Math.round((balance - amount) * 100) / 100;
  return (
    <>
      <h3 className="mb-1 mt-3 text-base">رصيد {bankLabel} في زوهو</h3>
      <dl className="m-0 flex flex-col">
        <KV label="الرصيد الآن"><Amount value={balance} /></KV>
        <KV label={afterLabel}><Amount value={after} className={after < 0 ? 'text-danger' : undefined} /></KV>
      </dl>
      {after < 0
        ? <Note tone="warn" className="mb-2 mt-2">الرصيد في زوهو لا يكفي: ينقص <Amount value={-after} className="font-semibold" />. يمكنك المتابعة، لكن تأكد من الرصيد الفعلي {before}.</Note>
        : <Note compact plain className="mt-1">رصيد الدفاتر في زوهو، وقد يختلف عن كشف البنك.</Note>}
    </>
  );
}
