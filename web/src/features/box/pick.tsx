// اختيار من لوحة سفلية، بخط سفلي كباقي حقول التسجيل: الصندوق في التسليم، والنوع والسيارة في المصروف
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetOption } from '@/components/ui/dialog';

export function PickField<T extends { id: string; title: string }>({ label, value, options, placeholder, empty, foot, meta, onChange }: {
  label: string; value: T | null; options: T[]; placeholder: string; empty?: string; foot?: string; meta?: (o: T) => React.ReactNode; onChange: (o: T) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <span className="block text-sm text-muted">{label}</span>
      <button type="button" data-pick={label} aria-label={`${label}: ${value?.title || placeholder}`} aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-between gap-3 border-b-2 border-foreground text-start text-base active:bg-surface-alt">
        {value ? <span className="font-semibold"><bdi>{value.title}</bdi></span> : <span className="text-muted">{placeholder}</span>}
        <ChevronDown aria-hidden className="size-5 flex-none text-soft" />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={label} action={<Button variant="ghost" onClick={() => setOpen(false)}>إغلاق</Button>}>
        {options.map((o) => (
          <SheetOption key={o.id} selected={o.id === value?.id} label={<bdi>{o.title}</bdi>} meta={meta?.(o)} onClick={() => { onChange(o); setOpen(false); }} />
        ))}
        {options.length ? foot ? <p className="px-4 text-sm text-muted">{foot}</p> : null : <p className="px-4 text-base text-muted">{empty}</p>}
      </Sheet>
    </div>
  );
}
