// التحويل البنكي: من عميل، أو إلى مورد (منذ 23/12/2026، بطلب ZEKRI). النموذج واحد، ولكل طرف عنوانه في قسمه.
// إلى مورد (vendortransfer.ts): دفعة مورد من حساب البنك مباشرة، والحذف من صفحتها.
// من عميل (بموافقة ZEKRI يوم 21/11/2026): دفعة عميل بطريقة «تحويل بنكي» موزّعة على أقدم فواتيره.
// منذ 25/11/2026: في الحوزة ثم إيداع فوري في البنك المختار، كما تفرض قاعدة التحقق في زوهو، إلا الرستمية: في حسابها مباشرة دون إيداع (منذ 26/12/2026). لا عهدة، ولا يظهر في قوائم الشيكات.
// منذ 24/11/2026 (بطلب ZEKRI): بحالة «مودع في البنك»، والمدير يحصّله من «في البنك بانتظار التحصيل» كالشيك،
// وصورة الإشعار إجبارية، والتحويل المحصّل لا يُحذف حتى يُتراجع عن تحصيله من صفحته.
// لا يُكتب شيء في زوهو قبل «سجّل التحويل» في بطاقة التأكيد، ولا إعادة بعد انقطاع الرد.
// القوائم في «قائمة التحويلات» و«ما دُفع لهم»، والحذف من صفحة التحويل لصاحبه وللمدير.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DateField } from '@/components/ui/datefield';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, Ltr, Num } from '@/components/ltr';
import { RecordConfirm, RecordError, useKeep, useRecord, type FormDraft } from '@/components/record';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { rememberParty } from '@/lib/draft';
import { fmtDate, parseAmount, todayIso } from '@/lib/format';
import { AllocList, KV, PartyPicker, type Party } from './pickers';
import { shrink } from './media';
import { BankBalance } from './outcheque';
import { LINES, Money } from '@/components/plain';
import { lastLocation, type Options } from './register';
import { BigInput, FormBar, RegisterShell, ShotArea, SideRow, type Shell } from './regkit';
import type { Line } from './types';

type Preview = { lines: Line[]; unused: number; balance?: number | null };
type Side = 'customer' | 'vendor';
type Saved = { who: Party | null; amount: string; date: string; reference: string; bank: string; location: string };

export function TransferForm({ shell, opts, party, draft, onDone }: { shell: Shell; opts: Options; party: Side; draft: FormDraft<Saved>; onDone: (pid: string) => void }) {
  const toVendor = party === 'vendor';
  const banks = (toVendor ? opts.out_banks : opts.transfer_banks) || [];
  const was = draft.start;
  const today = todayIso();
  const [who, setWho] = useState<Party | null>(was?.who || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [date, setDate] = useState(was?.date || today);
  const [reference, setReference] = useState(was?.reference || '');
  const [bank, setBank] = useState(was?.bank || '');
  const [location, setLocation] = useState(was?.location || lastLocation());
  const [image, setImage] = useState('');
  useKeep(draft, { who, amount, date, reference, bank, location }, !!(who || amount || reference || bank), image, setImage);

  const amt = parseAmount(amount);
  const ref = reference.trim();
  const bankLabel = banks.find((b) => b.key === bank)?.label || '';
  const direct = !toVendor && !!opts.transfer_banks?.find((b) => b.key === bank)?.direct;
  // الترتيب نفسه في تسجيل الشيك: الصورة، ثم العميل، ثم المبلغ والتاريخ، ثم البنك والموقع (بطلب ZEKRI يوم 24/11/2026)
  const missing: string[] = [];
  if (!image) missing.push('صورة الإشعار');
  if (!who) missing.push(toVendor ? 'المورد' : 'الزبون');
  if (!amt) missing.push('المبلغ');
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

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, lockedText: 'محاولة التسجيل السابقة لم تُعرف نتيجتها. لا تعد المحاولة، وأخبر المدير ليتحقق.',
    check: () => (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today ? 'تاريخ التحويل لا يكون بعد اليوم.' : null),
    preview: () => (toVendor
      ? api<Preview>('/api/m/cheques/register/vendor-transfer/preview', { method: 'POST', body: { vendor_id: who!.id, amount: amt, bank } })
      : api<Preview>('/api/m/cheques/register/preview', { method: 'POST', body: { customer_id: who!.id, amount: amt } })),
  });

  return (
    <RegisterShell {...shell} draft={draft} top={<ShotArea what="الإشعار" image={image} reading={reading} readNote={readNote} onFile={onFile}
      hint="صوّر إشعار التحويل، فيقرأ التطبيق المبلغ والتاريخ والمرجع." />}>
      {/* كالشيك: المبلغ والرقم (هنا المرجع) كبيران متجاوران تحت الصورة */}
      <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3">
        <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <BigInput label="المرجع (اختياري)" maxLength={50} placeholder="من الإشعار" value={reference} onChange={(e) => setReference(e.target.value)} className="text-lg" />
      </div>

      <div><span className="block text-sm text-muted">{toVendor ? 'المورد' : 'الزبون'}</span><PartyPicker kind={party} value={who} onChange={setWho} underline /></div>

      <DateField label="تاريخ التحويل" value={date} max={today} onChange={setDate} hint={toVendor ? 'يوم خروج المبلغ من البنك، وهو تاريخ الدفعة في زوهو.' : 'يوم وصول المبلغ إلى البنك، وهو تاريخ الدفعة في زوهو.'} />

      {/* البنك ثم الموقع: الذي استلم تحويل العميل، أو الذي خرج منه تحويل المورد */}
      <SideRow label={toVendor ? 'من بنك' : 'إلى بنك'}>
        <Segmented label={toVendor ? 'البنك الذي خرج منه التحويل' : 'البنك الذي استلم التحويل'} value={bank} onChange={setBank} options={banks.map((b) => ({ value: b.key, label: b.label }))} />
      </SideRow>
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={setLocation} options={opts.locations.map((l) => ({ value: l.key, label: l.label }))} />
      </SideRow>

      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ حساب التوزيع…" label={toVendor ? 'سجّل تحويل المورد' : 'سجّل التحويل'} amount={amt} />

      {confirm && who && amt ? (
        <RecordConfirm<{ payment_id: string; warning?: string }> rec={rec} title={toVendor ? 'تأكيد تحويل لمورد' : 'تأكيد تحويل من زبون'} label="سجّل التحويل"
          path={toVendor ? '/api/m/cheques/register/vendor-transfer' : '/api/m/cheques/register/transfer'}
          body={{
            ...(toVendor ? { vendor_id: who.id, vendor: who.name } : { customer_id: who.id, customer: who.name }), amount: amt,
            date, reference: ref || undefined, bank, location, image: image || undefined,
          }}
          done={(r) => ({ text: r.warning || (toVendor ? `سُجّل تحويل من ${bankLabel} إلى ${who.name}` : `سُجّل تحويل ${who.name} إلى ${bankLabel}`), tone: r.warning ? 'warn' : 'ok' })}
          onDone={(r) => { rememberParty(party, who); onDone(r.payment_id); }}>
          {image ? <img src={image} alt="صورة إشعار التحويل" className="mt-1 block max-h-[200px] w-full bg-surface-alt object-contain" /> : null}
          <dl className="m-0 mt-2 flex flex-col">
            <KV label={toVendor ? 'المورد' : 'الزبون'}>{who.name}</KV>
            <KV label="المبلغ"><Amount value={amt} /></KV>
            <KV label={toVendor ? 'من بنك' : 'إلى بنك'}>{bankLabel}</KV>
            <KV label="تاريخ التحويل"><Num>{fmtDate(date)}</Num></KV>
            <KV label="رقم المرجع">{ref ? <Ltr>{ref}</Ltr> : ''}</KV>
            <KV label="الموقع">{opts.locations.find((l) => l.key === location)?.label}</KV>
          </dl>
          <h3 className="mb-1 mt-3 text-base">{toVendor ? 'التوزيع على فواتير المورد' : 'التوزيع على الفواتير'}</h3>
          <AllocList lines={confirm.lines} emptyText={toVendor ? 'لا فواتير غير مدفوعة لهذا المورد.' : 'لا فواتير غير مدفوعة لهذا الزبون.'} />
          {confirm.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={confirm.unused} className="font-semibold" /> رصيداً مسبقاً {toVendor ? 'عند المورد' : 'للزبون'}.</Note> : null}
          {toVendor ? <BankBalance balance={confirm.balance ?? null} amount={amt} bankLabel={bankLabel} after="بعد هذا التحويل" before="في كشف البنك" /> : null}
          <p className="text-sm text-muted">{toVendor ? <>ستُنشأ في زوهو دفعة مورد بتحويل بنكي من حساب {bankLabel}. تأكد أن البيانات تطابق الإشعار.</> : <>سيُسجَّل في زوهو باسمك تحويلاً، {direct ? <>في حساب {bankLabel} مباشرة دون إيداع،</> : <>ثم يُودَع فوراً في {bankLabel}</>} بحالة «مودع في البنك». لا يحتاج عهدة. يحصّله المدير بعد أن يراه في كشف البنك.</>}</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
  );
}

type Unsettled = { id: string; state: 'done' | 'unknown'; customer?: string | null; vendor?: string | null; amount: number; date: string; bank: string; reference: string | null };

// التحويلات التي لم تُعرف نتيجتها في آخر 30 يوماً: لا دفعة مؤكدة لها في زوهو، فلا تظهر في القائمة نفسها.
// في أعلى «قائمة التحويلات» و«ما دُفع لهم»، حتى لا يسجّلها الموظف مرة ثانية
export function UnsettledTransfers({ party }: { party: Side }) {
  const [list, setList] = useState<Unsettled[]>([]);
  useEffect(() => {
    api<{ transfers: Unsettled[] }>(party === 'vendor' ? '/api/m/cheques/vendor-transfers' : '/api/m/cheques/transfers')
      .then((r) => setList(r.transfers.filter((t) => t.state === 'unknown'))).catch(() => { /* القائمة نفسها تعرض خطأ الاتصال */ });
  }, [party]);
  if (!list.length) return null;
  return (
    <section className="mt-4">
      <h2 className="m-0 text-xl font-bold">لم تُعرف نتيجتها</h2>
      <ul className={LINES}>
        {list.map((t) => (
          <li key={t.id} className="py-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate font-semibold">{t.vendor || t.customer}</span>
              <Money value={t.amount} className="flex-none text-base" />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
              <span>{t.bank}</span><span aria-hidden>·</span><Num>{fmtDate(t.date)}</Num>
              {t.reference ? <><span aria-hidden>·</span><Ltr>{t.reference}</Ltr></> : null}
              <Badge tone="warn">بانتظار التحقق</Badge>
            </div>
          </li>
        ))}
      </ul>
      <p className="mb-0 mt-2 text-sm text-muted">لا تسجّلها مرة ثانية. يتحقق منها المدير في زوهو، ثم يحسمها من «الإدارة»، ثم «التحقق».</p>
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
        <KV label={vendor ? 'المورد' : 'الزبون'}>{t.customer}</KV>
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
