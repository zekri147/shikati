// «أودعت» (ميداني 2.0): البنك في الرأس (AGB أو الرستمية)، ثم رقم واحد كبير، ثم يلمس ما أودعه، ثم يسحب للتأكيد.
// الموظف يرى ما في عهدته، والمدير كل ما في الحوزة. إيداع شيك الرستمية تسليمه في الجزائر أو قسنطينة، لحامله وحده.
import { useState } from 'react';
import { FilterButton } from '@/components/search';
import { Hero, PlainList } from '@/components/plain';
import { Amount, Num } from '@/components/ltr';
import { Empty, RefreshButton, ScreenHead } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/datefield';
import { Sheet } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { chequeWord, longDate, sum, todayIso } from '@/lib/format';
import { useFixedBottom } from '@/lib/layout';
import { haptic } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { inHandOf } from './alerts';
import { byCustody, CUSTODY_FILTERS, heldByMe } from './custody';
import { CustodySheet } from './givepage';
import { RECIPIENTS, SlideConfirm } from './deposit';
import { LATE_DAYS } from './late';
import { canPick, isRost, MAX_BATCH, whyNotHeld } from './rules';
import { ListPage, matches, PickBar, type Screen } from './screen';
import { ChequeRow } from './ui';
import type { Cheque } from './types';

export function DepositPage({ x }: { x: Screen }) {
  const { data, isAdmin, picks, leaving, gone, keep: { dest, rostTo, custody, loc } } = x;
  const [q, setQ] = useState('');
  // التاريخ يعود إلى اليوم في كل زيارة: لا تاريخ قديم مخفي
  const [date, setDate] = useState(todayIso);
  const [dateSheet, setDateSheet] = useState(false);
  const [custodySheet, setCustodySheet] = useState(false);
  const today = todayIso();

  // أدوات التصفية للمدير، ولمن معه شيكات كثيرة. ودونها لا تصفية خفية
  const tools = isAdmin || (data ? inHandOf(data).filter(heldByMe).length : 0) > 8;
  const fits = (c: Cheque) => !tools || matches(c, loc, q);
  const held = (items: Cheque[]) => items.filter((c) => fits(c) && (isAdmin ? byCustody(c.custody, custody) : heldByMe(c)) && !gone.has(c.id));
  const agb = data ? held(data.agb_in_hand.items) : [];
  const rost = data ? held(data.rostomia_in_hand.items) : [];
  const main = dest === 'rost' ? rost : agb;
  // ما أُودع اليوم: من تاريخ الإيداع في زوهو، فيشمل ما أودعته دالة رسائل البنك أيضاً
  const doneToday = (data?.all || []).filter((c) => fits(c) && !c.transfer && c.deposit_date && c.deposit_date.slice(0, 10) === today);
  const lateCount = main.filter((c) => c.days > LATE_DAYS).length;

  // ——— المحدد ———
  const sel = picks.inHand;
  const selRost = sel.length > 0 && sel.every(isRost);
  // AGB يُودَع في البنك، والرستمية تُسلَّم في الجزائر أو قسنطينة: لا يجتمعان في إيداع واحد
  const selMixed = sel.some(isRost) && !selRost;
  // أحدث تاريخ استلام بين المحدد: تاريخ الإيداع لا يسبقه
  const latest = sel.map((c) => String(c.date || '').slice(0, 10)).sort().pop() || '';
  const dateText = date === today ? 'اليوم' : longDate(date);
  useFixedBottom(selRost ? 208 : 148, sel.length > 0);

  // يُحدَّد ما في عهدتي (وللمدير أي شيك)، دون قفل ولا تسليم معلّق. تسليم الرستمية لحاملها وحده، والخادم يرفض غيره
  const pickable = main.filter((c) => !c.lock && canPick(c, isAdmin));
  const allOn = pickable.length > 0 && pickable.slice(0, MAX_BATCH).every((c) => picks.has(c.id));
  const selectAll = () => {
    haptic();
    if (allOn) { picks.clear(); return; }
    if (pickable.length > MAX_BATCH) toast(`حُدّد أقدم ${MAX_BATCH} شيكاً، وهو الحد في المرة الواحدة.`, 'warn');
    picks.set(pickable.slice(0, MAX_BATCH));
  };

  // تحقق قبل السحب، كما كانت بطاقة التأكيد تفعل
  function start() {
    const why = !x.fresh ? (x.busy ? 'انتظر لحظة حتى يكتمل التحديث، ثم أودع.' : 'البيانات قديمة. حدّث الشاشة أولاً، ثم أودع.')
      : selMixed ? 'للإيداع حدّد شيكات AGB وحدها أو شيكات الرستمية وحدها.'
        : selRost && sel.some((c) => !heldByMe(c)) ? 'شيكات الرستمية يسلّمها حاملها وحده. خذها في عهدتك أولاً من صفحتها.'
          : selRost && !rostTo ? 'اختر أين سلّمت الشيكات: في الجزائر أو قسنطينة.'
            : latest && date < latest ? `تاريخ ${selRost ? 'التسليم' : 'الإيداع'} قبل تاريخ استلام أحد الشيكات. غيّره.` : '';
    if (why) { toast(why, 'warn'); return; }
    x.start({ kind: 'deposit', items: sel, date, to: selRost ? rostTo : '' });
  }

  // الرأس: العنوان واختيار البنك، ثم رقم واحد كبير: مجموع المحدد، أو مجموع القائمة باهتاً قبل التحديد
  const head = data ? (
    <>
      <ScreenHead title="أودعت" up="cheques" />
      <Segmented label="الوجهة" className="mt-4" value={dest} onChange={(v) => { if (v !== dest) { x.put({ dest: v }); picks.clear(); } }}
        options={[{ value: '' as const, label: 'بنك AGB' }, { value: 'rost' as const, label: <>الرستمية{rost.length ? <> <Num>{String(rost.length)}</Num></> : null}</> }]} />
      <Hero end={<RefreshButton busy={x.busy} loadedAt={x.loadedAt} onClick={() => x.load(true)} />} value={sel.length ? sum(sel) : sum(main.filter((c) => !leaving.has(c.id)))} className={cn(!sel.length && 'text-muted')}
        label={<>{sel.length
            ? <>{dest === 'rost' ? 'ستسلّم' : 'ستودِع'} {dateText}: {chequeWord(sel.length)}</>
            : <>{dest === 'rost' ? 'للرستمية' : 'لبنك AGB'}{tools && loc ? `، ${loc}` : ''}: {main.length ? chequeWord(main.length) : 'لا شيكات'}</>}</>}>
        <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted">
          {lateCount ? <span className="font-semibold text-danger">{chequeWord(lateCount)} {lateCount === 1 ? 'متأخر' : lateCount === 2 ? 'متأخران' : 'متأخرة'}</span> : null}
          <span>{doneToday.length ? <>أُودع اليوم <span className="font-semibold text-foreground">{doneToday.length}</span> · <Amount value={sum(doneToday)} /></> : 'لم يُودَع شيء اليوم بعد'}</span>
        </div>
      </Hero>
    </>
  ) : <ScreenHead title="أودعت" up="cheques" />;

  const custodyLabel = (CUSTODY_FILTERS.find(([v]) => v === custody) || CUSTODY_FILTERS[0])[1];
  const listTitle = !isAdmin ? 'المس ما أودعته' : custody === 'mine' ? 'في عهدتك' : custody === 'others' ? 'عند غيرك' : custody === 'none' ? 'عهدتها غير محددة' : 'في الحوزة';
  return (
    <>
      <ListPage x={x} title="أودعت" head={head} rows={5} onSearch={tools ? setQ : undefined}
        filter={isAdmin ? <FilterButton className="custody-btn max-w-[38%]" label={'تصفية بالعهدة: ' + custodyLabel} value={custodyLabel} active={!!custody} onClick={() => { if (data) setCustodySheet(true); }} /> : null}>
        <section className="mt-6">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <h2 className="m-0 text-xl font-bold">{listTitle}</h2>
            {pickable.length > 1 ? <Button variant="ghost" className="-me-2 px-2 text-sm font-semibold text-danger" onClick={selectAll}>{allOn ? 'ألغِ التحديد' : 'حدّد الكل'}</Button> : null}
          </div>
          {main.length ? (
            <PlainList>
              {main.map((c) => {
                const ok = canPick(c, isAdmin);
                const why = ok ? '' : whyNotHeld(c);
                return <ChequeRow key={c.id} c={c} pick={picks.toggle} off={!ok || !!c.lock} on={picks.has(c.id)} leaving={leaving.has(c.id)} holder={isAdmin}
                  reasons={why ? [{ tone: 'info', text: why }] : undefined} />;
              })}
            </PlainList>
          ) : <Empty>{tools && (q || loc) ? 'لا شيك يطابق البحث أو الموقع.'
            : !isAdmin ? (dest === 'rost' ? 'لا شيكات للرستمية معك.' : 'لا شيكات لبنك AGB معك. الشيك الذي في يدك ولا يظهر هنا: ابحث عنه في «من الزبائن»، وافتحه، ثم المس «هو في عهدتي».')
              : dest === 'rost' ? 'لا شيكات للرستمية في الحوزة بهذا الاختيار.'
                : custody ? 'لا شيكات لبنك AGB بهذه العهدة. لرؤية كل الشيكات اختر «كل العهد».'
                  : 'لا شيكات تنتظر الإيداع في بنك AGB.'}</Empty>}
          {dest === 'rost' && data?.can_deposit && main.length ? <p className="m-0 mt-2 text-sm text-muted">إيداعها تسليمها في الجزائر أو قسنطينة. حدّد ما سلّمته منها، ثم اختر المكان واسحب.</p> : null}
        </section>
      </ListPage>

      {/* شريط السحب: التاريخ، ومكان الرستمية، ثم السحب للتأكيد */}
      {sel.length ? (
        <PickBar>
          <div className="flex items-center gap-1">
            {data?.can_deposit ? (
              <button type="button" onClick={() => setDateSheet(true)}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-start text-base active:bg-surface-alt"
                aria-label={`تاريخ ${selRost ? 'التسليم' : 'الإيداع'}: ${dateText}. المس لتغييره`}>
                <span className="text-muted">{selRost ? 'سُلّم' : 'أُودع'}</span>
                <span className="truncate font-semibold underline decoration-line-strong underline-offset-4">{dateText}</span>
              </button>
            ) : <span className="min-w-0 flex-1 text-sm">المحدد: <span className="font-semibold">{chequeWord(sel.length)}</span></span>}
            <Button variant="ghost" className="-me-1 min-w-11 px-2 text-sm text-muted" onClick={picks.clear}>إلغاء</Button>
          </div>
          {data?.can_deposit && selRost ? (
            <div role="radiogroup" aria-label="مكان التسليم" className="grid grid-cols-2 gap-2">
              {RECIPIENTS.map((r) => (
                <button key={r.value} type="button" role="radio" aria-checked={rostTo === r.value} onClick={() => { haptic(); x.put({ rostTo: r.value }); }}
                  className={cn('min-h-11 text-base font-semibold', rostTo === r.value ? 'cut-xs bg-selected text-selected-ink' : 'bg-tile text-foreground active:bg-chip-off')}>
                  سُلّم في {r.label}
                </button>
              ))}
            </div>
          ) : null}
          {data?.can_deposit ? (
            <SlideConfirm label={`اسحب لتأكيد ${selRost ? 'تسليم' : 'إيداع'} ${sel.length === 1 ? 'الشيك' : chequeWord(sel.length, true)}`}
              disabled={!x.fresh || selMixed || (selRost && !rostTo)} onConfirm={start} onBlocked={start} />
          ) : null}
        </PickBar>
      ) : null}

      <Sheet open={dateSheet} onClose={() => setDateSheet(false)} title={selRost ? 'تاريخ التسليم' : 'تاريخ الإيداع'} action={<Button onClick={() => setDateSheet(false)}>تم</Button>}>
        <div className="px-4 pb-2 pt-1">
          <DateField label={selRost ? 'متى سلّمتها؟' : 'متى أودعتها؟'} value={date} onChange={(v) => setDate(v || todayIso())} min={latest || undefined} max={today} />
        </div>
      </Sheet>
      <CustodySheet open={custodySheet} onClose={() => setCustodySheet(false)} value={custody} where=" لبنك AGB" items={(data?.agb_in_hand.items || []).filter(fits)}
        onPick={(v) => { picks.clear(); x.put({ custody: v }); }} />
    </>
  );
}
