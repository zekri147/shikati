// القبض النقدي من عميل (بموافقة ZEKRI يوم 26/12/2026): العميل والمبلغ، ثم بطاقة تأكيد فيها الفواتير التي تُدفع
// ودين العميل بعدها، ثم دفعة نقدية في صندوق الموظف. وبطاقة القبض المسجّل، ومنها الحذف.
// لا إعادة بعد انقطاع الرد: لا نعرف إن كان زوهو أنشأ الدفعة.
import { useEffect, useState } from 'react';
import { Amount, Num } from '@/components/ltr';
import { cashLetter, Recorded } from '@/components/recorded';
import { RecordConfirm, RecordError, useKeep, useRecord, WithDraft, type FormDraft } from '@/components/record';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { api, errText, type Me } from '@/lib/api';
import { rememberParty } from '@/lib/draft';
import { fmtDate, parseAmount, round2 } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { boxForm, myBox } from '@/lib/mybox';
import { boxHome } from '@/lib/places';
import { WhichBox } from './which';
import { load, save } from '@/lib/storage';
import { AllocList, KV, PartyPicker, type Party } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell, SideRow } from '@/features/cheques/regkit';
import type { Line } from '@/features/cheques/types';

type Preview = { lines: Line[]; unused: number; phone: string; debt: number; repeated: number; box_balance: number };

// موقع القبض: يتذكره الهاتف، لأن الموظف يعمل في مكان واحد غالباً
const LOC_KEY = 'midani-box-location';
const LOCATIONS = [{ value: 'ALGER', label: 'الجزائر' }, { value: 'EL EULMA', label: 'العلمة' }];

type Saved = { who: Party | null; amount: string; location: string };

export const ReceiptForm = ({ me }: { me: Me }) => <WithDraft<Saved> form={boxForm('receipt')}>{(draft) => <Fields me={me} draft={draft} />}</WithDraft>;

function Fields({ me, draft }: { me: Me; draft: FormDraft<Saved> }) {
  const isAdmin = me.user.role === 'admin';
  const was = draft.start;
  const [who, setWho] = useState<Party | null>(was?.who || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [location, setLocation] = useState(() => { const v = was?.location || load(LOC_KEY); return LOCATIONS.some((l) => l.value === v) ? v : ''; });
  useEffect(() => { document.title = 'قبضت نقداً'; window.scrollTo(0, 0); }, []);
  useFixedBottom(112, true);
  useKeep(draft, { who, amount, location }, !!(who || amount));

  const value = parseAmount(amount);
  const missing: string[] = [];
  if (!who) missing.push('الزبون');
  if (!value) missing.push('المبلغ');
  if (!location) missing.push('الموقع');

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, lockedText: 'محاولة التسجيل السابقة لم تُعرف نتيجتها. لا تعد المحاولة، ' + (isAdmin ? 'واحسمها من «الإدارة»، ثم «التحقق».' : 'وأخبر المدير ليتحقق.'),
    preview: () => api<Preview>('/api/m/box/receipt/preview', { method: 'POST', body: { customer_id: who!.id, amount: value } }),
  });

  return (
    <RegisterShell title="قبضت نقداً" onClose={() => goTo(boxHome(me))} draft={draft}
      top={<><WhichBox /><p className="mb-0 mt-4 text-base text-muted">النقد الذي استلمته الآن من زبون. يدخل صندوقك بتاريخ اليوم، ويُدفع به أقدم فواتيره.</p></>}>
      <div><span className="block text-sm text-muted">الزبون</span><PartyPicker kind="customer" value={who} onChange={setWho} searchPath="/api/m/box/receipt/customers" underline /></div>
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={(v) => { setLocation(v); save(LOC_KEY, v); }} options={LOCATIONS} />
      </SideRow>
      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ حساب التوزيع…" label="سجّل القبض" amount={value} />
      {confirm && who && value ? (
        <RecordConfirm rec={rec} title="تأكيد قبض نقدي" path="/api/m/box/receipt" label={confirm.repeated ? 'سجّله مرة ثانية' : 'سجّل القبض'}
          body={{ customer_id: who.id, amount: value, location, again: confirm.repeated > 0 }}
          done={() => ({ text: `سُجّل قبض ${who.name} في صندوقك` })} onDone={() => goTo(boxHome(me))}
          onSaved={() => rememberParty('customer', who)}
          after={(_, leave) => ({ title: 'سُجّل القبض', body: <Recorded name={who.name} amount={value} phone={confirm.phone} text={cashLetter(value)} onClose={() => leave()} /> })}>
          {confirm.repeated ? <Note tone="warn" className="mt-2">سُجّل اليوم قبض نقدي بالمبلغ نفسه من هذا الزبون. أكّد فقط إن استلمت المبلغ مرة ثانية.</Note> : null}
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="الزبون">{who.name}</KV>
            {myBox() ? <KV label="الصندوق"><bdi>{myBox()!.title}</bdi></KV> : null}
            <KV label="المبلغ"><Amount value={value} /></KV>
            <KV label="الموقع">{LOCATIONS.find((l) => l.value === location)?.label}</KV>
            <KV label="دينه الآن"><Amount value={confirm.debt} /></KV>
            <KV label="دينه بعد القبض"><Amount value={Math.max(0, round2(confirm.debt - value))} /></KV>
            <KV label="صندوقك بعده"><Amount value={round2(confirm.box_balance + value)} /></KV>
          </dl>
          <h3 className="mb-1 mt-3 text-base">الفواتير التي تُدفع</h3>
          <AllocList lines={confirm.lines} emptyText="لا فواتير غير مدفوعة لهذا الزبون." />
          {confirm.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={confirm.unused} className="font-semibold" /> دون فاتورة، رصيداً مسبقاً للزبون.</Note> : null}
          <p className="text-sm text-muted">عُدّ النقد قبل التأكيد. يُسجَّل في زوهو باسمك، وتستطيع حذفه {isAdmin ? 'متى شئت' : 'اليوم فقط'}: المسه في قائمة الصندوق.</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
  );
}

// ——— ما سُجّل من التطبيق ———
export type Receipt = {
  id: string; payment_id: string | null; state: 'done' | 'unknown'; customer: string; amount: number; date: string; started_at: string;
  by: string | null; box: string; blocker: string | null;
};
// بطاقة القبض: بياناته، والحذف إن كان مسموحاً، وإلا سبب منعه
export function ReceiptCard({ r, onClose }: { r: Receipt; onClose: (deleted: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  // زر التأكيد يظهر مكان الأول: لا يُقبل قبل لحظة، حتى لا تحذف لمسة مزدوجة
  const [ready, setReady] = useState(false);
  useEffect(() => { if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (deleted: boolean) => { setOpen(false); setTimeout(() => onClose(deleted), CLOSE_MS); };
  async function run() {
    setBusy(true);
    try {
      const res = await api('/api/m/box/receipts/undo', { method: 'POST', body: { payment_id: r.payment_id } });
      toast(res.message);
      setBusy(false);
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(false); }
  }
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={busy} title={asking ? 'حذف القبض' : 'قبض نقدي'}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="الزبون">{r.customer}</KV>
        <KV label="المبلغ"><Amount value={r.amount} /></KV>
        <KV label="التاريخ"><Num>{fmtDate(r.date)}</Num></KV>
        <KV label="الصندوق">{r.box}</KV>
        <KV label="سجّله">{r.by}</KV>
      </dl>
      {r.blocker ? <Note tone={r.state === 'unknown' ? 'warn' : undefined} className="mt-3">{r.blocker}</Note> : null}
      {asking ? <Note tone="warn" className="mt-3 text-base">يخرج المبلغ من الصندوق، ويعود ديناً على الزبون. الحذف في زوهو نهائي، ويُسجَّل باسمك.</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {r.blocker || failed ? null : asking
          ? <Button variant="danger" disabled={busy || !ready} onClick={run}>{busy ? 'جارٍ الحذف…' : 'احذف القبض'}</Button>
          : <Button variant="danger" onClick={() => setAsking(true)}>حذف القبض…</Button>}
        <Button disabled={busy} onClick={() => finish(!!failed)} autoFocus>{asking && !failed ? 'إلغاء' : 'إغلاق'}</Button>
      </ModalActions>
    </Modal>
  );
}
