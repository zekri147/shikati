// العهدة: من يحمل الشيك فعلياً (المرحلة الثانية من خطة التحصيل، 7/11/2026).
// في قاعدة التطبيق وحدها. منذ 23/11/2026 (بطلب ZEKRI): التسليم ببطاقة تأكيد تعرض الشيكات والمستلم،
// ولعدة شيكات مرة واحدة، والمستلم يؤكد الاستلام من «ينتظر جوابك» في شاشة «الشيكات».
// الشيك المسلَّم لا يُودَع ولا يُظهَّر حتى يؤكد المستلم أو يُلغى التسليم (الفحص في الخادم).
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions, Sheet, SheetOption } from '@/components/ui/dialog';
import { Amount, Num } from '@/components/ltr';
import { FormError, Note } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText } from '@/lib/api';
import { chequeWord, sum } from '@/lib/format';
import { haptic } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { ChequeImage } from './media';
import { Block } from './pickers';
import { SectionHead } from './ui';
import type { Cheque, Custody } from './types';

// ما يلزم لعرض الشيك في بطاقة التسليم ولوح الاستلام
export type HandCheque = Pick<Cheque, 'id' | 'customer' | 'cheque_number' | 'amount' | 'has_image' | 'v'> & { custody?: Custody };

export type CustodyDetail = Custody & { since: string | null; actions: ('take' | 'give' | 'accept' | 'refuse' | 'cancel')[] };

// في عهدتي فعلاً: لا تسليم خارج منها ينتظر التأكيد. المندوب يودع ما في عهدته وحده (9/11/2026)
export const heldByMe = (c: { custody?: Custody }) => !!c.custody?.mine && !c.custody.outgoing;

// نص العهدة القصير في بطاقة الشيك: «عندك» أو «عند أمين»، أو التسليم المعلّق
export function custodyShort(k?: Custody): string | null {
  if (!k) return null;
  if (k.incoming) return 'سُلّم إليك';
  if (k.to) return 'بانتظار ' + k.to;
  if (k.mine) return 'عندك';
  return k.holder ? 'عند ' + k.holder : null;
}

// تصفية شاشة الإيداع بالعهدة
export const CUSTODY_FILTERS: [string, string][] = [['', 'كل العهد'], ['mine', 'في عهدتي'], ['others', 'عند غيري'], ['none', 'غير محددة']];
export function byCustody(k: Custody | undefined, f: string): boolean {
  if (!f) return true;
  if (f === 'mine') return !!k && (k.mine || k.incoming);
  if (f === 'others') return !!k && !!k.holder && !k.mine && !k.incoming;
  return !k || (!k.holder && !k.to);
}

export type Person = { id: number; display_name: string; role: string };

// الزملاء الذين يُسلَّم إليهم: يُقرأ مرة واحدة في الجلسة
let peopleCache: Promise<Person[]> | null = null;
export function loadPeople(): Promise<Person[]> {
  if (!peopleCache) peopleCache = api('/api/m/cheques/custody/people').then((r) => r.people as Person[]).catch((e) => { peopleCache = null; throw e; });
  return peopleCache;
}

export function CustodyBlock({ id, k, cheque, onChanged }: { id: string; k: CustodyDetail; cheque: HandCheque; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  // false: مغلق، true: دون اختيار مسبق، رقم: الزميل الذي لمسه في الشبكة
  const [giving, setGiving] = useState<boolean | number>(false);
  const [people, setPeople] = useState<Person[] | null>(null);
  const canGive = k.actions.includes('give');
  useEffect(() => { if (canGive) loadPeople().then(setPeople).catch(() => setPeople([])); }, [canGive]);

  async function act(action: string, to?: number) {
    setBusy(true);
    try {
      const r = await api('/api/m/cheques/custody', { method: 'POST', body: { payment_id: id, action, to } });
      haptic('success');
      toast(r.message);
      onChanged();
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  const has = (a: CustodyDetail['actions'][number]) => k.actions.includes(a);
  const who = k.mine ? 'في عهدتك' : k.holder ? 'في عهدة ' + k.holder : 'العهدة غير محددة';
  return (
    <Block title="العهدة: من يحمل الشيك">
      <p className="m-0 py-1 text-base font-semibold">{who}</p>
      {!k.holder && !k.to ? <p className="m-0 text-sm text-muted">سُجّل قبل العهدة أو من خارج التطبيق. إن كان الشيك معك، اضغط «هو في عهدتي».</p> : null}
      {k.incoming ? <Note tone="warn" className="mt-1">سلّمه إليك {k.from || 'زميل'}. أكّد استلامه إن كان في يدك، أو اضغط «ليس معي». لا يُودَع قبل تأكيدك.</Note>
        : k.to ? <Note tone="warn" className="mt-1">سلّمه {k.outgoing ? 'أنت' : k.from || '—'} إلى {k.to}، وينتظر تأكيد الاستلام. لا يُودَع ولا يُظهَّر قبل ذلك.</Note> : null}
      {k.actions.length ? (
        <div className="mt-2 flex flex-wrap gap-2 pb-2 [&>button]:flex-1">
          {has('accept') ? <Button variant="primary" className="py-2" disabled={busy} onClick={() => act('accept')}>{busy ? 'جارٍ الحفظ…' : 'استلمته، هو في يدي'}</Button> : null}
          {has('refuse') ? <Button className="py-2" disabled={busy} onClick={() => act('refuse')}>ليس معي</Button> : null}
          {has('give') && people && !people.length ? <Button className="py-2" disabled={busy} onClick={() => setGiving(true)}>سلّمته إلى زميل…</Button> : null}
          {has('take') ? <Button className="py-2" disabled={busy} onClick={() => act('take')}>{busy ? 'جارٍ الحفظ…' : 'هو في عهدتي'}</Button> : null}
          {has('cancel') ? <Button className="py-2" disabled={busy} onClick={() => act('cancel')}>ألغِ التسليم</Button> : null}
        </div>
      ) : null}
      {/* ميداني 2.0: الزملاء مربعات بحروفهم الأولى، واللمس يفتح بطاقة التأكيد والزميل مختار فيها */}
      {canGive && people?.length ? (
        <div className="border-t border-line pb-2 pt-3">
          <h3 className="m-0 text-base font-bold">لن تمرّ على البنك؟ سلّمه لزميل</h3>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {people.slice(0, people.length > 4 ? 3 : 4).map((p, i) => (
              <button key={p.id} type="button" disabled={busy} onClick={() => setGiving(p.id)}
                className="flex min-w-0 flex-col items-center gap-1 text-sm text-foreground active:opacity-80">
                <span aria-hidden className={cn('cut-xs grid size-12 place-items-center text-lg font-bold', i === 0 ? 'bg-foreground text-background' : 'bg-chip-off text-foreground')}>{p.display_name.trim().charAt(0)}</span>
                <span className="w-full truncate text-center">{p.display_name}</span>
              </button>
            ))}
            {people.length > 4 ? (
              <button type="button" disabled={busy} onClick={() => setGiving(true)} className="flex flex-col items-center gap-1 text-sm text-foreground active:opacity-80">
                <span aria-hidden className="cut-xs grid size-12 place-items-center bg-chip-off text-lg font-bold">…</span>
                <span>غيرهم</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {giving !== false ? <HandoverDialog initialTo={typeof giving === 'number' ? giving : undefined} items={[{ ...cheque, custody: k }]} onClosed={(r) => { setGiving(false); if (r.done.length) { toast(`سُلّم الشيك إلى ${r.to}، وينتظر تأكيده.`); onChanged(); } }} /> : null}
    </Block>
  );
}

// ——— التسليم إلى زميل: بطاقة تأكيد تعرض الشيكات والمستلم، لشيك واحد أو لعدة شيكات ———

// initialTo: الزميل المختار مسبقاً من صفحة الشيك («سلّمه لزميل»)، ويبقى تغييره ممكناً هنا
export function HandoverDialog({ items, onClosed, initialTo }: { items: HandCheque[]; onClosed: (r: { done: string[]; to: string }) => void; initialTo?: number }) {
  const single = items.length === 1;
  const [people, setPeople] = useState<Person[] | null>(null);
  const [to, setTo] = useState<Person | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<'ready' | 'busy' | 'finished'>('ready');
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(true);
  const done = useRef<string[]>([]);

  useEffect(() => {
    api('/api/m/cheques/custody/people').then((r) => {
      setPeople(r.people);
      if (initialTo) setTo((r.people as Person[]).find((p) => p.id === initialTo) || null);
    }).catch((e) => setMessage(errText(e)));
  }, []);

  const finish = () => { setOpen(false); setTimeout(() => onClosed({ done: done.current, to: to?.display_name || '' }), CLOSE_MS); };
  const close = () => { if (phase !== 'busy') finish(); };

  async function run() {
    if (!to) { setMessage(`اختر من سلّمته ${single ? 'الشيك' : 'الشيكات'}.`); return; }
    setMessage('');
    setPhase('busy');
    try {
      const r = await api('/api/m/cheques/custody/batch', { method: 'POST', body: { action: 'give', payment_ids: items.map((c) => c.id), to: to.id } });
      const errs: Record<string, string> = {};
      for (const x of r.results as { id: string; ok: boolean; error?: string }[]) {
        if (x.ok) done.current.push(x.id); else errs[x.id] = x.error || 'لم يُسلَّم.';
      }
      setErrors(errs);
      setPhase('finished');
      if (!Object.keys(errs).length) { haptic('success'); setTimeout(finish, 600); return; }
      setMessage(done.current.length ? `سُلّم ${done.current.length} من أصل ${items.length}. راجع السبب تحت ما لم يُسلَّم.` : 'لم يُسلَّم أي شيك. راجع السبب تحت كل شيك.');
    } catch (e) {
      setPhase('ready');
      setMessage(errText(e));
    }
  }

  const name = to?.display_name || '';
  const title = single ? 'تسليم شيك إلى زميل' : `تسليم ${chequeWord(items.length, true)} إلى زميل`;
  return (
    <Modal open={open} onClose={close} busy={phase === 'busy'} title={title}>
      <ul className="m-0 mb-2 list-none p-0">
        {items.map((c) => (
          <li key={c.id} className="grid grid-cols-[76px_1fr] items-start gap-3 border-b border-line py-3">
            <ChequeImage id={c.id} hasImage={!!c.has_image} v={c.v} size="thumb" />
            <div className="flex min-w-0 flex-col gap-1 text-base [overflow-wrap:anywhere]">
              <div className="font-semibold">{c.customer}</div>
              <div className="text-sm text-muted">شيك رقم {c.cheque_number ? <Num>{c.cheque_number}</Num> : 'غير مسجّل'}</div>
              <Amount value={c.amount} className="font-display text-base font-semibold" />
              {errors[c.id] ? <div className="text-sm text-danger">{errors[c.id]}</div>
                : phase === 'finished' ? <div className="text-sm font-semibold text-success">✓ سُلّم، وينتظر تأكيد {name}</div> : null}
            </div>
          </li>
        ))}
      </ul>
      {!single ? (
        <div className="mb-3 flex items-baseline justify-between border-b-2 border-foreground py-2 text-base">
          <span>المجموع</span><Amount value={sum(items)} className="font-display text-lg font-semibold" />
        </div>
      ) : null}
      <div className="mb-2 text-base font-semibold">إلى من سلّمت{single ? 'ه' : 'ها'}؟</div>
      {people ? people.length ? (
        <div className={cn('mb-3 border border-line', phase !== 'ready' && 'pointer-events-none opacity-60')}>
          {people.map((p) => (
            <SheetOption key={p.id} selected={to?.id === p.id} label={p.display_name} meta={p.role === 'admin' ? 'المدير' : 'مندوب'}
              onClick={() => { setTo(p); setMessage(''); }} />
          ))}
        </div>
      ) : <p className="text-sm text-muted">لا يوجد مستخدم آخر نشط.</p>
        : !message ? <p className="text-sm text-muted">جارٍ تحميل الزملاء…</p> : null}
      <p className="text-sm text-muted">
        {single ? 'يبقى الشيك في عهدتك' : 'تبقى الشيكات في عهدتك'} حتى يؤكد {name || 'المستلم'} أن{single ? 'ه' : 'ها'} في يده.
        وقبل التأكيد لا {single ? 'يُودَع ولا يُظهَّر' : 'تُودَع ولا تُظهَّر'}. سيصله إشعار ليؤكد.
      </p>
      {message ? <FormError>{message}</FormError> : null}
      <ModalActions>
        {phase !== 'finished' ? (
          <Button variant="primary" disabled={phase === 'busy'} onClick={run}>
            {phase === 'busy' ? 'جارٍ التسليم…' : name ? `سلّمت${single ? 'ه' : 'ها'} إلى ${name}` : `سلّمت ${single ? 'الشيك' : chequeWord(items.length, true)}`}
          </Button>
        ) : null}
        <Button disabled={phase === 'busy'} onClick={close}>{phase === 'finished' ? 'إغلاق' : 'إلغاء'}</Button>
      </ModalActions>
    </Modal>
  );
}

// ——— للمستلم: «ينتظر جوابك» في شاشة «الشيكات»، بطاقة لكل من سلّم (بطلب ZEKRI يوم 23/11/2026، وشكلها منذ 28/12/2026) ———

export function IncomingSection({ items, onChanged }: { items: HandCheque[]; onChanged: () => void }) {
  if (!items.length) return null;
  const givers = new Map<string, HandCheque[]>();
  for (const c of items) { const k = c.custody?.from || 'زميل'; givers.set(k, [...(givers.get(k) || []), c]); }
  return (
    <section className="incoming mt-6" aria-live="polite">
      <h2 className="m-0 mb-2 text-base font-bold">ينتظر جوابك</h2>
      <div className="flex flex-col gap-2">{[...givers].map(([from, list]) => <FromOne key={from} from={from} items={list} onChanged={onChanged} />)}</div>
    </section>
  );
}

function FromOne({ from, items, onChanged }: { from: string; items: HandCheque[]; onChanged: () => void }) {
  const [busy, setBusy] = useState('');
  const n = items.length;

  async function accept() {
    setBusy('all');
    try {
      const r = await api('/api/m/cheques/custody/batch', { method: 'POST', body: { action: 'accept', payment_ids: items.map((c) => c.id) } });
      const res = r.results as { id: string; ok: boolean; error?: string }[];
      const ok = res.filter((x) => x.ok).length;
      const failed = res.find((x) => !x.ok);
      if (ok) { haptic('success'); toast(ok === 1 ? 'استلمت الشيك، وصار في عهدتك.' : `استلمت ${chequeWord(ok, true)}، وصارت في عهدتك.`); }
      if (failed) toast(failed.error || 'لم يُسجَّل استلام بعض الشيكات.', 'err');
      onChanged();
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setBusy('');
    }
  }

  async function refuse(c: HandCheque) {
    setBusy(c.id);
    try {
      await api('/api/m/cheques/custody', { method: 'POST', body: { payment_id: c.id, action: 'refuse' } });
      toast(`رفضت استلام شيك ${c.customer}، فبقي عند ${from}.`);
      onChanged();
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setBusy('');
    }
  }

  const no = (c: HandCheque, className?: string) => <Button className={className} disabled={!!busy} onClick={() => refuse(c)}>{busy === c.id ? 'جارٍ الحفظ…' : 'لم أستلم'}</Button>;
  return (
    <div className="border-s-4 border-warning bg-surface px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]"><bdi>{from}</bdi> سلّمك {n === 1 ? 'شيكاً' : chequeWord(n, true)}</span>
        {n > 1 ? <Amount value={sum(items)} className="whitespace-nowrap font-display text-base font-semibold" /> : null}
      </div>
      <ul className="m-0 mt-3 flex list-none flex-col gap-3 p-0">
        {items.map((c) => (
          <li key={c.id} className="grid grid-cols-[76px_1fr] items-start gap-3">
            <ChequeImage id={c.id} hasImage={!!c.has_image} v={c.v} size="thumb" />
            <div className="flex min-w-0 flex-col text-base [overflow-wrap:anywhere]">
              <a href={'#cheques/c/' + c.id} className="font-semibold leading-snug text-foreground no-underline">{c.customer}</a>
              <span className="text-sm text-muted">{c.cheque_number ? <>شيك <Num>{c.cheque_number}</Num></> : 'رقم غير مسجّل'}</span>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Amount value={c.amount} className="whitespace-nowrap font-display text-base font-semibold" />
                {n > 1 ? no(c, 'px-4') : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <div className={cn('mt-3 grid gap-2', n === 1 && 'grid-cols-2')}>
        <Button variant="primary" disabled={!!busy} onClick={accept}>{busy === 'all' ? 'جارٍ الحفظ…' : n === 1 ? 'استلمت' : `استلمت ${chequeWord(n, true)}`}</Button>
        {n === 1 ? no(items[0]) : null}
      </div>
    </div>
  );
}
