// تسجيل شيك جديد: صورة الشيك ← قراءة المبلغ والرقم بكلود ← اختيار العميل بالبحث ← دفعة في زوهو،
// ومع وجهة «مورد آخر» دفعة مورد من حساب الشيكات المظهّرة.
// في أعلاها سؤالان (23/12/2026، بطلب ZEKRI): استلمنا من عميل أو دفعنا لمورد؟ ثم بشيك أو بتحويل بنكي؟
// شيك المورد في outcheque.tsx، والتحويل من عميل أو إلى مورد في transfer.tsx. ودفعة المورد للمدير ولمن أذن له،
// وغيره لا يرى السؤال الأول.
// القراءة اقتراح فقط، ولا يُكتب شيء في زوهو قبل «تسجيل الشيك» في بطاقة التأكيد.
import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Landmark, ReceiptText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Num } from '@/components/ltr';
import { Empty, ErrorBox, FormError, Note, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff, isRefused } from '@/lib/api';
import { useFixedBottom } from '@/lib/layout';
import { load as loadKey } from '@/lib/storage';
import { fmtDate, newRequestId, parseAmount, todayIso } from '@/lib/format';
import { DEST_LABELS } from './ui';
import { rotateDataUrl, shrink } from './media';
import { AllocList, KV, PartyPicker, type Party, type Suggest } from './pickers';
import { GroupField } from './edit';
import { OutChequeForm } from './outcheque';
import { TransferForm } from './transfer';
import { BigInput, FormBar, KindSwitch, RegisterShell, ShotArea, SideRow } from './regkit';
import type { Line } from './types';

export const LOC_FROM_LABEL: Record<string, string> = { 'الجزائر': 'ALGER', 'العلمة': 'EL EULMA' };
export type Options = {
  can_register: boolean; reader: boolean; destinations: string[]; locations: { key: string; label: string }[];
  // بنوك شيكات الشركة الصادرة: للمدير وحده، وإلا null
  out_banks: { key: string; label: string }[] | null;
  // البنوك التي تستقبل التحويلات من العملاء
  transfer_banks?: { key: string; label: string }[];
};
type Preview = { lines: Line[]; unused: number; vendor?: { lines: Line[]; unused: number } };

// صورة الشيك وقراءتها بكلود: مشتركة بين شيك العميل وشيك الشركة الصادر.
// القراءة تملأ المبلغ والرقم اقتراحاً فقط، وتقترح العميل (أو المورد في الشيك الصادر) من الاسم المكتوب على الشيك
// دون أن تختاره. والصورة تُدار قبل رفعها فتظهر معتدلة في التطبيق وفي زوهو.
// الوجهة من اسم المستفيد في شيك العميل (24/11/2026، بطلب ZEKRI): ELONAC لبنك AGB، وغيره للرستمية. تُختار ويغيّرها الموظف
export function useChequePhoto(reader: boolean, kind: 'in' | 'out',
  fill: (amount: string | null, number: string | null, suggest: Suggest | null, destination: string | null) => void) {
  const [image, setImage] = useState('');
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<{ tone?: 'warn' | 'ok'; text: string } | null>(null);

  async function onFile(f: File) {
    let shot: string;
    try { shot = await shrink(f); } catch (e) { toast(errText(e), 'err'); return; }
    setImage(shot);
    if (!reader) { setReadNote({ text: 'القراءة الآلية غير مُعدّة بعد. اكتب البيانات بيدك.' }); return; }
    setReadNote({ text: 'جارٍ قراءة الشيك…' });
    setReading(true);
    try {
      const { reading: r, suggest } = await api('/api/m/cheques/register/read', { method: 'POST', body: { image: shot, kind } });
      const filled: string[] = [];
      if (r.amount) filled.push('المبلغ');
      if (r.cheque_number) filled.push('الرقم');
      if (suggest) filled.push(kind === 'out' ? 'اسم المستفيد' : 'اسم صاحب الحساب');
      if (r.destination) filled.push(`الوجهة (${DEST_LABELS[r.destination] || r.destination}، من اسم المستفيد)`);
      fill(r.amount ? String(r.amount) : null, r.cheque_number || null, suggest || null, r.destination || null);
      setReadNote({
        tone: r.note ? 'warn' : 'ok',
        text: (filled.length ? 'قُرئ: ' + filled.join('، ') + '. راجعها مع الصورة.' : 'لم تُقرأ أي بيانات بثقة. اكتبها بيدك.') + (r.note ? ' ملاحظة: ' + r.note : ''),
      });
      if (r.rotation) { const rot = await rotateDataUrl(shot, r.rotation); setImage((cur) => (cur === shot ? rot : cur)); }
    } catch (e) {
      setReadNote({ tone: 'warn', text: errText(e) });
    } finally {
      setReading(false);
    }
  }
  return { image, reading, readNote, onFile };
}

// العميل المختار مسبقاً: من زر «سجّل شيكاً منه» في صفحة العميل (8/11/2026، بطلب ZEKRI). يُؤخذ مرة واحدة
let preset: Party | null = null;
export function registerFor(p: Party) { preset = p; location.hash = '#cheques/new'; }

export function RegisterPage({ onDone, onClose }: { onDone: (pid: string) => void; onClose: () => void }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState('');
  const [party, setParty] = useState<'customer' | 'vendor'>('customer');
  const [method, setMethod] = useState<'cheque' | 'transfer'>('cheque');
  // المورد الذي ندفع له، غير مورد التظهير أدناه
  const [payee, setPayee] = useState<Party | null>(null);
  const [outKey, setOutKey] = useState(0);
  const [customer, setCustomer] = useState<Party | null>(() => { const p = preset; preset = null; return p; });
  const [suggest, setSuggest] = useState<Suggest | null>(null);
  const [vendor, setVendor] = useState<Party | null>(null);
  const [amount, setAmount] = useState('');
  const [number, setNumber] = useState('');
  const [destination, setDestination] = useState('ELONAC');
  const [location, setLocation] = useState(() => LOC_FROM_LABEL[loadKey('shikati-location')] || '');
  const today = todayIso();
  const [date, setDate] = useState(today);
  const [error, setError] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  const errRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<Options>('/api/m/cheques/register/options').then(setOpts).catch((e) => setLoadError(errText(e)));
  }, []);

  useFixedBottom(112, !!opts && opts.can_register);
  const { image, reading, readNote, onFile } = useChequePhoto(!!opts?.reader, 'in', (a, n, s, d) => {
    if (a) setAmount(a); if (n) setNumber(n); setSuggest(s);
    // «مورد آخر» اختيار الموظف نفسه (التظهير)، فلا تغيّره القراءة
    if (d) setDestination((cur) => (cur === 'Autre Fournisseur' ? cur : d));
  });

  if (loadError) return <RegisterShell onClose={onClose} kindSwitch={null}><ErrorBox>{loadError}</ErrorBox></RegisterShell>;
  if (!opts) return <RegisterShell onClose={onClose} kindSwitch={null}><SkeletonList className="mt-0" rows={4} /></RegisterShell>;
  if (!opts.can_register) return <RegisterShell onClose={onClose} kindSwitch={null}><Empty>ليست لديك صلاحية تسجيل الشيكات.</Empty></RegisterShell>;

  // سؤالان بدل قائمة أنواع. الطريقة تبقى عند تغيير الطرف، والطرف والموقع مشتركان بين الشيك والتحويل،
  // وصورة الإشعار وبياناته تبقى بين تحويل العميل وتحويل المورد. العنوان يقول ماذا يُسجَّل.
  const kindSwitch = (
    <div className="flex flex-col gap-2">
      {opts.out_banks ? (
        <KindSwitch label="ممّن أو لمن الدفعة" value={party} onChange={setParty}
          options={[{ value: 'customer', label: 'استلمنا من عميل', icon: ArrowDownToLine }, { value: 'vendor', label: 'دفعنا لمورد', icon: ArrowUpFromLine }]} />
      ) : null}
      <KindSwitch label="طريقة الدفع" value={method} onChange={setMethod}
        options={[{ value: 'cheque', label: 'شيك', icon: ReceiptText }, { value: 'transfer', label: 'تحويل بنكي', icon: Landmark }]} />
    </div>
  );
  const title = `${method === 'cheque' ? 'شيك' : 'تحويل'} ${party === 'customer' ? 'من عميل' : 'لمورد'}`;
  const shell = { onClose, kindSwitch, title };
  if (method === 'transfer') {
    return (
      <TransferForm shell={shell} opts={opts} party={party} who={party === 'vendor' ? payee : customer} setWho={party === 'vendor' ? setPayee : setCustomer}
        location={location} setLocation={setLocation} onDone={onDone} />
    );
  }
  if (party === 'vendor') {
    return (
      <OutChequeForm key={outKey} shell={shell} opts={opts} vendor={payee} setVendor={setPayee} location={location} setLocation={setLocation}
        onDone={() => { setPayee(null); setOutKey((k) => k + 1); scrollTo({ top: 0 }); }} />
    );
  }

  const endorsed = destination === 'Autre Fournisseur';
  const locLabels = Object.fromEntries(opts.locations.map((l) => [l.key, l.label]));
  const missing: string[] = [];
  if (!customer) missing.push('العميل');
  if (endorsed && !vendor) missing.push('المورد');
  if (!parseAmount(amount)) missing.push('المبلغ');
  if (number.replace(/\D/g, '').length !== 7) missing.push('رقم الشيك');
  if (!location) missing.push('الموقع');
  if (!date) missing.push('التاريخ');

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    const amt = parseAmount(amount)!;
    const num = number.replace(/\D/g, '');
    const problems: string[] = [];
    if (!/^\d{7}$/.test(num) || num === '0000000') problems.push('رقم الشيك 7 أرقام');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) problems.push('تاريخ الاستلام لا يكون بعد اليوم');
    const show = (t: string) => { setError(t); setTimeout(() => errRef.current?.scrollIntoView({ block: 'center' }), 0); };
    if (problems.length) { show(problems.join('، ') + '.'); return; }
    if (locked.current) { show('محاولة التسجيل السابقة لم تُعرف نتيجتها. افتح «كل الشيكات» وتحقق قبل أي محاولة.'); return; }
    setChecking(true);
    try {
      const p = await api<Preview>('/api/m/cheques/register/preview', { method: 'POST', body: {
        customer_id: customer!.id, amount: amt, vendor_id: endorsed ? vendor!.id : undefined,
      } });
      setConfirm(p);
    } catch (e) {
      show(errText(e));
    } finally {
      setChecking(false);
    }
  }

  const form = {
    image, customer: customer!, vendor, amount: parseAmount(amount) || 0,
    cheque_number: number.replace(/\D/g, ''), destination, location, locationLabel: locLabels[location] || '', date,
  };

  const amt = parseAmount(amount);
  return (
    <RegisterShell {...shell} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      {/* المبلغ والرقم كبيران بخط سفلي: يطابقهما الموظف مع الصورة فوقهما */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} placeholder="0000000" value={number} onChange={(e) => setNumber(e.target.value)} className="text-xl tracking-[0.12em]" />
      </div>

      <div><span className="block text-sm text-muted">العميل</span><PartyPicker kind="customer" value={customer} onChange={setCustomer} suggest={suggest} underline /></div>

      <DateField label="متى استلمته؟" value={date} max={today} onChange={setDate} hint="لا يُقبل إيداع الشيك قبل هذا التاريخ." />

      <SideRow label="الوجهة">
        <Segmented label="الوجهة" value={destination} onChange={setDestination} options={opts.destinations.map((d) => ({ value: d, label: DEST_LABELS[d] || d }))} />
      </SideRow>
      {endorsed ? <GroupField label="المورد الذي سُلّم له الشيك"><PartyPicker kind="vendor" value={vendor} onChange={setVendor} /></GroupField> : null}
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <div ref={errRef}>{error ? <FormError>{error}</FormError> : null}</div>

      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ حساب التوزيع…" label="سجّل الشيك" amount={amt} onSubmit={submit} />

      {confirm ? (
        <RegisterConfirm requestId={requestId} form={form} preview={confirm} onClose={(res, cut) => {
          setConfirm(null);
          if (cut) locked.current = true;
          if (res) { toast(res.warning || 'تم تسجيل الشيك', res.warning ? 'warn' : 'ok'); setTimeout(() => onDone(res.payment_id), 0); }
        }} />
      ) : null}
    </RegisterShell>
  );
}

function RegisterConfirm({ requestId, form, preview, onClose }: { requestId: React.MutableRefObject<string>; form: any; preview: Preview; onClose: (res: any, cut: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const endorsed = form.destination === 'Autre Fournisseur';
  const finish = (res: any) => {
    setOpen(false);
    // الانتقال إلى صفحة الشيك بعد رجوع خطوة البطاقة في سجل المتصفح
    setTimeout(() => onClose(res, cut), res ? 450 : 0);
  };

  async function run() {
    setBusy(true);
    setFailed('');
    try {
      const res = await api('/api/m/cheques/register', { method: 'POST', body: {
        request_id: requestId.current, customer_id: form.customer.id, customer: form.customer.name,
        amount: form.amount, cheque_number: form.cheque_number, destination: form.destination, location: form.location,
        image: form.image || undefined, date: form.date,
        vendor_id: endorsed ? form.vendor.id : undefined, vendor: endorsed ? form.vendor.name : undefined,
      } });
      setBusy(false);
      finish(res);
    } catch (e) {
      setFailed(errText(e));
      // لا إعادة: لا نعرف إن كان زوهو أنشأ الدفعة
      if (isCutOff(e)) setCut(true);
      if (isRefused(e)) requestId.current = newRequestId();
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(null)} busy={busy} title="تأكيد تسجيل الشيك">
      {form.image ? <img src={form.image} alt="صورة الشيك" className="mt-1 block max-h-[260px] w-full bg-surface-alt object-contain" />
        : <div className="flex items-center justify-center bg-surface-alt p-4 text-sm text-soft">دون صورة</div>}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="العميل">{form.customer.name}</KV>
        <KV label="المبلغ"><Amount value={form.amount} /></KV>
        <KV label="رقم الشيك"><Num>{form.cheque_number}</Num></KV>
        <KV label="الوجهة">{DEST_LABELS[form.destination]}</KV>
        {endorsed ? <KV label="المورد">{form.vendor.name}</KV> : null}
        <KV label="الموقع">{form.locationLabel}</KV>
        <KV label="تاريخ الاستلام"><Num>{fmtDate(form.date)}</Num></KV>
      </dl>
      <h3 className="mb-1 mt-3 text-base">{endorsed ? 'التوزيع على فواتير العميل' : 'التوزيع على الفواتير'}</h3>
      <AllocList lines={preview.lines} emptyText="لا فواتير غير مدفوعة لهذا العميل." />
      {preview.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={preview.unused} className="font-semibold" /> رصيداً مسبقاً للعميل.</Note> : null}
      {endorsed && preview.vendor ? (
        <>
          <h3 className="mb-1 mt-3 text-base">التوزيع على فواتير المورد</h3>
          <AllocList lines={preview.vendor.lines} emptyText="لا فواتير غير مدفوعة لهذا المورد." />
          {preview.vendor.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={preview.vendor.unused} className="font-semibold" /> رصيداً مسبقاً عند المورد.</Note> : null}
        </>
      ) : null}
      <p className="text-sm text-muted">تأكد أن البيانات تطابق الشيك. سيُسجَّل في زوهو باسمك.</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : 'تسجيل الشيك'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(null)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}
