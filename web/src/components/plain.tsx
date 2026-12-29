// الشكل الجديد (29/12/2026، بموافقة ZEKRI على النموذج): صفحة بيضاء أو سوداء بلا لوح ولا بطاقات، رقم كبير، ومربعات للعمليات،
// وأسطر تفصلها خطوط رفيعة. مطبّق على الرئيسية و«من الزبائن»، ثم بقية الأقسام قسماً قسماً.
import type { LucideIcon } from 'lucide-react';
import { fmtAmount } from '@/lib/format';
import { cn } from '@/lib/utils';

// غلاف الشاشة: يغيّر ألوان الصفحة ما دام ظاهراً (index.css، ‎.plain)
export const Plain = ({ children }: { children: React.ReactNode }) => <div className="plain">{children}</div>;

// المبلغ: الكسور والوحدة أصغر وأهدأ، فتُقرأ الآلاف أولاً
export function Money({ value, className, big }: { value: number; className?: string; big?: boolean }) {
  const [, whole, frac] = fmtAmount(value).match(/^(.*?)([.,]\d+)?\s*DA$/) || ['', fmtAmount(value), ''];
  const small = cn('font-semibold tracking-normal text-muted', big ? 'text-[.5em]' : 'text-[.75em]');
  return (
    <bdi dir="ltr" className={cn('ltr num whitespace-nowrap font-display font-semibold', big && 'block text-right text-4xl tracking-tight max-[360px]:text-3xl', className)}>
      {whole}{frac ? <span className={small}>{frac}</span> : null}<span className={cn(small, big ? 'ms-2 text-lg' : 'ms-1')}>DA</span>
    </bdi>
  );
}

// رأس القسم: الرجوع يميناً، والاسم في الوسط، وأداة يساراً
export function PlainTop({ title, onBack, end }: { title: string; onBack: () => void; end?: React.ReactNode }) {
  return (
    <div className="-mx-2 grid min-h-11 grid-cols-[1fr_auto_1fr] items-center gap-2">
      <button type="button" onClick={onBack} aria-label="رجوع" className="flex size-11 items-center justify-center text-foreground active:bg-surface-alt">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 5 7 7-7 7" /></svg>
      </button>
      <h1 className="m-0 text-lg font-semibold">{title}</h1>
      <span className="flex justify-end">{end}</span>
    </div>
  );
}

export type IconAct = { id: string; href: string; label: string; Icon: LucideIcon };
// العمليات: مربع لكل عملية واسمها تحته. الأولى هي الأكثر استعمالاً، فهي الحمراء
export function IconActs({ items }: { items: IconAct[] }) {
  return (
    <nav aria-label="سجّل عملية" className="mt-6 grid grid-cols-4 gap-2">
      {items.map((a, i) => (
        <a key={a.id} href={a.href} data-op={a.id} className="group flex flex-col items-center gap-2 text-center text-sm font-semibold leading-snug text-foreground no-underline">
          <span className={cn('grid size-15 place-items-center', i ? 'bg-tile group-active:bg-chip-off' : 'cut-sm bg-brand text-white group-active:bg-brand-pressed')}>
            <a.Icon aria-hidden className="size-6" strokeWidth={1.8} />
          </span>
          {a.label}
        </a>
      ))}
    </nav>
  );
}

// مربع أول السطر: حروف الاسم أو رمز
export const Tile = ({ children }: { children: React.ReactNode }) => <span aria-hidden className="num grid size-11 flex-none place-items-center bg-tile text-base font-semibold">{children}</span>;

// قائمة بأسطر تفصلها خطوط رفيعة. السطر يمتد إلى حافتي الشاشة عند الضغط، والخط داخله
export const PlainList = ({ children }: { children: React.ReactNode }) => (
  <ul className="m-0 list-none p-0 [&>li+li>.row-in]:border-t [&>li+li>.row-in]:border-line">{children}</ul>
);
export const PLAIN_ROW = 'row-in flex min-h-17 items-center gap-3 py-3 text-foreground no-underline';
export const PLAIN_LI = '-mx-4 px-4 transition-colors duration-150 active:bg-surface-alt';
