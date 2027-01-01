import { ChevronDown } from 'lucide-react';

// قائمة الهاتف نفسها (select): لاختيار واحد من أسماء قليلة
export type SelectOption = { value: string; label: string; disabled?: boolean };
export const Select = ({ value, onChange, options, label }: { value: string; onChange: (v: string) => void; options: SelectOption[]; label?: string }) => (
  <span className="relative block">
    <select aria-label={label} className="block min-h-11 w-full appearance-none border border-line-strong bg-surface pe-9 ps-3 py-2 text-foreground" value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </select>
    <ChevronDown aria-hidden className="pointer-events-none absolute end-3 top-1/2 size-4.5 -translate-y-1/2 text-muted" />
  </span>
);
