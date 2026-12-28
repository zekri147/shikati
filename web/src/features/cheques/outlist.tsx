// الشيكات والتحويلات الصادرة لموردين، قراءة فقط (بطلب ZEKRI يوم 7/12/2026): شيكات الشركة من حسابات البنوك،
// وشيكات العملاء المظهّرة، ومنذ 23/12/2026 التحويلات البنكية. قسم «للموردين» كله شاشة واحدة (28/12/2026، بموافقة ZEKRI):
// ما دُفع هذا الشهر، ثم «دفعت بشيك» و«دفعت بتحويل» و«ضرائب أو كناس»، ثم البحث، ثم كل ما دُفع. للمدير ولمن فُتح له القسم.
// العنوان #cheques/out. المظهّر المربوط بشيك العميل يفتح صفحته، وشيك الشركة يفتح صفحته هو (outdetail.tsx) وفيها التعديل والحذف.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Landmark, PenLine } from 'lucide-react';
import { FilterButton, SearchLine } from '@/components/search';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { Amount, BigAmount } from '@/components/ltr';
import { PullToRefresh } from '@/components/pull';
import { Empty, ErrorBox, RefreshButton, SkeletonList, Slab, SlabBack } from '@/components/shell';
import { toast } from '@/components/toast';
import { api, errText, type Me } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { goTo } from '@/lib/hash';
import { can, HOME, placeTitle } from '@/lib/places';
import { norm, outWord, sum, todayIso } from '@/lib/format';
import { Acts, type Act } from './acts';
import { DutyCard } from './duty';
import { UnsettledTransfers } from './transfer';
import { CardList, ChequeCard, outHash, weekGroups } from './ui';
import type { Cheque, OutCheque } from './types';

const ACTS: Act[] = [
  { id: 'cheque', href: '#cheques/out/new', label: 'دفعت بشيك', sub: 'لمورد', Icon: PenLine },
  { id: 'transfer', href: '#cheques/out/transfer', label: 'دفعت بتحويل', sub: 'لمورد', Icon: ArrowLeftRight },
  { id: 'duty', href: '#cheques/out/duty', label: 'ضرائب أو كناس', sub: 'بشيك', Icon: Landmark },
];
const PAGE = 60;
const KINDS: [string, string, string][] = [['', 'كل الصادرة', 'كل الأنواع'], ['company', 'شيكات الشركة', 'من الشركة'], ['endorsed', 'شيكات عملاء مظهّرة', 'مظهّرة'], ['transfer', 'تحويلات بنكية', 'تحويلات'], ['duty', 'شيكات ضرائب وكناس', 'ضرائب وكناس']];

// الشيك الصادر في بطاقة الشيك نفسها: المورد مكان العميل، والبنك أو العميل صاحب الشيك في السطر الثاني
function asCard(o: OutCheque): Cheque {
  return {
    id: o.cheque_id || o.id, number: '', customer: o.vendor || 'مورد غير معروف', amount: o.amount, cheque_number: o.cheque_number,
    date: o.date, days: 0, location: o.location, status: { endorsed: 'مظهّر', company: 'من الشركة', transfer: 'تحويل', duty: o.duty && o.duty.state !== 'done' ? 'بانتظار التحقق' : 'ضرائب وكناس' }[o.kind], destination: '', account: '', invoices: '',
    transfer: o.kind === 'transfer' ? o.bank || 'البنك' : undefined,
  };
}

export function OutPage({ me, loc, locOptions, onLoc }: {
  me: Me; loc: string; locOptions: { value: string; label: string }[]; onLoc: (v: string) => void;
}) {
  const cacheKey = 'out:' + me.user.username;
  const [cached] = useState(() => readCache<{ items: OutCheque[] }>(cacheKey));
  const [items, setItems] = useState<OutCheque[] | null>(cached ? cached.data.items : null);
  const [loadedAt, setLoadedAt] = useState(cached ? cached.at : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const q = norm(text);
  const [kind, setKind] = useState('');
  const [sheet, setSheet] = useState(false);
  const [duty, setDuty] = useState<OutCheque | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const busyRef = useRef(false);

  const load = useCallback(async (refresh: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const d = await api<{ items: OutCheque[] }>('/api/m/cheques/out' + (refresh ? '?refresh=1' : ''));
      setItems(d.items);
      setLoadedAt(Date.now());
      setError('');
      writeCache(cacheKey, { items: d.items });
    } catch (e) {
      setItems((old) => { if (old) toast(errText(e), 'err'); else setError(errText(e)); return old; });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [cacheKey]);
  useEffect(() => { load(false); }, [load]);

  const matches = (o: OutCheque) => (!loc || o.location === loc)
    && (!q || norm(o.vendor).includes(q) || norm(o.cheque_number).includes(q) || norm(o.customer).includes(q) || norm(o.duty?.note).includes(q));
  const shownAll = (items || []).filter((o) => matches(o) && (!kind || o.kind === kind));
  const shown = shownAll.slice(0, limit);
  const more = shownAll.length - shown.length;
  const month = (items || []).filter((o) => o.date.slice(0, 7) === todayIso().slice(0, 7));
  const filtered = !!(q || kind || loc);
  const kindDef = KINDS.find(([v]) => v === kind) || KINDS[0];

  return (
    <>
      <PullToRefresh busy={busy} onRefresh={() => load(true)} />
      <Slab>
        <div className="flex min-h-11 items-center gap-3">
          <SlabBack onClick={() => goTo(HOME)} />
          <h1 className="m-0 min-w-0 flex-1 text-2xl font-bold leading-tight">{placeTitle('vendors')}</h1>
        </div>
        <div className="mt-3 flex min-h-11 items-center justify-between gap-3">
          <span className="text-base text-on-dark-muted">{!items ? '' : month.length ? `دُفع هذا الشهر: ${outWord(month)}` : 'لم يُدفع شيء هذا الشهر'}</span>
          <RefreshButton onRed busy={busy} loadedAt={loadedAt} onClick={() => load(true)} />
        </div>
        {items ? <BigAmount value={sum(month)} className="whitespace-nowrap text-right text-4xl leading-tight max-[360px]:text-3xl" /> : null}
        <Acts items={ACTS} />
      </Slab>
      <SearchLine className="mt-4 border-line-strong" label="ابحث في كل ما دُفع" placeholder="ابحث باسم المورد أو الرقم" value={text}
        onChange={(v) => { setText(v); setLimit(PAGE); }} onClose={text ? () => setText('') : undefined} />
      <div className="mt-3 flex gap-2">
        <Segmented label="الموقع" className="min-w-0 flex-[2]" value={loc} options={locOptions} onChange={(v) => { onLoc(v); setLimit(PAGE); }} />
        <FilterButton className="kind-btn max-w-[38%]" label={'تصفية بالنوع: ' + kindDef[1]} value={kindDef[2]} active={!!kind} onClick={() => { if (items) setSheet(true); }} />
      </div>
      {/* المجموع لما صُفّي وحده: مجموع كل ما دُفع منذ البداية لا يفيد */}
      <div className={filtered ? 'mt-3 text-sm text-muted' : 'sr-only'} aria-live="polite">
        {items && filtered ? shownAll.length ? <><span className="font-semibold text-foreground">{outWord(shownAll)}</span> · <Amount value={sum(shownAll)} /></> : 'لا نتائج' : null}
      </div>
      <UnsettledTransfers party="vendor" />
      {error && !items ? <ErrorBox>{error}</ErrorBox> : !items ? <SkeletonList rows={8} /> : (
        <div aria-live="polite">
          {shown.length ? weekGroups(shown).map((g) => (
            <section key={g.title}>
              <h2 className="mb-2 mt-4 flex justify-between gap-3 text-sm font-semibold text-muted"><span>{g.title}</span><span>{outWord(g.items)}</span></h2>
              <CardList>
                {g.items.map((o) => (
                  <ChequeCard key={o.id} c={asCard(o)} o={{
                    link: o.kind !== 'endorsed' || (!!o.cheque_id && can(me, 'cheques')), href: o.kind === 'endorsed' ? undefined : outHash(o.id), onOpen: o.duty ? () => setDuty(o) : undefined, showStatus: !kind || (!!o.duty && o.duty.state !== 'done'), noAge: true,
                    what: o.kind === 'transfer' ? <>تحويل من {o.bank || 'البنك'}</> : undefined,
                    meta: o.kind === 'endorsed' ? (o.customer ? 'من ' + o.customer : 'من عميل') : o.kind === 'company' ? o.bank || null : o.duty ? [o.bank, o.duty.note].filter(Boolean).join('، ') : null,
                  }} />
                ))}
              </CardList>
            </section>
          )) : <div className="mt-3"><Empty>{items.length ? 'لا شيك ولا تحويل يطابق البحث أو التصفية.' : 'لا دفعات لموردين بعد. ما تسجّله في هذا القسم يظهر هنا.'}</Empty></div>}
          {more > 0 ? <Button className="mt-2 w-full py-3" onClick={() => setLimit(limit + PAGE)}>عرض المزيد ({more})</Button> : null}
        </div>
      )}

      {duty ? <DutyCard key={duty.id} c={duty} onClose={(changed) => { setDuty(null); if (changed) load(false); }} /> : null}
      <Sheet open={sheet} onClose={() => setSheet(false)} title="تصفية بالنوع" action={<Button onClick={() => setSheet(false)}>إغلاق</Button>}>
        {items ? KINDS.map(([value, label]) => {
          const list = items.filter((o) => matches(o) && (!value || o.kind === value));
          return (
            <SheetOption key={value || 'all'} selected={value === kind} empty={!list.length} label={label}
              meta={<><span>{list.length ? outWord(list) : 'لا شيء'}</span>{list.length ? <Amount value={sum(list)} /> : null}</>}
              onClick={() => { setSheet(false); if (value !== kind) { setKind(value); setLimit(PAGE); window.scrollTo(0, 0); } }} />
          );
        }) : null}
      </Sheet>
    </>
  );
}
