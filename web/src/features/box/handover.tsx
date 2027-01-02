// تسليم النقد بين الصناديق (بموافقة ZEKRI يوم 26/12/2026): من يسلّم يختار المستلم والمبلغ، والمستلم يؤكد أو يرفض من شاشة الصندوق.
// لا شيء في زوهو قبل التأكيد. والمدير يسلّم من الخزنتين وإليهما مباشرة، ويحذف المسجّل.
// ومنذ 30/12/2026 (بموافقة ZEKRI): المدير يحوّل أيضاً بين صندوق أو خزنة وحساب آخر في زوهو (الشركاء والأجور والبنوك…)، من الشاشة نفسها.
// own (1/1/2027): المدير من صندوقه هو. المُرسِل ثابت، والمستلم خزنة أو حساب آخر فوراً، أو موظف فينتظر تأكيده.
// لا إعادة بعد انقطاع الرد: لا نعرف إن كان زوهو أنشأ التحويل.
import { useEffect, useState } from 'react';
import { Amount, Num } from '@/components/ltr';
import { RecordConfirm, RecordError, useKeep, useRecord, WithDraft, type FormDraft } from '@/components/record';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, type Me } from '@/lib/api';
import { fmtDate, iso, parseAmount } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { boxForm } from '@/lib/mybox';
import { boxHome } from '@/lib/places';
import { KV } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell, TextLine } from '@/features/cheques/regkit';
import { PickField } from './pick';
import { WhichBox } from './which';

type Option = { id: string; title: string; confirmer?: string | null; store?: boolean; work?: boolean; mine?: boolean; balance?: number; group?: string; account?: boolean; closed?: boolean; hint?: string };
type Boxes = { from: { id: string; balance: number; held: number; available: number } | null; boxes: Option[]; accounts?: Option[] };
type Preview = { from: string; to: string; direct: boolean; account: boolean; confirmer: string | null; held: number; balance: number | null; after: number | null; to_after: number | null };

const FOOT = 'ما لا تجده هنا تفتحه من «الإدارة»، ثم «الصناديق» أو «الحسابات».';
const boxMeta = (o: Option) => (o.account ? null : o.balance !== undefined ? <Amount value={o.balance} /> : o.confirmer ? null : 'يؤكده المدير');
// للمدير: أحد الطرفين للتخزين، أو يسلّم من صندوقه هو إلى موظف، أو صندوق وحساب آخر
const canPair = (from: Option, to: Option) => from.id !== to.id && !to.closed && (from.account ? !to.account : !!(to.account || from.store || to.store || (from.mine && to.work)));
const NO_BOX = 'لا صندوق آخر يُسلَّم إليه. يفتحه المدير من «الصناديق».';

type Saved = { from: Option | null; to: Option | null; amount: string; note: string };

export const HandoverForm = ({ me, own = false }: { me: Me; own?: boolean }) => <WithDraft<Saved> form={own ? boxForm('handover-mine') : boxForm('handover')}>{(draft) => <Fields me={me} own={own} draft={draft} />}</WithDraft>;

function Fields({ me, own, draft }: { me: Me; own: boolean; draft: FormDraft<Saved> }) {
  const isAdmin = me.user.role === 'admin';
  const was = draft.start;
  const [data, setData] = useState<Boxes | null>(null);
  // من أي صندوق: يختاره المدير. والموظف، والمدير في صندوقه، من صندوقهما وحده
  const any = isAdmin && !own;
  const home = own ? boxHome(me) : '#box';
  const [picked, setFrom] = useState<Option | null>(was?.from || null);
  const [to, setTo] = useState<Option | null>(was?.to || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [note, setNote] = useState(was?.note || '');
  useEffect(() => { document.title = any ? 'تسليم أو تحويل نقد' : 'سلّمت نقداً'; window.scrollTo(0, 0); api<Boxes>('/api/m/box/handover/boxes').then((d) => {
    setData(d);
    // ما أُغلق بعد أن كُتب لا يعود من المسودة
    const has = (o: Option | null) => (o && [...d.boxes, ...(d.accounts || [])].some((x) => x.id === o.id && !(x.closed && o === was?.to)) ? o : null);
    setFrom(has); setTo(has);
  }).catch((e) => rec.setError(errText(e))); }, []);
  useFixedBottom(112, true);
  const from = own ? data?.boxes.find((b) => b.id === data.from?.id) || null : picked;
  useKeep(draft, { from: picked, to, amount, note }, !!(picked || to || amount || note));

  const value = parseAmount(amount);
  const missing: string[] = [];
  if (any && !from) missing.push('من أين');
  if (!to) missing.push(any ? 'إلى أين' : 'المستلم');
  if (!value) missing.push('المبلغ');
  const body = { from: from?.id, to: to?.id, amount: value, note };

  const all = [...(data?.boxes || []).map((b) => (isAdmin ? { ...b, group: b.store ? 'للتخزين' : 'للعمل', hint: b.closed ? 'مغلق: تُخرج ما فيه ولا تسلّم إليه' : undefined } : b)), ...(data?.accounts || [])];
  const targets = all.filter((b) => !isAdmin || !from || canPair(from, b));

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, check: () => (own && !from ? (data ? 'لم يُعرف صندوقك. ارجع إلى «الصندوق» واختره، أو راجع «الصناديق» في «الإدارة».' : 'جارٍ تحميل صندوقك. حاول بعد لحظة.') : null), lockedText: 'المحاولة السابقة لم تُعرف نتيجتها. لا تعد المحاولة قبل أن تُحسم من «التحقق».',
    preview: () => api<Preview>('/api/m/box/handover/preview', { method: 'POST', body }),
  });

  const mine = data?.from;
  return (
    <RegisterShell title={any ? 'تسليم أو تحويل نقد' : 'سلّمت نقداً'} onClose={() => goTo(home)} draft={draft}
      top={<div className="mb-0 mt-4 text-base text-muted">
        {any ? null : <WhichBox />}
        {any ? <p className="m-0">بين صندوق للتخزين وصندوق للعمل، أو بينهما وبين حساب آخر. يُسجَّل في زوهو فور تأكيدك، بتاريخ اليوم.</p> : (
          <>
            <p className="m-0">{own ? 'إلى صندوق للتخزين أو حساب آخر يُسجَّل فوراً. وإلى موظف يبقى في صندوقك حتى يؤكد أنه وصله.' : 'يبقى المبلغ في صندوقك حتى يؤكد المستلم أنه وصله.'}</p>
            {mine ? <p className="m-0 mt-2">المتاح في صندوقك <Amount value={mine.available} className="font-semibold text-foreground" />{mine.held ? <span className="block text-sm">في تسليم أو مصروف لم ينتهِ بعد <Amount value={mine.held} /></span> : null}</p> : null}
          </>
        )}
      </div>}>
      {any ? <PickField meta={boxMeta} empty={NO_BOX} foot={FOOT} label="من" placeholder="اختر الصندوق أو الحساب" value={from} options={all} onChange={(o) => { setFrom(o); if (to && !canPair(o, to)) setTo(null); }} /> : null}
      <PickField meta={boxMeta} empty={NO_BOX} foot={isAdmin ? FOOT : undefined} label={any ? 'إلى' : 'المستلم'} placeholder={any ? 'اختر الصندوق أو الحساب' : 'اختر لمن سلّمت النقد'} value={to} options={targets} onChange={setTo} />
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      <TextLine label="ملاحظة (اختيارية)" maxLength={100} value={note} onChange={setNote} />
      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ قراءة الرصيد…" label={from?.account || to?.account ? 'سجّل التحويل' : 'سلّم النقد'} amount={value} />
      {confirm && value ? (
        // تسليم الموظف لا يكتب في زوهو: معرّف الطلب نفسه يمنع التكرار، فتصح إعادة المحاولة بعد انقطاع الشبكة
        <RecordConfirm rec={rec} safe={!confirm.direct} title={confirm.account ? 'تأكيد تحويل نقد' : 'تأكيد تسليم نقد'} path="/api/m/box/handover" label={confirm.account ? 'سجّل التحويل' : 'سلّم النقد'} body={body}
          done={() => ({ text: confirm.account ? 'سُجّل التحويل في زوهو' : confirm.direct ? 'سُجّل التسليم في زوهو' : `سُلّم، وينتظر تأكيد ${confirm.confirmer || 'المدير'}` })} onDone={() => goTo(home)}>
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="المبلغ"><Amount value={value} className="font-display text-lg" /></KV>
            <KV label="من"><bdi>{confirm.from}</bdi></KV>
            <KV label="إلى"><bdi>{confirm.to}</bdi></KV>
            {note.trim() ? <KV label="ملاحظة"><bdi>{note.trim()}</bdi></KV> : null}
            {confirm.after !== null ? <KV label={own ? 'يبقى لك بعده' : confirm.account ? 'يبقى في الصندوق' : confirm.direct ? 'يبقى في الأول' : 'يبقى لك بعده'}><Amount value={confirm.after} /></KV> : null}
            {confirm.to_after !== null ? <KV label={own ? 'يصير عند المستلم' : confirm.account ? 'يصير في الصندوق' : 'يصير في الثاني'}><Amount value={confirm.to_after} /></KV> : null}
          </dl>
          <p className="text-sm text-muted">{confirm.direct
            ? 'يُسجَّل تحويل واحد في زوهو بتاريخ اليوم، دون انتظار تأكيد.'
            : `عُدّ النقد مع المستلم. يصل إشعار إلى ${confirm.confirmer || 'المدير'} ليؤكد، وتستطيع إلغاءه قبل ذلك.`}</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
  );
}

export type Handover = {
  account?: boolean;
  id: string; txn: string | null; state: 'waiting' | 'pending' | 'done' | 'refused' | 'failed' | 'unknown'; from: string; to: string; dir: 'in' | 'out' | ''; amount: number; note: string | null;
  by: string | null; confirmer: string; confirmed_by: string | null; at: string; date: string | null; accept: boolean; cancel: boolean; remove: boolean; message: string | null; blocker: string | null;
};
// بطاقة التسليم: تأكيد المستلم أو رفضه، أو إلغاء من سلّم، أو حذف المدير
export function HandoverCard({ h, start = '', onClose }: { h: Handover; start?: '' | 'refuse'; onClose: (changed: boolean) => void }) {
  const [asking, setAsking] = useState<'' | 'refuse' | 'cancel' | 'delete'>(start);
  // زر التأكيد يظهر مكان الأول: لا يُقبل قبل لحظة، حتى لا تنفّذه لمسة مزدوجة
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: 'accept' | 'refuse' | 'cancel' | 'delete') {
    setBusy(action); setFailed('');
    try {
      if (action === 'delete') toast((await api('/api/m/box/handovers/undo', { method: 'POST', body: { id: h.id } })).message);
      else {
        await api('/api/m/box/handovers/act', { method: 'POST', body: { id: h.id, action } });
        toast(action === 'accept' ? 'أُكّد الاستلام ودخل المبلغ الصندوق' : action === 'refuse' ? 'رُفض الاستلام، وبقي المبلغ عند من سلّمه' : 'أُلغي التسليم');
      }
      setBusy('');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  const TITLES = { '': h.accept ? 'هل وصلك هذا النقد؟' : h.account ? 'تحويل نقد' : 'تسليم نقد', refuse: 'رفض الاستلام', cancel: 'إلغاء التسليم', delete: h.account ? 'حذف التحويل' : 'حذف التسليم' };
  const ASK = {
    refuse: { text: `لم يصلك المبلغ، أو وصلك ناقصاً. يبقى في ${iso(h.from)}، ويصل إشعار إلى ${h.by || 'من سلّمه'}.`, ok: 'لم أستلمه', busy: 'جارٍ الرفض…' },
    cancel: { text: `يبقى المبلغ في ${iso(h.from)}، ولا يُسجَّل شيء في زوهو.`, ok: 'ألغِ التسليم', busy: 'جارٍ الإلغاء…' },
    delete: { text: `يعود المبلغ إلى ${iso(h.from)}. الحذف في زوهو نهائي، ويُسجَّل باسمك.`, ok: h.account ? 'احذف التحويل' : 'احذف التسليم', busy: 'جارٍ الحذف…' },
  };
  const ask = asking ? ASK[asking] : null;
  const notes: Record<Handover['state'], string | null> = {
    waiting: h.accept ? null : `ينتظر أن يؤكده ${h.confirmer}.`, pending: 'يُسجَّل الآن في زوهو. حدّث القائمة بعد قليل.', done: h.blocker,
    refused: `رفضه ${h.confirmed_by || 'المستلم'}، فبقي المبلغ في ${iso(h.from)}.`, failed: 'لم يُسجَّل في زوهو، فلم يتغيّر شيء.',
    unknown: 'لم تُعرف نتيجته. يتحقق منه المدير في زوهو، ثم يحسمه من «الإدارة»، ثم «التحقق». لا تسلّمه مرة ثانية.',
  };
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={TITLES[asking]}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={h.amount} className="font-display text-lg" /></KV>
        <KV label="من"><bdi>{h.from}</bdi></KV>
        <KV label="إلى"><bdi>{h.to}</bdi></KV>
        <KV label={h.account ? 'سجّله' : 'سلّمه'}>{h.by}</KV>
        {h.state === 'done' && h.confirmed_by !== h.by ? <KV label="أكّده">{h.confirmed_by}</KV> : null}
        {h.state === 'done' && h.date ? <KV label="تاريخه في زوهو"><Num>{fmtDate(h.date)}</Num></KV> : null}
        {h.note ? <KV label="ملاحظة"><bdi>{h.note}</bdi></KV> : null}
      </dl>
      {h.accept && !asking && !failed ? <p className="text-base">عُدّ المبلغ أولاً. بعد التأكيد يدخل {h.to} ويُسجَّل في زوهو بتاريخ اليوم.</p> : null}
      {notes[h.state] && !asking ? <Note tone={h.state === 'unknown' ? 'warn' : undefined} className="mt-3">{notes[h.state]}</Note> : null}
      {h.message && !failed && !asking ? <Note tone="warn" className="mt-3">{h.state === 'waiting' ? 'آخر محاولة: ' : ''}{h.message}</Note> : null}
      {ask ? <Note tone="warn" className="mt-3 text-base">{ask.text}</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {ask && !failed ? (
        <ModalActions>
          <Button variant="danger" disabled={!!busy || !ready} onClick={() => run(asking as 'refuse' | 'cancel' | 'delete')}>{busy ? ask.busy : ask.ok}</Button>
          <Button disabled={!!busy} onClick={() => setAsking('')} autoFocus>رجوع</Button>
        </ModalActions>
      ) : failed || !(h.accept || h.cancel || h.remove) ? (
        <ModalActions><Button disabled={!!busy} onClick={() => finish(!!failed)} autoFocus>إغلاق</Button></ModalActions>
      ) : h.accept ? (
        <ModalActions>
          <Button variant="primary" disabled={!!busy} onClick={() => run('accept')}>{busy ? 'جارٍ التسجيل…' : 'استلمت المبلغ'}</Button>
          <Button disabled={!!busy} onClick={() => setAsking('refuse')}>لم أستلمه…</Button>
        </ModalActions>
      ) : (
        <ModalActions>
          <Button variant="danger" onClick={() => setAsking(h.cancel ? 'cancel' : 'delete')}>{h.cancel ? 'إلغاء التسليم…' : h.account ? 'حذف التحويل…' : 'حذف التسليم…'}</Button>
          <Button onClick={() => finish(false)} autoFocus>إغلاق</Button>
        </ModalActions>
      )}
    </Modal>
  );
}
