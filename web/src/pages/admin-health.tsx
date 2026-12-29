// حالة الربط في «التحقق» (29/12/2026): زوهو، والمهمة الآلية، وبريد البنك. الخادم في src/health.ts
import { Check, Minus, TriangleAlert } from 'lucide-react';
import { Num } from '@/components/ltr';
import { fmtDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

export type Health = {
  zoho: { ok: boolean; why: string }; cron: { at: string | null }; bank: { on: boolean; at: string | null; quiet: boolean };
};
// المهمة تعمل كل ساعة من 7:00 إلى 20:00، فأطول سكوت عادي في الليل 11 ساعة
const CRON_LATE_MS = 13 * 3600_000;
const cronLate = (h: Health) => !!h.cron.at && Date.now() - Date.parse(h.cron.at) > CRON_LATE_MS;
export const healthy = (h: Health) => h.zoho.ok && !!h.cron.at && !cronLate(h) && !h.bank.quiet;

const when = (s: string | null) => (s ? <Num>{fmtDateTime(s.slice(0, 19).replace('T', ' '))}</Num> : 'لا شيء بعد');

export function HealthList({ h }: { h: Health }) {
  const rows: { id: string; title: string; ok: boolean; none?: boolean; sub: React.ReactNode }[] = [
    { id: 'zoho', title: 'زوهو', ok: h.zoho.ok, sub: h.zoho.ok ? 'متصل الآن' : h.zoho.why },
    { id: 'cron', title: 'الفحص الآلي كل ساعة', ok: !cronLate(h), none: !h.cron.at, sub: <>آخر مرة: {when(h.cron.at)}</> },
    ...(h.bank.on ? [{ id: 'bank', title: 'إشعارات بريد البنك', ok: !h.bank.quiet, none: !h.bank.at, sub: <>آخر إشعار: {when(h.bank.at)}{h.bank.quiet ? '. إن كانت في الحساب حركة، فتحقق من سكربت غوغل' : ''}</> }] : []),
  ];
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {rows.map((r) => (
        <li key={r.id} data-health={r.id} data-ok={r.ok} className="flex min-h-[60px] items-center gap-3 bg-surface px-4 py-2">
          {/* لم يحدث بعد: لا علامة صحة ولا تحذير */}
          {r.none ? <Minus aria-hidden className="size-5 flex-none text-soft" /> : r.ok ? <Check aria-hidden className="size-5 flex-none text-success" /> : <TriangleAlert aria-hidden className="size-5 flex-none text-danger" />}
          <span className="flex min-w-0 flex-col leading-snug">
            <span className="text-base font-semibold">{r.title}</span>
            <span className={cn('text-sm', r.ok ? 'text-muted' : 'text-danger')}>{r.sub}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
