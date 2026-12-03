// الإيداع بالسحب (ميداني 2.0، 3/12/2026، اختيار ZEKRI): يحدد الموظف الشيكات في شاشة الإيداع، ثم يسحب الزر الأحمر
// إلى آخر الشريط فيُرسل الإيداع. لمسة واحدة لا تكفي، فلا يُرسل إيداع بالخطأ. ثم شاشة «تم» حمراء بختم «أُودِع».
// وشيكات الرستمية: إيداعها تسليمها في الجزائر أو قسنطينة (منذ 24/11/2026)، فيُختار المكان قبل السحب.
// يُرسل كل شيك مرة واحدة، وإن انقطع الرد يتوقف الإيداع ولا يُحاوَل أي شيك آخر (لا إعادة تلقائية).
import { useEffect, useRef, useState } from 'react';
import * as D from '@radix-ui/react-dialog';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Amount, BigAmount, Ltr, Num } from '@/components/ltr';
import { api, errText, isCutOff } from '@/lib/api';
import { navigate, useBackClose } from '@/lib/back';
import { chequeWord, fmtDateTime, longDate, sum, todayIso } from '@/lib/format';
import { haptic } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { detailHash } from './ui';
import type { Cheque } from './types';

// أين تُسلَّم شيكات الرستمية: المفتاح نفسه في الخادم (ROSTOMIA_RECIPIENTS في deposit.ts)
export type Recipient = '' | 'alger' | 'constantine';
export const RECIPIENTS: { value: Recipient; label: string }[] = [{ value: 'alger', label: 'الجزائر' }, { value: 'constantine', label: 'قسنطينة' }];
const recipientName = (r: Recipient) => RECIPIENTS.find((x) => x.value === r)?.label || '';

export type DepositResult = { done: Cheque[]; failed: Cheque[]; attempted: boolean };

// ——— زر السحب للتأكيد ———
// المقبض الأحمر يبدأ من اليمين (أول السطر العربي) ويُسحب إلى اليسار. إن أُفلت قبل 85% من الطريق عاد.
// للوحة المفاتيح: Enter أو المسافة على المقبض تؤكد، لأن المستعمل اختار الزر بنفسه.
export function SlideConfirm({ label, disabled, onConfirm, onBlocked }: { label: string; disabled?: boolean; onConfirm: () => void; onBlocked?: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [dx, setDx] = useState(0);
  const [drag, setDrag] = useState(false);
  const start = useRef(0);
  const max = () => Math.max(1, (track.current?.clientWidth || 300) - 64);

  const down = (e: React.PointerEvent) => {
    if (disabled) { onBlocked?.(); return; }
    start.current = e.clientX;
    setDrag(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    setDx(Math.max(0, Math.min(max(), start.current - e.clientX)));
  };
  const up = () => {
    if (!drag) return;
    setDrag(false);
    if (dx >= max() * 0.85) { setDx(max()); haptic(); onConfirm(); setTimeout(() => setDx(0), 600); } else setDx(0);
  };
  const pct = dx / max();
  return (
    <div ref={track} className={cn('slide cut-md relative flex h-16 select-none items-center bg-bar px-1 dark:outline dark:outline-1 dark:outline-line-strong', disabled && 'opacity-55')}>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 start-0 bg-press-on-dark" style={{ width: dx + 60 }} />
      <span aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center ps-16 pe-4 text-center text-base font-semibold text-on-dark-muted" style={{ opacity: 1 - pct * 1.4 }}>{label}</span>
      <button type="button" role="button" aria-label={label} aria-disabled={disabled || undefined}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { setDrag(false); setDx(0); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (disabled) onBlocked?.(); else onConfirm(); } }}
        className={cn('cut-sm relative z-10 flex size-14 flex-none touch-none items-center justify-center bg-brand text-white', !drag && 'transition-transform duration-200')}
        style={{ transform: `translateX(${-dx}px)` }}>
        <ArrowLeft aria-hidden className="size-6" strokeWidth={2} />
      </button>
    </div>
  );
}

// ——— شاشة الإيداع الجاري ثم «تم» ———
// تبدأ الإرسال فور ظهورها: داكنة أثناء التسجيل، ثم حمراء بختم «أُودِع» إن نجح كل شيء،
// وإلا تبقى داكنة وتعرض تحت كل شيك ما حدث له، دون زر إعادة.
type Row = { state: 'wait' | 'busy' | 'ok' | 'warn' | 'err' | 'skip'; text: string };

export function DepositRun({ items, date, to, nextIncoming, onClosed }: {
  items: Cheque[]; date: string; to: Recipient; nextIncoming?: { from: string; count: number } | null;
  onClosed: (r: DepositResult) => void;
}) {
  const rost = items[0]?.destination === 'ROSTOMIA';
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [phase, setPhase] = useState<'busy' | 'ok' | 'partial'>('busy');
  const [note, setNote] = useState('');
  const [at, setAt] = useState('');
  const result = useRef<DepositResult>({ done: [], failed: [], attempted: true });
  const started = useRef(false);
  const close = () => { if (phase !== 'busy') onClosed(result.current); };
  useBackClose(true, close);
  // الانتقال من الشاشة: تُغلق أولاً، ثم يُفتح العنوان بعد رجوع خطوتها في السجل
  const leave = (hash: string) => (e?: React.MouseEvent) => { e?.preventDefault(); close(); navigate(hash); };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      let warnings = 0;
      let stopped = false;
      const set = (id: string, r: Row) => setRows((s) => ({ ...s, [id]: r }));
      for (const c of items) {
        if (stopped) { set(c.id, { state: 'skip', text: `لم يُحاوَل، فقد توقف ${rost ? 'التسجيل' : 'الإيداع'}` }); continue; }
        set(c.id, { state: 'busy', text: 'جارٍ التسجيل…' });
        try {
          const res = await api('/api/m/cheques/deposit', { method: 'POST', body: { payment_id: c.id, amount: c.amount, cheque_number: c.cheque_number, date, ...(rost ? { to } : {}) } });
          result.current.done.push(c);
          if (res.warning) { warnings++; set(c.id, { state: 'warn', text: res.warning }); } else set(c.id, { state: 'ok', text: rost ? `سُجّل التسليم في ${recipientName(to)}` : 'أُودع' });
        } catch (e) {
          result.current.failed.push(c);
          set(c.id, { state: 'err', text: errText(e) });
          // انقطاع الرد بعد محاولة الإيداع: لا نكمل أي شيك آخر
          if (isCutOff(e)) stopped = true;
        }
      }
      setAt(new Date().toISOString().slice(0, 19).replace('T', ' '));
      if (!result.current.failed.length && !warnings) { haptic('success'); setPhase('ok'); return; }
      setPhase('partial');
      setNote(stopped
        ? `توقف ${rost ? 'التسجيل' : 'الإيداع'}، ولم تُحاوَل الشيكات الباقية. اتبع الرسالة تحت الشيك، ولا تعد المحاولة قبل أن تتحقق.`
        : `${rost ? 'سُجّل تسليم' : 'أُودع'} ${result.current.done.length} من أصل ${items.length}. راجع ما تحت كل شيك.`);
    })();
  }, []);

  const ok = phase === 'ok';
  const n = items.length;
  const what = n === 1 ? 'شيك' : n === 2 ? 'شيكين' : chequeWord(n, true);
  const title = phase === 'busy' ? (rost ? 'جارٍ تسجيل التسليم…' : 'جارٍ تسجيل الإيداع…')
    : ok ? (rost ? `سُجّل تسليم ${what} للرستمية` : `تم إيداع ${what}`)
      : (rost ? 'لم يكتمل تسجيل التسليم' : 'لم يكتمل الإيداع');
  const place = rost ? `الرستمية · ${recipientName(to)}` : `بنك AGB${items[0]?.location ? ' · ' + items[0].location : ''}`;
  const stamp = date === todayIso() && at ? fmtDateTime(at).replace(/^(\d\d\/\d\d\/\d{4}) /, '$1 · ') : longDate(date);

  return (
    <D.Root open onOpenChange={(v) => { if (!v) close(); }}>
      <D.Portal>
        <D.Content aria-describedby={undefined} dir="rtl" onEscapeKeyDown={(e) => { if (phase === 'busy') e.preventDefault(); }}
          className={cn('done-screen fixed inset-0 z-50 flex flex-col overflow-y-auto text-white transition-colors duration-200 focus:outline-none', ok ? 'bg-brand' : 'bg-hero')}>
          <div className="flex flex-col items-center px-6 pb-8 pt-[calc(48px+env(safe-area-inset-top))] text-center">
            {ok ? (
              <div role="img" aria-label={`ختم: ${rost ? 'سُلّم' : 'أُودِع'} في ${place}`} className="flex animate-stamp flex-col items-center border-4 border-white px-6 pb-2 pt-3">
                <span className="text-sm font-semibold">{place}</span>
                <span className="mt-1 text-4xl font-bold !leading-[1.7]">{rost ? 'سُلّم' : 'أُودِع'}</span>
                <Num className="text-sm tracking-widest">{stamp}</Num>
              </div>
            ) : null}
            <D.Title className={cn('m-0 text-2xl font-bold leading-snug', ok ? 'mt-8 animate-rise [animation-delay:300ms]' : 'mt-4')}>{title}</D.Title>
            {ok ? <p className="m-0 mt-2 animate-rise text-base [animation-delay:380ms]">{rost ? `سُجّل في زوهو إيداعاً في حساب الرستمية، وخرج${n === 1 ? '' : 'ت'} من عهدتك.` : `سُجّل الإيداع في زوهو، وخرج${n === 1 ? ' الشيك' : n === 2 ? ' الشيكان' : 'ت الشيكات'} من عهدتك.`}</p> : null}
            <BigAmount value={sum(items)} className={cn('mt-3 text-3xl', ok && 'animate-rise [animation-delay:440ms]')} unitClassName="text-base opacity-90" />
          </div>

          <section className={cn('mt-auto flex flex-col gap-3 bg-surface px-4 pb-[calc(24px+env(safe-area-inset-bottom))] pt-4 text-foreground', ok && 'animate-rise [animation-delay:500ms]')}>
            <ul className="m-0 list-none p-0" aria-live="polite">
              {items.map((c) => {
                const r = rows[c.id];
                return (
                  <li key={c.id} className="border-b border-line py-2 last:border-b-0">
                    <div className="flex items-baseline justify-between gap-3 text-base">
                      {phase === 'busy' ? <Ltr className="min-w-0 truncate font-semibold">{c.customer}</Ltr>
                        : <a href={detailHash(c.id)} onClick={leave(detailHash(c.id))} className="min-w-0 truncate font-semibold text-foreground no-underline"><Ltr>{c.customer}</Ltr></a>}
                      <Amount value={c.amount} className="flex-none font-display font-semibold" />
                    </div>
                    {r && !ok ? <div className={cn('text-sm', r.state === 'ok' && 'font-semibold text-success', r.state === 'err' && 'text-danger', r.state === 'warn' && 'text-warning', (r.state === 'busy' || r.state === 'skip') && 'text-muted')}>
                      {r.state === 'ok' ? '✓ ' : r.state === 'warn' ? '⚠ ' : null}{r.text}</div> : null}
                  </li>
                );
              })}
            </ul>
            {note ? <p className="m-0 border-s-3 border-s-warning bg-warning-tint px-3 py-2 text-sm">{note}</p> : null}
            {phase !== 'busy' && ok && nextIncoming ? (
              <a href="#cheques/alerts" onClick={leave('#cheques/alerts')} className="cut-md flex items-center gap-3 bg-surface-alt px-4 py-3 text-foreground no-underline active:bg-line">
                <span aria-hidden className="flex size-9 flex-none items-center justify-center bg-hero font-bold text-white">{nextIncoming.from.charAt(0)}</span>
                <span className="flex min-w-0 flex-1 flex-col leading-snug">
                  <span className="text-sm text-muted">التالي</span>
                  <span className="text-base font-bold">{nextIncoming.count === 1 ? 'شيك' : nextIncoming.count === 2 ? 'شيكان' : chequeWord(nextIncoming.count)} من {nextIncoming.from} {nextIncoming.count === 1 ? 'ينتظر' : 'تنتظر'} تأكيدك</span>
                </span>
                <ChevronLeft aria-hidden className="size-5 flex-none" />
              </a>
            ) : null}
            {phase !== 'busy' ? (
              <>
                <Button size="lg" className="cut-md w-full border-0 bg-hero py-4 text-white hover:bg-hero-raised active:bg-hero-raised dark:bg-surface-alt" onClick={leave('#cheques/today')}>العودة إلى اليوم</Button>
                {ok ? (n === 1
                  ? <a href={detailHash(items[0].id)} onClick={leave(detailHash(items[0].id))} className="flex min-h-11 items-center justify-center text-sm font-semibold text-muted no-underline">أخطأت؟ افتح الشيك وتراجع من «المزيد»</a>
                  : <p className="m-0 text-center text-sm text-muted">أخطأت في شيك؟ المسه أعلاه، ثم تراجع من «المزيد».</p>)
                  : <Button className="w-full py-3" onClick={close}>إغلاق</Button>}
              </>
            ) : <p className="m-0 text-center text-sm text-muted">لا تغلق التطبيق حتى ينتهي التسجيل.</p>}
          </section>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
