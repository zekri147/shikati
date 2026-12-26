import { useEffect } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useFixedBottom } from '@/lib/layout';
import { customersWord } from '@/lib/format';
import { ACK } from '@/lib/places';

// سطر القفل أسفل الشاشة (8/11/2026): المندوب الذي لم يُنهِ إقرار الدين يعود منه إلى الإقرار.
// لا شريط تنقل منذ 26/12/2026 (بطلب ZEKRI): التنقل من الرئيسية إلى القسم إلى العملية (lib/places.ts).
// الأشرطة الثابتة فوقه تقرأ ارتفاعه من --nav-h.
const STRIP_H = 44;
export function LockStrip({ left }: { left: number }) {
  useFixedBottom(STRIP_H);
  useEffect(() => {
    document.documentElement.style.setProperty('--nav-h', `${STRIP_H}px`);
    return () => { document.documentElement.style.setProperty('--nav-h', '0px'); };
  }, []);
  return (
    <aside aria-label="إقرار الدين" style={{ viewTransitionName: 'bottomnav' } as React.CSSProperties}
      className="fixed inset-x-0 bottom-0 z-20 border-t border-line-strong bg-surface pb-[env(safe-area-inset-bottom)]">
      <a href={ACK} className="ack-strip flex min-h-11 items-center gap-2 border-s-3 border-s-brand bg-brand-tint px-4 text-sm font-semibold text-foreground no-underline active:bg-surface-alt">
        <span className="min-w-0 flex-1">إقرار الدين: بقي {customersWord(left)}. أكمله لتفتح باقي التطبيق.</span>
        <ChevronLeft aria-hidden className="size-4.5 flex-none text-soft" />
      </a>
    </aside>
  );
}
