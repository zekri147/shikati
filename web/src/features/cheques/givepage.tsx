// «سلّمت لزميل»: في قاعدة التطبيق وحدها، ويبقى الشيك في عهدة من سلّمه حتى يؤكد المستلم.
// جواب ما سُلّم إليّ، وما سلّمته وينتظر المستلم، في شاشة القسم (home.tsx).
import { useState } from 'react';
import { FilterButton } from '@/components/search';
import { PlainHead, PlainList } from '@/components/plain';
import { Amount } from '@/components/ltr';
import { Empty } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { chequeWord, sum } from '@/lib/format';
import { useFixedBottom } from '@/lib/layout';
import { inHandOf } from './alerts';
import { byCustody, CUSTODY_FILTERS, heldByMe } from './custody';
import { canPick, inTransit } from './rules';
import { ListPage, matches, PickBar, PickSum, type Screen } from './screen';
import { ChequeRow } from './ui';
import type { Cheque } from './types';

export function GivePage({ x }: { x: Screen }) {
  const { data, isAdmin, picks, keep: { hand, loc } } = x;
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState(false);
  const all = data ? inHandOf(data) : [];
  const tools = isAdmin || all.filter(heldByMe).length > 8;
  const free = all.filter((c) => !inTransit(c) && (!tools || matches(c, loc, q)));
  const mine = free.filter((c) => (isAdmin ? byCustody(c.custody, hand) : heldByMe(c))).sort((a, b) => b.days - a.days);
  const handLabel = CUSTODY_FILTERS.find(([v]) => v === hand)?.[1] || '';
  const listTitle = !isAdmin ? 'المس ما سلّمته' : hand === 'mine' ? 'في عهدتك' : handLabel || 'في الحوزة';
  const sel = picks.inHand;
  useFixedBottom(128, sel.length > 0);
  return (
    <>
      <ListPage x={x} title="سلّمت لزميل" onSearch={tools ? setQ : undefined}
        hero={{ label: mine.length ? isAdmin ? `${listTitle}: ${chequeWord(mine.length)}` : `معك ${chequeWord(mine.length)}` : 'لا شيكات للتسليم', value: mine.length ? sum(mine) : null }}
        filter={isAdmin ? <FilterButton className="hand-btn max-w-[38%]" label="تصفية بالعهدة" value={handLabel} active={hand !== 'mine'} onClick={() => { if (data) setSheet(true); }} /> : null}>
        <section className="mt-6">
          <PlainHead title="المس ما سلّمته" />
          {mine.length ? (
            <>
              <p className="mb-1 mt-0 text-sm text-muted">ثم اختر الزميل في الأسفل. تبقى في عهدتك حتى يؤكد استلامها.</p>
              <PlainList>{mine.map((c) => <ChequeRow key={c.id} c={c} pick={picks.toggle} off={!!c.lock || !canPick(c, isAdmin)} on={picks.has(c.id)} holder={isAdmin} />)}</PlainList>
            </>
          ) : <Empty>{tools && (q || loc) ? 'لا شيك يطابق البحث أو الموقع.' : 'لا شيكات لتسلّمها. الشيك الذي تسجّله يدخل عهدتك، وكذلك ما تؤكد استلامه.'}</Empty>}
        </section>
      </ListPage>
      {sel.length ? (
        <PickBar>
          <PickSum label={`للتسليم: ${chequeWord(sel.length)}`} items={sel} onClear={picks.clear} />
          {/* يؤكده المستلم، وقبل ذلك لا يُودَع الشيك */}
          <Button variant="primary" className="w-full" blocked={!x.fresh} onClick={() => {
            if (!x.fresh) { toast(x.busy ? 'انتظر لحظة حتى يكتمل التحديث.' : 'البيانات قديمة. حدّث الشاشة أولاً.', 'warn'); return; }
            x.start({ kind: 'give', items: sel });
          }}>سلّمها لزميل</Button>
        </PickBar>
      ) : null}
      <CustodySheet open={sheet} onClose={() => setSheet(false)} value={hand} items={free} onPick={(v) => { picks.clear(); x.put({ hand: v }); }} />
    </>
  );
}

// تصفية المدير بالعهدة، في الإيداع وفي التسليم. items: ما تُعدّ منه كل عهدة
export function CustodySheet({ open, onClose, value, where = '', items, onPick }: {
  open: boolean; onClose: () => void; value: string; where?: string; items: Cheque[]; onPick: (v: string) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="تصفية بالعهدة" action={<Button onClick={onClose}>إغلاق</Button>}>
      {CUSTODY_FILTERS.map(([v, label]) => {
        const some = items.filter((c) => byCustody(c.custody, v));
        return (
          <SheetOption key={v || 'all'} selected={v === value} empty={!some.length} label={label}
            meta={<><span>{(some.length ? chequeWord(some.length) : 'لا شيكات') + where}</span>{some.length ? <Amount value={sum(some)} /> : null}</>}
            onClick={() => { onClose(); onPick(v); window.scrollTo(0, 0); }} />
        );
      })}
    </Sheet>
  );
}
