// المصروف النقدي من صندوق الموظف (بموافقة ZEKRI يوم 26/12/2026): النوع والمبلغ والوصف وصورة الوصل، ثم بطاقة تأكيد.
// حتى 20,000 دج يُسجَّل فوراً، وفوقه ينتظر موافقة المدير من شاشة الصندوق دون أن يُكتب شيء في زوهو.
// والمدير من صندوقه (1/1/2027) دون حد ولا موافقة (limit فارغ).
// لا إعادة بعد انقطاع الرد: لا نعرف إن كان زوهو أنشأ المصروف.
// «مصروفي الشخصي» لمن اختاره المدير من صفحته (1/1/2027): دون صورة ولا اختيار حساب. فوري ضمن رصيد حسابه الجاري، وفوقه ينتظر الموافقة.
// و«راتب سمير» لمن سمح له المدير (1/1/2027): المبلغ وحده. فوري ضمن ما بقي له، وفوقه ينتظر الموافقة.
import { useEffect, useRef, useState } from 'react';
import { Camera, ImageIcon } from 'lucide-react';
import { Amount, Num } from '@/components/ltr';
import { RecordConfirm, RecordError, useKeep, useRecord, WithDraft, type FormDraft } from '@/components/record';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, type Me } from '@/lib/api';
import { fmtDate, parseAmount } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { boxForm, myBox } from '@/lib/mybox';
import { boxHome } from '@/lib/places';
import { WhichBox } from './which';
import { shrink, Viewer } from '@/features/cheques/media';
import { KV } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell, TextLine } from '@/features/cheques/regkit';
import { PickField } from './pick';

const PHOTO_SIDE = 1400;

type Pick = { id: string; title: string; hint?: string | null };
type Kind = Pick & { cars: Pick[] | null };
type Options = { available: number; held: number; limit: number | null; photo_from: number; note_min: number; personal: boolean; salary: boolean; kinds: Kind[] };
type Preview = { label: string; approval: boolean; repeated: number; owed: number | null; onto: string | null; after: number };

const PERSONAL: Kind = { id: 'personal', title: 'مصروفي الشخصي', hint: 'على حسابك، لا على الشركة', cars: null };
const SALARY: Kind = { id: 'salary', title: 'راتب سمير', hint: null, cars: null };

type Saved = { kind: Kind | null; car: Pick | null; amount: string; note: string };

export const ExpenseForm = ({ me }: { me: Me }) => <WithDraft<Saved> form={boxForm('expense')}>{(draft) => <Fields me={me} draft={draft} />}</WithDraft>;

function Fields({ me, draft }: { me: Me; draft: FormDraft<Saved> }) {
  const isAdmin = me.user.role === 'admin';
  const was = draft.start;
  const [data, setData] = useState<Options | null>(null);
  const [pickedKind, setKind] = useState<Kind | null>(was?.kind || null);
  const [pickedCar, setCar] = useState<Pick | null>(was?.car || null);
  const [amount, setAmount] = useState(was?.amount || '');
  const [note, setNote] = useState(was?.note || '');
  const [image, setImage] = useState('');
  useEffect(() => { document.title = 'صرفت من الصندوق'; window.scrollTo(0, 0); api<Options>('/api/m/box/expense/options').then(setData).catch((e) => rec.setError(errText(e))); }, []);
  useFixedBottom(112, true);
  // ما عاد من المسودة قد يكون المدير أغلقه بعدها أو غيّر زوهو اسمه: القائمة التي وصلت الآن هي الحكم
  const kinds = data ? [...(data.personal ? [PERSONAL] : []), ...(data.salary ? [SALARY] : []), ...data.kinds] : [];
  const kind = pickedKind && data ? kinds.find((k) => k.id === pickedKind.id) || null : pickedKind;
  const car = pickedCar && data ? kind?.cars?.find((c) => c.id === pickedCar.id) || null : pickedCar;
  useKeep(draft, { kind, car, amount, note }, !!(kind || amount || note), image, setImage);

  const value = parseAmount(amount);
  const personal = kind?.id === PERSONAL.id;
  const salary = kind?.id === SALARY.id;
  // ما بقي لسمير: يُقرأ من زوهو حين يُختار راتبه. null: تعذّرت قراءته، والمعاينة تقرؤه من جديد
  const [owed, setOwed] = useState<number | null>();
  useEffect(() => {
    if (!salary) return;
    let live = true;
    setOwed(undefined);
    api<{ owed: number }>('/api/m/box/expense/salary').then((r) => live && setOwed(r.owed), () => live && setOwed(null));
    return () => { live = false; };
  }, [salary]);
  const noun = salary ? 'الراتب' : 'المصروف';
  const mustPhoto = !personal && !salary && !!data && !!value && value > data.photo_from;
  const over = !!data && !!value && value > data.available;
  const missing: string[] = [];
  if (!kind) missing.push('النوع');
  if (kind?.cars && !car) missing.push('السيارة');
  if (!value) missing.push('المبلغ');
  if (!salary && note.trim().length < (data?.note_min || 3)) missing.push('الوصف');
  if (mustPhoto && !image) missing.push('صورة الوصل');
  const body = { kind: kind?.id, car: car?.id, amount: value, note: salary ? undefined : note };

  const { confirm, ...rec } = useRecord<Preview>({
    draft, missing, lockedText: 'المحاولة السابقة لم تُعرف نتيجتها. لا تعد المحاولة، ' + (isAdmin ? 'واحسمها من «الإدارة»، ثم «التحقق».' : 'وأخبر المدير ليتحقق.'),
    preview: () => api<Preview>('/api/m/box/expense/preview', { method: 'POST', body }),
  });

  return (
    <RegisterShell title="صرفت من الصندوق" onClose={() => goTo(boxHome(me))} draft={draft}
      top={<div className="mb-0 mt-4 text-base text-muted">
        <WhichBox />
        <p className="m-0">ما دفعته نقداً من صندوقك. يُسجَّل بتاريخ اليوم.</p>
        {data ? <p className="m-0 mt-2">المتاح في صندوقك <Amount value={data.available} className="font-semibold text-foreground" />{data.held ? <span className="block text-sm">في تسليم أو مصروف لم ينتهِ بعد <Amount value={data.held} /></span> : null}</p> : null}
      </div>}>
      <PickField label="النوع" placeholder="ماذا دفعت؟" value={kind} options={kinds} empty={data ? 'لا نوع مفتوح لك بعد. اسأل المدير.' : rec.error ? 'تعذّر تحميل الأنواع.' : 'جارٍ التحميل…'}
        foot={isAdmin ? 'ما لا تجده هنا جديد في زوهو، أو لا يُسجَّل فيه. راجع «الإدارة»، ثم «الحسابات».' : 'إن لم تجد النوع فلا تختر نوعاً قريباً منه: اسأل المدير.'} onChange={setKind} />
      {kind?.cars ? <PickField label="السيارة" placeholder="لأي سيارة؟" value={car} options={kind.cars} onChange={setCar} /> : null}
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      {over ? <p className="-mt-2 mb-0 text-sm font-semibold text-danger">أكبر من المتاح في صندوقك.</p>
        : salary ? (
          <p className="-mt-2 mb-0 text-sm text-muted">{owed === undefined ? 'جارٍ قراءة ما بقي له…' : owed === null ? 'تعذّرت قراءة ما بقي له.' : owed > 0 ? <>بقي له <Amount value={owed} className="font-semibold text-foreground" /></> : 'لم يبقَ له شيء من راتبه.'}
            {typeof owed === 'number' && (!owed || (value && value > owed)) ? <span className="block">{owed ? 'المبلغ فوق ما بقي له' : 'أي مبلغ الآن'}، ينتظر موافقة المدير.</span> : null}</p>
        ) : personal ? <p className="-mt-2 mb-0 text-sm text-muted">إن كان أكبر من رصيد حسابك الجاري، {isAdmin ? 'يُحسب كله على تسبيقك' : 'ينتظر موافقة المدير'}.</p>
        : data?.limit && value && value > data.limit ? <p className="-mt-2 mb-0 text-sm text-muted">فوق <Amount value={data.limit} />: ينتظر موافقة المدير.</p> : null}
      {salary ? null : <TextLine label={personal ? 'الوصف: فيمَ صرفته' : 'الوصف: ماذا دفعت ولمن'} field="الوصف" maxLength={150} value={note} onChange={setNote} />}
      {personal || salary ? null : <ReceiptShot image={image} must={mustPhoto} from={data?.photo_from || 5000} onImage={setImage} onError={rec.setError} />}
      <RecordError rec={rec} />
      <FormBar {...rec.bar} busyLabel="جارٍ قراءة الرصيد…" label={`سجّل ${noun}`} amount={value} />
      {confirm && value ? (
        // ما ينتظر الموافقة لا يكتب في زوهو: معرّفه يمنع التكرار، فتصح إعادة المحاولة بعد انقطاع الشبكة
        <RecordConfirm<{ state: string; warning: string | null }> rec={rec} safe={confirm.approval} title={salary ? (confirm.approval ? 'طلب دفع راتب' : 'تأكيد دفع راتب') : confirm.approval ? 'طلب مصروف' : 'تأكيد مصروف'} path="/api/m/box/expense"
          label={confirm.approval ? 'أرسله للموافقة' : confirm.repeated ? 'سجّله مرة ثانية' : `سجّل ${noun}`}
          body={{ ...body, image: (!personal && !salary && image) || undefined, again: confirm.repeated > 0 }}
          done={(r) => (r.warning ? { text: r.warning, tone: 'err' } : { text: r.state === 'waiting' ? 'أُرسل إلى المدير، وينتظر موافقته' : `سُجّل ${noun} وخرج من صندوقك` })} onDone={() => goTo(boxHome(me))}>
          {confirm.repeated ? <Note tone="warn" className="mt-2">في صندوقك اليوم مصروف بالمبلغ نفسه. أكّد فقط إن دفعت المبلغ مرة ثانية.</Note> : null}
          <dl className="m-0 mt-2 flex flex-col">
            <KV label="المبلغ"><Amount value={value} className="font-display text-lg" /></KV>
            {myBox() ? <KV label="الصندوق"><bdi>{myBox()!.title}</bdi></KV> : null}
            <KV label="النوع"><bdi>{personal ? PERSONAL.title : confirm.label}</bdi></KV>
            {confirm.onto ? <KV label="يُحسب على"><bdi>{confirm.onto}</bdi></KV> : null}
            {salary ? null : <KV label="الوصف"><bdi>{note.trim()}</bdi></KV>}
            {confirm.owed === null ? null : <KV label={confirm.approval ? 'ما بقي لسمير' : 'يبقى لسمير بعده'}><Amount value={confirm.approval ? confirm.owed : confirm.owed - value} /></KV>}
            {personal || salary ? null : <KV label="صورة الوصل">{image ? 'موجودة' : 'دون صورة'}</KV>}
            <KV label={confirm.approval ? 'المتاح لك بعده' : 'يبقى لك بعده'}><Amount value={confirm.after} /></KV>
          </dl>
          <p className="text-sm text-muted">{confirm.approval
            ? (personal ? 'المبلغ فوق رصيد حسابك الجاري. ' : salary ? 'المبلغ فوق ما بقي لسمير من راتبه. ' : '') + 'يصل إشعار إلى المدير ليوافق أو يرفض. لا يُسجَّل شيء في زوهو قبل موافقته، ويبقى المبلغ محجوزاً من المتاح لك.'
            : (personal ? isAdmin ? 'لا يُحسب على مصاريف الشركة. ' : 'يُحسب على حسابك الجاري، ويعلم به المدير. ' : salary ? 'يصل إشعار إلى المدير. ' : '') + `يخرج المبلغ من صندوقك الآن، وتستطيع حذفه ${isAdmin ? 'متى شئت' : 'اليوم فقط'}: المسه في قائمة الصندوق.`}</p>
        </RecordConfirm>
      ) : null}
    </RegisterShell>
  );
}

// صورة الوصل: صف صغير لا إطار كبير، لأنها ليست أول ما يُملأ ولا إجبارية دائماً
function ReceiptShot({ image, must, from, onImage, onError }: { image: string; must: boolean; from: number; onImage: (v: string) => void; onError: (v: string) => void }) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(false);
  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true); onError('');
    try { onImage(await shrink(f, PHOTO_SIDE)); } catch (x) { onError(errText(x)); } finally { setBusy(false); }
  };
  return (
    <div data-field="صورة الوصل">
      <span className="block text-sm text-muted">صورة الوصل {must ? '(إجبارية)' : <>(إجبارية فوق <Amount value={from} />)</>}</span>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
      <input ref={gal} type="file" accept="image/*" hidden data-receipt-file onChange={pick} />
      <div className="mt-2 flex items-center gap-2">
        {image ? <button type="button" aria-label="تكبير صورة الوصل" onClick={() => setView(true)} className="flex-none"><img src={image} alt="صورة الوصل" className="block size-14 border border-line object-cover" /></button> : null}
        <Button className="flex-1" disabled={busy} onClick={() => cam.current?.click()}><Camera aria-hidden className="size-5" />{busy ? 'جارٍ التحضير…' : image ? 'صوّره من جديد' : 'صوّر الوصل'}</Button>
        <Button disabled={busy} onClick={() => gal.current?.click()}><ImageIcon aria-hidden className="size-5" />المعرض</Button>
      </div>
      <Viewer title="صورة الوصل" src={view ? image : null} onClose={() => setView(false)} />
    </div>
  );
}

export type Expense = {
  id: string; txn: string | null; personal: boolean; salary: boolean; gap?: boolean; account: string | null; state: 'waiting' | 'pending' | 'done' | 'refused' | 'failed' | 'unknown'; kind: string; amount: number; note: string; by: string | null; box: string; date: string; at: string;
  again: boolean; photo: 'none' | 'held' | 'sent'; decided_by: string | null; approve: boolean; cancel: boolean; remove: boolean; resend: boolean; message: string | null; blocker: string | null;
};
export const kindOf = (x: Expense) => (x.personal ? 'مصروف شخصي' : x.kind);
type Act = 'approve' | 'refuse' | 'cancel' | 'photo' | 'delete';

// بطاقة المصروف: موافقة المدير أو رفضه، أو إلغاء من سجّله، أو الحذف
export function ExpenseCard({ x, isAdmin, onClose }: { x: Expense; isAdmin: boolean; onClose: (changed: boolean) => void }) {
  const [asking, setAsking] = useState<'' | 'refuse' | 'cancel' | 'delete'>('');
  // زر التأكيد يظهر مكان الأول: لا يُقبل قبل لحظة، حتى لا تنفّذه لمسة مزدوجة
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<Act | ''>('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const [view, setView] = useState(false);
  const [noPhoto, setNoPhoto] = useState(false);
  const photo = x.photo !== 'none' ? `/api/m/box/expense/photo?id=${encodeURIComponent(x.id)}` : null;
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: Act) {
    setBusy(action); setFailed('');
    try {
      if (action === 'delete') toast((await api('/api/m/box/expenses/undo', { method: 'POST', body: { id: x.id } })).message);
      else {
        const r = await api('/api/m/box/expenses/act', { method: 'POST', body: { id: x.id, action, reason } });
        if (r.warning) toast(r.warning, 'err');
        else toast({ approve: 'وافقت، وسُجّل المصروف في زوهو', refuse: 'رُفض المصروف، ولم يُسجَّل شيء', cancel: 'أُلغي الطلب', photo: 'وصلت الصورة إلى زوهو' }[action]);
      }
      setBusy('');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  const TITLES = { '': x.approve ? 'توافق على هذا المصروف؟' : 'مصروف', refuse: 'رفض المصروف', cancel: 'إلغاء الطلب', delete: 'حذف المصروف' };
  const ASK = {
    refuse: { text: `لا يُسجَّل شيء، ويصل إشعار إلى ${x.by || 'من سجّله'}. إن كان قد دفع المبلغ فاتفق معه على ردّه إلى الصندوق.`, ok: 'ارفض المصروف', busy: 'جارٍ الرفض…' },
    cancel: { text: 'يُلغى الطلب، ولا يُسجَّل شيء في زوهو.', ok: 'ألغِ الطلب', busy: 'جارٍ الإلغاء…' },
    delete: { text: `يعود المبلغ إلى ${isAdmin ? x.box : 'صندوقك'}. الحذف في زوهو نهائي، ويُسجَّل باسمك.`, ok: 'احذف المصروف', busy: 'جارٍ الحذف…' },
  };
  const ask = asking ? ASK[asking] : null;
  const notes: Record<Expense['state'], string | null> = {
    waiting: x.approve ? null : 'ينتظر أن يوافق عليه المدير. لا شيء في زوهو بعد.', pending: 'يُسجَّل الآن في زوهو. حدّث القائمة بعد قليل.', done: x.blocker,
    refused: `رفضه ${x.decided_by || 'المدير'}${x.message ? `: ${x.message}` : ''}. لم يُسجَّل شيء.`, failed: 'لم يُسجَّل في زوهو. سجّله من جديد إن كنت دفعته.',
    unknown: 'لم تُعرف نتيجته. يتحقق منه المدير في زوهو، ثم يحسمه من «الإدارة»، ثم «التحقق». لا تسجّله مرة ثانية.',
  };
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={TITLES[asking]}>
      {x.approve && x.again && !asking ? <Note tone="warn" className="mt-2">في الصندوق في اليوم نفسه مصروف بالمبلغ نفسه.</Note> : null}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={x.amount} className="font-display text-lg" /></KV>
        <KV label="النوع"><bdi>{kindOf(x)}</bdi></KV>
        {x.account && x.state === 'done' ? <KV label="الحساب"><bdi>{x.account}</bdi></KV> : null}
        {x.note ? <KV label="الوصف"><bdi>{x.note}</bdi></KV> : null}
        <KV label="التاريخ"><Num>{fmtDate(x.date)}</Num></KV>
        {isAdmin ? <KV label="الصندوق"><bdi>{x.box}</bdi></KV> : null}
        {isAdmin ? <KV label="سجّله">{x.by}</KV> : null}
        {x.state === 'done' && x.decided_by ? <KV label="وافق عليه">{x.decided_by}</KV> : null}
        {photo || x.personal || x.salary ? null : <KV label="صورة الوصل">دون صورة</KV>}
      </dl>
      {photo && !asking ? noPhoto ? <p className="text-sm text-muted">تعذّر تحميل صورة الوصل.</p> : (
        <button type="button" onClick={() => setView(true)} className="mt-3 block w-full" aria-label="تكبير صورة الوصل">
          <img src={photo} alt="صورة الوصل" onError={() => setNoPhoto(true)} className="block max-h-[180px] min-h-20 w-full border border-line bg-surface-alt object-contain" />
        </button>
      ) : null}
      {x.approve && !asking && !failed ? <p className="mb-0 mt-3 text-base">بعد الموافقة يخرج المبلغ من {x.box} ويُسجَّل في زوهو{x.personal ? <> على <bdi>{x.account}</bdi>، لأن رصيد حسابه الجاري لا يكفيه. إن صار يكفيه عند الموافقة سُجّل عليه</> : x.salary ? '. وهو فوق ما كان باقياً لسمير من راتبه حين طُلب' : null}.</p> : null}
      {notes[x.state] && !asking ? <Note tone={x.state === 'unknown' ? 'warn' : undefined} className="mt-3">{notes[x.state]}</Note> : null}
      {x.resend && !asking ? <Note tone="warn" className="mt-3">المصروف مسجَّل، وصورة وصله لم تصل إلى زوهو.</Note> : null}
      {x.message && x.state === 'waiting' && !failed && !asking ? <Note tone="warn" className="mt-3">آخر محاولة: {x.message}</Note> : null}
      {ask ? <Note tone="warn" className="mt-3 text-base">{ask.text}</Note> : null}
      {asking === 'refuse' && !failed ? (
        <label className="mt-3 flex flex-col gap-0.5 text-sm text-muted">السبب (اختياري)
          <input dir="auto" autoComplete="off" maxLength={100} value={reason} onChange={(e) => setReason(e.target.value)}
            className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4" />
        </label>
      ) : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {ask && !failed ? (
        <ModalActions>
          <Button variant="danger" disabled={!!busy || !ready} onClick={() => run(asking as 'refuse' | 'cancel' | 'delete')}>{busy ? ask.busy : ask.ok}</Button>
          <Button disabled={!!busy} onClick={() => setAsking('')}>رجوع</Button>
        </ModalActions>
      ) : failed || !(x.approve || x.cancel || x.remove || x.resend) ? (
        <ModalActions><Button disabled={!!busy} onClick={() => finish(!!failed)} autoFocus>إغلاق</Button></ModalActions>
      ) : x.approve ? (
        <ModalActions>
          <Button variant="primary" disabled={!!busy} onClick={() => run('approve')}>{busy ? 'جارٍ التسجيل…' : 'وافق وسجّله'}</Button>
          <Button disabled={!!busy} onClick={() => setAsking('refuse')}>ارفض…</Button>
        </ModalActions>
      ) : (
        <>
          {x.resend ? <Button className="mt-3 w-full" disabled={!!busy} onClick={() => run('photo')}>{busy === 'photo' ? 'جارٍ الإرسال…' : 'أعد إرسال الصورة'}</Button> : null}
          <ModalActions>
            {x.cancel || x.remove ? <Button variant="danger" disabled={!!busy} onClick={() => setAsking(x.cancel ? 'cancel' : 'delete')}>{x.cancel ? 'إلغاء الطلب…' : 'حذف المصروف…'}</Button> : null}
            <Button disabled={!!busy} onClick={() => finish(false)} autoFocus>إغلاق</Button>
          </ModalActions>
        </>
      )}
      <Viewer title="صورة الوصل" src={view ? photo : null} onClose={() => setView(false)} />
    </Modal>
  );
}
