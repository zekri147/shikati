// المصروف النقدي من صندوق الموظف (بموافقة ZEKRI يوم 26/12/2026): النوع والمبلغ والوصف وصورة الوصل، ثم بطاقة تأكيد.
// حتى 20,000 دج يُسجَّل فوراً، وفوقه ينتظر موافقة المدير من «المصاريف» دون أن يُكتب شيء في زوهو.
// لا إعادة بعد انقطاع الرد: لا نعرف إن كان زوهو أنشأ المصروف.
import { useEffect, useRef, useState } from 'react';
import { Camera, ChevronLeft, ImageIcon } from 'lucide-react';
import { Amount, Num } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, FormError, Note, RefreshButton, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, isCutOff, isRefused, type Me } from '@/lib/api';
import { countNoun, fmtDate, fmtDateTime, isoAddDays, longDate, newRequestId, parseAmount, round2 } from '@/lib/format';
import { goTo, replaceHash } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { placeHash } from '@/lib/places';
import { shrink, Viewer } from '@/features/cheques/media';
import { KV } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell } from '@/features/cheques/regkit';
import { useBoxData } from './BoxModule';
import { PickField } from './pick';

const LIST = '#box/spent';
const PHOTO_SIDE = 1400;

type Pick = { id: string; title: string };
type Kind = Pick & { hint: string | null; cars: Pick[] | null };
type Options = { available: number; held: number; limit: number; photo_from: number; note_min: number; kinds: Kind[] };
type Preview = { label: string; approval: boolean; repeated: number; after: number };

export function ExpenseForm() {
  const [data, setData] = useState<Options | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [car, setCar] = useState<Pick | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [image, setImage] = useState('');
  const [loud, setLoud] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Preview | null>(null);
  const requestId = useRef(newRequestId());
  const locked = useRef(false);
  useEffect(() => { document.title = 'مصروف'; window.scrollTo(0, 0); api<Options>('/api/m/box/expense/options').then(setData).catch((e) => setError(errText(e))); }, []);
  useFixedBottom(112, true);

  const value = parseAmount(amount);
  const mustPhoto = !!data && !!value && value > data.photo_from;
  const over = !!data && !!value && value > data.available;
  const missing: string[] = [];
  if (!kind) missing.push('النوع');
  if (kind?.cars && !car) missing.push('السيارة');
  if (!value) missing.push('المبلغ');
  if (note.trim().length < (data?.note_min || 3)) missing.push('الوصف');
  if (mustPhoto && !image) missing.push('صورة الوصل');
  const body = { kind: kind?.id, car: car?.id, amount: value, note };

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); return; }
    if (locked.current) { setError('المحاولة السابقة لم تُعرف نتيجتها. لا تعد المحاولة، وأخبر المدير ليتحقق.'); return; }
    setChecking(true);
    try { setConfirm(await api<Preview>('/api/m/box/expense/preview', { method: 'POST', body })); }
    catch (e) { setError(errText(e)); } finally { setChecking(false); }
  }

  return (
    <RegisterShell title="مصروف" onClose={() => goTo(placeHash('box'))}
      top={<div className="mb-0 mt-4 text-base text-on-dark-muted">
        <p className="m-0">ما دفعته نقداً من صندوقك. يُسجَّل بتاريخ اليوم.</p>
        {data ? <p className="m-0 mt-2">المتاح في صندوقك <Amount value={data.available} className="font-semibold text-white" />{data.held ? <span className="block text-sm">في تسليم أو مصروف لم ينتهِ بعد <Amount value={data.held} /></span> : null}</p> : null}
      </div>}>
      <PickField label="النوع" placeholder="ماذا دفعت؟" value={kind} options={data?.kinds || []} empty={error ? 'تعذّر تحميل الأنواع.' : 'جارٍ التحميل…'}
        foot="السحب الشخصي والأجور والإيجار وشراء المعدات الكبيرة لا تُسجَّل هنا. إن لم تجد النوع فاسأل المدير."
        meta={(k) => k.hint} onChange={(k) => { setKind(k); if (car && !k.cars?.some((c) => c.id === car.id)) setCar(null); }} />
      {kind?.cars ? <PickField label="السيارة" placeholder="لأي سيارة؟" value={car} options={kind.cars} onChange={setCar} /> : null}
      <BigInput label="المبلغ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
      {over ? <p className="-mt-2 mb-0 text-sm font-semibold text-danger">أكبر من المتاح في صندوقك.</p>
        : data && value && value > data.limit ? <p className="-mt-2 mb-0 text-sm text-muted">فوق <Amount value={data.limit} />: ينتظر موافقة المدير.</p> : null}
      <label className="flex flex-col gap-0.5 text-sm text-muted">الوصف: ماذا دفعت ولمن
        <input dir="auto" autoComplete="off" maxLength={150} value={note} onChange={(e) => setNote(e.target.value)}
          className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4" />
      </label>
      <ReceiptShot image={image} must={mustPhoto} from={data?.photo_from || 5000} onImage={setImage} onError={setError} />
      {error ? <FormError>{error}</FormError> : null}
      <FormBar missing={missing} loud={loud} busy={checking} busyLabel="جارٍ قراءة الرصيد…" label="سجّل المصروف" amount={value} onSubmit={submit} />
      {confirm && value ? (
        <ExpenseConfirm requestId={requestId} body={{ ...body, image: image || undefined }} amount={value} note={note.trim()} image={image} p={confirm} onClose={(done, cut) => {
          setConfirm(null);
          if (cut) locked.current = true;
          if (done) {
            if (done.warning) toast(done.warning, 'err'); else toast(done.state === 'waiting' ? 'أُرسل إلى المدير، وينتظر موافقته' : 'سُجّل المصروف وخرج من صندوقك');
            replaceHash(LIST);
          }
        }} />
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
    <div>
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

type Saved = { state: string; warning: string | null };

function ExpenseConfirm({ requestId, body, amount, note, image, p, onClose }: {
  requestId: React.MutableRefObject<string>; body: object; amount: number; note: string; image: string; p: Preview; onClose: (done: Saved | null, cut: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(true);
  const finish = (done: Saved | null) => { setOpen(false); setTimeout(() => onClose(done, cut), CLOSE_MS); };
  async function run() {
    setBusy(true); setFailed('');
    try {
      const r = await api<Saved>('/api/m/box/expense', { method: 'POST', body: { ...body, request_id: requestId.current, again: p.repeated > 0 } });
      setBusy(false);
      finish(r);
    } catch (e) {
      setFailed(errText(e));
      // الطلب المنتظر لا يكتب في زوهو: معرّفه يمنع التكرار، فتصح إعادة المحاولة بعد انقطاع الشبكة
      if (isCutOff(e) && !p.approval) setCut(true);
      if (isRefused(e)) requestId.current = newRequestId();
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={() => finish(null)} busy={busy} title={p.approval ? 'طلب مصروف' : 'تأكيد مصروف'}>
      {p.repeated ? <Note tone="warn" className="mt-2">في صندوقك اليوم مصروف بالمبلغ نفسه. أكّد فقط إن دفعت المبلغ مرة ثانية.</Note> : null}
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="المبلغ"><Amount value={amount} className="font-display text-lg" /></KV>
        <KV label="النوع"><bdi>{p.label}</bdi></KV>
        <KV label="الوصف"><bdi>{note}</bdi></KV>
        <KV label="صورة الوصل">{image ? 'موجودة' : 'دون صورة'}</KV>
        <KV label={p.approval ? 'المتاح لك بعده' : 'يبقى لك بعده'}><Amount value={p.after} /></KV>
      </dl>
      <p className="text-sm text-muted">{p.approval
        ? 'يصل إشعار إلى المدير ليوافق أو يرفض. لا يُسجَّل شيء في زوهو قبل موافقته، ويبقى المبلغ محجوزاً من المتاح لك.'
        : 'يخرج المبلغ من صندوقك الآن، وتستطيع حذفه اليوم فقط من «مصاريفي».'}</p>
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!cut ? <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ التسجيل…' : p.approval ? 'أرسله للموافقة' : p.repeated ? 'سجّله مرة ثانية' : 'سجّل المصروف'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(null)}>{cut ? 'إغلاق' : 'رجوع للتعديل'}</Button>
      </ModalActions>
    </Modal>
  );
}

// ——— المصاريف: ما ينتظر الموافقة أولاً، ثم آخر 30 يوماً ———
type Expense = {
  id: string; state: 'waiting' | 'pending' | 'done' | 'refused' | 'failed' | 'unknown'; kind: string; amount: number; note: string; by: string | null; box: string; date: string; at: string;
  again: boolean; photo: 'none' | 'held' | 'sent'; decided_by: string | null; approve: boolean; cancel: boolean; remove: boolean; resend: boolean; message: string | null; blocker: string | null;
};
const STATE: Record<Expense['state'], string> = { waiting: 'ينتظر الموافقة', pending: 'قيد التسجيل', done: '', refused: 'مرفوض', failed: 'لم يُسجَّل', unknown: 'بانتظار التحقق' };
const spentWord = (n: number) => (n === 1 ? 'مصروف واحد' : n === 2 ? 'مصروفان' : countNoun(n, 'مصاريف', 'مصروفاً'));

export function ExpenseList({ me }: { me: Me }) {
  const isAdmin = me.user.role === 'admin';
  const { data, at, error, busy, load } = useBoxData<{ at: number; today: string; expenses: Expense[] }>('box-spent:' + me.user.username, '/api/m/box/expenses');
  const [picked, setPicked] = useState<Expense | null>(null);
  const title = isAdmin ? 'المصاريف' : 'مصاريفي';
  useEffect(() => { document.title = title; window.scrollTo(0, 0); }, [title]);
  // إشعار طلب أو جواب وصل والقائمة مفتوحة
  useEffect(() => { const f = () => load(true); window.addEventListener('mydani:push', f); return () => window.removeEventListener('mydani:push', f); }, [load]);

  const all = data?.expenses || [];
  const waiting = all.filter((x) => x.state === 'waiting');
  const stuck = all.filter((x) => x.state === 'pending' || x.state === 'unknown');
  const closed = all.filter((x) => ['done', 'refused', 'failed'].includes(x.state)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const done = closed.filter((x) => x.state === 'done');
  const total = round2(done.reduce((t, x) => t + x.amount, 0));
  const groups: { date: string; items: Expense[] }[] = [];
  for (const x of closed) { const g = groups[groups.length - 1]; if (g?.date === x.date) g.items.push(x); else groups.push({ date: x.date, items: [x] }); }
  const section = (head: string, items: Expense[], key = head) => items.length ? (
    <section key={key} className="mt-4">
      <h2 className="m-0 mb-2 text-base font-bold">{head}</h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((x) => (
          <li key={x.id}>
            <button type="button" data-expense={x.id} onClick={() => setPicked(x)} className={`flex min-h-[64px] w-full items-center gap-3 bg-surface px-4 py-3 text-start text-foreground active:bg-surface-alt ${x.approve ? 'border-s-4 border-warning' : ''}`}>
              <span className="flex min-w-0 flex-1 flex-col gap-1 leading-snug">
                <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{x.kind}</bdi></span>
                <span className="text-sm text-muted [overflow-wrap:anywhere]"><bdi>{x.note}</bdi></span>
                <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                  {isAdmin ? <><bdi>{x.by || x.box}</bdi><span aria-hidden>·</span></> : null}<Num>{fmtDateTime(x.at)}</Num>
                  {x.state === 'done' || x.approve ? null : <Badge tone={x.state === 'waiting' ? undefined : 'warn'}>{STATE[x.state]}</Badge>}
                  {x.resend ? <Badge tone="warn">الصورة لم تصل</Badge> : null}
                </span>
              </span>
              <Amount value={x.amount} className="whitespace-nowrap font-display text-base font-semibold" />
              <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      <ScreenHead title={title} up="box" />
      {!data ? (error ? <ErrorBox>{error}</ErrorBox> : <SkeletonList rows={6} />) : (
        <>
          <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
            <div className="min-w-0 text-sm text-muted" aria-live="polite">{done.length ? <><span className="font-semibold text-foreground">{spentWord(done.length)}</span> في 30 يوماً، بمجموع <Amount value={total} className="font-semibold text-foreground" /></> : 'آخر 30 يوماً'}</div>
            <RefreshButton busy={busy} loadedAt={at} onClick={() => load(true)} />
          </div>
          {section(isAdmin ? 'ينتظر موافقتك' : 'ينتظر موافقة المدير', waiting)}
          {section('لم تُعرف نتيجته بعد', stuck)}
          {groups.map((g) => section((g.date === data.today ? 'اليوم، ' : g.date === isoAddDays(data.today, -1) ? 'أمس، ' : '') + longDate(g.date), g.items, g.date))}
          {all.length ? null : <div className="mt-4"><Empty>{isAdmin ? 'لم يُسجَّل مصروف من التطبيق في آخر 30 يوماً.' : 'لم تسجّل مصروفاً في آخر 30 يوماً. سجّله من «مصروف» في قسم «الصندوق».'}</Empty></div>}
        </>
      )}
      {picked ? <ExpenseCard key={picked.id} x={picked} isAdmin={isAdmin} onClose={(changed) => { setPicked(null); if (changed) load(true); }} /> : null}
    </>
  );
}

type Act = 'approve' | 'refuse' | 'cancel' | 'photo' | 'delete';

// بطاقة المصروف: موافقة المدير أو رفضه، أو إلغاء من سجّله، أو الحذف
function ExpenseCard({ x, isAdmin, onClose }: { x: Expense; isAdmin: boolean; onClose: (changed: boolean) => void }) {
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
        <KV label="النوع"><bdi>{x.kind}</bdi></KV>
        <KV label="الوصف"><bdi>{x.note}</bdi></KV>
        <KV label="التاريخ"><Num>{fmtDate(x.date)}</Num></KV>
        {isAdmin ? <KV label="الصندوق"><bdi>{x.box}</bdi></KV> : null}
        {isAdmin ? <KV label="سجّله">{x.by}</KV> : null}
        {x.state === 'done' && x.decided_by ? <KV label="وافق عليه">{x.decided_by}</KV> : null}
        {photo ? null : <KV label="صورة الوصل">دون صورة</KV>}
      </dl>
      {photo && !asking ? noPhoto ? <p className="text-sm text-muted">تعذّر تحميل صورة الوصل.</p> : (
        <button type="button" onClick={() => setView(true)} className="mt-3 block w-full" aria-label="تكبير صورة الوصل">
          <img src={photo} alt="صورة الوصل" onError={() => setNoPhoto(true)} className="block max-h-[180px] min-h-20 w-full border border-line bg-surface-alt object-contain" />
        </button>
      ) : null}
      {x.approve && !asking && !failed ? <p className="text-base">بعد الموافقة يخرج المبلغ من {x.box} ويُسجَّل في زوهو.</p> : null}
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
