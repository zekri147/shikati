// التحويل البنكي: من عميل، أو إلى مورد (منذ 23/12/2026، بطلب ZEKRI). النموذج واحد، فالصورة وبياناتها تبقى عند تغيير الطرف.
// إلى مورد (vendortransfer.ts): دفعة مورد من حساب البنك مباشرة، وقائمتها تحتها، ومنها الحذف.
// من عميل (بموافقة ZEKRI يوم 21/11/2026): دفعة عميل بطريقة «تحويل بنكي» موزّعة على أقدم فواتيره.
// منذ 25/11/2026: في الحوزة ثم إيداع فوري في البنك المختار، كما تفرض قاعدة التحقق في زوهو. لا عهدة، ولا يظهر في قوائم الشيكات.
// منذ 24/11/2026 (بطلب ZEKRI): بحالة «مودع في البنك»، والمدير يحصّله من «في البنك بانتظار التحصيل» كالشيك،
// وصورة الإشعار إجبارية، والتحويل المحصّل لا يُحذف حتى يُتراجع عن تحصيله من صفحته.
// لا يُكتب شيء في زوهو قبل «سجّل التحويل» في بطاقة التأكيد، ولا إعادة بعد انقطاع الرد.
// تحته «تحويلات سجّلتها»: آخر 30 يوماً، ومنها التراجع (حذف الدفعة) لصاحب التحويل وللمدير.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions, Sheet, SheetOption } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Ltr, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, isCutOff, isRefused } from '@/lib/api';
import { afterOverlay } from '@/lib/back';
import { fmtDate, newRequestId, parseAmount, todayIso } from '@/lib/format';
import { AllocList, KV, PartyPicker, type Party } from './pickers';
import { shrink } from './media';
import { BankBalance } from './outcheque';
import { CardList, detailHash } from './ui';
import type { Options } from './register';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, type Shell } from './regkit';
import type { Line } from './types';

type Preview = { lines: Line[]; unused: number; balance?: number | null };
type Side = 'customer' | 'vendor';
type Form = {
  party: Side; who: Party; amount: number; date: string; reference: string;
  bank: string; bankLabel: string; location: string; locationLabel: string; image: string;
};

// العميل أو المورد والموقع من الشاشة الأم، فيبقيان عند التبديل بين الشيك والتحويل
export function TransferForm({ shell, opts, party, who, setWho, location, setLocation, onDone }: {
  shell: Shell; opts: Options; party: Side; who: Party | null; setWho: (p: Party | null) => void;
  location: string; setLocation: (v: string) => void; onDone: (pid: string) => void;
}) {
  const toVendor = party === 'vendor';
  const banks = (toVendor ? opts.out_banks : opts.transfer_banks) || [];
  const [amount, setAmount] = useState('');
  const today = todayIso();
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState('');
  // البنك لكل طرف وحده: الذي استلم من العميل ليس بالضرورة الذي دفع للمورد
  const [bankOf, setBankOf] = useState<Record<Side, string>>({ customer: '', vendor: '' });
  const bank = bankOf[party];
  const setBank = (v: string) => setBankOf((cur) => ({ ...cur, [party]: v }));
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const [listKey, setListKey] = useState(0);
  const requestId = useRef(newRequestId());
  const locked = useRef<Record<Side, boolean>>({ customer: false, vendor: false });
  const errRef = useRef<HTMLDivElement>(null);

  // الترتيب نفسه في تسجيل الشيك: الصورة، ثم العميل، ثم المبلغ والتاريخ، ثم البنك والموقع (بطلب ZEKRI يوم 24/11/2026)
  const missing: string[] = [];
  if (!image) missing.push('صورة الإشعار');
  if (!who) missing.push(toVendor ? 'المورد' : 'العميل');
  if (!parseAmount(amount)) missing.push('المبلغ');
  if (!date) missing.push('التاريخ');
  if (!bank) missing.push('البنك');
  if (!location) missing.push('الموقع');

  // قراءة الإشعار بكلود (24/11/2026، بطلب ZEKRI): المبلغ والتاريخ والمرجع، اقتراحاً يراجعه الموظف كما في الشيك
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<{ tone?: 'warn' | 'ok'; text: string } | null>(null);
  async function onFile(f: File) {
    let shot: string;
    try { shot = await shrink(f); } catch (e) { toast(errText(e), 'err'); return; }
    setImage(shot);
    if (!opts.reader) { setReadNote({ text: 'القراءة الآلية غير مُعدّة بعد. اكتب البيانات بيدك.' }); return; }
    setReadNote({ text: 'جارٍ قراءة الإشعار…' });
    setReading(true);
    try {
      const { reading: r } = await api<{ reading: { amount: number | null; date: string | null; reference: string | null; note: string | null } }>(
        '/api/m/cheques/register/read', { method: 'POST', body: { image: shot, kind: 'transfer' } });
      const filled: string[] = [];
      if (r.amount) { setAmount(String(r.amount)); filled.push('المبلغ'); }
      if (r.date && r.date <= today) { setDate(r.date); filled.push('التاريخ'); }
      if (r.reference) { setReference(r.reference); filled.push('المرجع'); }
      setReadNote({
        tone: r.note ? 'warn' : 'ok',
        text: (filled.length ? 'قُرئ: ' + filled.join('، ') + '. راجعها مع الصورة.' : 'لم تُقرأ أي بيانات بثقة. اكتبها بيدك.') + (r.note ? ' ملاحظة: ' + r.note : ''),
      });
    } catch (e) {
      setReadNote({ tone: 'warn', text: errText(e) });
    } finally {
      setReading(false);
    }
  }

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    const show = (t: string) => { setError(t); setTimeout(() => errRef.current?.scrollIntoView({ block: 'center' }), 0); };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) { show('تاريخ التحويل لا يكون بعد اليوم.'); return; }
    if (locked.current[party]) { show('محاولة التسجيل السابقة لم تُعرف نتيجتها. لا تعد المحاولة، وأخبر المدير ليتحقق.'); return; }
    setChecking(true);
    try {
      setConfirm(toVendor
        ? await api<Preview>('/api/m/cheques/register/vendor-transfer/preview', { method: 'POST', body: { vendor_id: who!.id, amount: parseAmount(amount), bank } })
        : await api<Preview>('/api/m/cheques/register/preview', { method: 'POST', body: { customer_id: who!.id, amount: parseAmount(amount) } }));
    } catch (e) {
      show(errText(e));
    } finally {
      setChecking(false);
    }
  }

  const form: Form | null = who ? {
    party, who, amount: parseAmount(amount) || 0, date, reference: reference.trim(),
    bank, bankLabel: banks.find((b) => b.key === bank)?.label || '', location,
    locationLabel: opts.locations.find((l) => l.key === location)?.label || '', image,
  } : null;

  function reset() {
    setAmount(''); setDate(today); setReference(''); setBankOf({ customer: '', vendor: '' }); setImage(''); setReadNote(null); setLoud(false);
    setWho(null);
    requestId.current = newRequestId();
  }

  return (
    <RegisterShell {...shell} top={<ShotArea what="الإشعار" image={image} reading={reading} readNote={readNote} onFile={onFile}
      hint="صوّر إشعار التحويل، فيقرأ التطبيق المبلغ والتاريخ والمرجع." />}>
      {/* كالشيك: المبلغ والرقم (هنا المرجع) كبيران متجاوران تحت الصورة */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="المرجع (اختياري)" maxLength={50} placeholder="من الإشعار" value={reference} onChange={(e) => setReference(e.target.value)} className="text-lg" />
      </div>

      <div><span className="block text-sm text-muted">{toVendor ? 'المورد' : 'العميل'}</span><PartyPicker key={party} kind={party} value={who} onChange={setWho} underline /></div>

      <DateField label="تاريخ التحويل" value={date} max={today} onChange={setDate} hint={toVendor ? 'يوم خروج المبلغ من البنك، وهو تاريخ الدفعة في زوهو.' : 'يوم وصول المبلغ إلى البنك، وهو تاريخ الدفعة في زوهو.'} />

      {/* البنك ثم الموقع: الذي استلم تحويل العميل، أو الذي خرج منه تحويل المورد */}
      <SideRow label={toVendor ? 'من بنك' : 'إلى بنك'}>
        <Segmented label={toVendor ? 'البنك الذي خرج منه التحويل' : 'البنك الذي استلم التحويل'} value={bank} onChange={setBank} options={banks.map((b) => ({ value: b.key, label: b.label }))} />
      </SideRow>
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <div ref={errRef}>{error ? <FormError>{error}</FormError> : null}</div>

      {toVendor ? <VendorTransfersList key={'v' + listKey} /> : <TransfersList key={'c' + listKey} />}

      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ حساب التوزيع…" label={toVendor ? 'سجّل تحويل المورد' : 'سجّل التحويل'} amount={parseAmount(amount)} onSubmit={submit} />

      {confirm && form ? (
        <TransferConfirm requestId={requestId} form={form} preview={confirm} onClose={(res, cut) => {
          setConfirm(null);
          if (cut) { locked.current[party] = true; setListKey((k) => k + 1); }
          if (res) {
            toast(res.warning || toVendor ? `سُجّل تحويل من ${form.bankLabel} إلى ${form.who.name}` : `سُجّل تحويل ${form.who.name} إلى ${form.bankLabel}`, res.warning ? 'warn' : 'ok');
            reset();
            setListKey((k) => k + 1);
            // تحويل العميل تُفتح صفحته كالشيك. وتحويل المورد لا صفحة له: يظهر في القائمة تحت النموذج
            setTimeout(() => (toVendor ? scrollTo({ top: 0 }) : onDone(res.payment_id)), 0);
          }
        }} />
      ) : null}
    </RegisterShell>
  );
}

function TransferConfirm({ requestId, form, preview, onClose }: { requestId: React.MutableRefObject<string>; form: Form; preview: Preview; onClose: (res: any, cut: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const toVendor = form.party === 'vendor';
  const finish = (res: any) => {
    setOpen(false);
    setTimeout(() => onClose(res, cut), res ? 450 : 0);
  };

  async function run() {
    setBusy(true);
    setFailed('');
    try {
      const res = await api(toVendor ? '/api/m/cheques/register/vendor-transfer' : '/api/m/cheques/register/transfer', { method: 'POST', body: {
        request_id: requestId.current, ...(toVendor ? { vendor_id: form.who.id, vendor: form.who.name } : { customer_id: form.who.id, customer: form.who.name }), amount: form.amount,
        date: form.date, reference: form.reference || undefined, bank: form.bank, location: form.location, image: form.image || undefined,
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
    <Modal open={open} onClose={() => finish(null)} busy={busy} title={toVendor ? 'تأكيد تحويل لمورد' : 'تأكيد تحويل من عميل'}>
      {form.image ? <img src={form.image} alt="صورة إشعار التحويل" className="mt-1 block max-h-[200px] w-full bg-surface-alt object-contain" /> : null}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label={toVendor ? 'المورد' : 'العميل'}>{form.who.name}</KV>
        <KV label="المبلغ"><Amount value={form.amount} /></KV>
        <KV label={toVendor ? 'من بنك' : 'إلى بنك'}>{form.bankLabel}</KV>
        <KV label="تاريخ التحويل"><Num>{fmtDate(form.date)}</Num></KV>
        <KV label="رقم المرجع">{form.reference ? <Ltr>{form.reference}</Ltr> : ''}</KV>
        <KV label="الموقع">{form.locationLabel}</KV>
      </dl>
      <h3 className="mb-1 mt-3 text-base">{toVendor ? 'التوزيع على فواتير المورد' : 'التوزيع على الفواتير'}</h3>
      <AllocList lines={preview.lines} emptyText={toVendor ? 'لا فواتير غير مدفوعة لهذا المورد.' : 'لا فواتير غير مدفوعة لهذا العميل.'} />
      {preview.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={preview.unused} className="font-semibold" /> رصيداً مسبقاً {toVendor ? 'عند المورد' : 'للعميل'}.</Note> : null}
      {toVendor ? <BankBalance balance={preview.balance ?? null} amount={form.amount} bankLabel={form.bankLabel} after="بعد هذا التحويل" before="في كشف البنك" /> : null}
      <p className="text-sm text-muted">{toVendor ? <>ستُنشأ في زوهو دفعة مورد بتحويل بنكي من حساب {form.bankLabel}. تأكد أن البيانات تطابق الإشعار.</> : <>سيُسجَّل في زوهو باسمك تحويلاً، ثم يُودَع فوراً في {form.bankLabel} بحالة «مودع في البنك»، كما تُسجَّل التحويلات في زوهو. لا يحتاج عهدة. يحصّله المدير بعد أن يراه في كشف البنك.</>}</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : 'سجّل التحويل'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(null)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}

type Transfer = {
  id: string; payment_id: string | null; state: 'done' | 'unknown'; customer: string | null; amount: number; date: string;
  bank: string; reference: string | null; by: string | null; can_undo: boolean; collected: boolean;
};

// تحويلات سجّلتها: آخر 30 يوماً، للاطلاع. كل سطر يفتح صفحة التحويل، ومنها الحذف في «المزيد» كالشيك (بطلب ZEKRI يوم 25/11/2026)
function TransfersList() {
  const [list, setList] = useState<Transfer[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api<{ transfers: Transfer[] }>('/api/m/cheques/transfers').then((r) => { setList(r.transfers); setError(''); }).catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <Note tone="warn">{error}</Note>;
  if (!list || !list.length) return null;
  return (
    <section className="mt-4">
      <h2 className="mb-2 mt-0 text-sm font-semibold text-muted">تحويلات سجّلتها في آخر 30 يوماً</h2>
      <CardList>
        {list.map((t) => (
          <li key={t.id} className="flex items-center gap-2 px-4 py-2">
            {/* المس التحويل لتفتح صفحته: منها يحصّله المدير أو يتراجع عن تحصيله، ومنها الحذف */}
            <a href={t.payment_id ? detailHash(t.payment_id) : undefined} aria-label={`تفاصيل تحويل ${t.customer || ''}`}
              className="min-w-0 flex-1 text-inherit no-underline">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate font-semibold">{t.customer}</span>
                <Amount value={t.amount} className="flex-none font-semibold" />
              </div>
              <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                <span>{t.bank}</span>
                <span aria-hidden>·</span>
                <Num>{fmtDate(t.date)}</Num>
                {t.reference ? <><span aria-hidden>·</span><Ltr>{t.reference}</Ltr></> : null}
                {t.by ? <><span aria-hidden>·</span><span>{t.by}</span></> : null}
                {t.state === 'unknown' ? <Badge tone="warn">بانتظار التحقق</Badge>
                  : t.collected ? <Badge tone="neutral">محصّل</Badge> : <Badge tone="neutral">بانتظار التحصيل</Badge>}
              </div>
            </a>
          </li>
        ))}
      </CardList>
    </section>
  );
}

type VendorTransfer = {
  id: string; payment_id: string | null; state: 'done' | 'unknown'; vendor: string | null; amount: number; date: string;
  bank: string; reference: string | null; by: string | null;
};

// تحويلات الموردين: آخر 30 يوماً. لا صفحة لها، فلمس السطر يفتح لوحة سفلية فيها الحذف، ثم بطاقة التأكيد
function VendorTransfersList() {
  const [list, setList] = useState<VendorTransfer[] | null>(null);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<VendorTransfer | null>(null);
  const [sheet, setSheet] = useState(false);
  const [deleting, setDeleting] = useState<VendorTransfer | null>(null);
  const load = useCallback(() => {
    api<{ transfers: VendorTransfer[] }>('/api/m/cheques/vendor-transfers').then((r) => { setList(r.transfers); setError(''); }).catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  if (error) return <Note tone="warn">{error}</Note>;
  if (!list || !list.length) return null;
  return (
    <section className="mt-4">
      <h2 className="mb-2 mt-0 text-sm font-semibold text-muted">تحويلات الموردين في آخر 30 يوماً</h2>
      <CardList>
        {list.map((t) => (
          <li key={t.id}>
            <button type="button" aria-haspopup="dialog" onClick={() => { setPicked(t); setSheet(true); }}
              className="vt-row block min-h-11 w-full px-4 py-2 text-start active:bg-surface-alt">
              <span className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate font-semibold">{t.vendor}</span>
                <Amount value={t.amount} className="flex-none font-semibold" />
              </span>
              <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                <span>من {t.bank}</span>
                <span aria-hidden>·</span>
                <Num>{fmtDate(t.date)}</Num>
                {t.reference ? <><span aria-hidden>·</span><Ltr>{t.reference}</Ltr></> : null}
                {t.by ? <><span aria-hidden>·</span><span>{t.by}</span></> : null}
                {t.state === 'unknown' ? <Badge tone="warn">بانتظار التحقق</Badge> : null}
              </span>
            </button>
          </li>
        ))}
      </CardList>

      <Sheet open={sheet} onClose={() => setSheet(false)} title={picked?.vendor || 'تحويل لمورد'} action={<Button onClick={() => setSheet(false)}>إغلاق</Button>}>
        {picked ? (
          <>
            <dl className="m-0 px-4 pb-2">
              <KV label="المبلغ"><Amount value={picked.amount} /></KV>
              <KV label="من بنك">{picked.bank}</KV>
              <KV label="تاريخ التحويل"><Num>{fmtDate(picked.date)}</Num></KV>
              <KV label="رقم المرجع">{picked.reference ? <Ltr>{picked.reference}</Ltr> : ''}</KV>
            </dl>
            {picked.state === 'done' && picked.payment_id
              ? <SheetOption selected={false} label={<span className="text-danger">احذف التحويل…</span>} onClick={() => { setSheet(false); afterOverlay(() => setDeleting(picked)); }} />
              : <Note tone="warn" className="mx-4">لم تُعرف نتيجة هذا التحويل. يتحقق منه المدير في زوهو، ثم يحسمه من تبويب «التحقق».</Note>}
          </>
        ) : null}
      </Sheet>
      {deleting ? (
        <DeleteTransferDialog vendor t={{ payment_id: deleting.payment_id!, customer: deleting.vendor || '', amount: deleting.amount, bank: deleting.bank, date: deleting.date,
          effect: 'تُحذف دفعة المورد من زوهو، فتعود فواتيره غير مدفوعة ويعود المبلغ إلى رصيد البنك في زوهو. الحذف لا يسترجع المال من البنك.' }}
          onClose={(deleted) => { setDeleting(null); if (deleted) load(); }} />
      ) : null}
    </section>
  );
}

// بطاقة حذف التحويل. من عميل: من «المزيد» في صفحته، الإيداع ثم الدفعة. إلى مورد (vendor): دفعة المورد. بطلب واحد دون إعادة
export function DeleteTransferDialog({ t, vendor, onClose }: {
  vendor?: boolean;
  t: { payment_id: string; customer: string; amount: number; bank: string; date: string; effect: string };
  onClose: (deleted: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (deleted: boolean) => { setOpen(false); setTimeout(() => onClose(deleted), CLOSE_MS); };

  async function run() {
    setBusy(true);
    try {
      const res = await api(vendor ? '/api/m/cheques/vendor-transfers/undo' : '/api/m/cheques/transfers/undo', { method: 'POST', body: { payment_id: t.payment_id } });
      toast(res.message);
      setBusy(false);
      setDone(true);
      finish(true);
    } catch (e) {
      setFailed(errText(e));
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(done)} busy={busy} title="حذف التحويل">
      <dl className="m-0 mt-2 flex flex-col">
        <KV label={vendor ? 'المورد' : 'العميل'}>{t.customer}</KV>
        <KV label="المبلغ"><Amount value={t.amount} /></KV>
        <KV label="البنك">{t.bank}</KV>
        <KV label="تاريخ التحويل"><Num>{fmtDate(t.date)}</Num></KV>
      </dl>
      <Note tone="warn" className="mt-3 text-base">{t.effect}</Note>
      <p className="text-sm text-muted">الحذف في زوهو نهائي، ويُسجَّل باسمك في سجل العمليات.</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!failed ? <Button variant="danger" disabled={busy} onClick={run}>{busy ? 'جارٍ الحذف…' : 'احذف التحويل'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(false)} autoFocus>{failed ? 'إغلاق' : 'إلغاء'}</Button>
      </ModalActions>
    </Modal>
  );
}
