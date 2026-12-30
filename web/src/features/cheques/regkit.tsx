// قطع شاشة التسجيل (ميداني 2.0)، مشتركة بين دفعة العميل ودفعة المورد، بشيك أو بتحويل:
// الرأس بالرجوع واسم العملية، ثم الصورة، ثم الحقول الكبيرة بخط سفلي على الصفحة نفسها، والزر الثابت بالمبلغ.
import { forwardRef, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Amount } from '@/components/ltr';
import { PlainTop } from '@/components/plain';
import { DraftNote, type FormDraft } from '@/components/record';
import { HomeButton } from '@/components/shell';
import { cn } from '@/lib/utils';

export type ReadNote = { tone?: 'warn' | 'ok'; text: string } | null;

// شاشة التسجيل: الرجوع إلى القسم واسم العملية و«الرئيسية»، ثم الصورة أو الشرح (top)، ثم الحقول
export function RegisterShell({ onClose, title, top, draft, children }: { onClose: () => void; title: string; top?: React.ReactNode; draft?: FormDraft<any>; children: React.ReactNode }) {
  return (
    <>
      <PlainTop title={title} onBack={onClose} end={<HomeButton />} />
      {draft ? <DraftNote draft={draft} /> : null}
      {top}
      <section className="mt-5 flex flex-col gap-5 pb-4">{children}</section>
    </>
  );
}

// ما يمرّره RegisterPage إلى كل نموذج ليرسم رأسه بنفسه، مع صورته
export type Shell = { onClose: () => void; title: string };

// الصورة: إطار بعلامات الزوايا، أو زر تصوير كبير. والقراءة سطر تحتها.
// «what» اسم ما يُصوَّر: الشيك أو الإشعار
export function ShotArea({ image, reading, readNote, onFile, what = 'الشيك', hint }: {
  image: string; reading: boolean; readNote: ReadNote; onFile: (f: File) => void; what?: string; hint?: string;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) onFile(f); };
  const corner = 'pointer-events-none absolute size-6 border-foreground';
  return (
    <div data-field={'صورة ' + what} className="mt-3 flex flex-col items-center gap-2">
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
            className="flex h-28 w-full flex-col items-center justify-center gap-1 bg-tile text-lg font-semibold text-foreground active:bg-chip-off">
            <Camera aria-hidden className="size-8" strokeWidth={1.6} />صوّر {what}
          </button>
        )}
      </div>
      <div className="flex w-full items-center justify-between gap-2">
        <span aria-live="polite" className="flex min-w-0 items-start gap-2 text-sm">
          <span aria-hidden className={cn('mt-2 size-2 flex-none', reading ? 'bg-foreground' : readNote?.tone === 'ok' ? 'bg-success' : readNote?.tone === 'warn' ? 'bg-warning' : 'bg-soft')} />
          <span className="min-w-0">{readNote ? readNote.text : image ? 'راجع البيانات مع الصورة.' : hint || 'صوّره مسطّحاً في ضوء جيد، فيقرأ التطبيق المبلغ والرقم.'}</span>
        </span>
        <span className="flex flex-none gap-1">
          {image ? <button type="button" disabled={reading} onClick={() => cam.current?.click()} className="min-h-11 px-2 text-sm font-semibold text-foreground active:bg-surface-alt"><Camera aria-hidden className="me-1 inline size-4" />إعادة</button> : null}
          <button type="button" disabled={reading} onClick={() => gal.current?.click()} className="min-h-11 px-2 text-sm font-semibold text-foreground active:bg-surface-alt"><ImageIcon aria-hidden className="me-1 inline size-4" />المعرض</button>
        </span>
      </div>
    </div>
  );
}

// صف بتسمية جانبية قصيرة: «الوجهة» و«الموقع» و«البنك»
export function SideRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    // الشاشة الضيقة (تكبير الخط): تنزل الأزرار تحت التسمية بدل أن تخرج عن الشاشة
    <div data-field={label} className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="w-14 flex-none text-sm font-bold">{label}</span>
      <div className="min-w-[min(13.75rem,100%)] flex-1 [&>*]:flex-wrap">{children}</div>
    </div>
  );
}

// المبلغ والرقم كبيران بخط سفلي: يطابقهما الموظف مع الصورة فوقهما
export const UNDERLINE = 'num w-full border-0 border-b-2 border-foreground bg-transparent px-0 pb-1 pt-0.5 text-right font-semibold text-foreground outline-offset-4 placeholder:text-soft placeholder:font-normal';

export const BigInput = forwardRef<HTMLInputElement, { label: string } & React.InputHTMLAttributes<HTMLInputElement>>(({ label, className, ...rest }, ref) => (
  <label data-field={label.split(' (')[0]} className="flex min-w-0 flex-col gap-0.5 text-sm text-muted">{label}
    <input ref={ref} dir="ltr" autoComplete="off" {...rest} className={cn(UNDERLINE, 'h-12', className)} />
  </label>
));
BigInput.displayName = 'BigInput';

// سطر نص بخط سفلي: الوصف والملاحظة. field: اسمه في «ينقص» إن اختلف عن عنوانه
export function TextLine({ label, field, value, onChange, ...rest }: { label: string; field?: string; value: string; onChange: (v: string) => void; maxLength?: number; placeholder?: string }) {
  return (
    <label data-field={field} className="flex flex-col gap-0.5 text-sm text-muted">{label}
      <input dir="auto" autoComplete="off" {...rest} value={value} onChange={(e) => onChange(e.target.value)}
        className="h-12 w-full border-0 border-b-2 border-foreground bg-transparent px-0 text-base text-foreground outline-offset-4 placeholder:text-soft" />
    </label>
  );
}

// لمس الزر الباهت ينقل إلى أول حقل ناقص (30/12/2026): كان يلوّن السطر فقط، والحقل قد يكون فوق الشاشة أو تحت الشريط.
// «ما ينقص» يبدأ باسم الحقل نفسه (data-field)، وما لا يُعرف حقله يبقى سطره وحده
function goToField(name: string) {
  const el = [...document.querySelectorAll<HTMLElement>('main [data-field]')].find((x) => x.dataset.field && name.startsWith(x.dataset.field));
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.querySelector<HTMLElement>('input:not([type="file"]):not([type="date"]), button')?.focus({ preventScroll: true });
}

// الزر الثابت أسفل الشاشة بمبلغه، وفوقه ما ينقص. الباهت حتى تكتمل البيانات، والتأكيد بعده.
// سطر القفل مخفي في شاشات التسجيل، فالشريط على الحافة مع المنطقة الآمنة.
// يُرسم في body: قطع الزوايا (clip-path) يقصّ كل ما بداخله، والثابت أيضاً
export function FormBar({ missing, loud, busy, busyLabel, label, amount, onSubmit, ready = 'البيانات كاملة. راجعها ثم سجّل.' }: {
  ready?: string; missing: string[]; loud: boolean; busy: boolean; busyLabel: string; label: string; amount: number | null; onSubmit: () => void;
}) {
  return createPortal(
    <div className="formbar fixed inset-x-0 bottom-0 z-[21] flex flex-col gap-2 border-t border-line bg-background px-4 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2">
      <div aria-live="polite" className={cn('min-w-0 text-sm leading-snug', loud && missing.length ? 'font-semibold text-danger' : 'text-muted')}>
        {missing.length ? 'ينقص: ' + missing.join('، ') : ready}
      </div>
      <Button variant="primary" size="lg" className={cn('cut-md w-full', amount && 'justify-between')} blocked={missing.length > 0} disabled={busy}
        onClick={() => { onSubmit(); if (missing.length) goToField(missing[0]); }}>
        <span>{busy ? busyLabel : label}</span>
        {amount ? <Amount value={amount} className="font-display font-semibold" /> : null}
      </Button>
    </div>,
    document.body,
  );
}
