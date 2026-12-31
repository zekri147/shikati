// قوائم الشيكات والتحويلات: نتائج البحث، وكل التحويلات، وقوائم المدير (حامل واحد، ودون وجهة، وبانتظار التحصيل).
import { useState } from 'react';
import { FilterButton } from '@/components/search';
import { Money, PlainHead, PlainList } from '@/components/plain';
import { Amount } from '@/components/ltr';
import { Empty } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { chequeWord, fmtDate, itemsWord, norm, sum } from '@/lib/format';
import { useFixedBottom } from '@/lib/layout';
import { inHandOf } from './alerts';
import { holderKey, NO_HOLDER } from './home';
import { byStatus, STATUS_FILTERS } from './rules';
import { ListPage, LocationPick, matches, PAGE, PickBar, PickSum, type Screen } from './screen';
import { UnsettledTransfers } from './transfer';
import { ChequeRow, weekGroups, type RowOpts } from './ui';
import type { Cheque } from './types';

// ——— قطع مشتركة ———
const Found = ({ items }: { items: Cheque[] }) => (items.length ? <><span className="font-semibold text-foreground">{itemsWord(items)}</span> · <Amount value={sum(items)} /></> : <>لا نتائج</>);

// الأحدث أولاً بأسابيعها، والطويلة تُقصّ والباقي بلمسة
function Weeks({ x, items }: { x: Screen; items: Cheque[] }) {
  const shown = items.slice(0, x.keep.limit);
  const more = items.length - shown.length;
  return (
    <>
      {weekGroups(shown).map((g) => (
        <section key={g.title}>
          <h2 className="mb-0 mt-5 flex justify-between gap-3 text-sm font-semibold text-muted"><span>{g.title}</span><span>{itemsWord(g.items)}</span></h2>
          <PlainList>{g.items.map((c) => <ChequeRow key={c.id} c={c} status where />)}</PlainList>
        </section>
      ))}
      {more > 0 ? <Button className="mt-2 w-full py-3" onClick={() => x.put({ limit: x.keep.limit + PAGE })}>عرض المزيد ({more})</Button> : null}
    </>
  );
}

// ما في البنك بانتظار التحصيل، شيكاً أو تحويلاً: المدير يحدده ثم «حصّلت المحدد»
const collectOpts = (x: Screen, c: Cheque): RowOpts => ({
  where: true, pick: x.picks.toggle, off: !!c.clock, on: x.picks.has(c.id), leaving: x.leaving.has(c.id),
  reasons: c.clock === 'unknown' ? [{ tone: 'alert', text: 'تحصيل لم تُعرف نتيجته: تحقق في زوهو، ثم احسمه في «الإدارة»، ثم «التحقق».' }]
    : c.clock ? [{ tone: 'info', text: 'تحصيله قيد التنفيذ.' }] : c.bank_seen ? [{ tone: 'info', text: `ذكره إشعار البنك يوم ${fmtDate(c.bank_seen)} فتأكد منه ثم حصّله.` }] : undefined,
});
function CollectBar({ x }: { x: Screen }) {
  const sel = x.picks.banked;
  useFixedBottom(128, sel.length > 0);
  if (!sel.length) return null;
  return (
    <PickBar>
      <PickSum label={`للتحصيل: ${itemsWord(sel)}`} items={sel} onClear={x.picks.clear} />
      <Button variant="primary" className="w-full" blocked={!x.fresh} onClick={() => {
        if (!x.fresh) { toast(x.busy ? 'انتظر لحظة حتى يكتمل التحديث، ثم حصّل.' : 'البيانات قديمة. حدّث الشاشة أولاً، ثم حصّل.', 'warn'); return; }
        x.start({ kind: 'collect', items: sel });
      }}>حصّلت المحدد</Button>
    </PickBar>
  );
}

// ——— البحث في كل ما وصل من الزبائن: شيكات وتحويلات. خانته في home.tsx ———
export function SearchResults({ x, text, status, onStatus }: { x: Screen; text: string; status: string; onStatus: (v: string) => void }) {
  const [sheet, setSheet] = useState(false);
  const q = norm(text);
  const all = (x.data?.all || []).filter((c) => !c.transfer);
  const items = [...all, ...x.transfers].filter((c) => byStatus(c, status) && matches(c, x.keep.loc, q)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const label = (STATUS_FILTERS.find(([v]) => v === status) || STATUS_FILTERS[0])[1];
  return (
    <>
      <div className="mt-3 flex items-center gap-2">
        <LocationPick x={x} />
        <FilterButton className="status-btn max-w-[38%]" label={'تصفية بالحالة: ' + label} value={label} active={!!status} onClick={() => setSheet(true)} />
      </div>
      <div className="mt-3 text-sm text-muted" aria-live="polite"><Found items={items} /></div>
      {items.length ? <Weeks x={x} items={items} /> : <div className="mt-3"><Empty>لا شيك ولا تحويل يطابق البحث أو التصفية.</Empty></div>}
      <Sheet open={sheet} onClose={() => setSheet(false)} title="تصفية بالحالة" action={<Button onClick={() => setSheet(false)}>إغلاق</Button>}>
        {STATUS_FILTERS.map(([v, name]) => {
          const some = all.filter((c) => matches(c, x.keep.loc, q) && byStatus(c, v));
          return (
            <SheetOption key={v || 'all'} selected={v === status} empty={!some.length} label={name}
              meta={<><span>{some.length ? itemsWord(some) : 'لا شيء'}</span>{some.length ? <Amount value={sum(some)} /> : null}</>}
              onClick={() => { setSheet(false); if (v !== status) { onStatus(v); window.scrollTo(0, 0); } }} />
          );
        })}
      </Sheet>
    </>
  );
}

// ——— التحويلات البنكية من الزبائن: ما ينتظر التحصيل أولاً (يحصّله المدير)، ثم الباقي بتاريخه ———
export function TransfersPage({ x }: { x: Screen }) {
  const { isAdmin, gone, keep: { loc } } = x;
  const [q, setQ] = useState('');
  const pick = (items: Cheque[]) => items.filter((c) => !gone.has(c.id) && matches(c, loc, q));
  const waiting = pick(x.data?.agb_pending_collection.items || []).filter((c) => c.transfer);
  const waitIds = new Set(waiting.map((c) => c.id));
  const rest = pick(x.transfers).filter((c) => !waitIds.has(c.id));
  const found = [...waiting, ...rest];
  return (
    <>
      <ListPage x={x} title="التحويلات" status={<Found items={found} />} onSearch={setQ}>
        <UnsettledTransfers party="customer" />
        {waiting.length ? (
          <section className="mt-6">
            <PlainHead title="في البنك بانتظار التحصيل">{waiting.length > 1 ? <Money value={sum(waiting)} className="text-base text-foreground" /> : null}</PlainHead>
            <p className="mb-1 mt-0 text-sm text-muted">{isAdmin ? 'المس ما تأكدت من وصوله في كشف البنك، ثم «حصّلت المحدد».' : 'يحصّلها المدير بعد أن يراها في كشف البنك.'}</p>
            <PlainList>{waiting.map((c) => <ChequeRow key={c.id} c={c} {...(isAdmin ? collectOpts(x, c) : { where: true })} />)}</PlainList>
          </section>
        ) : null}
        {!found.length ? <div className="mt-3"><Empty>{q || loc ? 'لا تحويل يطابق البحث أو الموقع.' : 'لا تحويلات بنكية من الزبائن بعد.'}</Empty></div> : null}
        <Weeks x={x} items={rest} />
      </ListPage>
      <CollectBar x={x} />
    </>
  );
}

// ——— شيكات البنك بانتظار التحصيل، للمدير (24/11/2026) ———
// منذ 6/12/2026 تُحصَّل آلياً من إشعارات بريد AGB، وما ذكره إشعار ولم يُحصَّل به (شيك للمراجعة) عليه سطر بتاريخه
export function BankPage({ x }: { x: Screen }) {
  const { gone, keep: { loc } } = x;
  const [q, setQ] = useState('');
  const items = (x.data?.agb_pending_collection.items || []).filter((c) => !c.transfer && !gone.has(c.id) && matches(c, loc, q));
  return (
    <>
      <ListPage x={x} title="بانتظار التحصيل" onSearch={setQ}
        hero={{ label: items.length ? `تنتظر التحصيل: ${chequeWord(items.length)}` : 'لا شيء ينتظر التحصيل', value: items.length ? sum(items) : null }}>
        {items.length ? (
          <section className="mt-4">
            <p className="mb-2 mt-0 text-sm text-muted">المس ما تأكدت من تحصيله في كشف البنك، ثم «حصّلت المحدد».</p>
            <PlainList>{items.map((c) => <ChequeRow key={c.id} c={c} {...collectOpts(x, c)} />)}</PlainList>
          </section>
        ) : <div className="mt-2"><Empty>{q || loc ? 'لا شيك يطابق البحث أو الموقع.' : 'لا شيك في بنك AGB ينتظر التحصيل.'}</Empty></div>}
      </ListPage>
      <CollectBar x={x} />
    </>
  );
}

// ——— قائمتان للمدير: شيكات حامل واحد، وما لم تُحدَّد وجهته ———
const oldest = (items: Cheque[]) => [...items].sort((a, b) => b.days - a.days);

export function HolderPage({ x, holder }: { x: Screen; holder: string }) {
  const items = oldest(x.data ? inHandOf(x.data).filter((c) => holderKey(c) === holder && c.lock !== 'done') : []);
  const title = !x.data ? 'من يحمل الشيكات' : items[0]?.custody?.mine ? 'الشيكات التي معك' : holder === NO_HOLDER ? 'حاملها غير محدد' : <>عند <bdi>{holder}</bdi></>;
  return (
    <ListPage x={x} title={title} hero={{ label: items.length ? `لم تُودَع بعد: ${chequeWord(items.length)}` : 'لا شيكات', value: items.length ? sum(items) : null }}>
      {items.length ? (
        <section className="mt-4">
          {holder === NO_HOLDER ? <p className="mb-2 mt-0 text-sm text-muted">سُجّلت قبل العهدة أو من خارج التطبيق. من معه أحدها يفتحه ويضغط «هو في عهدتي».</p> : null}
          <PlainList>{items.map((c) => <ChequeRow key={c.id} c={c} where />)}</PlainList>
        </section>
      ) : <div className="mt-2"><Empty>لا شيكات في هذه العهدة الآن.</Empty></div>}
    </ListPage>
  );
}

export function NoDestPage({ x }: { x: Screen }) {
  const items = oldest(x.data?.no_destination.items || []);
  return (
    <ListPage x={x} title="شيكات دون وجهة" hero={{ label: items.length ? `تنتظر قرارك: ${chequeWord(items.length)}` : 'لا شيكات', value: items.length ? sum(items) : null }}>
      {items.length ? (
        <section className="mt-4">
          <p className="mb-2 mt-0 text-sm text-muted">افتح الشيك، ثم «المزيد» في أعلى صفحته، ثم «تعديل الشيك»، واختر وجهته. لا يُودَع قبل ذلك.</p>
          <PlainList>{items.map((c) => <ChequeRow key={c.id} c={c} where holder />)}</PlainList>
        </section>
      ) : <div className="mt-2"><Empty>كل الشيكات لها وجهة.</Empty></div>}
    </ListPage>
  );
}
