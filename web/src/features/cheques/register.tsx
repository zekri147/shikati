// تسجيل شيك جديد: صورة الشيك ← قراءة المبلغ والرقم بكلود ← اختيار العميل بالبحث ← دفعة في زوهو،
// ومع وجهة «مورد آخر» دفعة مورد من حساب الشيكات المظهّرة.
// منذ 26/12/2026 (بطلب ZEKRI) لكل نوع شاشته في قسمه، فلا سؤال عن الطرف ولا الطريقة: شيك من عميل هنا (قسم الشيكات)،
// وشيك المورد في outcheque.tsx، والتحويل من عميل أو إلى مورد في transfer.tsx. ودفعة المورد للمدير ولمن أذن له.
// القراءة اقتراح فقط، ولا يُكتب شيء في زوهو قبل «تسجيل الشيك» في بطاقة التأكيد.
import { useEffect, useState } from 'react';
import { DateField } from '@/components/ui/datefield';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Num } from '@/components/ltr';
import { chequeLetter, Recorded } from '@/components/recorded';
import { RecordConfirm, RecordError, useKeep, useRecord, WithDraft, type FormDraft } from '@/components/record';
import { Empty, ErrorBox, Note, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { rememberParty } from '@/lib/draft';
import { useFixedBottom } from '@/lib/layout';
import { load as loadKey } from '@/lib/storage';
import { fmtDate, parseAmount, todayIso } from '@/lib/format';
import { DEST_LABELS, destChoice } from './ui';
import { rotateDataUrl, shrink } from './media';
import { AllocList, KV, PartyPicker, type Party, type Suggest } from './pickers';
import { GroupField } from './edit';
import { DutyForm } from './duty';
import { OutChequeForm } from './outcheque';
import { TransferForm } from './transfer';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, type Shell } from './regkit';
import type { Line } from './types';

export const LOC_FROM_LABEL: Record<string, string> = { 'الجزائر': 'ALGER', 'العلمة': 'EL EULMA' };
export type Options = {
  can_register: boolean; reader: boolean; destinations: string[]; locations: { key: string; label: string }[];
  // بنوك شيكات الشركة الصادرة: للمدير وحده، وإلا null
  out_banks: { key: string; label: string }[] | null;
  duty_kinds?: { id: string; title: string }[];
  // البنوك التي تستقبل التحويلات من العملاء. direct: يُسجَّل في حساب البنك مباشرة دون إيداع (الرستمية)
  transfer_banks?: { key: string; label: string; direct?: boolean }[];
};
type Preview = { lines: Line[]; unused: number; phone: string; vendor?: { lines: Line[]; unused: number } };

// صورة الشيك وقراءتها بكلود: مشتركة بين شيك العميل وشيك الشركة الصادر.
// القراءة تملأ المبلغ والرقم اقتراحاً فقط، وتقترح العميل (أو المورد في الشيك الصادر) من الاسم المكتوب على الشيك
// دون أن تختاره. والصورة تُدار قبل رفعها فتظهر معتدلة في التطبيق وفي زوهو.
// الوجهة من اسم المستفيد في شيك العميل (24/11/2026، بطلب ZEKRI): ELONAC لبنك AGB، وغيره للرستمية. تُختار ويغيّرها الموظف
export function useChequePhoto(reader: boolean, kind: 'in' | 'out' | 'duty',
  fill: (amount: string | null, number: string | null, suggest: Suggest | null, destination: string | null, duty: string | null) => void) {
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
      const { reading: r, suggest, duty } = await api('/api/m/cheques/register/read', { method: 'POST', body: { image: shot, kind } });
      const filled: string[] = [];
      if (r.amount) filled.push('المبلغ');
      if (r.cheque_number) filled.push('الرقم');
      if (suggest) filled.push(kind === 'out' ? 'اسم المستفيد' : 'اسم صاحب الحساب');
      if (duty) filled.push('النوع (من اسم المستفيد)');
      if (r.destination) filled.push(`الوجهة (${DEST_LABELS[r.destination] || r.destination}، من اسم المستفيد)`);
      fill(r.amount ? String(r.amount) : null, r.cheque_number || null, suggest || null, r.destination || null, duty || null);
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
  // setImage: صورة المسودة تعود دون قراءة ثانية، فالبيانات عادت معها
  return { image, setImage, reading, readNote, onFile };
}

// الموقع الذي عمل فيه الموظف آخر مرة
export const lastLocation = () => LOC_FROM_LABEL[loadKey('shikati-location')] || '';

// لكل نوع نموذجه، وما كُتب في كل نموذج يُحفظ وحده حتى يُسجَّل
export function RegisterPage({ party, method, onSaved, onDone, onClose }: {
  party: 'customer' | 'vendor'; method: 'cheque' | 'transfer' | 'duty'; onClose: () => void;
  // onSaved: فور النجاح، لتُقرأ القوائم من جديد. وonDone حين يغادر النموذج
  onSaved: () => void; onDone: (pid: string) => void;
}) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState('');
  const loadOpts = () => api<Options>('/api/m/cheques/register/options').then((o) => { setOpts(o); setLoadError(''); }).catch((e) => setLoadError(errText(e)));
  useEffect(() => { loadOpts(); }, []);
  useFixedBottom(112, !!opts && opts.can_register);

  const title = method === 'duty' ? 'شيك ضرائب أو كناس' : `${method === 'cheque' ? 'شيك' : 'تحويل'} ${party === 'customer' ? 'من زبون' : 'لمورد'}`;
  const shell = { onClose, title };
  if (loadError) return <RegisterShell {...shell}><ErrorBox onRetry={loadOpts}>{loadError}</ErrorBox></RegisterShell>;
  if (!opts) return <RegisterShell {...shell}><SkeletonList className="mt-0" rows={4} /></RegisterShell>;
  if (!opts.can_register) return <RegisterShell {...shell}><Empty>ليست لديك صلاحية تسجيل الشيكات.</Empty></RegisterShell>;
  if (party === 'vendor' && !opts.out_banks) return <RegisterShell {...shell}><Empty>دفعات الموردين يسجّلها المدير ومن أذن له بها.</Empty></RegisterShell>;

  const common = { shell, opts, onDone: (pid: string) => { onSaved(); onDone(pid); } };
  if (method === 'duty') return <WithDraft<any> form="duty">{(draft) => <DutyForm {...common} draft={draft} />}</WithDraft>;
  if (method === 'transfer') return <WithDraft<any> form={'transfer-' + party}>{(draft) => <TransferForm {...common} party={party} draft={draft} />}</WithDraft>;
  if (party === 'vendor') return <WithDraft<any> form="out-cheque">{(draft) => <OutChequeForm {...common} draft={draft} />}</WithDraft>;
  return <WithDraft<Saved> form="cheque">{(draft) => <ChequeForm {...common} onSaved={onSaved} onDone={onDone} draft={draft} />}</WithDraft>;
}

type Saved = {
  customer: Party | null; vendor: Party | null; suggest: Suggest | null; amount: string; number: string; destination: string; location: string; date: string;
};

function ChequeForm({ shell, opts, draft, onSaved, onDone }: { shell: Shell; opts: Options; draft: FormDraft<Saved>; onSaved: () => void; onDone: (pid: string) => void }) {
  // المسودة، أو زبون الشيك السابق وموقعه («سجّل شيكاً آخر لنفس الزبون»)
  const was: Partial<Saved> | null = draft.start || draft.seed;
  const today = todayIso();
  const [customer, setCustomer] = useState<Party | null>(was?.customer || null);
  const [suggest, setSuggest] = useState<Suggest | null>(was?.suggest || null);
  const [vendor, setVendor] = useState<Party | null>(was?.vendor || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [number, setNumber] = useState(was?.number || '');
  const [destination, setDestination] = useState(was?.destination && opts.destinations.includes(was.destination) ? was.destination : 'ELONAC');
  const [location, setLocation] = useState(was?.location || lastLocation());
  const [date, setDate] = useState(was?.date || today);
  const { image, setImage, reading, readNote, onFile } = useChequePhoto(opts.reader, 'in', (a, n, s, d) => {
    if (a) setAmount(a); if (n) setNumber(n); setSuggest(s);
    // «مورد آخر» اختيار الموظف نفسه (التظهير)، فلا تغيّره القراءة
    if (d) setDestination((cur) => (cur === 'Autre Fournisseur' ? cur : d));
  });
  useKeep(draft, { customer, vendor, suggest, amount, number, destination, location, date }, !!((customer && customer.id !== draft.seed?.customer?.id) || vendor || amount || number), image, setImage);

  const endorsed = destination === 'Autre Fournisseur';
  const amt = parseAmount(amount);
  const num = number.replace(/\D/g, '');
  const missing: string[] = [];
  if (!customer) missing.push('الزبون');
  if (endorsed && !vendor) missing.push('المورد');
  if (!amt) missing.push('المبلغ');
  if (num.length !== 7) missing.push('رقم الشيك');
  if (!location) missing.push('الموقع');
  if (!date) missing.push('التاريخ');

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, lockedText: 'محاولة التسجيل السابقة لم تُعرف نتيجتها. ابحث عنه في «من الزبائن» وتحقق قبل أي محاولة.',
    check: () => {
      const problems: string[] = [];
      if (num === '0000000') problems.push('رقم الشيك 7 أرقام');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) problems.push('تاريخ الاستلام لا يكون بعد اليوم');
      return problems.length ? problems.join('، ') + '.' : null;
    },
    preview: () => api<Preview>('/api/m/cheques/register/preview', { method: 'POST', body: { customer_id: customer!.id, amount: amt, vendor_id: endorsed ? vendor!.id : undefined } }),
  });

  return (
    <RegisterShell {...shell} draft={draft} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      {/* المبلغ والرقم كبيران بخط سفلي: يطابقهما الموظف مع الصورة فوقهما */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} placeholder="0000000" value={number} onChange={(e) => setNumber(e.target.value)} className="text-xl tracking-[0.12em]" />
      </div>

      <div><span className="block text-sm text-muted">الزبون</span><PartyPicker kind="customer" value={customer} onChange={setCustomer} suggest={suggest} underline /></div>

      <DateField label="متى استلمته؟" value={date} max={today} onChange={setDate} hint="لا يُقبل إيداع الشيك قبل هذا التاريخ." />

      <SideRow label="الوجهة">
        <Segmented label="الوجهة" value={destination} onChange={setDestination} options={opts.destinations.map((d) => ({ value: d, label: destChoice(d) }))} />
      </SideRow>
      {endorsed ? <GroupField label="المورد الذي سُلّم له الشيك"><PartyPicker kind="vendor" value={vendor} onChange={setVendor} /></GroupField> : null}
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ حساب التوزيع…" label="سجّل الشيك" amount={amt} />

      {confirm && customer && amt ? (
        <RecordConfirm<{ payment_id: string; warning?: string }> rec={rec} title="تأكيد تسجيل الشيك" path="/api/m/cheques/register" label="تسجيل الشيك"
          body={{
            customer_id: customer.id, customer: customer.name, amount: amt, cheque_number: num, destination, location, image: image || undefined, date,
            vendor_id: endorsed ? vendor!.id : undefined, vendor: endorsed ? vendor!.name : undefined,
          }}
          done={(r) => ({ text: r.warning || 'تم تسجيل الشيك', tone: r.warning ? 'warn' : 'ok' })}
          onSaved={() => { rememberParty('customer', customer); if (endorsed) rememberParty('vendor', vendor!); onSaved(); }}
          after={(_, leave) => ({
            title: 'سُجّل الشيك',
            body: <Recorded name={customer.name} amount={amt} phone={confirm.phone} text={chequeLetter(amt, num, date)} onClose={() => leave()}
              again={{ label: 'سجّل شيكاً آخر لنفس الزبون', onClick: () => leave(() => draft.restart({ customer, location })) }} />,
          })}
          onDone={(r) => onDone(r.payment_id)}>
          <ConfirmShot image={image} />
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="الزبون">{customer.name}</KV>
            <KV label="المبلغ"><Amount value={amt} /></KV>
            <KV label="رقم الشيك"><Num>{num}</Num></KV>
            <KV label="الوجهة">{DEST_LABELS[destination]}</KV>
            {endorsed ? <KV label="المورد">{vendor!.name}</KV> : null}
            <KV label="الموقع">{opts.locations.find((l) => l.key === location)?.label}</KV>
            <KV label="تاريخ الاستلام"><Num>{fmtDate(date)}</Num></KV>
          </dl>
          <h3 className="mb-1 mt-3 text-base">{endorsed ? 'التوزيع على فواتير الزبون' : 'التوزيع على الفواتير'}</h3>
          <AllocList lines={confirm.lines} emptyText="لا فواتير غير مدفوعة لهذا الزبون." />
          {confirm.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={confirm.unused} className="font-semibold" /> رصيداً مسبقاً للزبون.</Note> : null}
          {endorsed && confirm.vendor ? (
            <>
              <h3 className="mb-1 mt-3 text-base">التوزيع على فواتير المورد</h3>
              <AllocList lines={confirm.vendor.lines} emptyText="لا فواتير غير مدفوعة لهذا المورد." />
              {confirm.vendor.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={confirm.vendor.unused} className="font-semibold" /> رصيداً مسبقاً عند المورد.</Note> : null}
            </>
          ) : null}
          <p className="text-sm text-muted">تأكد أن البيانات تطابق الشيك. سيُسجَّل في زوهو باسمك.</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
  );
}

// صورة الشيك في أعلى بطاقة التأكيد
export const ConfirmShot = ({ image }: { image: string }) => (image
  ? <img src={image} alt="صورة الشيك" className="mt-1 block max-h-[260px] w-full bg-surface-alt object-contain" />
  : <div className="flex items-center justify-center bg-surface-alt p-4 text-sm text-soft">دون صورة</div>);
