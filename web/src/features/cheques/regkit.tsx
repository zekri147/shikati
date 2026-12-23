// قطع شاشة التسجيل (ميداني 2.0)، مشتركة بين دفعة العميل ودفعة المورد، بشيك أو بتحويل:
// الأعلى الداكن بالإغلاق ونوع التسجيل والصورة، ولوح البيانات تحته، والحقول الكبيرة بخط سفلي، والزر الثابت بالمبلغ.
import { forwardRef, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ImageIcon, X, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Amount } from '@/components/ltr';
import { cn } from '@/lib/utils';

export type ReadNote = { tone?: 'warn' | 'ok'; text: string } | null;

// رأس شاشة التسجيل: أعلى داكن فيه الإغلاق ونوع التسجيل، ثم الصورة، ثم لوح البيانات تحته
export function RegisterShell({ onClose, kindSwitch, title, top, children }: { onClose: () => void; kindSwitch: React.ReactNode; title?: string; top?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="-mx-4 -mt-[calc(16px+env(safe-area-inset-top))] bg-hero px-4 pb-12 pt-[calc(12px+env(safe-area-inset-top))] text-white [&_:focus-visible]:outline-white">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <button type="button" onClick={onClose} aria-label="إغلاق" className="flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark">
            <X aria-hidden className="size-5.5" />
          </button>
          <h1 className="m-0 text-base font-semibold">{title || 'تسجيل جديد'}</h1>
          <span aria-hidden className="size-11 flex-none" />
        </div>
        {kindSwitch ? <div className="mt-4">{kindSwitch}</div> : null}
        {top}
      </div>
      <section className="cut-tl -mx-4 -mt-7 flex min-h-[55vh] flex-col gap-4 bg-surface px-4 pb-4 pt-5">{children}</section>
    </>
  );
}

// ما يمرّره RegisterPage إلى كل نموذج ليرسم رأسه بنفسه، مع صورته
export type Shell = { onClose: () => void; kindSwitch: React.ReactNode; title?: string };

// سؤال من اختيارين على الداكن (ممّن أو لمن، ثم كيف): المختار لوح أبيض
export function KindSwitch<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; icon: LucideIcon }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 bg-hero-raised p-1">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cn('flex min-h-11 flex-1 items-center justify-center gap-2 px-2 text-base', o.value === value ? 'bg-white font-bold text-ink-black' : 'text-white active:bg-press-on-dark')}>
          <o.icon aria-hidden className="size-4.5 flex-none" />{o.label}
        </button>
      ))}
    </div>
  );
}

// الصورة على الداكن: إطار بعلامات الزوايا، أو زر تصوير كبير. والقراءة سطر تحتها.
// «what» اسم ما يُصوَّر: الشيك أو الإشعار
export function ShotArea({ image, reading, readNote, onFile, what = 'الشيك', hint }: {
  image: string; reading: boolean; readNote: ReadNote; onFile: (f: File) => void; what?: string; hint?: string;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) onFile(f); };
  const corner = 'pointer-events-none absolute size-6 border-white';
  return (
    <div className="mt-4 flex flex-col items-center gap-3">
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
      <input ref={gal} type="file" accept="image/*" hidden onChange={pick} />
      <div className="relative w-full px-3 py-3">
        <span aria-hidden className={cn(corner, 'right-0 top-0 border-r-3 border-t-3')} />
        <span aria-hidden className={cn(corner, 'left-0 top-0 border-l-3 border-t-3')} />
        <span aria-hidden className={cn(corner, 'bottom-0 right-0 border-b-3 border-r-3')} />
        <span aria-hidden className={cn(corner, 'bottom-0 left-0 border-b-3 border-l-3')} />
        {image ? (
          <img src={image} alt={'صورة ' + what} className={cn('block max-h-[200px] w-full object-contain', reading && 'motion-safe:animate-pulse')} />
        ) : (
          <button type="button" disabled={reading} onClick={() => cam.current?.click()}
            className="flex h-[164px] w-full flex-col items-center justify-center gap-2 bg-hero-raised text-lg font-bold text-white active:bg-press-on-dark">
            <Camera aria-hidden className="size-9" strokeWidth={1.6} />صوّر {what}
          </button>
        )}
      </div>
      <div className="flex w-full items-center justify-between gap-2">
        <span aria-live="polite" className="flex min-w-0 items-start gap-2 text-sm">
          <span aria-hidden className={cn('mt-2 size-2 flex-none', reading ? 'bg-white' : readNote?.tone === 'ok' ? 'bg-success' : readNote?.tone === 'warn' ? 'bg-warning' : 'bg-on-dark-muted')} />
          <span className="min-w-0">{readNote ? readNote.text : hint || 'صوّره مسطّحاً في ضوء جيد، فيقرأ التطبيق المبلغ والرقم.'}</span>
        </span>
        <span className="flex flex-none gap-1">
          {image ? <button type="button" disabled={reading} onClick={() => cam.current?.click()} className="min-h-11 px-2 text-sm font-semibold text-white active:bg-press-on-dark"><Camera aria-hidden className="me-1 inline size-4" />إعادة</button> : null}
          <button type="button" disabled={reading} onClick={() => gal.current?.click()} className="min-h-11 px-2 text-sm font-semibold text-white active:bg-press-on-dark"><ImageIcon aria-hidden className="me-1 inline size-4" />المعرض</button>
        </span>
      </div>
    </div>
  );
}

// صف بتسمية جانبية قصيرة: «الوجهة» و«الموقع» و«البنك»
export function SideRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    // الشاشة الضيقة (تكبير الخط): تنزل الأزرار تحت التسمية بدل أن تخرج عن الشاشة
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="w-14 flex-none text-sm font-bold">{label}</span>
      <div className="min-w-[min(13.75rem,100%)] flex-1 [&>*]:flex-wrap">{children}</div>
    </div>
  );
}

// المبلغ والرقم كبيران بخط سفلي: يطابقهما الموظف مع الصورة فوقهما
export const UNDERLINE = 'num w-full border-0 border-b-2 border-foreground bg-transparent px-0 pb-1 pt-0.5 text-right font-semibold text-foreground outline-offset-4 placeholder:text-soft placeholder:font-normal';

export const BigInput = forwardRef<HTMLInputElement, { label: string } & React.InputHTMLAttributes<HTMLInputElement>>(({ label, className, ...rest }, ref) => (
  <label className="flex min-w-0 flex-col gap-0.5 text-sm text-muted">{label}
    <input ref={ref} dir="ltr" autoComplete="off" {...rest} className={cn(UNDERLINE, 'h-12', className)} />
  </label>
));
BigInput.displayName = 'BigInput';

// الزر الثابت أسفل الشاشة بمبلغه، وفوقه ما ينقص. الباهت حتى تكتمل البيانات، والتأكيد بعده.
// شريط التنقل مخفي في شاشة التسجيل، فالشريط على الحافة مع المنطقة الآمنة.
// يُرسم في body: قطع زاوية لوح البيانات (clip-path) يقصّ كل ما بداخله، والثابت أيضاً، فيختفي الشريط عند التمرير
export function FormBar({ missing, loud, busy, busyLabel, label, amount, onSubmit }: {
  missing: string[]; loud: boolean; busy: boolean; busyLabel: string; label: string; amount: number | null; onSubmit: () => void;
}) {
  return createPortal(
    <div className="formbar fixed inset-x-0 bottom-0 z-[21] flex flex-col gap-2 border-t border-line bg-surface px-4 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2">
      <div aria-live="polite" className={cn('min-w-0 text-sm leading-snug', loud && missing.length ? 'font-semibold text-danger' : 'text-muted')}>
        {missing.length ? 'ينقص: ' + missing.join('، ') : 'البيانات كاملة. راجعها ثم سجّل.'}
      </div>
      <Button variant="primary" size="lg" className="cut-md w-full justify-between" blocked={missing.length > 0} disabled={busy} onClick={onSubmit}>
        <span>{busy ? busyLabel : label}</span>
        {amount ? <Amount value={amount} className="font-display font-semibold" /> : null}
      </Button>
    </div>,
    document.body,
  );
}
