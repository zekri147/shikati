import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Amount, Ltr, Num } from '@/components/ltr';
import { api, errText } from '@/lib/api';
import { recentParties } from '@/lib/draft';
import { fmtDate, round2 } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Line } from './types';

export type Party = { id: string; name: string };
// الاسم المقروء من صورة الشيك، ومن يطابقه في زوهو. اقتراح فقط: الموظف يلمس من يختار.
export type Suggest = { name: string; list: Party[] };

// بحث واختيار جهة اتصال: عميل أو مورد. البحث في الخادم يستبعد النوع الآخر.
// underline: حقل بخط سفلي كالمبلغ والرقم، في نماذج التسجيل الثلاثة (6/12/2026)
export function PartyPicker({ kind, value, onChange, autoFocus, suggest, underline, searchPath }: {
  kind: 'customer' | 'vendor'; value: Party | null; onChange: (p: Party | null) => void; autoFocus?: boolean; suggest?: Suggest | null; underline?: boolean;
  // بحث قسم آخر بإذنه: «الصندوق» يبحث في عملائه من عنوانه
  searchPath?: string;
}) {
  const isVendor = kind === 'vendor';
  const errId = useId();
  const [q, setQ] = useState('');
  const [list, setList] = useState<Party[] | null>(null);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  // آخر من سجّل لهم على هذا الهاتف: لمسة واحدة دون كتابة. يختفون حين يكتب، أو حين يُقرأ اسم من الصورة
  const [recent] = useState(() => recentParties(kind));

  useEffect(() => {
    const my = ++seq.current;
    if (q.trim().length < 2) { setList(null); setError(''); return; }
    const t = setTimeout(async () => {
      try {
        const data = await api((searchPath || `/api/m/cheques/register/${isVendor ? 'vendors' : 'customers'}`) + '?q=' + encodeURIComponent(q.trim()));
        if (my !== seq.current) return;
        setList(isVendor ? data.vendors : data.customers);
        setError('');
      } catch (e) {
        if (my === seq.current) setError(errText(e));
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q, isVendor, searchPath]);

  // نص البحث يُمسح عند الاختيار، وإلا ظهر الاسم القديم في الحقل حين يُفرَّغ النموذج بعد التسجيل
  const pick = (c: Party) => { onChange(c); setQ(''); setList(null); };

  if (value) {
    return (
      <div className="mt-2 flex items-center justify-between gap-2 border-s-3 border-s-brand bg-brand-tint px-2 py-2">
        <span className="font-semibold">{value.name}</span>
        <Button size="sm" onClick={() => { onChange(null); setQ(''); setList(null); setTimeout(() => input.current?.focus(), 0); }}>تغيير</Button>
      </div>
    );
  }
  return (
    <div data-field={isVendor ? 'المورد' : 'الزبون'}>
      {/* الاسم للقارئ الصوتي: العنوان فوق الحقل نص منفصل، والنص التوضيحي ليس عنواناً */}
      <Input ref={input} type="search" autoComplete="off" enterKeyHint="search" autoFocus={autoFocus}
        aria-label={isVendor ? 'المورد' : 'الزبون'} aria-invalid={error ? true : undefined} aria-describedby={error ? errId : undefined}
        placeholder={isVendor ? 'اكتب جزءاً من اسم المورد' : 'اكتب جزءاً من اسم الزبون'}
        value={q} onChange={(e) => setQ(e.target.value)}
        className={underline ? 'min-h-12 border-0 border-b-2 border-foreground bg-transparent px-0 text-base focus:border-foreground' : undefined} />
      {error ? <p id={errId} role="alert" className="mt-1 text-base text-danger">{error}</p> : null}
      {!list && !suggest && !q && recent.length ? (
        // سطر واحد يُسحب، فيبقى النموذج في شاشة واحدة
        <div className={cn('mt-2 flex gap-2 overflow-x-auto [scrollbar-width:none]', underline && '-mx-4 px-4')} role="group" aria-label={isVendor ? 'آخر الموردين' : 'آخر الزبائن'}>
          {recent.map((c) => (
            <button key={c.id} type="button" onClick={() => pick(c)} className="min-h-11 max-w-[62%] flex-none truncate border border-line-strong bg-surface px-3 text-sm font-semibold text-foreground active:bg-surface-alt"><bdi>{c.name}</bdi></button>
          ))}
        </div>
      ) : null}
      {!list && suggest ? (
        <div className="mt-2">
          <p className="mb-1 text-sm text-muted">الاسم على الشيك: <Ltr className="font-semibold text-foreground">{suggest.name}</Ltr></p>
          {suggest.list.length ? (
            <>
              <p className="mb-1 text-sm text-muted">{suggest.list.length === 1 ? (isVendor ? 'المورد المطابق في زوهو. المسه إن كان هو:' : 'الزبون المطابق في زوهو. المسه إن كان هو:') : (isVendor ? 'موردون قريبون منه في زوهو. اختر الصحيح:' : 'زبائن قريبون منه في زوهو. اختر الصحيح:')}</p>
              <ul className="m-0 list-none border border-line p-0">
                {suggest.list.map((c) => (
                  <li key={c.id} className="border-b border-line last:border-b-0">
                    <button type="button" className="block min-h-11 w-full bg-surface px-3 py-2 text-start text-base active:bg-surface-alt" onClick={() => pick(c)}>{c.name}</button>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="text-sm text-muted">{isVendor ? 'لم أجد مورداً بهذا الاسم في زوهو. ابحث بجزء آخر من اسمه.' : 'لم أجد زبوناً بهذا الاسم في زوهو. ابحث بجزء آخر من اسمه.'}</p>}
        </div>
      ) : null}
      {list ? (
        <ul className="mt-1 list-none border border-line p-0">
          {list.length ? list.map((c) => (
            <li key={c.id} className="border-b border-line last:border-b-0">
              <button type="button" className="block min-h-11 w-full bg-surface px-3 py-2 text-start text-base active:bg-surface-alt" onClick={() => pick(c)}>{c.name}</button>
            </li>
          )) : <li className="px-3 py-2 text-sm text-muted">{isVendor ? 'لا مورد بهذا الاسم.' : 'لا زبون بهذا الاسم.'}</li>}
        </ul>
      ) : null}
    </div>
  );
}

// توزيع المبلغ على فواتير العميل أو المورد
export function AllocList({ lines, emptyText }: { lines: Line[]; emptyText: string }) {
  if (!lines.length) return <p className="text-sm text-muted">{emptyText}</p>;
  return (
    <ul className="m-0 list-none p-0">
      {lines.map((l) => (
        <li key={l.number} className="border-b border-line py-2 text-base last:border-b-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><Num className="font-semibold">{l.number}</Num><Amount value={l.applied} className="font-semibold" /></div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-muted">
            {l.date ? <span>بتاريخ <Num>{fmtDate(l.date)}</Num></span> : <span>دين قبل الفواتير</span>}
            {l.applied < l.balance ? <span>{l.date ? 'يبقى منها' : 'يبقى منه'} <Amount value={round2(l.balance - l.applied)} /></span> : <span>{l.date ? 'تُسدَّد كاملة' : 'يُسدَّد كاملاً'}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}

// صف «عنوان: قيمة». القيمة الفارغة شرطة.
export function KV({ label, children, after }: { label: string; children: React.ReactNode; after?: React.ReactNode }) {
  const empty = children === '' || children === null || children === undefined;
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-3 text-base last:border-b-0">
      <dt className="flex-none text-muted">{label}</dt>
      <dd className="m-0 min-w-0 text-end font-semibold [overflow-wrap:anywhere]">{empty ? <span className="font-normal text-muted">—</span> : children}{after ? <span className="block text-sm font-normal text-muted">{after}</span> : null}</dd>
    </div>
  );
}

// قسم بعنوان: كل أقسام صفحات التفاصيل والنماذج، على الصفحة نفسها دون بطاقة. innerRef لمن يحتاج التمرير إليه
export function Block({ title, children, className, id, innerRef }: { title: React.ReactNode; children: React.ReactNode; className?: string; id?: string; innerRef?: React.Ref<HTMLElement> }) {
  return (
    <section id={id} ref={innerRef} className={'scroll-mt-16 ' + (className || '')}>
      <h2 className="m-0 mb-1 text-xl font-bold">{title}</h2>
      {children}
    </section>
  );
}
