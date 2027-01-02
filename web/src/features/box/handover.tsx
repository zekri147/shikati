// تسليم النقد بين الصناديق (بموافقة ZEKRI يوم 26/12/2026): من يسلّم يختار المستلم والمبلغ، والمستلم يؤكد أو يرفض من شاشة الصندوق.
// لا شيء في زوهو قبل التأكيد. والمدير يسلّم من الخزنتين وإليهما مباشرة، ويحذف المسجّل.
// ومنذ 30/12/2026 (بموافقة ZEKRI): المدير يحوّل أيضاً بين صندوق أو خزنة وحساب آخر في زوهو (الشركاء والأجور والبنوك…)، من الشاشة نفسها.
// ومنذ 2/1/2027 (بطلب ZEKRI): النموذج يُفتح من داخل الصندوق، فالصندوق معروف ولا يُختار إلا الطرف الآخر.
//   box   «mine» صندوق المستخدم نفسه، أو معرّف صندوق آخر يحرّكه المدير
//   take  المدير يُدخل إلى هذا الصندوق من حساب آخر. ودونه النقد يخرج منه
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
const canPair = (from: Option, to: Option) => from.id !== to.id && !to.closed && !!(to.account || from.store || to.store || (from.mine && to.work));
const NO_BOX = 'لا صندوق آخر يُسلَّم إليه. يفتحه المدير من «الصناديق».';
const NO_ACCOUNT = 'لا حساب مفتوح. تفتحه من «الإدارة»، ثم «الحسابات»، ثم «الأخرى».';

// to: الطرف الآخر، المستلم أو الحساب الذي يخرج منه النقد
type Saved = { to: Option | null; amount: string; note: string };
type Props = { me: Me; box: string; take?: boolean };

export function HandoverForm(p: Props) {
  const form = p.take ? 'handover-take' : p.me.user.role === 'admin' ? 'handover-from' : 'handover';
  return <WithDraft<Saved> form={p.box === 'mine' ? boxForm(form) : `${form}:${p.box}`}>{(draft) => <Fields {...p} draft={draft} />}</WithDraft>;
}

function Fields({ me, box, take = false, draft }: Props & { draft: FormDraft<Saved> }) {
  const isAdmin = me.user.role === 'admin';
  const own = box === 'mine';
  const was = draft.start;
  const [data, setData] = useState<Boxes | null>(null);
  const home = own ? boxHome(me) : '#box/c/' + box;
  const [other, setOther] = useState<Option | null>(was?.to || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [note, setNote] = useState(was?.note || '');
  const title = take ? 'إدخال نقد من حساب' : own ? 'سلّمت نقداً' : 'تسليم أو تحويل نقد';
  const sides = (d: Boxes) => {
    const here = d.boxes.find((b) => b.id === (own ? d.from?.id : box)) || null;
    const options = take ? d.accounts || [] : [...d.boxes, ...(d.accounts || [])].filter((o) => !isAdmin || !here || canPair(here, o));
    return { here, options };
  };
  useEffect(() => { document.title = title; window.scrollTo(0, 0); api<Boxes>('/api/m/box/handover/boxes').then((d) => {
    setData(d);
    // ما أُغلق بعد أن كُتب لا يعود من المسودة
    setOther((o) => (o && sides(d).options.some((x) => x.id === o.id) ? o : null));
  }).catch((e) => rec.setError(errText(e))); }, []);
  useFixedBottom(112, true);
  const { here, options } = data ? sides(data) : { here: null, options: [] };
  useKeep(draft, { to: other, amount, note }, !!(other || amount || note));

  const value = parseAmount(amount);
  const pickLabel = take ? 'من أي حساب' : own ? 'المستلم' : 'إلى أين';
  const missing: string[] = [];
  if (!other) missing.push(pickLabel);
  if (!value) missing.push('المبلغ');
  // الموظف لا يرسل صندوقه: الخادم يعرفه
  const body = { from: take ? other?.id : here?.id, to: take ? here?.id : other?.id, amount: value, note };
  const transfer = take || !!other?.account;
  const act = take ? 'أدخل النقد' : transfer ? 'سجّل التحويل' : 'سلّم النقد';
  const shown = options.map((o) => (isAdmin && !o.account ? { ...o, group: o.store ? 'للتخزين' : 'للعمل' } : o));

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, check: () => (isAdmin && !here ? (data ? 'لم يُعرف الصندوق. ارجع إلى «الصندوق» وافتحه من جديد، أو راجع «الصناديق» في «الإدارة».' : 'جارٍ تحميل الصندوق. حاول بعد لحظة.') : null), lockedText: 'المحاولة السابقة لم تُعرف نتيجتها. لا تعد المحاولة قبل أن تُحسم من «التحقق».',
    preview: () => api<Preview>('/api/m/box/handover/preview', { method: 'POST', body }),
  });

  const mine = own ? data?.from : null;
  return (
    <RegisterShell title={title} onClose={() => goTo(home)} draft={draft}
      top={<div className="mb-0 mt-4 text-base text-muted">
        {own ? <WhichBox /> : here ? <p data-which-box className="m-0 text-lg font-bold text-foreground"><bdi>{here.title}</bdi></p> : null}
        <p className="m-0">{take ? 'يدخل النقد هذا الصندوق من حساب آخر. يُسجَّل في زوهو فور تأكيدك، بتاريخ اليوم.'
          : !own ? `يخرج النقد من هذا الصندوق إلى ${here && !here.store ? 'صندوق للتخزين' : 'صندوق'} أو حساب آخر. يُسجَّل في زوهو فور تأكيدك، بتاريخ اليوم.`
          : isAdmin ? 'إلى صندوق للتخزين أو حساب آخر يُسجَّل فوراً. وإلى موظف يبقى في صندوقك حتى يؤكد أنه وصله.' : 'يبقى المبلغ في صندوقك حتى يؤكد المستلم أنه وصله.'}</p>
        {mine && !take ? <p className="m-0 mt-2">المتاح في صندوقك <Amount value={mine.available} className="font-semibold text-foreground" />{mine.held ? <span className="block text-sm">في تسليم أو مصروف لم ينتهِ بعد <Amount value={mine.held} /></span> : null}</p>
          : here?.balance !== undefined ? <p className="m-0 mt-2">فيه الآن <Amount value={here.balance} className="font-semibold text-foreground" /></p> : null}
      </div>}>
      <PickField meta={boxMeta} empty={take ? NO_ACCOUNT : NO_BOX} foot={isAdmin ? FOOT : undefined} label={pickLabel} placeholder={take ? 'اختر الحساب' : own ? 'اختر لمن سلّمت النقد' : 'اختر الصندوق أو الحساب'} value={other} options={shown} onChange={setOther} />
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      <TextLine label="ملاحظة (اختيارية)" maxLength={100} value={note} onChange={setNote} />
      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ قراءة الرصيد…" label={act} amount={value} />
      {confirm && value ? (
        // تسليم الموظف لا يكتب في زوهو: معرّف الطلب نفسه يمنع التكرار، فتصح إعادة المحاولة بعد انقطاع الشبكة
        <RecordConfirm rec={rec} safe={!confirm.direct} title={take ? 'تأكيد إدخال نقد' : confirm.account ? 'تأكيد تحويل نقد' : 'تأكيد تسليم نقد'} path="/api/m/box/handover" label={act} body={body}
          done={() => ({ text: confirm.account ? 'سُجّل التحويل في زوهو' : confirm.direct ? 'سُجّل التسليم في زوهو' : `سُلّم، وينتظر تأكيد ${confirm.confirmer || 'المدير'}` })} onDone={() => goTo(home)}>
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="المبلغ"><Amount value={value} className="font-display text-lg" /></KV>
            <KV label="من"><bdi>{confirm.from}</bdi></KV>
            <KV label="إلى"><bdi>{confirm.to}</bdi></KV>
            {note.trim() ? <KV label="ملاحظة"><bdi>{note.trim()}</bdi></KV> : null}
            {confirm.after !== null ? <KV label={own ? 'يبقى لك بعده' : 'يبقى في الصندوق'}><Amount value={confirm.after} /></KV> : null}
            {confirm.to_after !== null ? <KV label={take ? 'يصير في الصندوق' : 'يصير عند المستلم'}><Amount value={confirm.to_after} /></KV> : null}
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
  by: string | null; confirmer: string; confirmed_by: string | null; at: string; done_at: string | null; date: string | null; accept: boolean; cancel: boolean; remove: boolean; message: string | null; blocker: string | null;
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
