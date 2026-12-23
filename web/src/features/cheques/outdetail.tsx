// صفحة شيك الشركة الصادر لمورد أو التحويل البنكي إليه (#cheques/out/c/<دفعة المورد>)، بشكل صفحة شيك العميل نفسه:
// البطاقة والصورة والبيانات والفواتير، و«المزيد» فيه التعديل والحذف (بموافقة ZEKRI يوم 23/12/2026).
// التحويل لا يُعدَّل: يحذفه من سجّله أو المدير، بالبطاقة نفسها التي في شاشة التسجيل.
// لا يُكتب شيء في زوهو قبل بطاقة التأكيد، ولا إعادة بعد انقطاع الرد.
import { useCallback, useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/dropdown';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Ltr, Num } from '@/components/ltr';
import { ErrorBox, FormError, Note, SkeletonList, Slab, SlabTop } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff, type Me } from '@/lib/api';
import { navigate } from '@/lib/back';
import { readCache } from '@/lib/cache';
import { fmtAmount, fmtDate, fmtDateTime, parseAmount, todayIso } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ChequeFace } from './detail';
import { ChangeList, PhotoButtons, useNewPhoto, type Change } from './edit';
import { ChequeImage } from './media';
import { BankBalance } from './outcheque';
import { AllocList, Block, KV } from './pickers';
import { BigInput, SideRow } from './regkit';
import { DeleteTransferDialog } from './transfer';
import type { Line, OutCheque } from './types';

type OutDetail = {
  transfer: boolean; reference: string; foreign: { amount: number; currency: string } | null;
  id: string; vendor: string; amount: number; unused: number; date: string; cheque_number: string; bank: string; bank_label: string;
  location_key: string; location: string; status: string; has_image: boolean; version: string; number: string; recorded_by: string; description: string;
  bills: { number: string; date: string; applied: number; balance: number }[];
  unsettled: boolean; blocker: string | null; linked_record: string; banks: { value: string; label: string }[];
  history: { at: string; username: string | null; action: string; result: string; details: string | null }[];
};

const ACTIONS: Record<string, string> = { outcheque: 'تسجيل الشيك', 'edit.outcheque': 'تعديل الشيك', 'undo.outcheque': 'حذف الشيك', vendor_transfer: 'تسجيل التحويل', 'undo.vendor_transfer': 'حذف التحويل' };
const RESULTS: Record<string, string> = { denied: 'مرفوض', error: 'لم يصل رد' };
const DELETE_EFFECT = 'تُحذف دفعة المورد من زوهو، فتعود فواتيره غير مدفوعة ويتحرر رقم الشيك.';
const DELETE_TRANSFER_EFFECT = 'تُحذف دفعة المورد من زوهو، فتعود فواتيره غير مدفوعة ويعود المبلغ إلى رصيد البنك في زوهو. الحذف لا يسترجع المال من البنك.';

export function OutDetailPage({ id, me, onBack }: { id: string; me: Me; onBack: () => void }) {
  // الشيك من القائمة المحفوظة، فيظهر رأسه فوراً قبل وصول التفاصيل
  const [preview] = useState(() => readCache<{ items: OutCheque[] }>('out:' + me.user.username)?.data.items.find((o) => o.id === id));
  const [d, setD] = useState<OutDetail | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isAdmin = me.user.role === 'admin';

  const reload = useCallback(async () => {
    setEditing(false);
    try {
      const x = await api<OutDetail>('/api/m/cheques/out/' + encodeURIComponent(id));
      setD(x);
      setError('');
      document.title = (x.transfer ? 'تحويل إلى ' : 'شيك إلى ') + x.vendor;
    } catch (e) {
      setD(null);
      setError(errText(e));
    }
  }, [id]);
  useEffect(() => { reload(); }, [reload]);

  const face = (o: { vendor: string; amount: number; cheque_number: string; date: string; location: string }, bank: string, transfer: boolean) => (
    <ChequeFace dateWord={transfer ? 'حُوّل' : 'سُلّم'} c={{ transfer: transfer ? bank : null, customer: o.vendor, amount: o.amount, cheque_number: o.cheque_number, date: o.date, location: o.location, destination: bank }} />
  );
  const title = (n?: string, transferBank?: string) => (transferBank ? <>تحويل من {transferBank}</> : n ? <>شيك صادر <Num>{n}</Num></> : 'شيك صادر');

  if (!d) {
    return (
      <>
        <Slab><SlabTop onBack={onBack} extra={preview ? title(preview.cheque_number, preview.kind === 'transfer' ? preview.bank || 'البنك' : undefined) : 'دفعة صادرة'} />{preview && !error ? face(preview, preview.bank, preview.kind === 'transfer') : null}</Slab>
        {error ? <><ErrorBox>{error}</ErrorBox><Button className="mt-3 w-full" onClick={() => { setError(''); reload(); }}>أعد المحاولة</Button></> : <SkeletonList rows={4} />}
      </>
    );
  }

  // العملية الممنوعة تشرح سببها بدل زر معطّل بلا تفسير
  const guard = (run: () => void) => () => { if (d.blocker) toast(d.blocker, 'warn'); else run(); };
  return (
    <>
      <Slab>
        <SlabTop onBack={onBack} extra={title(d.cheque_number, d.transfer ? d.bank_label || 'البنك' : undefined)} end={(
          <Menu dir="rtl">
            <MenuTrigger asChild>
              <button type="button" aria-label={d.transfer ? 'المزيد: حذف' : 'المزيد: تعديل أو حذف'} className="flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark">
                <MoreHorizontal aria-hidden className="size-5.5" />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="min-w-[280px]">
              {d.transfer ? null : <MenuItem blocked={!!d.blocker} className="flex-col items-start py-2" onSelect={guard(() => { setEditing(true); window.scrollTo(0, 0); })}>
                <span className={cn('block', d.blocker && 'text-muted')}>تعديل الشيك</span>
                {d.blocker ? <span className="mt-1 block text-sm font-normal text-muted">{d.blocker}</span> : null}
              </MenuItem>}
              <MenuItem danger blocked={!!d.blocker} className="flex-col items-start py-2" onSelect={guard(() => setDeleting(true))}>
                <span className={cn('block', d.blocker && 'text-muted')}>{d.transfer ? 'حذف التحويل' : 'حذف الشيك'}</span>
                {d.transfer || !d.blocker ? <span className="mt-1 block text-sm font-normal text-muted">{d.blocker || (d.transfer ? DELETE_TRANSFER_EFFECT : DELETE_EFFECT)}</span> : null}
              </MenuItem>
            </MenuContent>
          </Menu>
        )} />
        {face(d, d.bank_label, d.transfer)}
      </Slab>
      <div className="mt-4 flex flex-col gap-3" aria-live="polite">
        {editing ? <OutEditPanel d={d} onSaved={reload} onCancel={() => setEditing(false)} /> : null}
        {d.unsettled ? <Note tone="alert">بانتظار التحقق: انقطع الرد أثناء عملية على هذا الشيك. {isAdmin ? 'تحقق في زوهو، ثم احسمها في الإدارة من تبويب «التحقق».' : 'أخبر المدير ليتحقق منها.'}</Note> : null}

        {d.has_image ? (
          <figure className="m-0">
            <ChequeImage out id={d.id} hasImage v={d.version} size="big" />
            <figcaption className="mt-1 text-sm text-muted">اضغط الصورة لتكبيرها</figcaption>
          </figure>
        ) : <div className="flex min-h-11 items-center justify-center bg-surface-alt p-2 text-center text-sm text-soft">{d.transfer ? 'لا توجد صورة لهذا التحويل' : 'لا توجد صورة لهذا الشيك'}</div>}

        <Block title={d.transfer ? 'بيانات التحويل' : 'بيانات الشيك'}>
          <dl className="m-0 flex flex-col">
            {d.transfer ? null : <KV label="رقم الشيك">{d.cheque_number ? <Num>{d.cheque_number}</Num> : ''}</KV>}
            <KV label={d.transfer ? 'من حساب' : 'البنك'}>{d.bank_label}</KV>
            {d.reference ? <KV label="رقم المرجع"><Ltr>{d.reference}</Ltr></KV> : null}
            {d.foreign ? <KV label="المبلغ بعملة المورد"><Ltr>{fmtAmount(d.foreign.amount).replace('DA', d.foreign.currency)}</Ltr></KV> : null}
            <KV label={d.transfer ? 'تاريخ التحويل' : 'تاريخ التسليم'}><Num>{fmtDate(d.date)}</Num></KV>
            <KV label="الموقع">{d.location}</KV>
            {d.transfer ? null : <KV label="الحالة">{d.status}</KV>}
            <KV label="سجّله">{d.recorded_by}</KV>
          </dl>
        </Block>

        <Block title={d.transfer ? 'فواتير المورد المسدّدة بهذا التحويل' : 'فواتير المورد المسدّدة بهذا الشيك'}>
          {d.bills.length ? (
            <ul className="m-0 list-none p-0">
              {d.bills.map((b, i) => (
                <li key={b.number + i} className="border-b border-line py-2 text-base last:border-b-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2"><Num className="font-semibold">{b.number}</Num><Amount value={b.applied} className="font-semibold" /></div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-muted">
                    {b.date ? <span>بتاريخ <Num>{fmtDate(b.date)}</Num></span> : <span />}
                    {b.balance > 0 ? <span>باقي الفاتورة <Amount value={b.balance} /></span> : <span>سُدّدت كاملة</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">الدفعة غير موزّعة على أي فاتورة.</p>}
          {d.unused > 0 ? <p className="text-sm text-muted">رصيد مسبق عند المورد: <Amount value={d.unused} className="font-semibold" /></p> : null}
        </Block>

        {isAdmin ? (
          <Block title="في زوهو">
            <dl className="m-0 flex flex-col">
              <KV label="رقم الدفعة">{d.number ? <Num>{d.number}</Num> : ''}</KV>
              {d.linked_record ? <KV label="فاتورة الشيك"><bdi>{d.linked_record}</bdi></KV> : null}
              {d.description ? <KV label="الوصف">{d.description}</KV> : null}
            </dl>
          </Block>
        ) : null}

        {d.history.length ? (
          <Block title="في التطبيق">
            <ul className="m-0 list-none p-0">
              {d.history.map((h, i) => (
                <li key={i} className="border-b border-line py-2 text-base last:border-b-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold">{ACTIONS[h.action] || 'عملية'}{RESULTS[h.result] ? ` (${RESULTS[h.result]})` : ''}</span><Num className="text-sm text-muted">{fmtDateTime(h.at)}</Num>
                  </div>
                  <div className="text-sm text-muted [overflow-wrap:anywhere]">{[h.username, h.details].filter(Boolean).join(' · ')}</div>
                </li>
              ))}
            </ul>
          </Block>
        ) : null}
      </div>
      {deleting && d.transfer ? (
        <DeleteTransferDialog vendor t={{ payment_id: d.id, customer: d.vendor, amount: d.amount, bank: d.bank_label, date: d.date, effect: DELETE_TRANSFER_EFFECT }}
          onClose={(deleted) => { setDeleting(false); if (deleted) navigate('#cheques/out'); }} />
      ) : deleting ? <DeleteDialog d={d} onClose={(after) => { setDeleting(false); if (after === 'gone') navigate('#cheques/out'); else if (after === 'reload') reload(); }} /> : null}
    </>
  );
}

function DeleteDialog({ d, onClose }: { d: OutDetail; onClose: (after: 'gone' | 'reload' | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (after: 'gone' | 'reload' | null) => { setOpen(false); setTimeout(() => onClose(after), CLOSE_MS); };

  async function run() {
    setBusy(true);
    try {
      const res = await api('/api/m/cheques/out/delete', { method: 'POST', body: { payment_id: d.id, version: d.version } });
      toast(res.message);
      setBusy(false);
      finish('gone');
    } catch (e) {
      setFailed(errText(e));
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(failed ? 'reload' : null)} busy={busy} title="حذف شيك صادر">
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المورد">{d.vendor}</KV>
        <KV label="المبلغ"><Amount value={d.amount} /></KV>
        <KV label="رقم الشيك">{d.cheque_number ? <Num>{d.cheque_number}</Num> : ''}</KV>
        <KV label="البنك">{d.bank_label}</KV>
      </dl>
      <Note tone="warn" className="mt-3 text-base">{DELETE_EFFECT} إن كان الشيك الورقي عند المورد فاسترجعه، فالحذف لا يوقف صرفه.</Note>
      {d.linked_record ? <p className="text-sm text-muted">سجل «فاتورة الشيك» المرتبط به يبقى في زوهو، فاحذفه منه إن لزم.</p> : null}
      <p className="text-sm text-muted">الحذف في زوهو نهائي، ويُسجَّل باسمك في سجل العمليات.</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!failed ? <Button variant="danger" disabled={busy} onClick={run}>{busy ? 'جارٍ الحذف…' : 'احذف الشيك'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(failed ? 'reload' : null)} autoFocus>{failed ? 'إغلاق' : 'إلغاء'}</Button>
      </ModalActions>
    </Modal>
  );
}

type EditBody = { payment_id: string; version: string; cheque_number: string; amount: number; date: string; bank: string; location: string; image?: string };
type Preview = { changes: Change[]; allocation: { lines: Line[]; unused: number } | null; bank: { label: string; out: number; balance: number | null } | null };

function OutEditPanel({ d, onSaved, onCancel }: { d: OutDetail; onSaved: () => void; onCancel: () => void }) {
  const [num, setNum] = useState(d.cheque_number);
  const [amount, setAmount] = useState(String(d.amount));
  const [date, setDate] = useState(d.date);
  const [bank, setBank] = useState(d.bank);
  const [location, setLocation] = useState(d.location_key);
  const { image, onFile } = useNewPhoto();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<{ body: EditBody; p: Preview } | null>(null);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'start' }); }, []);

  async function review() {
    setError('');
    const value = parseAmount(amount);
    if (!/^\d{7}$/.test(num.trim())) { setError('رقم الشيك يجب أن يكون 7 أرقام.'); return; }
    if (!value) { setError('المبلغ غير صالح.'); return; }
    const body: EditBody = { payment_id: d.id, version: d.version, cheque_number: num.trim(), amount: value, date, bank, location, image: image || undefined };
    setChecking(true);
    try {
      setPreview({ body, p: await api<Preview>('/api/m/cheques/out/edit/preview', { method: 'POST', body }) });
    } catch (err) {
      setError(errText(err));
    } finally {
      setChecking(false);
    }
  }

  return (
    <Block strong title="تعديل الشيك" innerRef={box}>
      <div className="flex flex-col gap-4 py-2">
        <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
          <BigInput label="المبلغ (دج)" inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} className="text-2xl" />
          <BigInput label="رقم الشيك" inputMode="numeric" maxLength={7} value={num} onChange={(x) => setNum(x.target.value)} className="text-xl tracking-[0.12em]" />
        </div>
        <p className="m-0 -mt-2 text-sm text-muted">إن تغيّر المبلغ يُعاد توزيعه آلياً على أقدم فواتير المورد. ولتغيير المورد احذف الشيك وسجّله من جديد.</p>
        <DateField label="تاريخ التسليم" value={date} max={todayIso()} onChange={setDate} />
        <SideRow label="البنك"><Segmented label="البنك" value={bank} onChange={setBank} options={d.banks} /></SideRow>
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
      {preview ? <OutEditConfirm d={d} b={preview.body} p={preview.p} onClose={(reload) => { setPreview(null); if (reload) onSaved(); }} /> : null}
    </Block>
  );
}

function OutEditConfirm({ d, b, p, onClose }: { d: OutDetail; b: EditBody; p: Preview; onClose: (reload: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (reload: boolean) => { setOpen(false); setTimeout(() => onClose(reload), CLOSE_MS); };

  async function save() {
    setBusy(true);
    try {
      const res = await api('/api/m/cheques/out/edit', { method: 'POST', body: b });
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
      <p className="text-sm text-muted">{d.vendor}</p>
      <ChangeList changes={p.changes} />
      {p.allocation ? (
        <>
          <h3 className="mb-1 mt-3 text-base">التوزيع الجديد على الفواتير</h3>
          <AllocList lines={p.allocation.lines} emptyText="لا فواتير غير مدفوعة لهذا المورد." />
          {p.allocation.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={p.allocation.unused} className="font-semibold" /> رصيداً مسبقاً عند المورد.</Note> : null}
        </>
      ) : null}
      {p.bank ? <BankBalance balance={p.bank.balance} amount={p.bank.out} bankLabel={p.bank.label} after="بعد التعديل" before="قبل صرف الشيك" /> : null}
      {b.image ? <img src={b.image} alt="الصورة الجديدة" className="mt-3 block max-h-[260px] w-full bg-surface-alt object-contain" /> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!failed ? <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'جارٍ الحفظ…' : 'حفظ التعديل'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(cut)} autoFocus>{failed ? 'إغلاق' : 'رجوع'}</Button>
      </ModalActions>
    </Modal>
  );
}
