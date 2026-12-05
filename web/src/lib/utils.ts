import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// أصناف قطع الزوايا (index.css) مجموعة واحدة: الأخير يغلب، فيُغيَّر قطع الزر من خارجه دون تعارض
const twMerge = extendTailwindMerge<'cut'>({
  extend: { classGroups: { cut: ['cut', 'cut-br', 'cut-hero', 'cut-tl', 'cut-md', 'cut-xs', 'cut-sm', 'cut-none'] } },
});

// دمج أصناف Tailwind دون تعارض (طريقة shadcn/ui)
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
