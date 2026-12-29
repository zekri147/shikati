import { cn } from '@/lib/utils';
import { fmtAmount } from '@/lib/format';

// القيم اللاتينية (أرقام، مبالغ، أسماء لاتينية) معزولة الاتجاه داخل النص العربي
export function Ltr({ children, className }: { children: React.ReactNode; className?: string }) {
  return <bdi dir="ltr" className={cn('ltr', className)}>{children}</bdi>;
}
export function Num({ children, className }: { children: React.ReactNode; className?: string }) {
  return <bdi dir="ltr" className={cn('ltr num', className)}>{children}</bdi>;
}
export function Amount({ value, className, style }: { value: number | null | undefined; className?: string; style?: React.CSSProperties }) {
  return <bdi dir="ltr" className={cn('ltr num', className)} style={style}>{fmtAmount(value)}</bdi>;
}

// المبلغ الكبير في رأس الشاشة (ميداني 2.0): الرقم بخط بوبنز، ووحدة DA أصغر بلون أهدأ بعده
export function BigAmount({ value, className, unitClassName, style }: { value: number; className?: string; unitClassName?: string; style?: React.CSSProperties }) {
  const n = fmtAmount(value).replace(/ DA$/, '');
  return (
    <bdi dir="ltr" style={style} className={cn('ltr num block font-display font-semibold tracking-tight max-[300px]:text-2xl', className)}>
      {n}<span className={cn('ms-2 text-lg font-semibold opacity-70', unitClassName)}>DA</span>
    </bdi>
  );
}
