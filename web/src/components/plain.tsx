// الشكل الجديد (29/12/2026، بموافقة ZEKRI على النموذج): صفحة بيضاء أو سوداء بلا لوح ولا بطاقات، رقم كبير، ومربعات للعمليات،
// وأسطر تفصلها خطوط رفيعة. مطبّق على كل صفحات التطبيق.
import type { LucideIcon } from 'lucide-react';
import { toast } from '@/components/toast';
import { fmtAmount } from '@/lib/format';
import { cn } from '@/lib/utils';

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

// الرقم الكبير في رأس القسم (30/12/2026): سطر يقول ما هو ومعه زر التحديث (end)، ثم الرقم، ثم سطر أو سطران تحته.
// واحد لكل الأقسام، فيبقى كل شيء في مكانه بين شاشة وأخرى. value: ‏undefined أثناء أول تحميل (مكانه محجوز)، وnull حين لا رقم يفيد
export function Hero({ label, end, value, className, children }: { label: React.ReactNode; end?: React.ReactNode; value: number | null | undefined; className?: string; children?: React.ReactNode }) {
  return (
    <div className="mt-2">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="min-w-0 text-base leading-snug text-muted" aria-live="polite">{label}</span>
        {end}
      </div>
      {value === undefined ? <span aria-hidden className="my-1 block h-10 w-3/5 bg-tile motion-safe:animate-pulse" /> : value === null ? null : <Money big value={value} className={className} />}
      {children}
    </div>
  );
}

// رأس الشاشة: الرجوع يميناً، والاسم في الوسط، وأداة أو أداتان يساراً. الاسم الطويل يُقصّ.
// ثابت في الأعلى منذ 30/12/2026، فالرجوع قريب في القائمة الطويلة. والخط تحته يظهر مع التمرير (top-bar في index.css)
export function PlainTop({ title, onBack, backLabel = 'رجوع', end }: { title: React.ReactNode; onBack: () => void; backLabel?: string; end?: React.ReactNode }) {
  return (
    <header className="top-bar sticky z-20 -mx-4 grid min-h-13 grid-cols-[minmax(max-content,1fr)_minmax(0,max-content)_minmax(max-content,1fr)] items-center gap-2 bg-background px-2">
      <button type="button" onClick={onBack} aria-label={backLabel} className="flex size-11 items-center justify-center text-foreground active:bg-surface-alt">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 5 7 7-7 7" /></svg>
      </button>
      <h1 className="m-0 truncate text-lg font-semibold">{title}</h1>
      <span className="flex justify-end">{end}</span>
    </header>
  );
}

export type IconAct = { id: string; href: string; label: string; Icon: LucideIcon; off?: string };
// العمليات: خانة لكل عملية بعرض عمودها واسمها تحتها. الأولى هي الأكثر استعمالاً، فهي الحمراء
export function IconActs({ items }: { items: IconAct[] }) {
  return (
    <nav aria-label="سجّل عملية" className={cn('mt-5 grid gap-2', items.length === 2 ? 'grid-cols-2' : items.length === 3 ? 'grid-cols-3' : 'grid-cols-4')}>
      {/* off: موقوفة الآن، ولمسها يقول لماذا */}
      {items.map((a, i) => a.off ? (
        <button key={a.id} type="button" data-op={a.id} aria-disabled onClick={() => toast(a.off!, 'err')} className="flex flex-col items-center gap-2 text-center text-sm font-semibold leading-snug text-soft">
          <span className="grid h-14 w-full place-items-center bg-tile opacity-60"><a.Icon aria-hidden className="size-6" strokeWidth={1.8} /></span>
          {a.label}
        </button>
      ) : (
        <a key={a.id} href={a.href} data-op={a.id} className="group flex flex-col items-center gap-2 text-center text-sm font-semibold leading-snug text-foreground no-underline">
          <span className={cn('grid h-14 w-full place-items-center transition-colors duration-150', i ? 'bg-tile group-active:bg-chip-off' : 'cut-sm bg-brand text-white group-active:bg-brand-pressed')}>
            <a.Icon aria-hidden className="size-6" strokeWidth={1.8} />
          </span>
          {a.label}
        </a>
      ))}
    </nav>
  );
}

// أداة في رأس الشاشة: رمز وحده، 44 بكسل
export const TOP_TOOL = 'flex size-11 flex-none items-center justify-center text-foreground active:bg-surface-alt';

// عنوان قسم في الشاشة، ومعه عدده ومجموعه يساراً
export function PlainHead({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-3">
      <h2 className="m-0 min-w-0 text-xl font-bold [overflow-wrap:anywhere]">{title}</h2>
      {children ? <span className="flex flex-none flex-wrap items-baseline justify-end gap-x-2 text-sm text-muted">{children}</span> : null}
    </div>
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
// قائمة أسطرها ليست روابط، أو لها حشوتها: الخط بين السطر والسطر
export const LINES = 'm-0 list-none p-0 [&>li+li]:border-t [&>li+li]:border-line';
// ما ينتظر جواباً أو قراراً: الكتلة الرمادية الوحيدة في الشاشة
export const ASK_BOX = 'bg-tile px-4 py-4';
