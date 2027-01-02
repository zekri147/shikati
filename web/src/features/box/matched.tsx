// «آخر مطابقة» (2/1/2027، بموافقة ZEKRI على الصورة): ما أُخفي من قائمة الصندوق بعد إقفاله، يوماً بيوم.
// آخر مطابقة وحدها تُفتح للتصحيح: تُلغى في زوهو ثم يُعدّ الصندوق من جديد. صاحبه خلال 3 أيام، وبعدها المدير وحده.
import { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Num } from '@/components/ltr';
import { PLAIN_LI, PLAIN_ROW, PlainHead, PlainList, PlainTop } from '@/components/plain';
import { Empty, ErrorBox, HomeButton, Note, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { CLOSE_MS, Modal, ModalActions } from '@/components/ui/dialog';
import { api, errText } from '@/lib/api';
import { countNoun, fmtDate } from '@/lib/format';
import { goTo } from '@/lib/hash';
import { Gap, type Count } from './close';
import { EntryRow, type Entry } from './ledger';

export const opsWord = (n: number) => (n === 1 ? 'عملية واحدة' : n === 2 ? 'عمليتان' : countNoun(n, 'عمليات', 'عملية'));
const SHOWN = 40;

// البطاقة الرمادية تحت قائمة الصندوق: إلى أي يوم طُوبق، ولمسها يفتح ما أُخفي
export const UptoCard = ({ upto, today, href, n }: { upto: string; today: string; href: string; n: number }) => (
  <a href={href} data-upto={upto} className="mt-4 flex items-center justify-between gap-3 bg-tile px-4 py-4 text-foreground no-underline active:bg-chip-off">
    <span className="min-w-0"><span className="block text-base font-semibold">مطابق حتى {upto === today ? 'اليوم، ' : ''}<Num>{fmtDate(upto)}</Num></span>
      <span className="block text-sm text-muted">{upto === today && n ? `${opsWord(n)} ${n === 2 ? 'مخفيتان' : 'مخفية'}. المسه لتراها أو تصحّحها` : 'العمليات الأقدم هنا'}</span></span>
    <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
  </a>
);

export function LastMatch({ box, base, back, day, boss, own, entries, more, onOlder, olderBusy, onPick, onOpened }: {
  box: string; base: string; back: string; day: string; boss: boolean; own: boolean; entries: Entry[]; more: boolean; onOlder: () => void; olderBusy: boolean; onPick: (e: Entry) => void; onOpened: () => void;
}) {
  const [data, setData] = useState<{ days: Count[]; blocker: string | null } | null>(null);
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const [ask, setAsk] = useState(false);
  const load = () => { setError(''); api<{ days: Count[]; blocker: string | null }>('/api/m/box/close/history?account=' + box).then(setData, (e) => setError(errText(e))); };
  useEffect(() => { document.title = 'آخر مطابقة'; load(); }, [box]);
  useEffect(() => { window.scrollTo(0, 0); setAll(false); }, [day]);

  const days = data?.days || [];
  const at = day ? days.findIndex((x) => x.day === day) : 0;
  const now = days[at];
  // عمليات مطابقة: ما بعد التي قبلها إلى يومها. والأقدم من أول مطابقة في التطبيق معها
  const rowsOf = (i: number) => entries.filter((e) => e.date <= days[i].day && e.date > (days[i + 1]?.day || ''));
  const oldest = entries[entries.length - 1]?.date || '';
  const partial = (i: number) => more && (!days[i + 1] || oldest > days[i + 1].day);
  const rows = now ? rowsOf(at) : entries;
  return (
    <>
      <PlainTop title={day ? 'مطابقة سابقة' : 'آخر مطابقة'} onBack={() => goTo(day ? base : back)} end={<HomeButton />} />
      {!data ? error ? <ErrorBox onRetry={load}>{error}</ErrorBox> : <SkeletonList rows={6} /> : (
        <div data-last={now?.day || ''}>
          {now ? <p className="m-0 mt-2 text-center text-base text-muted">يوم <Num>{fmtDate(now.day)}</Num></p> : <p className="m-0 mt-2 text-base text-muted">طُوبقت في زوهو قبل التطبيق.</p>}
          {now?.gap ? <p className="m-0 mt-1 text-center text-sm text-muted">فرقه: <Gap diff={now.gap} />، وسُجّل</p> : null}
          <div className="mt-3">{rows.length ? <PlainList>{(all ? rows : rows.slice(0, SHOWN)).map((e) => <EntryRow key={e.key} e={e} onPick={onPick} />)}</PlainList> : <Empty>لا عمليات في هذه المطابقة.</Empty>}</div>
          {!all && rows.length > SHOWN ? <Button className="mt-4 w-full" onClick={() => setAll(true)}>عرض الباقي</Button>
            : (now ? partial(at) : more) ? <Button className="mt-4 w-full" disabled={olderBusy} onClick={onOlder}>{olderBusy ? 'جارٍ التحميل…' : 'عرض الأقدم'}</Button> : null}
          {now && at === 0 ? (
            <section className="mt-6">
              {data.blocker ? <Note>{data.blocker}</Note> : <>
                <Button variant="strong" size="lg" data-open-last onClick={() => setAsk(true)}>افتحها للتصحيح</Button>
                <p className="mb-0 mt-2 text-sm text-muted">{boss ? own ? 'تُفتح هذه وحدها، ثم تصحّح وتعدّ من جديد.' : 'تُفتح هذه وحدها، ثم يصحّح صاحبه ويعدّ من جديد. يصله إشعار.' : 'تُفتح هذه وحدها، ثم تصحّح وتعدّ من جديد. لك 3 أيام، وبعدها المدير وحده.'}</p>
              </>}
            </section>
          ) : null}
          {!day && days.length > 1 ? (
            <section className="mt-7">
              <PlainHead title="قبلها" />
              <PlainList>{days.slice(1).map((x, i) => (
                <li key={x.id} className={PLAIN_LI}><a href={`${base}/${x.day}`} className={PLAIN_ROW}>
                  <span className="flex min-w-0 flex-1 flex-col leading-snug"><span className="text-base font-semibold"><Num>{fmtDate(x.day)}</Num></span>
                    <span className="text-sm text-muted">مطابق{partial(i + 1) || !rowsOf(i + 1).length ? '' : `، ${opsWord(rowsOf(i + 1).length)}`}</span></span>
                  <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
                </a></li>
              ))}</PlainList>
            </section>
          ) : null}
        </div>
      )}
      {ask && now ? <OpenCard x={now} box={own ? undefined : box} onClose={(ok) => { setAsk(false); if (ok) onOpened(); }} /> : null}
    </>
  );
}

function OpenCard({ x, box, onClose }: { x: Count; box?: string; onClose: (ok: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [open, setOpen] = useState(true);
  const finish = (ok: boolean) => { setOpen(false); setTimeout(() => onClose(ok), CLOSE_MS); };
  async function run() {
    setBusy(true); setFailed('');
    try { await api('/api/m/box/close/open', { method: 'POST', body: { id: x.id, box } }); toast('فُتحت للتصحيح'); finish(true); }
    catch (e) { setFailed(errText(e)); setBusy(false); }
  }
  return (
    <Modal open={open} onClose={() => finish(false)} busy={busy} title="فتح المطابقة للتصحيح">
      <p>تُلغى مطابقة <Num>{fmtDate(x.day)}</Num> في زوهو، ولا يتغيّر أي مبلغ ولا رصيد. بعد التصحيح يُعدّ الصندوق من جديد.</p>
      {failed ? <Note tone="warn" className="mt-3">{failed}</Note> : null}
      <ModalActions>
        <Button variant="primary" disabled={busy} onClick={run}>{busy ? 'جارٍ الفتح…' : 'افتحها'}</Button>
        <Button disabled={busy} onClick={() => finish(false)}>إلغاء</Button>
      </ModalActions>
    </Modal>
  );
}
