// أزرار العمليات في لوح القسم: «من الزبائن» و«للموردين» (28/12/2026، بموافقة ZEKRI). الفعل بكلام الموظف، وتحته لمن أو على ماذا
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Act = { id: string; href: string; label: string; sub: string; Icon: LucideIcon };

// أربعة في صفين، وثلاثة في صف، وواحد بعرض اللوح
export function Acts({ items }: { items: Act[] }) {
  return (
    <nav aria-label="سجّل عملية" className={cn('mt-4 grid gap-2', items.length === 3 ? 'grid-cols-3' : items.length > 1 && 'grid-cols-2')}>
      {items.map((a) => (
        <a key={a.id} href={a.href} data-op={a.id} className="cut flex min-h-[88px] flex-col items-center justify-center bg-hero-raised px-1 py-2 text-center text-white no-underline active:bg-press-on-dark">
          <a.Icon aria-hidden className="mb-1 size-6 flex-none" strokeWidth={1.8} />
          <span className="text-lg font-bold leading-snug max-[360px]:text-base">{a.label}</span>
          <span className="text-sm leading-snug text-on-dark-muted">{a.sub}</span>
        </a>
      ))}
    </nav>
  );
}
