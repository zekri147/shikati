import { cn } from '@/lib/utils';

// مفتاح تشغيل وإيقاف (30/12/2026): أضيق من اختيار بزرّين، فيبقى العرض للنص. والحالة مكتوبة بجانبه، لا باللون والمكان وحدهما.
// مربع كباقي الهوية، ومساحة لمسه 44 بكسل. words: الكلمتان، المشغّل أولاً
export function Switch({ on, onChange, label, words, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; words: [string, string]; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className="group flex min-h-11 flex-none items-center gap-2 text-sm disabled:opacity-55">
      <span aria-hidden className={cn('min-w-11 text-end', on ? 'font-semibold text-foreground' : 'text-muted')}>{words[on ? 0 : 1]}</span>
      <span aria-hidden className={cn('flex h-7 w-12 p-1 transition-colors duration-150', on ? 'justify-end bg-selected' : 'justify-start bg-line-strong')}>
        <span className={cn('size-5 cut-xs', on ? 'bg-selected-ink' : 'bg-surface')} />
      </span>
    </button>
  );
}
