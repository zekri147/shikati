// إقفال الصندوق آخر اليوم (بموافقة ZEKRI على الخطة يوم 29/12/2026): الموظف يعدّ ما في يده، والتطبيق يقارنه برصيده.
// الرصيد لا يُذكر في شاشة العدّ حتى يُكتب المعدود. إعادة الطلب بعد انقطاع لا تضر: معرّفه نفسه يمنع التكرار.
// العدّ المطابق يُطابَق بعده في زوهو وحده: بطاقة النتيجة (CloseStrip) تطلبه وتعرض تقدّمه، وما لم يكتمل تكمله المهمة المجدولة.
import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ArrowUpFromLine, Check, ChevronLeft, Clock, RefreshCw, TriangleAlert } from 'lucide-react';
import { Amount, Num } from '@/components/ltr';
import { ASK_BOX, Money, PLAIN_ROW, PlainList } from '@/components/plain';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText, isRefused, type Me } from '@/lib/api';
import { fmtDate, fmtDateTime, newRequestId, parseAmount } from '@/lib/format';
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
  id: number; state: 'match' | 'diff' | 'accepted' | 'recount' | 'replaced'; by: string | null; day: string; at: string; counted: number; expected: number; given: number; carry: number;
  diff: number; reason: string | null; first: number | null; decided_by: string | null; title?: string;
};
// مطابقته في زوهو (src/modules/boxreconcile.ts). live: آخر مطابقة أنشأها التطبيق وما زالت هناك
export type Zoho = {
  state: 'todo' | 'waits' | 'carry' | 'pending' | 'done' | 'covered' | 'failed' | 'unknown' | 'undone' | null; why: string | null; message: string | null;
  live: { start: string | null; end: string | null; closing: number | null; moves: number | null; by: string | null; at: string } | null;
};
export type Close = { state: 'idle' | 'never' | 'open' | 'changed' | 'match' | 'diff' | 'accepted' | 'recount'; since: string; last: Count | null; zoho?: Zoho };

const clock = (at: string) => fmtDateTime(at).split(' ')[1] || '';
const gapWord = (diff: number) => (diff < 0 ? 'ناقص' : 'زائد');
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
        : c.state === 'accepted' ? <><Gap diff={l!.diff} />، قبلته</>
          : c.state === 'diff' ? <Warn><Gap diff={l!.diff} /></Warn>
            : c.state === 'changed' ? <Warn>تغيّر بعد الإقفال</Warn>
              : c.state === 'recount' ? 'ينتظر أن يعيد العدّ'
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
  if (mustClose(c)) {
    const again = c.state === 'changed' || c.state === 'recount';
    return (
      <section className="mt-7" data-strip={c.state}>
        {c.state === 'recount' ? <Note tone="warn" className="mb-2 text-base">{boss ? 'عُدّ النقد من جديد.' : 'طلب منك المدير أن تعدّ النقد من جديد.'} آخر عدّ: {l!.diff ? <Gap diff={l!.diff} /> : 'مطابق'}.</Note>
          : c.state === 'changed' ? <Note tone="warn" className="mb-2 text-base">تغيّر صندوقك بعد إقفال {l!.day === today ? 'اليوم' : <Num>{fmtDate(l!.day)}</Num>}. عُدّ النقد من جديد.</Note>
            : c.state === 'open' && c.since < today ? <Note tone="warn" className="mb-2 text-base">لم تُقفل صندوقك منذ <Num>{fmtDate(c.since)}</Num>. يكفي عدّ واحد الآن.</Note> : null}
        <Button asChild variant="strong" size="lg" className="w-full"><a href="#box/close" data-op="close">{again ? 'أعد العدّ' : 'أقفلت اليوم'}</a></Button>
        {again ? null : <p className="mb-0 mt-2 text-sm text-muted">{c.state === 'never' ? 'أول مرة: عُدّ النقد الذي في يدك، ومنه تبدأ المقارنة.' : 'في آخر يومك، بعد آخر حركة: تعدّ النقد الذي في يدك وتكتبه.'}</p>}
      </section>
    );
  }
  const isToday = l!.day === today;
  const recount = c.state === 'diff' || isToday
    ? <Button asChild className="mt-3 w-full"><a href="#box/close" data-op="close">{c.state === 'diff' ? 'وجدت السبب، أعد العدّ' : 'أعد العدّ'}</a></Button> : null;
  if (c.state === 'match') return <Matched key={l!.id} l={l!} z={c.zoho} boss={boss} isToday={isToday} onSynced={onSynced}>{recount}</Matched>;
  const day = isToday ? <>أُقفل اليوم، <Num>{clock(l!.at)}</Num></> : <>آخر إقفال: <Num>{fmtDate(l!.day)}</Num></>;
  return (
    <section className="mt-7 bg-tile px-4 py-4" data-strip={c.state}>
      <p className="m-0 flex items-center gap-2 text-base font-semibold">
        {c.state === 'diff' ? <TriangleAlert aria-hidden className="size-5 flex-none text-warning" /> : <Check aria-hidden className="size-5 flex-none" />}
        <span className="min-w-0"><Gap diff={l!.diff} /></span>
      </p>
      <p className="mb-0 mt-1 text-sm text-muted">{day}{c.state === 'diff' ? <>. ينتظر قرار المدير.</> : <>. {boss ? 'حُفظ الفرق، ويزول حين تسجّله في زوهو' : `قبله ${l!.decided_by || 'المدير'}`}.</>}</p>
      {recount}
    </section>
  );
}

// ما يهم الموظف من المطابقة في زوهو: هل انتهى يومه، ومن يكمل ما بقي. الأسباب للمدير وحده
const ZOHO_LINE: Partial<Record<NonNullable<Zoho['state']> | 'offline', { text: string; Icon: typeof Check; spin?: boolean }>> = {
  todo: { text: 'يُسجَّل الإقفال في زوهو…', Icon: RefreshCw, spin: true },
  pending: { text: 'يُسجَّل الإقفال في زوهو…', Icon: RefreshCw, spin: true },
  offline: { text: 'حُفظ إقفالك. يكمل التطبيق تسجيله في زوهو وحده.', Icon: Clock },
  done: { text: 'سُجّل الإقفال في زوهو. انتهى يومك.', Icon: Check },
  covered: { text: 'سُجّل الإقفال في زوهو. انتهى يومك.', Icon: Check },
  waits: { text: 'ينتظر أن يؤكد المستلم ما سلّمته، ثم يُسجَّل في زوهو وحده.', Icon: Clock },
  unknown: { text: 'حُفظ إقفالك. يكمل التطبيق تسجيله في زوهو وحده.', Icon: Clock },
  failed: { text: 'حُفظ إقفالك. ما بقي في زوهو على المدير، لا عليك.', Icon: Clock },
  undone: { text: 'حُفظ إقفالك. تراجع المدير عن تسجيله في زوهو.', Icon: Clock },
  carry: { text: 'حُفظ إقفالك. يُسجَّل في زوهو بعد أن يسجّل المدير الفرق المقبول.', Icon: Clock },
};
const BOSS_LINE: typeof ZOHO_LINE = {
  failed: { text: 'حُفظ إقفالك، ولم يُسجَّل في زوهو. السبب في «المطابقة في زوهو».', Icon: Clock },
  undone: { text: 'حُفظ إقفالك. تراجعت عن تسجيله في زوهو.', Icon: Clock },
  carry: { text: 'حُفظ إقفالك. يُسجَّل في زوهو بعد أن تسجّل فيه الفرق المقبول.', Icon: Clock },
};

// العدّ المطابق: ختم، ثم تسجيله في زوهو أمام الموظف. الختم يُطبع مرة واحدة، بعد العدّ مباشرة
function Matched({ l, z, isToday, boss, onSynced, children }: { l: Count; z?: Zoho; isToday: boolean; boss: boolean; onSynced?: () => void; children: React.ReactNode }) {
  const [now, setNow] = useState<Zoho['state'] | 'offline'>(null);
  const [fresh] = useState(z?.state === 'todo');
  const asked = useRef(false);
  useEffect(() => {
    if (z?.state !== 'todo' || asked.current) return;
    asked.current = true;
    haptic('success');
    api<{ zoho: Zoho }>('/api/m/box/close/zoho', { method: 'POST', body: { action: 'sync' } })
      .then((r) => { setNow(r.zoho.state === 'todo' ? 'offline' : r.zoho.state); onSynced?.(); }, () => setNow('offline'));
  }, [z?.state, onSynced]);
  const state = z?.state === 'todo' ? now || 'todo' : z?.state;
  const line = state ? (boss && BOSS_LINE[state]) || ZOHO_LINE[state] : null;
  return (
    <section className="cut mt-7 bg-tile px-4 py-4" data-strip="match" data-zoho={state || ''}>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="m-0 text-sm text-muted">{isToday ? <>أُقفل اليوم، <Num>{clock(l.at)}</Num></> : <>آخر إقفال: <Num>{fmtDate(l.day)}</Num></>}</p>
          <p className="m-0 mt-1 text-base">عددت <Amount value={l.counted} className="whitespace-nowrap font-display text-lg font-semibold" /></p>
        </div>
        <span className={`flex flex-none -rotate-2 items-center gap-1 border-2 border-foreground px-3 text-xl font-bold !leading-[1.9] ${fresh ? 'animate-stamp' : ''}`}>مطابق</span>
      </div>
      {line ? (
        <p role="status" className="mb-0 mt-3 flex items-start gap-2 border-t border-line-strong pt-3 text-sm">
          <line.Icon aria-hidden className={`mt-0.5 size-5 flex-none ${line.spin ? 'animate-spin text-muted' : ''}`} /><span className="min-w-0">{line.text}</span>
        </p>
      ) : null}
      {children}
    </section>
  );
}

// في صندوق واحد عند المدير: آخر إقفال، ولمسه يفتح تفاصيله
export function CloseRow({ c, today, onPick }: { c: Close; today: string; onPick: (l: Count) => void }) {
  if (c.state === 'idle') return null;
  const inner = <span className="flex min-w-0 flex-1 flex-col leading-snug"><span className="text-base font-semibold">الإقفال</span><CloseLine c={{ ...c, zoho: undefined }} today={today} /></span>;
  return c.last ? (
    <button type="button" data-closerow onClick={() => onPick(c.last!)} className={cn('mt-4 w-full border-t border-line text-start active:bg-surface-alt', PLAIN_ROW)}>{inner}<ChevronLeft aria-hidden className="size-5 flex-none text-soft" /></button>
  ) : <div className={cn('mt-4 border-t border-line', PLAIN_ROW)}>{inner}</div>;
}

// فرق ينتظر قرار المدير، فوق الصناديق
export function GapAsk({ g, onPick }: { g: Count; onPick: (g: Count) => void }) {
  return (
    <li data-gap={g.id} className={ASK_BOX}>
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{g.title}: {gapWord(g.diff)}</bdi></span>
        <Money value={Math.abs(g.diff)} className="text-base" />
      </div>
      {g.reason ? <p className="m-0 mt-1 text-sm text-muted [overflow-wrap:anywhere]"><bdi>{g.reason}</bdi></p> : null}
      <Button variant="primary" className="mt-3 w-full" onClick={() => onPick(g)}>راجعه</Button>
    </li>
  );
}

// تحته: إلى أي يوم طُوبق الصندوق في زوهو، ولماذا لم يُطابَق آخر إقفال. لمسه يفتح المطابقة والتراجع عنها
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
                : z.state === 'carry' ? 'تنتظر تسجيل الفرق المقبول'
                  : z.state === 'todo' || z.state === 'pending' ? 'لم تُسجَّل بعد'
                    : until ? <span className="flex items-center gap-1"><Check aria-hidden className="size-4 flex-none" /><span>حتى {until}</span></span> : z.state === 'covered' ? 'مطابق من قبل' : 'تراجعت عنها'}
        </span>
      </span>
      <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
    </button>
  );
}

// بطاقة المطابقة للمدير: ما سُجّل في زوهو، وإعادة ما لم يكتمل، والتراجع عن آخر مطابقة
export function ZohoCard({ z, box, onClose }: { z: Zoho; box: string; onClose: (changed: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  // زر التأكيد يظهر مكان الأول: لا يُقبل قبل لحظة، حتى لا تنفّذه لمسة مزدوجة
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: 'sync' | 'undo') {
    setBusy(action); setFailed('');
    try {
      const r = await api<{ zoho: Zoho }>('/api/m/box/close/zoho', { method: 'POST', body: { action, box } });
      const s = r.zoho.state;
      setBusy('');
      if (action === 'sync' && !inZoho(r.zoho)) { setFailed(s === 'waits' ? 'ينتظر تأكيد تسليم.' : r.zoho.message || 'لم تُسجَّل المطابقة. حدّث الشاشة ثم حاول.'); return; }
      toast(action === 'undo' ? 'تراجعت عن المطابقة. الأرصدة لم تتغيّر' : 'سُجّلت المطابقة في زوهو');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  const x = z.live;
  const retry = ['failed', 'undone', 'todo'].includes(z.state || '');
  const notes: Partial<Record<NonNullable<Zoho['state']>, string>> = {
    waits: 'في هذا الصندوق تسليم لم يؤكده المستلم. تُسجَّل المطابقة وحدها بعد تأكيده.',
    carry: 'في هذا الصندوق فرق قبلته ولم يُسجَّل في زوهو، فلا يُطابَق قبل تسجيله.',
    todo: 'آخر إقفال مطابق، ولم يُسجَّل في زوهو بعد. يسجّله التطبيق وحده كل ساعة.',
    pending: 'تُسجَّل الآن في زوهو. حدّث الشاشة بعد قليل.',
  };
  const note = z.state === 'done' || z.state === 'covered' ? null : (z.state && notes[z.state]) || z.message;
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={asking ? 'التراجع عن المطابقة' : 'المطابقة في زوهو'}>
      {x ? (
        <dl className="m-0 mt-2 flex flex-col">
          <KV label="من"><Num>{fmtDate(x.start || '')}</Num></KV>
          <KV label="إلى"><Num>{fmtDate(x.end || '')}</Num></KV>
          <KV label="الرصيد في آخرها"><Amount value={x.closing ?? 0} className="font-display text-lg" /></KV>
          {x.moves ? <KV label="الحركات"><Num>{x.moves}</Num></KV> : null}
          <KV label="من إقفال"><bdi>{x.by}</bdi></KV>
        </dl>
      ) : z.state === 'unknown' || z.state === 'pending' ? null : <p className="mb-0 mt-2 text-base">لا مطابقة سجّلها التطبيق لهذا الصندوق الآن.</p>}
      {note && !asking && !failed ? <Note tone={zohoBad(z) ? 'warn' : undefined} className="mt-3 text-base">{note}</Note> : null}
      {asking ? <Note tone="warn" className="mt-3 text-base">تعود حركاتها غير مطابَقة، فيمكن تصحيحها أو حذفها. لا يتغيّر أي مبلغ ولا رصيد، ويبقى الإقفال كما هو.</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {asking && !failed ? (
        <ModalActions>
          <Button variant="danger" disabled={!!busy || !ready} onClick={() => run('undo')}>{busy ? 'جارٍ التراجع…' : 'تراجع عنها'}</Button>
          <Button disabled={!!busy} onClick={() => setAsking(false)} autoFocus>رجوع</Button>
        </ModalActions>
      ) : (
        <>
          {!failed && (retry || z.state === 'unknown') ? <Button variant="primary" className="mt-3 w-full py-3" disabled={!!busy} onClick={() => run('sync')}>
            {busy ? (z.state === 'unknown' ? 'جارٍ التحقق…' : 'جارٍ التسجيل…') : z.state === 'unknown' ? 'تحقق الآن' : 'طابقه في زوهو'}</Button> : null}
          <ModalActions>
            {x && !failed && z.state !== 'unknown' && z.state !== 'pending' ? <Button variant="danger" disabled={!!busy} onClick={() => setAsking(true)}>تراجع عن المطابقة…</Button> : null}
            <Button disabled={!!busy} onClick={() => finish(!!failed)}>إغلاق</Button>
          </ModalActions>
        </>
      )}
    </Modal>
  );
}

// بطاقة الإقفال للمدير: تفاصيله، وقراره. current: ما زال آخر إقفال ولم يتغيّر الصندوق بعده، فيمكن الرجوع عن أي قرار فيه
type Decide = 'accept' | 'unaccept' | 'recount';
export function CountCard({ g, current = true, zoho, onClose }: { g: Count; current?: boolean; zoho?: boolean; onClose: (changed: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(false); if (!asking) return; const t = setTimeout(() => setReady(true), 700); return () => clearTimeout(t); }, [asking]);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (changed: boolean) => { setOpen(false); setTimeout(() => onClose(changed), CLOSE_MS); };
  async function run(action: Decide) {
    setBusy(action); setFailed('');
    try {
      const r = await api<{ warning: string | null }>('/api/m/box/close/decide', { method: 'POST', body: { id: g.id, action } });
      if (r.warning) toast(`طُلبت إعادة العدّ، وبقيت المطابقة في زوهو: ${r.warning}`, 'err');
      else toast(action === 'accept' ? 'قبلت الفرق' : action === 'unaccept' ? 'تراجعت عن القبول، والفرق ينتظر قرارك' : `طُلبت إعادة العدّ من ${g.by || 'الموظف'}`);
      setBusy('');
      finish(true);
    } catch (e) { setFailed(errText(e)); setBusy(''); }
  }
  const act = current && !failed;
  const close = <Button disabled={!!busy} onClick={() => finish(!!failed)} autoFocus>إغلاق</Button>;
  return (
    <Modal open={open} onClose={() => finish(!!failed)} busy={!!busy} title={asking ? 'طلب إعادة العدّ' : g.title ? `إقفال ${g.title}` : 'إقفال الصندوق'}>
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
      {g.first !== null && !asking ? <Note tone="warn" className="mt-3">غيّر ما عدّه بعد أن رأى الفرق. إن شككت فاطلب إعادة العدّ أمامك.</Note> : null}
      {(g.state === 'diff' || g.state === 'accepted') && !asking ? <p className="mb-0 mt-3 text-sm text-muted">قبول الفرق لا يكتب شيئاً في زوهو: يُحسب في الإقفال القادم، ويزول وحده حين تسجّله أنت في زوهو. وقبل ذلك لا يُطابَق الصندوق هناك.</p> : null}
      {asking ? <Note tone="warn" className="mt-3 text-base">يصل إشعار إلى {g.by || 'الموظف'} ليعدّ من جديد.{zoho ? ' وتُلغى مطابقة هذا العدّ في زوهو، ثم تُسجَّل بعد العدّ الجديد.' : ''}</Note> : null}
      {failed ? <FormError>{failed}</FormError> : null}
      {!act ? <ModalActions>{close}</ModalActions> : g.state === 'diff' ? (
        <ModalActions>
          <Button variant="primary" disabled={!!busy} onClick={() => run('accept')}>{busy === 'accept' ? 'جارٍ الحفظ…' : 'قبلته'}</Button>
          <Button disabled={!!busy} onClick={() => run('recount')}>{busy === 'recount' ? 'جارٍ الطلب…' : 'اطلب إعادة العدّ'}</Button>
        </ModalActions>
      ) : asking ? (
        <ModalActions>
          <Button variant="primary" disabled={!!busy || !ready} onClick={() => run('recount')}>{busy ? 'جارٍ الطلب…' : 'اطلبها'}</Button>
          <Button disabled={!!busy} onClick={() => setAsking(false)} autoFocus>رجوع</Button>
        </ModalActions>
      ) : (
        <>
          {g.state === 'accepted' ? <Button className="mt-3 w-full py-3" disabled={!!busy} onClick={() => run('unaccept')}>{busy ? 'جارٍ الحفظ…' : 'تراجع عن القبول'}</Button> : null}
          <ModalActions>
            {g.state === 'recount' ? null : <Button disabled={!!busy} onClick={() => setAsking(true)}>اطلب إعادة العدّ…</Button>}
            {close}
          </ModalActions>
        </>
      )}
    </Modal>
  );
}

// ——— شاشة العدّ ———

type GapData = {
  ok: boolean; state: string; diff: number; counted: number; expected: number; given: number; carry: number; waiting: number; incoming: number; today: string; changed: boolean;
  moves: Move[]; more: boolean; reason: string;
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

export function CloseForm({ me }: { me: Me }) {
  const isAdmin = me.user.role === 'admin';
  const home = boxHome(me);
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
      else { if (r.diff) toast(isAdmin ? 'أُقفل الصندوق، وحُفظ الفرق وسببه' : 'أُقفل الصندوق، ووصل الفرق إلى المدير'); goTo(home); }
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
      {gap.waiting && gap.diff < 0 ? <Note className="text-base">لك مصاريف تنتظر موافقة المدير، مجموعها <Amount value={gap.waiting} className="whitespace-nowrap" />. هي محسوبة في يدك حتى يوافق.</Note> : null}
      {gap.incoming && gap.diff > 0 ? <Note className="text-base">سُلّم إليك <Amount value={gap.incoming} className="whitespace-nowrap" /> ولم تؤكد استلامه. إن كان في يدك فأكّده أولاً من «الصندوق».</Note> : null}
      <section>
        <h2 className="m-0 mb-2 text-base font-bold">{gap.diff < 0 ? 'هل خرج نقد ولم تسجّله؟' : 'هل دخل نقد ولم تسجّله؟'}</h2>
        <div className="grid grid-cols-2 gap-2">
          {forgot.map((a) => <Button key={a.href} asChild><a href={isAdmin && a.href === GIVE ? GIVE + '/mine' : a.href} data-forgot={a.href}><a.Icon aria-hidden className="me-2 size-5" />{a.label}</a></Button>)}
          <Button data-recount className={forgot.length === 2 ? 'col-span-2' : ''} disabled={busy} onClick={recount}>أعد العدّ</Button>
        </div>
      </section>
      <section>
        <h2 className="m-0 mb-1 text-base font-bold">أو اكتب السبب وأقفل</h2>
        <label className="flex flex-col gap-0.5 text-sm text-muted">{isAdmin ? 'سبب الفرق' : 'سبب الفرق، يصل إلى المدير'}
          <input ref={reasonRef} dir="auto" autoComplete="off" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)}
            className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4" />
        </label>
      </section>
      {error ? <FormError>{error}</FormError> : null}
      <section>
        <h2 className="m-0 mb-2 text-base font-bold">ما سُجّل في صندوقك</h2>
        {rows.length ? <PlainList>{(all ? rows : rows.slice(0, SHOWN)).map((e) => <EntryRow key={e.key} e={e} />)}</PlainList> : <p className="m-0 text-base text-muted">لا حركات منذ آخر إقفال.</p>}
        {!all && rows.length > SHOWN ? <Button className="mt-2 w-full" onClick={() => setAll(true)}>عرض الباقي</Button> : null}
        {gap.more && (all || rows.length <= SHOWN) ? <p className="mb-0 mt-2 text-sm text-muted">هذه آخر الحركات. الأقدم في «الصندوق».</p> : null}
      </section>
      <FormBar missing={missing} ready={isAdmin ? 'يُحفظ الفرق وسببه، ويُحسب في الإقفال القادم.' : 'يصل الفرق وسببه إلى المدير.'} loud={loud} busy={busy} busyLabel="جارٍ الإقفال…" label="أقفل مع الفرق" amount={null} onSubmit={submit} />
    </RegisterShell>
  );
}
