// إشعارات بنك AGB بالبريد في تبويب «التحقق» (6/12/2026، بموافقة ZEKRI): التطبيق يحصّل آلياً الشيك المطابق بالرقم والمبلغ،
// وهنا ما لم يُحصَّل (لا شيك، أو مبلغ مختلف، أو لم يُسجَّل إيداعه، أو رفضه زوهو)، والتحويلات المقترحة، وآخر ما عولج.
// «أعد الفحص» و«أغلقه» في قاعدة التطبيق وحدها، والخادم في src/modules/bankmail.ts.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Fold } from '@/components/ui/collapsible';
import { Note } from '@/components/shell';
import { Amount, Num } from '@/components/ltr';
import { toast } from '@/components/toast';
import { LIST_BOX } from '@/features/cheques/ui';
import { api, errText } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';

export type BankRow = {
  id: number; ref: string; kind: 'cheque' | 'transfer'; label: string; cheque_number: string | null; party: string | null;
  amount: number; op_date: string; state: string; reason: string | null; payment_id: string | null; customer: string | null;
  message: string | null; received_at: string; handled_at: string | null;
};
export type BankData = {
  configured: boolean; last_received: string | null; last_op: string | null;
  month: { count: number; total: number }; open: BankRow[]; recent: BankRow[];
};

// ما يحتاج المدير، لعدد «بانتظار التحقق». المنقطع يظهر في قائمة العمليات المنقطعة أعلاه، فلا يُعدّ مرتين
export const bankNeeds = (b: BankData | null) => (b?.open || []).filter((r) => r.state === 'review').length;

const REASON: Record<string, string> = {
  nomatch: 'لا يطابق شيئاً', mismatch: 'المبلغ مختلف', ambiguous: 'أكثر من تطابق', not_deposited: 'لم يُسجَّل إيداعه',
  status: 'حالة أخرى', failed: 'زوهو رفضه',
};
const DONE: Record<string, string> = { done: 'حُصّل آلياً', already: 'محصّل من قبل', closed: 'أُغلق' };

function Title({ r }: { r: BankRow }) {
  if (r.kind === 'transfer') return <>تحويل من {r.party || 'غير معروف'}{r.customer ? <> · {r.customer}</> : null}</>;
  return <>شيك <Num>{r.cheque_number || ''}</Num>{r.customer ? <> · {r.customer}</> : null}</>;
}

export function BankSection({ data, onChanged }: { data: BankData | null; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(0);
  const [recentOpen, setRecentOpen] = useState(false);

  async function act(r: BankRow, action: 'recheck' | 'close') {
    setBusy(r.id);
    try {
      const res = await api<{ result: { collected: number } | null }>('/api/admin/bank', { method: 'POST', body: { id: r.id, action } });
      toast(action === 'close' ? 'أُغلق الإشعار' : res.result?.collected ? 'حُصّل الشيك' : 'أُعيد الفحص');
      await onChanged();
    } catch (e) { toast(errText(e), 'err'); } finally { setBusy(0); }
  }

  if (!data) return <p className="text-muted">جارٍ التحميل…</p>;
  return (
    <>
      <p className="mt-0 text-sm text-muted">
        يحصّل التطبيق آلياً كل شيك في إشعارات بريد AGB يطابق شيكاً مودعاً بالرقم والمبلغ معاً. هنا ما لم يُحصَّل، والتحويلات التي تطابق تحويلاً ينتظر التحصيل.
      </p>
      {!data.configured ? (
        <Note tone="warn" className="mb-2">الاستقبال غير مفعّل بعد: أضف السر BANK_MAIL_KEY في كلاود فلير، ثم شغّل سكربت غوغل.</Note>
      ) : null}
      <div className="mb-2 flex flex-wrap gap-x-3 text-sm text-muted">
        <span>{data.last_received ? <>آخر إشعار وصل <Num>{fmtDateTime(data.last_received)}</Num></> : 'لم يصل أي إشعار بعد'}</span>
        {data.month.count ? <span>حُصّل آلياً هذا الشهر <span className="font-semibold text-foreground"><Num>{String(data.month.count)}</Num></span> · <Amount value={data.month.total} /></span> : null}
      </div>
      {!data.open.length ? <p className="mb-0 text-muted">لا إشعار ينتظر المراجعة.</p> : (
        <ul className={LIST_BOX}>
          {data.open.map((r) => (
            <li key={r.id} className="bg-surface px-3 py-3">
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-semibold"><Title r={r} /></span>
                  <span className="block text-sm text-muted">في البنك <Num>{fmtDate(r.op_date)}</Num> · إشعار <Num>{r.ref}</Num></span>
                </span>
                <Amount className="shrink-0 font-semibold" value={r.amount} />
              </span>
              <span className="mt-1 block text-sm">
                {r.state === 'suggest' ? <Badge>اقتراح</Badge> : r.state === 'unknown' ? <Badge tone="warn">انقطع الرد</Badge>
                  : <Badge tone="warn">{REASON[r.reason || ''] || 'للمراجعة'}</Badge>}
              </span>
              {r.message ? <span className="mt-2 block text-sm">{r.message}</span> : null}
              {r.state === 'unknown' ? null : (
                <span className="mt-3 grid grid-cols-2 gap-2">
                  <Button size="sm" disabled={!!busy} onClick={() => act(r, 'recheck')}>{busy === r.id ? 'جارٍ الفحص…' : 'أعد الفحص'}</Button>
                  <Button size="sm" disabled={!!busy} onClick={() => act(r, 'close')}>{r.state === 'suggest' ? 'ليس منه: أغلقه' : 'راجعته: أغلقه'}</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.recent.length ? (
        <Fold className="mt-4" open={recentOpen} onOpenChange={setRecentOpen} head={<span className="font-semibold">آخر ما عولج ({data.recent.length})</span>}>
          <ul className={LIST_BOX}>
            {data.recent.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 bg-surface px-3 py-2">
                <span className="min-w-0">
                  <span className="block"><Title r={r} /></span>
                  <span className="block text-sm text-muted">{DONE[r.state] || r.state} · في البنك <Num>{fmtDate(r.op_date)}</Num></span>
                </span>
                <Amount className="shrink-0" value={r.amount} />
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
    </>
  );
}
