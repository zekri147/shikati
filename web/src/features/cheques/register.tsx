// تسجيل شيك جديد: صورة الشيك ← قراءة المبلغ والرقم بكلود ← اختيار العميل بالبحث ← دفعة في زوهو،
// ومع وجهة «مورد آخر» دفعة مورد من حساب الشيكات المظهّرة.
// وللمدير نوع ثانٍ «شيك منّا لمورد» (outcheque.tsx): دفعة مورد من حساب البنك.
// ولكل من يسجّل «تحويل بنكي» (transfer.tsx): دفعة عميل تُودَع فوراً في البنك، دون عهدة.
// القراءة اقتراح فقط، ولا يُكتب شيء في زوهو قبل «تسجيل الشيك» في بطاقة التأكيد.
import { useEffect, useRef, useState } from 'react';
import { Camera, Check, ImageIcon, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { DateField } from '@/components/ui/datefield';
import { Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Num } from '@/components/ltr';
import { Empty, ErrorBox, FormError, Note, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff } from '@/lib/api';
import { useFixedBottom } from '@/lib/layout';
import { load as loadKey } from '@/lib/storage';
import { fmtDate, newRequestId, parseAmount, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { DEST_LABELS } from './ui';
import { rotateDataUrl, shrink } from './media';
import { AllocList, Block, KV, PartyPicker, type Party, type Suggest } from './pickers';
import { GroupField } from './edit';
import { OutChequeForm } from './outcheque';
import { TransferForm } from './transfer';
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

// خطوة مرقّمة بعنوان بارز فوق مجموعتها: تظهر علامة ✓ حين تكتمل، فيرى الموظف ما بقي بنظرة
export function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <Block strong title={<>
        <span aria-hidden className={cn('num inline-flex size-6 flex-none items-center justify-center text-sm', done ? 'bg-selected text-selected-ink' : 'border border-line-strong text-muted')}>
          {done ? <Check className="size-4" strokeWidth={3} /> : n}
        </span>
        <span>{title}</span>
        {done ? <span className="sr-only">(مكتملة)</span> : null}
      </>}>
      {children}
    </Block>
  );
}

// مؤشر التقدّم أعلى الشاشة: أربع خطوات، والمكتملة بلون «المختار»
export function StepsProgress({ done }: { done: boolean[] }) {
  const n = done.filter(Boolean).length;
  return (
    <div>
      <div className="mb-2 text-sm text-muted">{n === done.length ? 'الخطوات كلها مكتملة' : `أكملت ${n} من ${done.length} خطوات`}</div>
      <div aria-hidden className="flex gap-1">{done.map((d, i) => <span key={i} className={cn('h-1 flex-1 transition-colors duration-200', d ? 'bg-selected' : 'bg-line-strong')} />)}</div>
    </div>
  );
}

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

// رأس شاشة التسجيل (ميداني 2.0): أعلى داكن فيه الإغلاق ونوع التسجيل، ثم صورة الشيك، ثم لوح البيانات تحته
function RegisterShell({ onClose, kindSwitch, top, children }: { onClose: () => void; kindSwitch: React.ReactNode; top?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="-mx-4 -mt-[calc(16px+env(safe-area-inset-top))] bg-hero px-4 pb-12 pt-[calc(12px+env(safe-area-inset-top))] text-white [&_:focus-visible]:outline-white">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <button type="button" onClick={onClose} aria-label="إغلاق" className="flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark">
            <X aria-hidden className="size-5.5" />
          </button>
          <h1 className="m-0 text-base font-semibold">تسجيل جديد</h1>
          <span aria-hidden className="size-11 flex-none" />
        </div>
        {kindSwitch ? <div className="mt-4">{kindSwitch}</div> : null}
        {top}
      </div>
      <section className="cut-tl -mx-4 -mt-7 flex min-h-[55vh] flex-col gap-4 bg-surface px-4 pb-4 pt-5">{children}</section>
    </>
  );
}

// نوع التسجيل على الداكن: المختار لوح أبيض
function KindSwitch<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div role="radiogroup" aria-label="نوع التسجيل" className="flex gap-1 bg-hero-raised p-1">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cn('min-h-10 flex-1 px-2 text-sm', o.value === value ? 'bg-white font-bold text-ink-black' : 'text-white active:bg-press-on-dark')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// صورة الشيك على الداكن: إطار بعلامات الزوايا، أو زر تصوير كبير. والقراءة سطر تحتها
function ShotArea({ image, reading, readNote, onFile }: { image: string; reading: boolean; readNote: { tone?: 'warn' | 'ok'; text: string } | null; onFile: (f: File) => void }) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) onFile(f); };
  const corner = 'pointer-events-none absolute size-6 border-white';
  return (
    <div className="mt-4 flex flex-col items-center gap-3">
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
      <input ref={gal} type="file" accept="image/*" hidden onChange={pick} />
      <div className="relative w-full px-3 py-3">
        <span aria-hidden className={cn(corner, 'right-0 top-0 border-r-3 border-t-3')} />
        <span aria-hidden className={cn(corner, 'left-0 top-0 border-l-3 border-t-3')} />
        <span aria-hidden className={cn(corner, 'bottom-0 right-0 border-b-3 border-r-3')} />
        <span aria-hidden className={cn(corner, 'bottom-0 left-0 border-b-3 border-l-3')} />
        {image ? (
          <img src={image} alt="صورة الشيك" className={cn('block max-h-[200px] w-full object-contain', reading && 'motion-safe:animate-pulse')} />
        ) : (
          <button type="button" disabled={reading} onClick={() => cam.current?.click()}
            className="flex h-[164px] w-full flex-col items-center justify-center gap-2 bg-hero-raised text-lg font-bold text-white active:bg-press-on-dark">
            <Camera aria-hidden className="size-9" strokeWidth={1.6} />صوّر الشيك
          </button>
        )}
      </div>
      <div className="flex w-full items-center justify-between gap-2">
        <span aria-live="polite" className="flex min-w-0 items-start gap-2 text-sm">
          <span aria-hidden className={cn('mt-2 size-2 flex-none', reading ? 'bg-white' : readNote?.tone === 'ok' ? 'bg-success' : readNote?.tone === 'warn' ? 'bg-warning' : 'bg-on-dark-muted')} />
          <span className="min-w-0">{readNote ? readNote.text : 'صوّره مسطّحاً في ضوء جيد، فيقرأ التطبيق المبلغ والرقم.'}</span>
        </span>
        <span className="flex flex-none gap-1">
          {image ? <button type="button" disabled={reading} onClick={() => cam.current?.click()} className="min-h-11 px-2 text-sm font-semibold text-white active:bg-press-on-dark"><Camera aria-hidden className="me-1 inline size-4" />إعادة</button> : null}
          <button type="button" disabled={reading} onClick={() => gal.current?.click()} className="min-h-11 px-2 text-sm font-semibold text-white active:bg-press-on-dark"><ImageIcon aria-hidden className="me-1 inline size-4" />المعرض</button>
        </span>
      </div>
    </div>
  );
}

// صف بتسمية جانبية قصيرة: «الوجهة» و«الموقع» (ميداني 2.0)
function SideRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 flex-none text-sm font-bold">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function RegisterPage({ onDone, onClose }: { onDone: (pid: string) => void; onClose: () => void }) {
  const [opts, setOpts] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState('');
  const [kind, setKind] = useState<'in' | 'out' | 'transfer'>('in');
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

  // ماذا يُسجَّل: شيك من عميل، أو تحويل بنكي من عميل، وللمدير شيك منّا لمورد (دفعة مورد من البنك).
  // بيانات شيك العميل تبقى عند التبديل، والعميل والموقع مشتركان بين الشيك والتحويل.
  const kinds: { value: 'in' | 'out' | 'transfer'; label: string }[] = [{ value: 'in', label: opts.out_banks ? 'شيك عميل' : 'شيك من عميل' }];
  if (opts.transfer_banks?.length) kinds.push({ value: 'transfer', label: 'تحويل بنكي' });
  if (opts.out_banks) kinds.push({ value: 'out', label: 'شيك لمورد' });
  const kindSwitch = kinds.length > 1 ? <KindSwitch value={kind} onChange={setKind} options={kinds} /> : null;
  if (kind === 'transfer' && opts.transfer_banks?.length) {
    return (
      <RegisterShell onClose={onClose} kindSwitch={kindSwitch}>
        <TransferForm opts={opts} customer={customer} setCustomer={setCustomer} location={location} setLocation={setLocation}
          onDone={onDone} />
      </RegisterShell>
    );
  }
  if (kind === 'out' && opts.out_banks) {
    return (
      <RegisterShell onClose={onClose} kindSwitch={kindSwitch}>
        <OutChequeForm key={outKey} opts={opts} onDone={() => { setOutKey((k) => k + 1); scrollTo({ top: 0 }); }} />
      </RegisterShell>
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
    requestId: requestId.current, image, customer: customer!, vendor, amount: parseAmount(amount) || 0,
    cheque_number: number.replace(/\D/g, ''), destination, location, locationLabel: locLabels[location] || '', date,
  };

  const amt = parseAmount(amount);
  const underline = 'num w-full border-0 border-b-2 border-foreground bg-transparent px-0 pb-1 pt-0.5 text-right font-semibold text-foreground outline-offset-4 placeholder:text-soft placeholder:font-normal';
  return (
    <RegisterShell onClose={onClose} kindSwitch={kindSwitch} top={<ShotArea image={image} reading={reading} readNote={readNote} onFile={onFile} />}>
      {/* المبلغ والرقم كبيران بخط سفلي: يطابقهما الموظف مع الصورة فوقهما */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <label className="flex flex-col gap-0.5 text-sm text-muted">المبلغ (دج)
          <input inputMode="decimal" dir="ltr" placeholder="0.00" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)}
            className={cn(underline, 'h-12 text-2xl')} />
        </label>
        <label className="flex flex-col gap-0.5 text-sm text-muted">رقم الشيك
          <input inputMode="numeric" dir="ltr" maxLength={7} placeholder="7 أرقام" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)}
            className={cn(underline, 'h-12 text-xl tracking-[0.12em]')} />
        </label>
      </div>

      <div><span className="mb-2 block text-sm font-bold">العميل</span><PartyPicker kind="customer" value={customer} onChange={setCustomer} suggest={suggest} /></div>

      <DateField label="متى استلمته؟" value={date} max={today} onChange={setDate} hint="لا يُقبل إيداع الشيك قبل هذا التاريخ." />

      <SideRow label="الوجهة">
        <Segmented label="الوجهة" value={destination} onChange={setDestination} options={opts.destinations.map((d) => ({ value: d, label: DEST_LABELS[d] || d }))} />
      </SideRow>
      {endorsed ? <GroupField label="المورد الذي سُلّم له الشيك"><PartyPicker kind="vendor" value={vendor} onChange={setVendor} /></GroupField> : null}
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <div ref={errRef}>{error ? <FormError>{error}</FormError> : null}</div>

      {/* الزر الثابت «سجّل الشيك» بمبلغه، وفوقه ما ينقص. الباهت حتى تكتمل البيانات، والتأكيد بعده يعرض التوزيع */}
      <div className="formbar fixed inset-x-0 bottom-0 z-[21] flex flex-col gap-2 border-t border-line bg-surface px-4 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2">
        <div aria-live="polite" className={cn('min-w-0 text-sm leading-snug', loud && missing.length ? 'font-semibold text-danger' : 'text-muted')}>
          {missing.length ? 'ينقص: ' + missing.join('، ') : 'البيانات كاملة. راجعها ثم سجّل.'}
        </div>
        <Button variant="primary" size="lg" className="cut-md w-full justify-between" blocked={missing.length > 0} disabled={checking} onClick={submit}>
          <span>{checking ? 'جارٍ حساب التوزيع…' : 'سجّل الشيك'}</span>
          {amt ? <Amount value={amt} className="font-display font-semibold" /> : null}
        </Button>
      </div>

      {confirm ? (
        <RegisterConfirm form={form} preview={confirm} onClose={(res, cut) => {
          setConfirm(null);
          if (cut) locked.current = true;
          if (res) { toast(res.warning || 'تم تسجيل الشيك', res.warning ? 'warn' : 'ok'); setTimeout(() => onDone(res.payment_id), 0); }
        }} />
      ) : null}
    </RegisterShell>
  );
}

function RegisterConfirm({ form, preview, onClose }: { form: any; preview: Preview; onClose: (res: any, cut: boolean) => void }) {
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
        request_id: form.requestId, customer_id: form.customer.id, customer: form.customer.name,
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
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(null)} busy={busy} title="تأكيد تسجيل الشيك">
      {form.image ? <img src={form.image} alt="صورة الشيك" className="mt-1 block max-h-[260px] w-full border border-line bg-surface-alt object-contain" />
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
