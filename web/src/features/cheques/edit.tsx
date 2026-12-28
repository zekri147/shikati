// تعديل الشيك بعد تسجيله: الرقم والمبلغ والتاريخ والموقع والوجهة والصورة.
// المعاينة تعرض الفروق والتوزيع الجديد على الفواتير، ولا يُكتب شيء في زوهو قبل «حفظ التعديل».
import { useEffect, useRef, useState } from 'react';
import { Camera, ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff } from '@/lib/api';
import { fmtDate, parseAmount, todayIso } from '@/lib/format';
import { DEST_LABELS, destChoice } from './ui';
import { rotateDataUrl, shrink } from './media';
import { AllocList, Block } from './pickers';
import type { Detail } from './detail';
import { BigInput, SideRow } from './regkit';

export function GroupField({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="py-2"><span className="mb-2 block text-base font-semibold">{label}</span>{children}</div>;
}

// أزرار الصورة: الكاميرا والمعرض متجاوران
export function PhotoButtons({ onFile }: { onFile: (f: File) => void }) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) onFile(f); };
  return (
    <div className="flex gap-2 [&>button]:flex-1">
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
      <input ref={gal} type="file" accept="image/*" hidden onChange={pick} />
      <Button className="py-2" onClick={() => cam.current?.click()}><Camera aria-hidden className="size-5" /><span>الكاميرا</span></Button>
      <Button className="py-2" onClick={() => gal.current?.click()}><ImageIcon aria-hidden className="size-5" /><span>المعرض</span></Button>
    </div>
  );
}

export type Change = { label: string; from: string; to: string };

// صورة جديدة للشيك: تُصغَّر، ثم يحدد كلود اتجاهها فتُدار قبل رفعها. مشتركة مع شيك الشركة الصادر
export function useNewPhoto() {
  const [image, setImage] = useState('');
  async function onFile(f: File) {
    let shot: string;
    try { shot = await shrink(f); } catch (err) { toast(errText(err), 'err'); return; }
    setImage(shot);
    try {
      const { rotation } = await api('/api/m/cheques/register/orient', { method: 'POST', body: { image: shot } });
      if (rotation) { const r = await rotateDataUrl(shot, rotation); setImage((cur) => (cur === shot ? r : cur)); }
    } catch { /* تُرفع كما هي */ }
  }
  return { image, onFile };
}

// الفروق قبل الحفظ. كل قيمة معزولة الاتجاه، فيبقى السهم من القديم (يميناً) إلى الجديد (يساراً) حتى مع النص اللاتيني
export function ChangeList({ changes }: { changes: Change[] }) {
  const show = (v: string, money: boolean) => (money ? <Amount value={Number(v)} />
    : /^\d{4}-\d{2}-\d{2}$/.test(v) ? <Num>{fmtDate(v)}</Num> : /^[\d\s.-]+$/.test(v) ? <Num>{v}</Num> : <bdi>{v}</bdi>);
  return (
    <ul className="m-0 list-none p-0">
      {changes.map((c) => (
        <li key={c.label} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line py-2 text-base last:border-b-0">
          <span className="font-semibold">{c.label}</span>
          {c.from ? <span>{show(c.from, c.label === 'المبلغ')} ← {show(c.to, c.label === 'المبلغ')}</span> : <span>{c.to}</span>}
        </li>
      ))}
    </ul>
  );
}

export function EditPanel({ d, onSaved, onCancel }: { d: Detail; onSaved: () => void; onCancel: () => void }) {
  const e = d.edit;
  const [num, setNum] = useState<string>(d.cheque_number || '');
  const [amount, setAmount] = useState<string>(String(d.amount));
  const [date, setDate] = useState<string>(d.date || '');
  const [location, setLocation] = useState<string>(d.location_key);
  const [destination, setDestination] = useState<string>(d.destination || 'ELONAC');
  const { image, onFile } = useNewPhoto();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<{ body: any; p: any } | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLElement>(null);

  useEffect(() => { box.current?.scrollIntoView({ block: 'start' }); first.current?.focus({ preventScroll: true }); }, []);

  const body = () => ({
    payment_id: d.id, version: e.version, cheque_number: num.trim(), amount: parseAmount(amount),
    date, location, destination, image: image || undefined,
  });

  async function review() {
    setError('');
    const b = body();
    if (!/^\d{7}$/.test(b.cheque_number)) { setError('رقم الشيك يجب أن يكون 7 أرقام.'); return; }
    if (!b.amount) { setError('المبلغ غير صالح.'); return; }
    setChecking(true);
    try {
      const p = await api('/api/m/cheques/edit/preview', { method: 'POST', body: b });
      setPreview({ body: b, p });
    } catch (err) {
      setError(errText(err));
    } finally {
      setChecking(false);
    }
  }

  return (
    <Block strong title="تعديل الشيك" innerRef={box}>
      {/* ميداني 2.0: الرقم والمبلغ كبيران بخط سفلي كما في التسجيل، والموقع والوجهة بتسمية جانبية */}
      <div className="flex flex-col gap-4 py-2">
        <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
          <BigInput label="المبلغ (دج)" inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} className="text-2xl" />
          <BigInput ref={first} label="رقم الشيك" inputMode="numeric" maxLength={7} value={num} onChange={(x) => setNum(x.target.value)} className="text-xl tracking-[0.12em]" />
        </div>
        <p className="m-0 -mt-2 text-sm text-muted">إن تغيّر المبلغ يُعاد توزيعه آلياً على أقدم فواتير الزبون.</p>
        <DateField label="تاريخ الاستلام" value={date} max={todayIso()} onChange={setDate} />
        <SideRow label="الوجهة">
          <Segmented label="الوجهة" value={destination} onChange={setDestination} options={(e?.destinations || Object.keys(DEST_LABELS)).map((value: string) => ({ value, label: destChoice(value) }))} />
        </SideRow>
        <SideRow label="الموقع">
          <Segmented label="الموقع" value={location} onChange={setLocation} options={[{ value: 'ALGER', label: 'الجزائر' }, { value: 'EL EULMA', label: 'العلمة' }]} />
        </SideRow>
        <div>
          <span className="mb-2 block text-sm font-bold">صورة جديدة (اختياري)</span>
          <PhotoButtons onFile={onFile} />
          {image ? <img src={image} alt="الصورة الجديدة" className="mt-2 block max-h-[260px] w-full bg-surface-alt object-contain" /> : null}
        </div>
      </div>
      {error ? <FormError>{error}</FormError> : null}
      <Button variant="primary" size="lg" className="mt-2" disabled={checking} onClick={review}>{checking ? 'جارٍ التحقق…' : 'مراجعة التعديل'}</Button>
      <Button size="lg" className="mt-2" onClick={onCancel}>إلغاء</Button>
      {preview ? <EditConfirm d={d} b={preview.body} p={preview.p} onClose={(saved) => { setPreview(null); if (saved) onSaved(); }} /> : null}
    </Block>
  );
}

function EditConfirm({ d, b, p, onClose }: { d: Detail; b: any; p: any; onClose: (reload: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (reload: boolean) => { setOpen(false); setTimeout(() => onClose(reload), CLOSE_MS); };

  async function save() {
    setBusy(true);
    try {
      const res = await api('/api/m/cheques/edit', { method: 'POST', body: b });
      toast(res.warning || res.message, res.warning ? 'warn' : 'ok');
      setBusy(false);
      finish(true);
    } catch (err) {
      setFailed(errText(err));
      // انقطاع الرد: لا إعادة، وتُحدَّث الصفحة عند الإغلاق
      if (isCutOff(err)) setCut(true);
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(cut)} busy={busy} title="تأكيد تعديل الشيك">
      <p className="text-sm text-muted">{d.customer}</p>
      <ChangeList changes={(p.changes as Change[]).map((c) => (c.label === 'الوجهة' ? { ...c, from: DEST_LABELS[c.from] || c.from, to: DEST_LABELS[c.to] || c.to } : c))} />
      {p.allocation ? (
        <>
          <h3 className="mb-1 mt-3 text-base">التوزيع الجديد على الفواتير</h3>
          <AllocList lines={p.allocation.lines} emptyText="لا فواتير غير مدفوعة لهذا الزبون." />
          {p.allocation.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={p.allocation.unused} className="font-semibold" /> رصيداً للزبون.</Note> : null}
        </>
      ) : null}
      {b.image ? <img src={b.image} alt="الصورة الجديدة" className="mt-3 block max-h-[260px] w-full bg-surface-alt object-contain" /> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!failed ? <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'حفظ التعديل'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(cut)} autoFocus>{failed ? 'إغلاق' : 'رجوع'}</Button>
      </ModalActions>
    </Modal>
  );
}

