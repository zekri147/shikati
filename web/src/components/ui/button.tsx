import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// الأنواع (مهارة واجهة شيكاتي): الرئيسي الأحمر واحد في كل شاشة، والعادي مملوء برمادي،
// والقوي (strong، 30/12/2026) بلون «المختار»: العمل المنتظر في شاشة فيها أحمر آخر، مثل «أقفلت اليوم» تحت مربعات العمليات.
// والخطير بنص أحمر على خلفية وردية فاتحة، لا أحمر مملوءاً. أصغر مساحة لمس 44 بكسل.
// ميداني 2.0 (بطلب ZEKRI يوم 3/12/2026): كل الأزرار مقطوعة الزوايا، 8 بكسل، و12 للكبيرة. لا إطار، لأن القطع يُخفي إطار الزاوية
export const buttonVariants = cva(
  'cut-sm inline-flex items-center justify-center gap-2 min-h-11 px-3 py-2 text-base font-semibold leading-snug border border-transparent transition-colors duration-150 select-none disabled:opacity-55 disabled:pointer-events-none no-underline text-center',
  {
    variants: {
      variant: {
        primary: 'bg-brand text-white active:bg-brand-pressed hover:bg-brand-pressed',
        plain: 'bg-chip-off text-foreground active:bg-line-strong hover:bg-line-strong',
        strong: 'bg-selected text-selected-ink active:opacity-80 hover:opacity-90',
        danger: 'bg-brand-tint text-danger active:bg-line-strong hover:bg-line-strong',
        ghost: 'cut-none bg-transparent text-foreground active:bg-surface-alt hover:bg-surface-alt',
      },
      size: {
        default: '',
        lg: 'cut-md w-full py-3 text-lg',
        sm: 'min-h-9 px-2 py-1 text-sm',
      },
    },
    defaultVariants: { variant: 'plain', size: 'default' },
  },
);

// الرئيسي غير المسموح بعد (6/12/2026): رمادي مملوء، لا أحمر باهت يبدو عطلاً. يصير أحمر حين يُسمح.
// أفتح من الزر العادي ونصه أهدأ (30/12/2026): كانا بالخلفية نفسها، فلا يُعرف المسموح من غيره
const BLOCKED_PRIMARY = 'bg-tile text-soft hover:bg-tile active:bg-chip-off';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  // الزر غير المسموح: باهت، ولمسه يشرح السبب بدل أن يكون معطّلاً بلا تفسير
  blocked?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, blocked, type, ...props }, ref) => {
    const Comp: any = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type || 'button'}
        aria-disabled={blocked || undefined}
        className={cn(buttonVariants({ variant, size }), blocked && (variant === 'primary' ? BLOCKED_PRIMARY : 'opacity-60'), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
