import { cn } from '@/lib/utils';

// حلقة تقدّم بسيطة: ما أُنجز بالأسود (أو الأبيض في الداكن) على رمادي
export function Ring({ pct, label, size = 56, onDark }: { pct: number; label: string; size?: number; onDark?: boolean }) {
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="flex-none">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth="6" className={onDark ? 'stroke-hero-raised' : 'stroke-chip-off'} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth="6" strokeDasharray={`${Math.max(0, Math.min(1, pct)) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`} className={onDark ? 'stroke-white' : 'stroke-foreground'} />
      <text x="50%" y="50%" dy="5" textAnchor="middle" className={cn('font-display text-[13px] font-semibold', onDark ? 'fill-white' : 'fill-foreground')}>{label}</text>
    </svg>
  );
}
