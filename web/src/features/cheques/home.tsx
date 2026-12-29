// قسم «من الزبائن»: شاشة واحدة لما وصل من الزبائن، شيكات وتحويلات (28/12/2026، بقرار ZEKRI. وكانت التحويلات في قسم وحدها).
// الموظف: ما معه ومجموعه، ثم «وصلني شيك» و«وصلني تحويل» و«أودعت» و«سلّمت»، ثم البحث، ثم ما ينتظر جوابه، ثم شيكاته حسب وجهتها، ثم آخر التحويلات.
// المدير: ما لم يُودَع بعد، والأزرار نفسها، ثم ما يحتاج قراره، ثم من يحمل الشيكات، ثم ما في البنك، ثم آخر التحويلات.
// من فُتح له أحد النوعين وحده (شيكات أو تحويلات) لا يرى من الآخر شيئاً، والخادم يحذفه من البيانات.
// البحث (#cheques/all) من الشاشة نفسها: خانته لا تتغير، ويظهر تحتها كل ما وصل بدل الأقسام.
import { useState } from 'react';
import { ArrowDownToLine, ArrowRightLeft, ChevronLeft, Landmark, ReceiptText } from 'lucide-react';
import { Amount, BigAmount } from '@/components/ltr';
import { SearchLine } from '@/components/search';
import { Empty, ErrorBox, RefreshButton, SkeletonList, Slab, SlabBack } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { goTo } from '@/lib/hash';
import type { Me, SectionId } from '@/lib/api';
import { can, HOME, placeTitle } from '@/lib/places';
import { chequeWord, fmtAmount, sum, transferWord } from '@/lib/format';
import { Acts, type Act } from './acts';
import { inHandOf, isLate, needsOf, type Reason } from './alerts';
import { heldByMe, IncomingSection } from './custody';
import { UnsettledTransfers } from './transfer';
import { CardList, ChequeCard, detailHash, LateMark } from './ui';
import { COLLECT_LATE_DAYS, LATE_DAYS } from './late';
import type { Cheque, ChequesData } from './types';

const ACTS: (Act & { needs: SectionId })[] = [
  { id: 'new', needs: 'cheques', href: '#cheques/new', label: 'وصلني شيك', sub: 'من زبون', Icon: ReceiptText },
  { id: 'transfer', needs: 'transfers', href: '#cheques/transfer', label: 'وصلني تحويل', sub: 'من زبون', Icon: ArrowDownToLine },
  { id: 'deposit', needs: 'cheques', href: '#cheques/deposit', label: 'أودعت', sub: 'شيكات في البنك', Icon: Landmark },
  { id: 'give', needs: 'cheques', href: '#cheques/give', label: 'سلّمت', sub: 'شيكات لزميل', Icon: ArrowRightLeft },
];

// الشيك بلا حامل معروف: مفتاحه في العنوان
export const NO_HOLDER = '-';
export const holderKey = (c: Cheque) => c.custody?.holder || NO_HOLDER;
export const byHash = (key: string) => '#cheques/by/' + encodeURIComponent(key);

// total: مجموع القائمة بجانب عددها، فيعرف من يذهب إلى البنك كم سيودع. لشيك واحد يكفي مبلغه تحته
function Heading({ title, count, total, word = chequeWord }: { title: string; count?: number; total?: number; word?: (n: number) => string }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <h2 className="m-0 text-base font-bold">{title}</h2>
      {count ? <span className="flex flex-wrap items-baseline justify-end gap-x-2 text-sm text-muted"><span className="whitespace-nowrap">{word(count)}</span>
        {total && count > 1 ? <Amount value={total} className="whitespace-nowrap font-display text-base font-semibold text-foreground" /> : null}</span> : null}
    </div>
  );
}

// قائمة شيكات تحت عنوانها. الطويلة تُقصّ، والباقي بلمسة
const SHORT = 6;
function Group({ title, items, reasons, showStatus, total }: { title?: string; items: Cheque[]; reasons?: Map<string, Reason[]>; showStatus?: boolean; total?: boolean }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = all || items.length <= SHORT + 1 ? items : items.slice(0, SHORT);
  return (
    <section className={title ? 'mt-6' : 'mt-2'}>
      {title ? <Heading title={title} count={items.length} total={total ? sum(items) : undefined} /> : null}
      <CardList className="!gap-px">
        {shown.map((c) => <ChequeCard key={c.id} c={c} o={{ link: true, simple: true, showStatus: showStatus && c.status !== 'في الحوزة', noAge: showStatus, reasons: reasons?.get(c.id) }} />)}
      </CardList>
      {shown.length < items.length ? <Button className="mt-2 w-full" onClick={() => setAll(true)}>عرض الباقي ({items.length - shown.length})</Button> : null}
    </section>
  );
}

// سطر يفتح قائمة: حامل شيكات، أو البنك
function Row({ href, title, sub, items, late, lateText }: { href: string; title: string; sub: string; items: Cheque[]; late: number; lateText: [string, string] }) {
  const lateLabel = `${late} ${lateText[late === 1 ? 0 : 1]}`;
  return (
    <li>
      <a href={href} aria-label={`${title}، ${sub}، ${fmtAmount(sum(items))}${late ? `، ${lateLabel}` : ''}`}
        className="flex min-h-[60px] items-center gap-3 bg-surface px-4 py-2 text-foreground no-underline active:bg-surface-alt">
        <span className="flex min-w-0 flex-1 flex-col leading-snug">
          <span className="text-base font-semibold [overflow-wrap:anywhere]"><bdi>{title}</bdi></span>
          <span className="text-sm text-muted">{sub}</span>
        </span>
        <span className="flex flex-none flex-col items-end leading-snug">
          <Amount value={sum(items)} className="whitespace-nowrap font-display text-base font-semibold" />
          {late ? <LateMark days={LATE_DAYS + 1} text={lateLabel} /> : null}
        </span>
        <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />
      </a>
    </li>
  );
}

export function ChequesHome({ me, data, transfers, isAdmin, gone, error, busy, at, onRefresh, onChanged, text, onText, searching, children }: {
  me: Me; data: ChequesData | null; transfers: Cheque[]; isAdmin: boolean; gone: Set<string>; error: string; busy: boolean; at: number; onRefresh: () => void; onChanged: () => void;
  // البحث: النص، وأدوات التصفية والنتائج (children) حين يكون مفتوحاً
  text: string; onText: (v: string) => void; searching: boolean; children: React.ReactNode;
}) {
  const inHand = data ? inHandOf(data).filter((c) => !gone.has(c.id) && c.lock !== 'done') : [];
  const mine = inHand.filter(heldByMe);
  const head = isAdmin ? inHand : mine;
  const hasCheques = can(me, 'cheques');
  const hasTransfers = can(me, 'transfers');
  // اللمس أو الكتابة يفتح البحث، والرجوع يغلقه. لا يفتحه المرور بلوحة المفاتيح
  const openSearch = () => { if (!searching) location.hash = '#cheques/all'; };
  return (
    <>
      {searching ? null : (
        <Slab key="head">
          <div className="flex min-h-11 items-center gap-3">
            <SlabBack onClick={() => goTo(HOME)} />
            <h1 className="m-0 min-w-0 flex-1 text-2xl font-bold leading-tight">{placeTitle('cheques')}</h1>
          </div>
          <div className="mt-3 flex min-h-11 items-center justify-between gap-3">
            <span className="text-base text-on-dark-muted">{!data || !hasCheques ? '' : isAdmin ? (head.length ? `لم يُودَع بعد: ${chequeWord(head.length)}` : 'لا شيكات تنتظر الإيداع')
              : head.length ? `معك الآن: ${chequeWord(head.length)}` : 'لا شيكات معك الآن'}</span>
            <RefreshButton onRed busy={busy} loadedAt={at} onClick={onRefresh} />
          </div>
          {data && hasCheques ? <BigAmount value={sum(head)} className="whitespace-nowrap text-right text-4xl leading-tight max-[360px]:text-3xl" /> : null}
          <Acts items={ACTS.filter((a) => can(me, a.needs))} />
        </Slab>
      )}
      <SearchLine key="search" className={searching ? 'border-foreground' : 'mt-4 border-line-strong'} label="ابحث في كل ما وصل من الزبائن" placeholder="ابحث باسم الزبون أو الرقم"
        value={text} onChange={onText} onOpen={openSearch} onClose={searching ? () => goTo('#cheques') : undefined} />
      {!data ? (error ? <ErrorBox key="err">{error}</ErrorBox> : <SkeletonList key="wait" rows={6} />)
        : searching ? <div key="found">{children}</div>
          : (
            <div key="body">
              {!hasCheques ? null : isAdmin ? <Manager data={data} inHand={inHand} gone={gone} onChanged={onChanged} />
                : <Mine data={data} inHand={inHand} mine={mine} gone={gone} onChanged={onChanged} />}
              {hasTransfers ? <LatestTransfers items={transfers.filter((c) => !gone.has(c.id))} /> : null}
            </div>
          )}
    </>
  );
}

// التحويلات في آخر الشاشة: لا عمل فيها للموظف، والأحدث يكفي. والباقي بلمسة، وفيه تحصيل المدير
const LATEST = 3;
function LatestTransfers({ items }: { items: Cheque[] }) {
  return (
    <>
      <UnsettledTransfers party="customer" />
      <section className="mt-6">
        <Heading title="آخر التحويلات" count={items.length} word={transferWord} />
        {items.length ? (
          <CardList className="!gap-px">
            {items.slice(0, LATEST).map((c) => <ChequeCard key={c.id} c={c} o={{ link: true, showStatus: true, noAge: true }} />)}
          </CardList>
        ) : <Empty>لا تحويلات بنكية من الزبائن بعد.</Empty>}
        {items.length > LATEST ? <Button asChild className="mt-2 w-full"><a href="#cheques/transfers" data-op="transfers">كل التحويلات</a></Button> : null}
      </section>
    </>
  );
}

const incomingOf = (d: ChequesData) => d.all.filter((c) => c.custody?.incoming);

function Mine({ data, inHand, mine, gone, onChanged }: { data: ChequesData; inHand: Cheque[]; mine: Cheque[]; gone: Set<string>; onChanged: () => void }) {
  const needs = needsOf(data, false);
  const reasons = new Map(needs.map((x) => [x.c.id, x.reasons]));
  const shown = new Set(mine.map((c) => c.id));
  const oldest = (items: Cheque[]) => [...items].sort((a, b) => b.days - a.days);
  const to = (d: string) => oldest(mine.filter((c) => c.destination === d));
  const noDest = oldest(mine.filter((c) => c.destination !== 'ELONAC' && c.destination !== 'ROSTOMIA'));
  const outgoing = inHand.filter((c) => c.custody?.outgoing);
  // «تحصيل متأخر» على الشيك نفسه. الرستمية لا تتحوّل إلى «محصّل» في زوهو، فلا تنتظر
  const inBank = data.agb_pending_collection.items.filter((c) => c.by_me && !c.transfer && !reasons.has(c.id));
  const rest = needs.filter((x) => !shown.has(x.c.id) && !gone.has(x.c.id)).map((x) => x.c);
  const incoming = incomingOf(data);
  const empty = !mine.length && !outgoing.length && !inBank.length && !rest.length && !incoming.length;
  return (
    <>
      <IncomingSection items={incoming} onChanged={onChanged} />
      <Group title="تابعها" items={rest} reasons={reasons} showStatus />
      <Group total title="معك، إلى بنك AGB" items={to('ELONAC')} reasons={reasons} />
      <Group total title="معك، للرستمية" items={to('ROSTOMIA')} reasons={reasons} />
      <Group total title="معك، وينتظر المدير تحديد وجهتها" items={noDest} reasons={reasons} />
      <Group total title="سلّمتها وتنتظر جواب المستلم" items={outgoing} reasons={new Map(outgoing.map((c) => [c.id, [{ tone: 'info', text: `عند ${c.custody?.to}، ولم يؤكد استلامه بعد.` }]]))} />
      <Group total title="أودعتها وتنتظر البنك" items={inBank} />
      {empty ? <div className="mt-4"><Empty>لا شيكات معك. حين تستلم شيكاً من زبون المس «وصلني شيك» في الأعلى.</Empty></div> : null}
      {inHand.some((c) => holderKey(c) === NO_HOLDER && !c.custody?.to) ? <p className="mb-0 mt-6 text-sm text-muted">شيك في يدك ولا تراه هنا؟ ابحث عنه في الأعلى، وافتحه، ثم المس «هو في عهدتي».</p> : null}
    </>
  );
}

function Manager({ data, inHand, gone, onChanged }: { data: ChequesData; inHand: Cheque[]; gone: Set<string>; onChanged: () => void }) {
  const needs = needsOf(data, true).filter((x) => !gone.has(x.c.id));
  const noDest = data.no_destination.items;
  const holders = new Map<string, Cheque[]>();
  for (const c of inHand) { const k = holderKey(c); holders.set(k, [...(holders.get(k) || []), c]); }
  // أنت أولاً، ثم الأكثر مبلغاً، وغير المحدد آخراً
  const rank = (k: string, items: Cheque[]) => (items[0].custody?.mine ? 0 : k === NO_HOLDER ? 2 : 1);
  const people = [...holders].sort((a, b) => rank(...a) - rank(...b) || sum(b[1]) - sum(a[1]));
  const bank = data.agb_pending_collection.items.filter((c) => !c.transfer && !gone.has(c.id));
  const wires = data.agb_pending_collection.items.filter((c) => c.transfer && !gone.has(c.id));
  const slow = (items: Cheque[]) => items.filter((c) => (c.deposit_days || 0) > COLLECT_LATE_DAYS).length;
  return (
    <>
      <IncomingSection items={incomingOf(data)} onChanged={onChanged} />
      {noDest.length ? (
        <section className="mt-6">
          <Heading title="يحتاج قرارك" />
          <div className="border-s-4 border-warning bg-surface px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <span className="text-base font-semibold leading-snug">{noDest.length === 1 ? 'شيك دون وجهة' : `${chequeWord(noDest.length)} دون وجهة`}</span>
              <Amount value={sum(noDest)} className="whitespace-nowrap font-display text-base font-semibold" />
            </div>
            {noDest.length === 1 ? <p className="m-0 mt-1 text-sm text-muted [overflow-wrap:anywhere]"><bdi>{noDest[0].customer}</bdi></p> : null}
            <Button asChild variant="primary" className="mt-3 w-full"><a href={noDest.length === 1 ? detailHash(noDest[0].id) : '#cheques/nodest'} data-op="nodest">حدّد الوجهة</a></Button>
          </div>
        </section>
      ) : null}
      <Group title={noDest.length ? undefined : 'يحتاج قرارك'} items={needs.map((x) => x.c)} reasons={new Map(needs.map((x) => [x.c.id, x.reasons]))} showStatus />
      {people.length ? (
        <section className="mt-6">
          <Heading title="من يحمل الشيكات" />
          <ul className="m-0 flex list-none flex-col gap-px p-0">
            {people.map(([k, items]) => <Row key={k} href={byHash(k)} title={items[0].custody?.mine ? 'معك' : k === NO_HOLDER ? 'حاملها غير محدد' : k} sub={chequeWord(items.length)} items={items} late={items.filter(isLate).length} lateText={['متأخر', 'متأخرة']} />)}
          </ul>
        </section>
      ) : null}
      {bank.length || wires.length ? (
        <section className="mt-6">
          <Heading title="في البنك بانتظار التحصيل" />
          <ul className="m-0 flex list-none flex-col gap-px p-0">
            {bank.length ? <Row href="#cheques/bank" title="شيكات بنك AGB" sub={chequeWord(bank.length)} items={bank} late={slow(bank)} lateText={['تحصيله متأخر', 'تحصيلها متأخر']} /> : null}
            {wires.length ? <Row href="#cheques/transfers" title="تحويلات بنكية" sub={transferWord(wires.length)} items={wires} late={slow(wires)} lateText={['تحصيله متأخر', 'تحصيلها متأخر']} /> : null}
          </ul>
        </section>
      ) : null}
      {!needs.length && !noDest.length && !people.length && !bank.length && !wires.length ? <div className="mt-4"><Empty>لا شيكات في الحوزة ولا في البنك.</Empty></div> : null}
    </>
  );
}
