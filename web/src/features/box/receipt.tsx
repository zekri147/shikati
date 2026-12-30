// القبض النقدي من عميل (بموافقة ZEKRI يوم 26/12/2026): العميل والمبلغ، ثم بطاقة تأكيد فيها الفواتير التي تُدفع
// ودين العميل بعدها، ثم دفعة نقدية في صندوق الموظف. وبطاقة القبض المسجّل، ومنها الحذف.
// لا إعادة بعد انقطاع الرد: لا نعرف إن كان زوهو أنشأ الدفعة.
import { useEffect, useRef, useState } from 'react';
import { Amount, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { api, errText, isCutOff, isRefused } from '@/lib/api';
import { fmtDate, newRequestId, parseAmount, round2 } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { placeHash } from '@/lib/places';
import { load, save } from '@/lib/storage';
import { AllocList, KV, PartyPicker, type Party } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell, SideRow } from '@/features/cheques/regkit';
import type { Line } from '@/features/cheques/types';

type Preview = { lines: Line[]; unused: number; debt: number; repeated: number; box_balance: number };

// موقع القبض: يتذكره الهاتف، لأن الموظف يعمل في مكان واحد غالباً
const LOC_KEY = 'midani-box-location';
const LOCATIONS = [{ value: 'ALGER', label: 'الجزائر' }, { value: 'EL EULMA', label: 'العلمة' }];

export function ReceiptForm({ isAdmin }: { isAdmin: boolean }) {
  const [who, setWho] = useState<Party | null>(null);
  const [amount, setAmount] = useState('');
  const [location, setLocation] = useState(() => { const v = load(LOC_KEY); return LOCATIONS.some((l) => l.value === v) ? v : ''; });
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  useEffect(() => { document.title = 'قبضت نقداً'; window.scrollTo(0, 0); }, []);
  useFixedBottom(112, true);

  const value = parseAmount(amount);
  const missing: string[] = [];
  if (!who) missing.push('الزبون');
  if (!value) missing.push('المبلغ');
  if (!location) missing.push('الموقع');

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    if (locked.current) { setError(`محاولة التسجيل السابقة لم تُعرف نتيجتها. لا تعد المحاولة${isAdmin ? ' قبل أن تحسمها من «التحقق».' : '، وأخبر المدير ليتحقق.'}`); return; }
    setChecking(true);
    try {
      setConfirm(await api<Preview>('/api/m/box/receipt/preview', { method: 'POST', body: { customer_id: who!.id, amount: value } }));
    } catch (e) { setError(errText(e)); } finally { setChecking(false); }
  }

  return (
    <RegisterShell title="قبضت نقداً" onClose={() => goTo(placeHash('box'))}
      top={<p className="mb-0 mt-4 text-base text-muted">النقد الذي استلمته الآن من زبون. يدخل صندوقك بتاريخ اليوم، ويُدفع به أقدم فواتيره.</p>}>
      <div><span className="block text-sm text-muted">الزبون</span><PartyPicker kind="customer" value={who} onChange={setWho} searchPath="/api/m/box/receipt/customers" underline /></div>
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      <SideRow label="الموقع">
        <Segmented label="الموقع" value={location} onChange={(v) => { setLocation(v); save(LOC_KEY, v); }} options={LOCATIONS} />
      </SideRow>
      {error ? <FormError>{error}</FormError> : null}
      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ حساب التوزيع…" label="سجّل القبض" amount={value} onSubmit={submit} />
      {confirm && who && value ? (
        <ReceiptConfirm isAdmin={isAdmin} requestId={requestId} who={who} amount={value} location={location} preview={confirm} onClose={(done, cut) => {
          setConfirm(null);
          if (cut) locked.current = true;
          if (done) { toast(`سُجّل قبض ${who.name} في صندوقك`); goTo('#box'); }
        }} />
      ) : null}
    </RegisterShell>
  );
}

function ReceiptConfirm({ isAdmin, requestId, who, amount, location, preview, onClose }: {
  isAdmin: boolean; requestId: React.MutableRefObject<string>; who: Party; amount: number; location: string; preview: Preview; onClose: (done: boolean, cut: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (done: boolean) => { setOpen(false); setTimeout(() => onClose(done, cut), CLOSE_MS); };
  const after = round2(preview.debt - amount);

  async function run() {
    setBusy(true); setFailed('');
    try {
      await api('/api/m/box/receipt', { method: 'POST', body: { request_id: requestId.current, customer_id: who.id, amount, location, again: preview.repeated > 0 } });
      setBusy(false);
      finish(true);
    } catch (e) {
      setFailed(errText(e));
      if (isCutOff(e)) setCut(true);
      if (isRefused(e)) requestId.current = newRequestId();
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => finish(false)} busy={busy} title="تأكيد قبض نقدي">
      {preview.repeated ? <Note tone="warn" className="mt-2">سُجّل اليوم قبض نقدي بالمبلغ نفسه من هذا الزبون. أكّد فقط إن استلمت المبلغ مرة ثانية.</Note> : null}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="الزبون">{who.name}</KV>
        <KV label="المبلغ"><Amount value={amount} /></KV>
        <KV label="الموقع">{LOCATIONS.find((l) => l.value === location)?.label}</KV>
        <KV label="دينه الآن"><Amount value={preview.debt} /></KV>
        <KV label="دينه بعد القبض"><Amount value={Math.max(0, after)} /></KV>
        <KV label="صندوقك بعده"><Amount value={round2(preview.box_balance + amount)} /></KV>
      </dl>
      <h3 className="mb-1 mt-3 text-base">الفواتير التي تُدفع</h3>
      <AllocList lines={preview.lines} emptyText="لا فواتير غير مدفوعة لهذا الزبون." />
      {preview.unused > 0 ? <Note tone="warn" className="mt-2">يبقى <Amount value={preview.unused} className="font-semibold" /> دون فاتورة، رصيداً مسبقاً للزبون.</Note> : null}
      <p className="text-sm text-muted">عُدّ النقد قبل التأكيد. يُسجَّل في زوهو باسمك، {isAdmin ? 'وتستطيع حذفه من حركات صندوقك.' : 'وتستطيع حذفه اليوم فقط: المسه في قائمة الصندوق.'}</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : preview.repeated ? 'سجّله مرة ثانية' : 'سجّل القبض'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(false)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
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
