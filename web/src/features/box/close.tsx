// المطابقة اليومية (بموافقة ZEKRI على الصورتين يوم 2/1/2027): الموظف يعدّ ما في يده، والتطبيق يقارنه بصندوقه. لا يُقفل بفرق معلّق.
// الرصيد لا يُذكر في شاشة العدّ حتى يُكتب المعدود. إعادة الطلب بعد انقطاع لا تضر: معرّفه نفسه يمنع التكرار.
// العدّ المطابق يُطابَق بعده في زوهو وحده: بطاقة النتيجة (Matched) تطلبه وتعرض تقدّمه، وما لم يكتمل تكمله المهمة المجدولة.
// قرار المدير في الفرق في gap.tsx، وآخر مطابقة وما قبلها في matched.tsx.
import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Check, ChevronLeft, Clock, RefreshCw, TriangleAlert } from 'lucide-react';
import { Amount, Num } from '@/components/ltr';
import { ASK_BOX, Money, PLAIN_ROW, PlainList } from '@/components/plain';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, isRefused, type Me } from '@/lib/api';
import { daysWord, fmtDate, fmtDateTime, newRequestId, parseAmount } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { useFixedBottom } from '@/lib/layout';
import { boxHome } from '@/lib/places';
import { WhichBox } from './which';
import { cn } from '@/lib/utils';
import { haptic } from '@/lib/motion';
import { KV } from '@/features/cheques/pickers';
import { BigInput, FormBar, RegisterShell } from '@/features/cheques/regkit';
import { buildLedger, EntryRow, type Move } from './ledger';

export type Count = {
  id: number; state: 'match' | 'diff' | 'recount' | 'replaced'; by: string | null; day: string; at: string; counted: number; expected: number; given: number;
  diff: number; gap: number | null; opened: boolean; first: number | null; decided_by: string | null; title?: string;
};
// مطابقته في زوهو (src/modules/boxreconcile.ts). live: آخر مطابقة أنشأها التطبيق وما زالت هناك
export type Zoho = {
  state: 'todo' | 'waits' | 'pending' | 'done' | 'covered' | 'failed' | 'unknown' | 'undone' | null; why: string | null; message: string | null;
  live: { start: string | null; end: string | null; closing: number | null; moves: number | null; by: string | null; at: string } | null;
};
// days: أيام دون عدّ، وlocked: توقفت «صرفت» و«سلّمت»، وgrace: مدّد له المدير إلى هذا اليوم، وupto: إلى أي يوم أُقفلت حركاته
export type Close = { state: 'idle' | 'never' | 'open' | 'changed' | 'match' | 'diff' | 'recount'; since: string; last: Count | null; zoho?: Zoho; days: number; locked: boolean; grace: string; upto: string; who: string };

const clock = (at: string) => fmtDateTime(at).split(' ')[1] || '';
export const gapWord = (diff: number) => (diff < 0 ? 'ناقص' : 'زائد');
export const Gap = ({ diff }: { diff: number }) => <>{gapWord(diff)} <Amount value={Math.abs(diff)} className="whitespace-nowrap" /></>;
const inZoho = (z?: Zoho) => z?.state === 'done' || z?.state === 'covered';
// ما يحتاج نظر المدير. دون نقطة بداية أو يوم مطابَق يدوياً ليسا خطأ: يُذكران في بطاقة المطابقة وحدها
const zohoBad = (z?: Zoho) => z?.state === 'unknown' || (z?.state === 'failed' && !['start', 'manual'].includes(z.why || ''));
const Warn = ({ children }: { children: React.ReactNode }) => <span className="flex items-start gap-1 font-semibold text-warning"><TriangleAlert aria-hidden className="mt-1 size-4 flex-none" /><span className="min-w-0">{children}</span></span>;

// حالة الصندوق تحت اسمه في قائمة المدير
export function CloseLine({ c, today }: { c: Close | null; today: string }) {
  if (!c || c.state === 'idle') return null;
  const l = c.last;
  const when = l ? (l.day === today ? clock(l.at) : fmtDate(l.day)) : '';
  return (
    <span className="text-sm text-muted" data-close={c.state}>
      {c.state === 'match' ? zohoBad(c.zoho) ? <Warn>{c.zoho!.state === 'unknown' ? 'مطابق، ومطابقة زوهو بانتظار التحقق' : 'مطابق، ولم يُطابَق في زوهو'}</Warn>
        : <span className="flex items-center gap-1"><Check aria-hidden className="size-4 flex-none" /><span>{inZoho(c.zoho) ? 'مطابق في زوهو' : 'مطابق'}، <Num>{when}</Num></span></span>
        : c.locked ? <Warn>{daysWord(c.days)} دون عدّ، فتوقف</Warn>
          : c.state === 'diff' ? <Warn><Gap diff={l!.diff} /></Warn>
            : c.state === 'changed' ? <Warn>تغيّر بعد الإقفال</Warn>
              : c.state === 'recount' ? l!.opened ? 'مفتوح للتصحيح' : 'ينتظر أن يعيد العدّ'
                : c.state === 'never' ? 'لم يُعدّ بعد'
                  : c.since === today ? 'لم يُقفل اليوم بعد' : <Warn>لم يُقفل منذ <Num>{fmtDate(c.since)}</Num></Warn>}
    </span>
  );
}

// في شاشة صاحب الصندوق: زر الإقفال حين يلزم، أو نتيجة آخر إقفال. الزر قوي لا أحمر: الأحمر لأول عملية في أعلى الشاشة.
// boss: المدير في صندوقه (1/1/2027)، فالقرار قراره، وما بقي في زوهو عليه
export const mustClose = (c: Close | null | undefined) => !!c && ['never', 'open', 'changed', 'recount'].includes(c.state);
export function CloseStrip({ c, today, boss = false, onSynced }: { c: Close; today: string; boss?: boolean; onSynced?: () => void }) {
  if (c.state === 'idle') return null;
  const l = c.last;
  if (c.locked) return (
    <section className="mt-7 bg-tile px-4 py-4" data-strip="locked">
      <p className="m-0 text-base font-semibold text-warning">لم تعدّ صندوقك منذ {daysWord(c.days)}</p>
      <p className="mb-0 mt-1 text-base">عُدّه الآن ليعود «صرفت» و«سلّمت».</p>
      <Button asChild variant="strong" size="lg" className="mt-3 w-full"><a href="#box/close" data-op="close">عُدّ الآن</a></Button>
    </section>
  );
  if (mustClose(c)) {
    const again = c.state === 'changed' || (c.state === 'recount' && !l!.opened);
    return (
      <section className="mt-7" data-strip={c.state}>
        {c.state === 'recount' ? l!.opened ? <Note tone="warn" className="mb-2 text-base">فُتحت مطابقة <Num>{fmtDate(l!.day)}</Num> للتصحيح. صحّح، ثم عُدّ من جديد.</Note>
          : <Note tone="warn" className="mb-2 text-base">{boss ? 'عُدّ النقد من جديد.' : 'طلب منك المدير أن تعدّ النقد من جديد.'}{l!.diff ? <> آخر عدّ: <Gap diff={l!.diff} />.</> : null}</Note>
          : c.state === 'changed' ? <Note tone="warn" className="mb-2 text-base">تغيّر صندوقك بعد إقفال {l!.day === today ? 'اليوم' : <Num>{fmtDate(l!.day)}</Num>}. عُدّ النقد من جديد.</Note>
            : c.grace ? <Note tone="warn" className="mb-2 text-base">لم تعدّ صندوقك منذ {daysWord(c.days)}. أعطاك المدير مهلة حتى <Num>{fmtDate(c.grace)}</Num>.</Note>
              : c.days > 0 ? <Note tone="warn" className="mb-2 text-base">لم تعدّ صندوقك منذ <Num>{fmtDate(c.since)}</Num>. يكفي عدّ واحد الآن.{boss || c.days !== 2 ? '' : ' غداً يتوقف «صرفت» و«سلّمت» حتى تعدّ.'}</Note> : null}
        <Button asChild variant="strong" size="lg" className="w-full"><a href="#box/close" data-op="close">{again ? 'أعد العدّ' : 'أقفلت اليوم'}</a></Button>
      </section>
    );
  }
  if (c.state === 'match') return l!.day === today ? <Matched key={l!.id} l={l!} z={c.zoho} boss={boss} onSynced={onSynced} /> : null;
  return (
    <section className="mt-7 bg-tile px-4 py-4" data-strip="diff">
      <p className="m-0 text-base font-semibold text-warning"><Gap diff={l!.diff} /></p>
      <p className="mb-0 mt-1 text-base">{boss ? 'اختر الحساب الذي جاءت منه الزيادة، ليُقفل صندوقك.' : 'وصل الفرق إلى المدير، ولا يُسجَّل شيء قبل موافقته.'}</p>
      <div className="mt-3 grid gap-2">
        {boss ? <Button asChild variant="strong"><a href={`#box/gap/${l!.id}`}>اختر الحساب</a></Button> : null}
        <Button asChild><a href="#box/close" data-op="close">وجدت السبب، أعد العدّ</a></Button>
      </div>
    </section>
  );
}

// ما يهم الموظف من المطابقة في زوهو: هل انتهى يومه، ومن يكمل ما بقي. الأسباب للمدير وحده
const ZOHO_LINE: Partial<Record<NonNullable<Zoho['state']> | 'offline', { text: string; Icon: typeof Check; spin?: boolean }>> = {
  todo: { text: 'تُسجَّل المطابقة في زوهو…', Icon: RefreshCw, spin: true },
  pending: { text: 'تُسجَّل المطابقة في زوهو…', Icon: RefreshCw, spin: true },
  offline: { text: 'حُفظ إقفالك. يكمل التطبيق تسجيله في زوهو وحده.', Icon: Clock },
  done: { text: 'سُجّلت المطابقة في زوهو. انتهى يومك.', Icon: Check },
  covered: { text: 'سُجّلت المطابقة في زوهو. انتهى يومك.', Icon: Check },
  waits: { text: 'ينتظر أن يؤكد المستلم ما سلّمته، ثم يُسجَّل في زوهو وحده.', Icon: Clock },
  unknown: { text: 'حُفظ إقفالك. يكمل التطبيق تسجيله في زوهو وحده.', Icon: Clock },
  failed: { text: 'حُفظ إقفالك. ما بقي في زوهو على المدير، لا عليك.', Icon: Clock },
  undone: { text: 'حُفظ إقفالك. لم يعد مسجّلاً في زوهو.', Icon: Clock },
};
const BOSS_LINE: typeof ZOHO_LINE = {
  failed: { text: 'حُفظ إقفالك، ولم يُسجَّل في زوهو. السبب في «المطابقة في زوهو».', Icon: Clock },
  undone: { text: 'حُفظ إقفالك. لم يعد مسجّلاً في زوهو.', Icon: Clock },
};

// العدّ المطابق: ختم، ثم تسجيله في زوهو أمام الموظف. الختم يُطبع مرة واحدة، بعد العدّ مباشرة
function Matched({ l, z, boss, onSynced }: { l: Count; z?: Zoho; boss: boolean; onSynced?: () => void }) {
  const [now, setNow] = useState<Zoho['state'] | 'offline'>(null);
  const [fresh] = useState(z?.state === 'todo');
  const asked = useRef(false);
  useEffect(() => {
    if (z?.state !== 'todo' || asked.current) return;
    asked.current = true;
    haptic('success');
    api<{ zoho: Zoho }>('/api/m/box/close/zoho', { method: 'POST', body: {} })
      .then((r) => { setNow(r.zoho.state === 'todo' ? 'offline' : r.zoho.state); onSynced?.(); }, () => setNow('offline'));
  }, [z?.state, onSynced]);
  const state = z?.state === 'todo' ? now || 'todo' : z?.state;
  const line = state ? (boss && BOSS_LINE[state]) || ZOHO_LINE[state] : null;
  return (
    <section className="cut mt-7 bg-tile px-4 py-4" data-strip="match" data-zoho={state || ''}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="m-0 text-sm text-muted">أُقفل اليوم، <Num>{clock(l.at)}</Num></p>
          <p className="m-0 mt-1 text-base">عددت <Amount value={l.counted} className="whitespace-nowrap font-display text-lg font-semibold" />، والفرق 0</p>
        </div>
        <span className={`flex flex-none -rotate-2 items-center gap-1 border-2 border-foreground px-3 text-xl font-bold !leading-[1.9] ${fresh ? 'animate-stamp' : ''}`}>مطابق</span>
      </div>
      {line ? (
        <p role="status" className="mb-0 mt-3 flex items-start gap-2 border-t border-line-strong pt-3 text-sm">
          <line.Icon aria-hidden className={`mt-0.5 size-5 flex-none ${line.spin ? 'animate-spin text-muted' : ''}`} /><span className="min-w-0">{line.text}</span>
        </p>
      ) : null}
    </section>
  );
}

// في صندوق واحد عند المدير: آخر إقفال. والفرق يفتح شاشة قراره
export function CloseRow({ c, today }: { c: Close; today: string }) {
  if (c.state === 'idle') return null;
  const inner = <span className="flex min-w-0 flex-1 flex-col leading-snug"><span className="text-base font-semibold">الإقفال</span><CloseLine c={{ ...c, zoho: undefined }} today={today} /></span>;
  return c.state === 'diff' ? (
    <a href={`#box/gap/${c.last!.id}`} data-closerow className={cn('mt-4 border-t border-line active:bg-surface-alt', PLAIN_ROW)}>{inner}<ChevronLeft aria-hidden className="size-5 flex-none text-soft" /></a>
  ) : <div data-closerow className={cn('mt-4 border-t border-line', PLAIN_ROW)}>{inner}</div>;
}

// فرق ينتظر قرار المدير، فوق الصناديق
export const GapAsk = ({ g }: { g: Count }) => (
  <li data-gap={g.id} className={ASK_BOX}>
    <div className="flex items-start justify-between gap-3">
      <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{g.by}: {gapWord(g.diff)}</bdi></span>
      <Money value={Math.abs(g.diff)} className="text-base" />
    </div>
    <p className="m-0 mt-1 text-sm text-muted"><bdi>{g.title}</bdi></p>
    <Button asChild variant="primary" className="mt-3 w-full"><a href={`#box/gap/${g.id}`}>راجعه</a></Button>
  </li>
);

// 3 أيام دون عدّ: توقف صندوقه حتى يعدّ، والمدير يمدّد له يوماً
export function LateAsk({ box, c, onDone }: { box: string; c: Close; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function grace() {
    setBusy(true);
    try { await api('/api/m/box/close/grace', { method: 'POST', body: { box } }); toast(`صار لـ ${c.who} مهلة حتى الغد`); onDone(); }
    catch (e) { toast(errText(e), 'err'); } finally { setBusy(false); }
  }
  return (
    <li data-late={box} className={cn(ASK_BOX, 'flex items-center justify-between gap-3')}>
      <span className="min-w-0"><span className="block text-base font-semibold"><bdi>{c.who}</bdi>: {daysWord(c.days)} دون عدّ</span><span className="block text-sm text-muted">يتوقف حتى يعدّ</span></span>
      <Button className="flex-none" disabled={busy} onClick={grace}>{busy ? 'جارٍ الحفظ…' : 'أعطه يوماً'}</Button>
    </li>
  );
}

// تحته: إلى أي يوم طُوبق الصندوق في زوهو، ولماذا لم يُطابَق آخر إقفال. لمسه يفتح السبب وإعادة المحاولة
export function ZohoRow({ c, today, onPick }: { c: Close; today: string; onPick: () => void }) {
  const z = c.zoho;
  if (!z || !(z.live || z.state)) return null;
  const until = z.live?.end ? (z.live.end === today ? 'اليوم' : <Num>{fmtDate(z.live.end)}</Num>) : null;
  return (
    <button type="button" data-zohorow={z.state || 'live'} onClick={onPick} className={cn('w-full border-y border-line text-start active:bg-surface-alt', PLAIN_ROW)}>
      <span className="flex min-w-0 flex-1 flex-col leading-snug">
        <span className="text-base font-semibold">المطابقة في زوهو</span>
        <span className="text-sm text-muted">
          {zohoBad(z) ? <Warn>{z.state === 'unknown' ? 'بانتظار التحقق' : 'لم تكتمل'}</Warn>
            : z.state === 'failed' ? (z.why === 'start' ? 'تحتاج نقطة بداية' : 'مع الإقفال القادم')
              : z.state === 'waits' ? 'تنتظر تأكيد تسليم'
                  : z.state === 'todo' || z.state === 'pending' ? 'لم تُسجَّل بعد'
                    : until ? <span className="flex items-center gap-1"><Check aria-hidden className="size-4 flex-none" /><span>حتى {until}</span></span> : z.state === 'covered' ? 'مطابق من قبل' : 'فُتحت للتصحيح'}
        </span>
      </span>
      <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
    </button>
  );
}

// بطاقة المطابقة للمدير: ما سُجّل في زوهو، وإعادة ما لم يكتمل. وفتحها للتصحيح من شاشة آخر مطابقة
export function ZohoCard({ z, box, onClose }: { z: Zoho; box: string; onClose: (changed: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run() {
    setBusy(true); setFailed('');
    try {
      const r = await api<{ zoho: Zoho }>('/api/m/box/close/zoho', { method: 'POST', body: { box } });
      setBusy(false);
      if (!inZoho(r.zoho)) { setFailed(r.zoho.state === 'waits' ? 'ينتظر تأكيد تسليم.' : r.zoho.message || 'لم تُسجَّل المطابقة. حدّث الشاشة ثم حاول.'); return; }
      toast('سُجّلت المطابقة في زوهو');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(false); }
  }
  const x = z.live;
  const notes: Partial<Record<NonNullable<Zoho['state']>, string>> = {
    waits: 'في هذا الصندوق تسليم لم يؤكده المستلم. تُسجَّل المطابقة وحدها بعد تأكيده.',
    todo: 'آخر إقفال مطابق، ولم يُسجَّل في زوهو بعد. يسجّله التطبيق وحده كل ساعة.',
    pending: 'تُسجَّل الآن في زوهو. حدّث الشاشة بعد قليل.',
  };
  const note = inZoho(z) ? null : (z.state && notes[z.state]) || z.message;
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={busy} title="المطابقة في زوهو">
      {x ? (
        <dl className="m-0 mt-2 flex flex-col">
          <KV label="من"><Num>{fmtDate(x.start || '')}</Num></KV>
          <KV label="إلى"><Num>{fmtDate(x.end || '')}</Num></KV>
          <KV label="الرصيد في آخرها"><Amount value={x.closing ?? 0} className="font-display text-lg" /></KV>
          {x.moves ? <KV label="الحركات"><Num>{x.moves}</Num></KV> : null}
          <KV label="من إقفال"><bdi>{x.by}</bdi></KV>
        </dl>
      ) : z.state === 'unknown' || z.state === 'pending' ? null : <p className="mb-0 mt-2 text-base">لا مطابقة سجّلها التطبيق لهذا الصندوق الآن.</p>}
      {note && !failed ? <Note tone={zohoBad(z) ? 'warn' : undefined} className="mt-3 text-base">{note}</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      <ModalActions>
        {!failed && ['failed', 'undone', 'todo', 'unknown'].includes(z.state || '') ? <Button variant="primary" disabled={busy} onClick={run}>
          {busy ? (z.state === 'unknown' ? 'جارٍ التحقق…' : 'جارٍ التسجيل…') : z.state === 'unknown' ? 'تحقق الآن' : 'طابقه في زوهو'}</Button> : null}
        <Button disabled={busy} onClick={() => finish(!!failed)}>إغلاق</Button>
      </ModalActions>
    </Modal>
  );
}

// ——— شاشة العدّ ———

type Way = { kind: 'personal' | 'salary' | 'surplus' | 'none'; self?: boolean; title?: string; why?: string };
type GapData = {
  ok: boolean; state: string; id: number; diff: number; counted: number; expected: number; given: number; waiting: number; incoming: number; today: string; changed: boolean;
  moves: Move[]; more: boolean; way: Way;
};
// ما ينقص خرج ولم يُسجَّل، وما يزيد دخل ولم يُسجَّل
const GIVE = '#box/give';
const FORGOT = {
  less: [{ href: '#box/spend', label: 'صرفت', Icon: ArrowUpFromLine }, { href: GIVE, label: 'سلّمت', Icon: ArrowRightLeft }],
  more: [{ href: '#box/in', label: 'قبضت', Icon: ArrowDownToLine }],
};
const SHOWN = 6;

// المبلغ المعدود، والصفر مقبول: صندوق فارغ
const parseCount = (s: string) => (/^\s*0+([.,]0*)?\s*$/.test(s) ? 0 : parseAmount(s));

// ما يُفعل بالفرق إن لم تُوجد العملية: عنوان السؤال الثاني، وبطاقته، وزره
function wayText(w: Way, boss: boolean): { ask: string; title: string; sub?: string; foot: string; act: 'settle' | 'send'; button: string } {
  const wait = 'لا يُسجَّل شيء قبل موافقة المدير.';
  if (w.kind === 'personal') return w.self
    ? { ask: 'سجّل الباقي عليك', title: 'مصروف شخصي', sub: w.title, foot: 'بعد تسجيله يصير الفرق 0، ويُطابَق صندوقك.', act: 'settle', button: 'سجّله وأقفل' }
    : { ask: 'أرسلها إلى المدير', title: 'مصروف شخصي', sub: w.title, foot: 'فوق رصيد حسابك الجاري، فيُحسب على تسبيقك. ' + wait, act: 'send', button: 'أرسله إلى المدير' };
  if (w.kind === 'salary') return { ask: 'أرسلها إلى المدير', title: 'يُحسب من راتبك', foot: wait, act: 'send', button: 'أرسله إلى المدير' };
  return boss ? { ask: 'اختر حسابها', title: 'زيادة في صندوقك', foot: 'تختار الحساب الذي جاءت منه، فيُسجَّل تحويلاً منه إلى صندوقك.', act: 'send', button: 'اختر الحساب' }
    : { ask: 'أرسلها إلى المدير', title: 'زيادة في صندوقك', foot: 'لا تُحسب لك ولا عليك. يبحث المدير عن الحساب الذي جاءت منه.', act: 'send', button: 'أرسله إلى المدير' };
}

export function CloseForm({ me }: { me: Me }) {
  const isAdmin = me.user.role === 'admin';
  const home = boxHome(me);
  const [amount, setAmount] = useState('');
  const [gap, setGap] = useState<GapData | null>(null);
  const [all, setAll] = useState(false);
  const [loud, setLoud] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(newRequestId());
  const amountRef = useRef<HTMLInputElement>(null);
  useEffect(() => { document.title = 'إقفال الصندوق'; window.scrollTo(0, 0); }, [!gap]);
  useFixedBottom(112, true);

  const counted = parseCount(amount);
  const text = gap ? wayText(gap.way, isAdmin) : null;
  const missing = !gap && counted === null ? ['ما عددته'] : [];

  async function submit() {
    setError('');
    if (missing.length) { setLoud(true); amountRef.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await api<GapData>('/api/m/box/close', { method: 'POST', body: { request_id: requestId.current, counted, ...(gap ? { act: text!.act, seen: gap.diff } : {}) } });
      if (r.state === 'gap') { setGap(r); setLoud(false); window.scrollTo(0, 0); }
      else if (r.state === 'diff' && isAdmin) goTo(`#box/gap/${r.id}`);
      else { if (r.state === 'diff') toast('وصل الفرق إلى المدير'); goTo(home); }
    } catch (e) {
      setError(errText(e));
      if (isRefused(e)) requestId.current = newRequestId();
    } finally { setBusy(false); }
  }
  const recount = () => { setGap(null); setAmount(''); setAll(false); setLoud(false); setError(''); };

  if (!gap) {
    return (
      <RegisterShell title="أقفلت اليوم" onClose={() => goTo(home)}
        top={<><WhichBox /><p className="mb-0 mt-4 text-base text-muted">عُدّ كل النقد الذي في يدك، ثم اكتب مجموعه. لا تعدّ ما سلّمته لغيرك، ولو لم يؤكده بعد.</p></>}>
        <BigInput ref={amountRef} label="كم معك في يدك الآن؟" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} className="text-2xl" />
        <p className="m-0 text-sm text-muted">إن لم يكن معك شيء فاكتب 0.</p>
        {error ? <FormError>{error}</FormError> : null}
        <FormBar missing={missing} ready="يقارنه التطبيق بصندوقك." loud={loud} busy={busy} busyLabel="جارٍ المقارنة…" label="قارن" amount={counted} onSubmit={submit} />
      </RegisterShell>
    );
  }
  const rows = buildLedger(gap.moves, { receipts: [], handovers: [], expenses: [] }, false, false).map((e) => (e.date === gap.today ? e : { ...e, sub: [fmtDate(e.date), e.sub].filter(Boolean).join(' · ') }));
  const settles = gap.way.kind !== 'none';
  const forgot = gap.diff < 0 ? FORGOT.less : FORGOT.more;
  return (
    <RegisterShell title="أقفلت اليوم" onClose={() => goTo(home)}
      top={<div className="mt-4" data-result={gap.diff}>
        <p className="m-0 text-base text-muted">{gap.diff < 0 ? 'ناقص عمّا يجب أن يكون معك' : 'زائد عمّا يجب أن يكون معك'}</p>
        <Money big value={Math.abs(gap.diff)} />
        <dl className="m-0 mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-muted">عددت</dt><dd className="m-0"><Amount value={gap.counted} className="text-base font-semibold" /></dd></div>
          <div><dt className="text-muted">يجب أن يكون معك</dt><dd className="m-0"><Amount value={gap.expected} className="text-base font-semibold" /></dd></div>
        </dl>
      </div>}>
      {gap.changed ? <Note tone="warn" className="text-base">تغيّر صندوقك أثناء العدّ، فتغيّر الفرق. راجعه من جديد.</Note> : null}
      {gap.way.why ? <Note tone="warn" className="text-base">{gap.way.why}</Note> : null}
      {gap.waiting && gap.diff < 0 ? <Note className="text-base">لك مصاريف تنتظر موافقة المدير، مجموعها <Amount value={gap.waiting} className="whitespace-nowrap" />. هي محسوبة في يدك حتى يوافق، فلا يُسجَّل النقص قبل جوابه.</Note> : null}
      {gap.incoming && gap.diff > 0 ? <Note className="text-base">سُلّم إليك <Amount value={gap.incoming} className="whitespace-nowrap" /> ولم تؤكد استلامه. إن كان في يدك فأكّده أولاً من «الصندوق».</Note> : null}
      <section>
        <h2 className="m-0 text-xl font-bold">1. هل نسيت عملية؟</h2>
        <p className="m-0 mb-2 mt-1 text-base text-muted">راجع ما سجّلته منذ آخر مطابقة.</p>
        <div className={cn('grid gap-2', forgot.length === 2 ? 'grid-cols-3' : 'grid-cols-2')}>
          {forgot.map((a) => <Button key={a.href} asChild><a href={isAdmin && a.href === GIVE ? GIVE + '/mine' : a.href} data-forgot={a.href}><a.Icon aria-hidden className="size-5" />{a.label}</a></Button>)}
          <Button data-recount disabled={busy} onClick={recount}>أعد العدّ</Button>
        </div>
      </section>
      {settles ? (
        <section data-way={gap.way.kind}>
          <h2 className="m-0 mb-2 text-xl font-bold">2. لم تجدها؟ {text!.ask}</h2>
          <div className="bg-tile px-4 py-4">
            <div className="flex items-start justify-between gap-3"><span className="text-base font-semibold">{text!.title}</span><Money value={Math.abs(gap.diff)} className="text-base" /></div>
            {text!.sub ? <p className="m-0 mt-1 text-base text-muted [overflow-wrap:anywhere]"><bdi>{text!.sub}</bdi></p> : null}
            <p className="m-0 mt-1 text-sm text-muted">{text!.foot}</p>
          </div>
        </section>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}
      <section>
        <h2 className="m-0 mb-2 text-base font-bold">ما سُجّل في صندوقك</h2>
        {rows.length ? <PlainList>{(all ? rows : rows.slice(0, SHOWN)).map((e) => <EntryRow key={e.key} e={e} />)}</PlainList> : <p className="m-0 text-base text-muted">لا حركات منذ آخر مطابقة.</p>}
        {!all && rows.length > SHOWN ? <Button className="mt-2 w-full" onClick={() => setAll(true)}>عرض الباقي</Button> : null}
        {gap.more && (all || rows.length <= SHOWN) ? <p className="mb-0 mt-2 text-sm text-muted">هذه آخر الحركات. الأقدم في «الصندوق».</p> : null}
      </section>
      {settles ? <FormBar missing={[]} ready="ابحث عن العملية أولاً." loud={false} busy={busy} busyLabel={text!.act === 'settle' ? 'جارٍ التسجيل…' : 'جارٍ الإرسال…'} label={text!.button} amount={null} onSubmit={submit} /> : null}
    </RegisterShell>
  );
}
