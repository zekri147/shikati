// «السجل» في الإدارة: كل عملية ببطاقة تُقرأ على الهاتف، مجموعة بالأيام، مع اختيار موظف واحد (29/12/2026).
// كان جدولاً عريضاً بأسماء الدخول ومعرّفات زوهو. المعرّفات باقية في قاعدة التطبيق، ولا تُعرض.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { FilterButton } from '@/components/search';
import { Empty, ErrorBox, SkeletonList } from '@/components/shell';
import { Ltr, Num } from '@/components/ltr';
import { toast } from '@/components/toast';
import { LINES } from '@/components/plain';
import { api, errText } from '@/lib/api';
import { actionText } from '@/lib/actions';
import { fmtDateTime, isoAddDays, longDate, todayIso } from '@/lib/format';

type Entry = { id: number; at: string; username: string | null; display_name: string | null; action: string; result: string; details: string | null };

// ما كُتب في السجل للمدير جملة عربية. الأرقام الطويلة معرّفات زوهو، والحالة في أوله (done: وfailed:) وما هو إنجليزي كله للمطوّر
const readable = (d: string | null) => {
  const t = (d || '').replace(/^([a-z_]+: ?)+/, '').replace(/\d{15,}( \/ )?/g, '').trim();
  return /[\u0600-\u06ff]/.test(t) ? t : '';
};
const dayOf = (utc: string) => fmtDateTime(utc).slice(0, 10).split('/').reverse().join('-');

export function AuditTab({ users }: { users: { id: number; display_name: string }[] | null }) {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState(0);
  const [sheet, setSheet] = useState(false);
  const turn = useRef(0);

  const load = useCallback(async (user: number, before: number) => {
    const me = ++turn.current;
    setBusy(true);
    try {
      const r = await api<{ entries: Entry[]; more: boolean }>(`/api/admin/audit?user=${user}&before=${before || ''}`);
      if (me !== turn.current) return;
      setRows((old) => (before && old ? [...old, ...r.entries] : r.entries)); setMore(r.more); setError('');
    } catch (e) { if (me === turn.current) { if (before) toast(errText(e), 'err'); else setError(errText(e)); } } finally { if (me === turn.current) setBusy(false); }
  }, []);
  useEffect(() => { setRows(null); load(who, 0); }, [who, load]);

  const today = todayIso();
  const days: { day: string; list: Entry[] }[] = [];
  for (const r of rows || []) {
    const day = dayOf(r.at);
    if (days.at(-1)?.day === day) days.at(-1)!.list.push(r); else days.push({ day, list: [r] });
  }

  return (
    <>
      <FilterButton className="w-full" label="اختيار الموظف" value={who ? users?.find((u) => u.id === who)?.display_name || '—' : 'كل الموظفين'} active={!!who} onClick={() => setSheet(true)} />
      {error ? <ErrorBox onRetry={() => load(who, 0)}>{error}</ErrorBox> : !rows ? <SkeletonList rows={8} /> : !rows.length ? <div className="mt-4"><Empty>لا عمليات مسجّلة.</Empty></div> : days.map(({ day, list }) => (
        <section key={day} className="mt-6">
          <h2 className="m-0 mb-1 text-xl font-bold">{day === today ? 'اليوم' : day === isoAddDays(today, -1) ? 'أمس' : longDate(day)}</h2>
          <ul className={LINES}>
            {list.map((a) => {
              const d = readable(a.details);
              return (
                <li key={a.id} data-action={a.action} className="flex min-h-15 items-start justify-between gap-3 py-3">
                  <span className="flex min-w-0 flex-col gap-0.5 leading-snug">
                    <span className="text-base font-semibold">{actionText(a.action)}</span>
                    <span className="text-sm text-muted"><bdi>{a.display_name || a.username || 'التطبيق نفسه'}</bdi></span>
                    {d ? <span className="text-sm text-muted [overflow-wrap:anywhere]"><bdi dir="rtl">{d}</bdi></span>
                      : a.action === 'client.error' && a.details ? <Ltr className="text-sm text-muted [overflow-wrap:anywhere]">{a.details}</Ltr> : null}
                  </span>
                  <span className="flex flex-none flex-col items-end gap-1 text-sm text-muted">
                    <Num>{fmtDateTime(a.at).slice(-5)}</Num>
                    {a.result === 'ok' ? null : <Badge tone={a.result === 'denied' ? 'neutral' : 'warn'}>{a.result === 'denied' ? 'مرفوض' : 'خطأ'}</Badge>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {more ? <Button className="mt-4 w-full" disabled={busy} onClick={() => load(who, rows!.at(-1)!.id)}>{busy ? 'جارٍ التحميل…' : 'عرض الأقدم'}</Button> : null}
      <Sheet open={sheet} onClose={() => setSheet(false)} title="الموظف" action={<Button onClick={() => setSheet(false)}>إغلاق</Button>}>
        {[{ id: 0, display_name: 'كل الموظفين' }, ...(users || [])].map((u) => (
          <SheetOption key={u.id} selected={u.id === who} label={u.display_name} onClick={() => { setSheet(false); setWho(u.id); window.scrollTo(0, 0); }} />
        ))}
      </Sheet>
    </>
  );
}
