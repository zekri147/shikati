// اختيار من لوحة سفلية، بخط سفلي كباقي حقول التسجيل: الصندوق في التسليم، والنوع والسيارة في المصروف
import { Fragment, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

// فوق هذا العدد تظهر خانة البحث. وما له group يأتي تحت عنوان مجموعته، وhint سطر يشرحه تحت اسمه
const SEARCH_FROM = 15;

export function PickField<T extends { id: string; title: string; group?: string; hint?: string | null }>({ label, value, options, placeholder, empty, foot, meta, onChange }: {
  label: string; value: T | null; options: T[]; placeholder: string; empty?: string; foot?: string; meta?: (o: T) => React.ReactNode; onChange: (o: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const close = () => { setOpen(false); setQ(''); };
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((o) => words.every((w) => `${o.title} ${o.group || ''} ${o.hint || ''}`.toLowerCase().includes(w)));
  return (
    <div data-field={label}>
      <span className="block text-sm text-muted">{label}</span>
      <button type="button" data-pick={label} aria-label={`${label}: ${value?.title || placeholder}`} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-between gap-3 border-b-2 border-foreground text-start text-base active:bg-surface-alt">
        {value ? <span className="py-1.5 text-right font-semibold leading-snug"><bdi>{value.title}</bdi></span> : <span className="text-muted">{placeholder}</span>}
        <ChevronDown aria-hidden className="size-5 flex-none text-soft" />
      </button>
      {value?.hint ? <p className="mb-0 mt-1 text-sm text-muted">{value.hint}</p> : null}
      <Sheet open={open} onClose={close} title={label} action={<Button variant="ghost" onClick={close}>إغلاق</Button>}>
        {options.length >= SEARCH_FROM ? (
          <div className="px-4 pb-2">
            <input type="search" dir={q ? 'auto' : 'rtl'} autoComplete="off" aria-label="ابحث بالاسم" placeholder="ابحث بالاسم" value={q} onChange={(e) => setQ(e.target.value)}
              className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4" />
          </div>
        ) : null}
        {shown.map((o, i) => (
          <Fragment key={o.id}>
            {o.group && o.group !== shown[i - 1]?.group ? <h3 className="m-0 px-4 pb-1 pt-5 text-sm font-semibold text-muted">{o.group}</h3> : null}
            <SheetOption selected={o.id === value?.id} label={<span className="min-w-0"><bdi className="block text-right [overflow-wrap:anywhere]">{o.title}</bdi>{o.hint ? <span className={cn('block text-sm font-normal', o.id === value?.id ? 'text-selected-ink' : 'text-muted')}>{o.hint}</span> : null}</span>} meta={meta?.(o)} onClick={() => { onChange(o); close(); }} />
          </Fragment>
        ))}
        {options.length && !shown.length ? <p className="px-4 text-base text-muted">لا اسم يطابق البحث.</p> : null}
        {options.length ? foot ? <p className="px-4 text-sm text-muted">{foot}</p> : null : <p className="px-4 text-base text-muted">{empty}</p>}
      </Sheet>
    </div>
  );
}
