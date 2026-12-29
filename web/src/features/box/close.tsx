// إقفال الصندوق آخر اليوم (بموافقة ZEKRI على الخطة يوم 29/12/2026): الموظف يعدّ ما في يده، والتطبيق يقارنه برصيده.
// الرصيد لا يُذكر في شاشة العدّ حتى يُكتب المعدود. لا كتابة في زوهو، فإعادة الطلب بعد انقطاع لا تضر: معرّفه نفسه يمنع التكرار.
import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Check, ChevronLeft, TriangleAlert } from 'lucide-react';
import { Amount, BigAmount, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, isRefused } from '@/lib/api';
import { fmtDate, fmtDateTime, newRequestId, parseAmount } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { KV } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell } from '@/features/cheques/regkit';
import { buildLedger, EntryRow, type Move } from './ledger';

export type Count = {
  id: number; state: 'match' | 'diff' | 'accepted' | 'recount' | 'replaced'; by: string | null; day: string; at: string; counted: number; expected: number; given: number; carry: number;
  diff: number; reason: string | null; first: number | null; decided_by: string | null; title?: string;
};
export type Close = { state: 'idle' | 'never' | 'open' | 'changed' | 'match' | 'diff' | 'accepted' | 'recount'; since: string; last: Count | null };

const clock = (at: string) => fmtDateTime(at).split(' ')[1] || '';
const gapWord = (diff: number) => (diff < 0 ? 'ناقص' : 'زائد');
export const Gap = ({ diff }: { diff: number }) => <>{gapWord(diff)} <Amount value={Math.abs(diff)} className="whitespace-nowrap" /></>;
const Warn = ({ children }: { children: React.ReactNode }) => <span className="flex items-start gap-1 font-semibold text-warning"><TriangleAlert aria-hidden className="mt-1 size-4 flex-none" /><span className="min-w-0">{children}</span></span>;

// حالة الصندوق تحت اسمه في قائمة المدير
export function CloseLine({ c, today }: { c: Close | null; today: string }) {
  if (!c || c.state === 'idle') return null;
  const l = c.last;
  const when = l ? (l.day === today ? clock(l.at) : fmtDate(l.day)) : '';
  return (
    <span className="text-sm text-muted" data-close={c.state}>
      {c.state === 'match' ? <span className="flex items-center gap-1"><Check aria-hidden className="size-4 flex-none" />مطابق، <Num>{when}</Num></span>
        : c.state === 'accepted' ? <><Gap diff={l!.diff} />، قبلته</>
          : c.state === 'diff' ? <Warn><Gap diff={l!.diff} /></Warn>
            : c.state === 'changed' ? <Warn>تغيّر بعد الإقفال</Warn>
              : c.state === 'recount' ? 'ينتظر أن يعيد العدّ'
                : c.state === 'never' ? 'لم يُعدّ بعد'
                  : c.since === today ? 'لم يُقفل اليوم بعد' : <Warn>لم يُقفل منذ <Num>{fmtDate(c.since)}</Num></Warn>}
    </span>
  );
}

// في شاشة الموظف: زر الإقفال حين يلزم، أو نتيجة آخر إقفال. «plain»: في الشاشة زر رئيسي غيره
export const mustClose = (c: Close | null | undefined) => !!c && ['never', 'open', 'changed', 'recount'].includes(c.state);
export function CloseStrip({ c, today, plain }: { c: Close; today: string; plain?: boolean }) {
  if (c.state === 'idle') return null;
  const l = c.last;
  if (mustClose(c)) {
    const again = c.state === 'changed' || c.state === 'recount';
    return (
      <section className="mt-4" data-strip={c.state}>
        {c.state === 'recount' ? <Note tone="warn" className="mb-2 text-base">طلب منك المدير أن تعدّ النقد من جديد. آخر عدّ: <Gap diff={l!.diff} />.</Note>
          : c.state === 'changed' ? <Note tone="warn" className="mb-2 text-base">تغيّر صندوقك بعد إقفال {l!.day === today ? 'اليوم' : <Num>{fmtDate(l!.day)}</Num>}. عُدّ النقد من جديد.</Note>
            : c.state === 'open' && c.since < today ? <Note tone="warn" className="mb-2 text-base">لم تُقفل صندوقك منذ <Num>{fmtDate(c.since)}</Num>. يكفي عدّ واحد الآن.</Note> : null}
        <Button asChild variant={plain ? 'plain' : 'primary'} size="lg" className="w-full"><a href="#box/close" data-op="close">{again ? 'أعد العدّ' : 'أقفلت اليوم'}</a></Button>
        {again ? null : <p className="mb-0 mt-2 text-sm text-muted">{c.state === 'never' ? 'أول مرة: عُدّ النقد الذي في يدك، ومنه تبدأ المقارنة.' : 'في آخر يومك، بعد آخر حركة: تعدّ النقد الذي في يدك وتكتبه.'}</p>}
      </section>
    );
  }
  const day = l!.day === today ? <>أُقفل اليوم، <Num>{clock(l!.at)}</Num></> : <>آخر إقفال: <Num>{fmtDate(l!.day)}</Num></>;
  return (
    <section className="mt-4 bg-surface px-4 py-3" data-strip={c.state}>
      <p className="m-0 flex items-center gap-2 text-base font-semibold">
        {c.state === 'diff' ? <TriangleAlert aria-hidden className="size-5 flex-none text-warning" /> : <Check aria-hidden className="size-5 flex-none" />}
        <span className="min-w-0">{c.state === 'match' ? 'مطابق' : <Gap diff={l!.diff} />}</span>
      </p>
      <p className="mb-0 mt-1 text-sm text-muted">{day}{c.state === 'diff' ? <>. ينتظر قرار المدير.</> : c.state === 'accepted' ? <>. قبله {l!.decided_by || 'المدير'}.</> : null}</p>
      {c.state === 'diff' ? <Button asChild className="mt-3 w-full"><a href="#box/close" data-op="close">وجدت السبب، أعد العدّ</a></Button> : null}
    </section>
  );
}

// في صندوق واحد عند المدير: آخر إقفال، ولمسه يفتح تفاصيله
export function CloseRow({ c, today, onPick }: { c: Close; today: string; onPick: (l: Count) => void }) {
  if (c.state === 'idle') return null;
  const inner = <><span className="flex min-w-0 flex-1 flex-col leading-snug"><span className="text-base font-semibold">الإقفال</span><CloseLine c={c} today={today} /></span></>;
  return c.last ? (
    <button type="button" data-closerow onClick={() => onPick(c.last!)} className="mt-4 flex min-h-[60px] w-full items-center gap-3 bg-surface px-4 py-2 text-start text-foreground active:bg-surface-alt">{inner}<ChevronLeft aria-hidden className="size-5 flex-none text-soft" /></button>
  ) : <div className="mt-4 flex min-h-[60px] items-center bg-surface px-4 py-2">{inner}</div>;
}

// فرق ينتظر قرار المدير، فوق الصناديق
export function GapAsk({ g, onPick }: { g: Count; onPick: (g: Count) => void }) {
  return (
    <li data-gap={g.id} className="border-s-4 border-warning bg-surface px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{g.title}: {gapWord(g.diff)}</bdi></span>
        <Amount value={Math.abs(g.diff)} className="whitespace-nowrap font-display text-base font-semibold" />
      </div>
      {g.reason ? <p className="m-0 mt-1 text-sm text-muted [overflow-wrap:anywhere]"><bdi>{g.reason}</bdi></p> : null}
      <Button variant="primary" className="mt-3 w-full" onClick={() => onPick(g)}>راجعه</Button>
    </li>
  );
}

// بطاقة الإقفال للمدير: تفاصيله، وقراره إن كان فيه فرق
export function CountCard({ g, onClose }: { g: Count; onClose: (changed: boolean) => void }) {
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: 'accept' | 'recount') {
    setBusy(action); setFailed('');
    try {
      await api('/api/m/box/close/decide', { method: 'POST', body: { id: g.id, action } });
      toast(action === 'accept' ? 'قبلت الفرق' : `طُلبت إعادة العدّ من ${g.by || 'الموظف'}`);
      setBusy('');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  const ask = g.state === 'diff' && !failed;
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={g.title ? `إقفال ${g.title}` : 'إقفال الصندوق'}>
      <dl className="m-0 mt-2 flex flex-col">
        <KV label="النتيجة">{g.diff ? <span className="font-semibold"><Gap diff={g.diff} /></span> : 'مطابق'}</KV>
        <KV label="عدّ في يده"><Amount value={g.counted} /></KV>
        <KV label="المفروض أن يكون معه"><Amount value={g.expected} /></KV>
        {g.given ? <KV label="سلّمه ولم يُؤكَّد"><Amount value={g.given} /></KV> : null}
        {g.carry ? <KV label="فرق قبلته من قبل"><Gap diff={g.carry} /></KV> : null}
        {g.first !== null ? <KV label="أول ما عدّه"><Amount value={g.first} /></KV> : null}
        {g.reason ? <KV label="السبب"><bdi>{g.reason}</bdi></KV> : null}
        <KV label="أقفله"><bdi>{g.by}</bdi></KV>
        <KV label="الوقت"><Num>{fmtDateTime(g.at)}</Num></KV>
        {g.decided_by ? <KV label={g.state === 'accepted' ? 'قبله' : 'طلب إعادة العدّ'}><bdi>{g.decided_by}</bdi></KV> : null}
      </dl>
      {g.first !== null ? <Note tone="warn" className="mt-3">غيّر ما عدّه بعد أن رأى الفرق. إن شككت فاطلب إعادة العدّ أمامك.</Note> : null}
      {g.state === 'diff' || g.state === 'accepted' ? <p className="mb-0 mt-3 text-sm text-muted">قبول الفرق لا يكتب شيئاً في زوهو: يُحسب في الإقفال القادم، ويزول وحده حين تسجّله أنت في زوهو.</p> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {ask ? (
        <ModalActions>
          <Button variant="primary" disabled={!!busy} onClick={() => run('accept')}>{busy === 'accept' ? 'جارٍ الحفظ…' : 'قبلته'}</Button>
          <Button disabled={!!busy} onClick={() => run('recount')}>{busy === 'recount' ? 'جارٍ الطلب…' : 'اطلب إعادة العدّ'}</Button>
        </ModalActions>
      ) : <ModalActions><Button onClick={() => finish(!!failed)} autoFocus>إغلاق</Button></ModalActions>}
    </Modal>
  );
}

// ——— شاشة العدّ ———

type GapData = {
  ok: boolean; state: string; diff: number; counted: number; expected: number; given: number; carry: number; waiting: number; incoming: number; today: string; changed: boolean;
  moves: Move[]; more: boolean; reason: string;
};
// ما ينقص خرج ولم يُسجَّل، وما يزيد دخل ولم يُسجَّل
const FORGOT = {
  less: [{ href: '#box/spend', label: 'صرفت', Icon: ArrowUpFromLine }, { href: '#box/give', label: 'سلّمت', Icon: ArrowRightLeft }],
  more: [{ href: '#box/in', label: 'قبضت', Icon: ArrowDownToLine }],
};
const SHOWN = 6;

// المبلغ المعدود، والصفر مقبول: صندوق فارغ
const parseCount = (s: string) => (/^\s*0+([.,]0*)?\s*$/.test(s) ? 0 : parseAmount(s));

export function CloseForm() {
  const [amount, setAmount] = useState('');
  const [gap, setGap] = useState<GapData | null>(null);
  const [reason, setReason] = useState('');
  const [all, setAll] = useState(false);
  const [loud, setLoud] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(newRequestId());
  const reasonRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => { document.title = 'إقفال الصندوق'; window.scrollTo(0, 0); }, [!gap]);
  useFixedBottom(112, true);

  const counted = parseCount(amount);
  const why = reason.trim();
  const missing = gap ? (why.length < 3 ? ['سبب الفرق'] : []) : counted === null ? ['ما عددته'] : [];

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); (gap ? reasonRef : amountRef).current?.focus(); return; }
    setBusy(true);
    try {
      const r = await api<GapData>('/api/m/box/close', { method: 'POST', body: { request_id: requestId.current, counted, ...(gap ? { reason: why, seen: gap.diff } : {}) } });
      if (r.state === 'gap') { setGap(r); setReason((x) => x.trim() || r.reason); setLoud(false); window.scrollTo(0, 0); }
      else { toast(r.diff ? 'أُقفل الصندوق، ووصل الفرق إلى المدير' : 'أُقفل الصندوق: مطابق'); goTo('#box'); }
    } catch (e) {
      setError(errText(e));
      if (isRefused(e)) requestId.current = newRequestId();
    } finally { setBusy(false); }
  }
  const recount = () => { setGap(null); setAmount(''); setAll(false); setLoud(false); setError(''); };

  if (!gap) {
    return (
      <RegisterShell title="أقفلت اليوم" onClose={() => goTo('#box')}
        top={<p className="mb-0 mt-4 text-base text-on-dark-muted">عُدّ كل النقد الذي في يدك، ثم اكتب مجموعه. لا تعدّ ما سلّمته لغيرك، ولو لم يؤكده بعد.</p>}>
        <BigInput ref={amountRef} label="كم معك في يدك الآن؟ (دج)" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <p className="m-0 text-sm text-muted">إن لم يكن معك شيء فاكتب 0.</p>
        {error ? <FormError>{error}</FormError> : null}
        <FormBar missing={missing} ready="يقارنه التطبيق بصندوقك." loud={loud} busy={busy} busyLabel="جارٍ المقارنة…" label="قارن" amount={counted} onSubmit={submit} />
      </RegisterShell>
    );
  }
  const rows = buildLedger(gap.moves, { receipts: [], handovers: [], expenses: [] }, false, false).map((e) => (e.date === gap.today ? e : { ...e, sub: [fmtDate(e.date), e.sub].filter(Boolean).join(' · ') }));
  const forgot = gap.diff < 0 ? FORGOT.less : FORGOT.more;
  return (
    <RegisterShell title="أقفلت اليوم" onClose={() => goTo('#box')}
      top={<div className="mt-4" data-result={gap.diff}>
        <p className="m-0 text-base text-on-dark-muted">{gap.diff < 0 ? 'ناقص عمّا يجب أن يكون معك' : 'زائد عمّا يجب أن يكون معك'}</p>
        <BigAmount value={Math.abs(gap.diff)} className="whitespace-nowrap text-right text-4xl leading-tight max-[360px]:text-3xl" />
        <dl className="m-0 mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-on-dark-muted">عددت</dt><dd className="m-0"><Amount value={gap.counted} className="text-base font-semibold" /></dd></div>
          <div><dt className="text-on-dark-muted">يجب أن يكون معك</dt><dd className="m-0"><Amount value={gap.expected} className="text-base font-semibold" /></dd></div>
        </dl>
      </div>}>
      {gap.changed ? <Note tone="warn" className="text-base">تغيّر صندوقك أثناء العدّ، فتغيّر الفرق. راجعه من جديد.</Note> : null}
      {gap.waiting && gap.diff < 0 ? <Note className="text-base">لك مصاريف تنتظر موافقة المدير، مجموعها <Amount value={gap.waiting} className="whitespace-nowrap" />. هي محسوبة في يدك حتى يوافق.</Note> : null}
      {gap.incoming && gap.diff > 0 ? <Note className="text-base">سُلّم إليك <Amount value={gap.incoming} className="whitespace-nowrap" /> ولم تؤكد استلامه. إن كان في يدك فأكّده أولاً من «الصندوق».</Note> : null}
      <section>
        <h2 className="m-0 mb-2 text-base font-bold">{gap.diff < 0 ? 'هل خرج نقد ولم تسجّله؟' : 'هل دخل نقد ولم تسجّله؟'}</h2>
        <div className="grid grid-cols-2 gap-2">
          {forgot.map((a) => <Button key={a.href} asChild><a href={a.href} data-forgot={a.href}><a.Icon aria-hidden className="me-2 size-5" />{a.label}</a></Button>)}
          <Button data-recount className={forgot.length === 2 ? 'col-span-2' : ''} disabled={busy} onClick={recount}>أعد العدّ</Button>
        </div>
      </section>
      <section>
        <h2 className="m-0 mb-1 text-base font-bold">أو اكتب السبب وأقفل</h2>
        <label className="flex flex-col gap-0.5 text-sm text-muted">سبب الفرق، يصل إلى المدير
          <input ref={reasonRef} dir="auto" autoComplete="off" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)}
            className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4" />
        </label>
      </section>
      {error ? <FormError>{error}</FormError> : null}
      <section>
        <h2 className="m-0 mb-2 text-base font-bold">ما سُجّل في صندوقك</h2>
        {rows.length ? <ul className="m-0 flex list-none flex-col gap-px bg-line p-0">{(all ? rows : rows.slice(0, SHOWN)).map((e) => <EntryRow key={e.key} e={e} />)}</ul> : <p className="m-0 text-base text-muted">لا حركات منذ آخر إقفال.</p>}
        {!all && rows.length > SHOWN ? <Button className="mt-2 w-full" onClick={() => setAll(true)}>عرض الباقي</Button> : null}
        {gap.more && (all || rows.length <= SHOWN) ? <p className="mb-0 mt-2 text-sm text-muted">هذه آخر الحركات. الأقدم في «الصندوق».</p> : null}
      </section>
      <FormBar missing={missing} ready="يصل الفرق وسببه إلى المدير." loud={loud} busy={busy} busyLabel="جارٍ الإقفال…" label="أقفل مع الفرق" amount={null} onSubmit={submit} />
    </RegisterShell>
  );
}
