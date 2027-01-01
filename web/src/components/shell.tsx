import * as React from 'react';
import { House, Menu as MenuIcon, RefreshCw } from 'lucide-react';
import { relTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/dropdown';
import { toggleTheme, useTheme } from '@/lib/theme';
import { logout } from '@/lib/api';
import { goTo } from '@/lib/hash';
import { PlainTop, TOP_TOOL } from '@/components/plain';
import { HOME, placeHash, placeTitle, type PlaceId } from '@/lib/places';

// هوية إيلوناك: الشعار الأبيض على الداكن، والأحمر على الأبيض
export function Logo() {
  const dark = useTheme() === 'dark';
  return <img className="block h-[18px] w-auto" src={dark ? '/img/logo-white.svg' : '/img/logo-red.svg'} alt="إيلوناك" />;
}

export type MenuLink = { href: string; label: string };

// رأس الصفحات خارج التطبيق (المساعدة والدخول والإعداد): الشعار والقائمة، ثم العنوان الكبير. دون قائمة (bare) في الدخول والإعداد
export function PageTop({ title, sub, name, links = [], showLogout = true, bare }: {
  title: React.ReactNode; sub?: React.ReactNode; name?: string; links?: MenuLink[]; showLogout?: boolean; bare?: boolean;
}) {
  return (
    <header className="mx-auto w-full max-w-[760px] px-4 pt-[calc(16px+env(safe-area-inset-top))]">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <Logo />
        {bare ? null : (
          <UserMenu name={name} links={links} showLogout={showLogout}>
            <button type="button" id="menu-btn" aria-label={name ? 'القائمة: ' + name : 'القائمة'} className={cn(TOP_TOOL, '-me-2')}>
              <MenuIcon aria-hidden className="size-6" strokeWidth={1.7} />
            </button>
          </UserMenu>
        )}
      </div>
      <h1 className="m-0 mt-8 text-3xl font-bold leading-tight">{title}</h1>
      {sub ? <p className="mb-0 mt-1 text-base text-muted">{sub}</p> : null}
    </header>
  );
}

// القائمة: الاسم، والروابط، والوضع، والخروج مفصولاً بخط، في صفحة المساعدة. وفي التطبيق نفسه قسم «حسابي»
export function UserMenu({ name, links = [], showLogout = true, children }: { name?: string; links?: MenuLink[]; showLogout?: boolean; children: React.ReactElement }) {
  const theme = useTheme();
  const themeLabel = theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن';
  return (
    <Menu dir="rtl" modal={false}>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent>
        {name ? <MenuLabel>{name}</MenuLabel> : null}
        {links.map((l) => <MenuItem key={l.href} asChild><a href={l.href}>{l.label}</a></MenuItem>)}
        {/* تغيير الوضع يُبقي القائمة مفتوحة ليرى المستعمل النتيجة */}
        <MenuItem onSelect={(e) => { e.preventDefault(); toggleTheme(); }}>{themeLabel}</MenuItem>
        {showLogout ? (
          <>
            <MenuSeparator />
            <MenuItem danger onSelect={() => logout()}>خروج</MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}

export function Footer() {
  return (
    <footer className="mx-auto mt-6 mb-[calc(24px+var(--fixed-bottom,0px)+env(safe-area-inset-bottom))] flex max-w-[760px] items-center gap-2 px-4 text-sm text-soft">
      <img src="/img/symbol-red.svg" alt="" className="h-3.5 w-auto" /> سري — للاستعمال الداخلي
    </footer>
  );
}

export function Main({ children, className }: { children: React.ReactNode; className?: string }) {
  return <main className={cn('mx-auto max-w-[760px] px-4 pt-4 pb-4', className)}>{children}</main>;
}

// هياكل رمادية مكان القائمة أثناء أول تحميل: يرى الموظف شكل الشاشة فوراً بدل نص الانتظار
export function SkeletonList({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={cn('mt-4 motion-safe:animate-pulse', className)}>
      <span className="sr-only">جارٍ التحميل…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex min-h-17 items-center gap-3 py-3">
          <span className="size-11 flex-none bg-tile" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="flex justify-between gap-6"><span className="h-3.5 bg-tile" style={{ width: `${40 + ((i * 17) % 24)}%` }} /><span className="h-3.5 w-[24%] bg-tile" /></div>
            <span className="h-3 bg-tile" style={{ width: `${32 + ((i * 11) % 20)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

// onRetry: لم يصل شيء يُعرض، فالزر تحت السبب يعيد القراءة. للقراءة وحدها، لا لطلب كتابة
export function ErrorBox({ children, onRetry }: { children: React.ReactNode; onRetry?: () => unknown }) {
  const [busy, setBusy] = React.useState(false);
  const retry = async () => { setBusy(true); try { await onRetry?.(); } finally { setBusy(false); } };
  return (
    <div>
      <div role="alert" className="cut-sm mt-4 border-s-4 border-s-brand bg-tile px-3 py-3">{children}</div>
      {onRetry ? <Button className="mt-3 w-full" disabled={busy} onClick={retry}>{busy ? 'جارٍ التحميل…' : 'أعد المحاولة'}</Button> : null}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="bg-tile px-4 py-6 text-center text-base text-muted">{children}</div>;
}

// ملاحظة: tone=warn للمتابعة، وalert للعاجل، وok للنجاح
// compact: داخل البطاقة، بحشوة أصغر (سبب التنبيه، ملاحظة المراجعة)
// plain: سطر نصي بعلامة صغيرة ملوّنة دون خلفية، لأسباب التنبيه تحت بطاقة الشيك (لا صناديق ملوّنة في القائمة)
export function Note({ tone, children, className, compact, plain }: { tone?: 'warn' | 'alert' | 'ok'; children: React.ReactNode; className?: string; compact?: boolean; plain?: boolean }) {
  if (plain) {
    return (
      <div className={cn('flex items-start gap-2 text-sm [overflow-wrap:anywhere]', tone ? 'text-foreground' : 'text-muted', className)}>
        <span aria-hidden className={cn('mt-2 size-1.5 flex-none', tone === 'alert' ? 'bg-brand' : tone === 'warn' ? 'bg-warning' : tone === 'ok' ? 'bg-success' : 'bg-line-strong')} />
        <span className="min-w-0">{children}</span>
      </div>
    );
  }
  const t = tone === 'warn' ? 'border-s-warning bg-warning-tint text-foreground'
    : tone === 'alert' ? 'border-s-brand bg-brand-tint text-foreground'
      : tone === 'ok' ? 'border-s-success bg-surface-alt text-foreground' : 'border-s-line-strong bg-surface-alt text-muted';
  return <div className={cn('border-s-3 text-sm [overflow-wrap:anywhere]', compact ? 'px-2 py-1' : 'px-3 py-2', t, className)}>{children}</div>;
}

export function FormError({ children }: { children?: React.ReactNode }) {
  return <div role="alert" className="mt-2 min-h-[1.6em] text-base text-danger">{children}</div>;
}

// زر «الرئيسية» في كل شاشة بعد القسم (26/12/2026): لا شريط تنقل، فالعودة من هنا أو بالرجوع خطوة خطوة
export function HomeButton() {
  return (
    <button type="button" onClick={() => goTo(HOME)} aria-label="الرئيسية" className={cn('home-btn', TOP_TOOL)}>
      <House aria-hidden className="size-6" strokeWidth={1.7} />
    </button>
  );
}

// رأس الشاشة داخل قسم: الرجوع إلى القسم (up)، والعنوان، ثم أداة اختيارية، ثم «الرئيسية».
// وفي شاشة القسم نفسها (up="home") الرجوع هو إلى الرئيسية، فلا زر ثانٍ لها
export function ScreenHead({ title, up, end }: { title: React.ReactNode; up: PlaceId | 'home'; end?: React.ReactNode }) {
  return <PlainTop title={title} onBack={() => goTo(up === 'home' ? HOME : placeHash(up))} backLabel={up === 'home' ? 'رجوع إلى الرئيسية' : 'رجوع إلى ' + placeTitle(up)}
    end={<>{end}{up === 'home' ? null : <HomeButton />}</>} />;
}

// زر التحديث بوقت آخر تحديث. مساحة لمسه 44 بكسل.
export function RefreshButton({ busy, loadedAt, onClick }: { busy: boolean; loadedAt: number; onClick: () => void }) {
  return (
    <Button variant="ghost" disabled={busy} onClick={onClick} className="flex-none gap-2 px-2 text-sm font-normal text-muted"
      aria-label={busy ? 'جارٍ التحديث…' : 'تحديث. آخر تحديث ' + (loadedAt ? relTime(loadedAt) : '')}>
      <RefreshCw aria-hidden className={cn('size-4.5 text-foreground', busy && 'animate-spin')} />
      <span className="whitespace-nowrap">{busy ? 'جارٍ التحديث…' : loadedAt ? relTime(loadedAt) : 'تحديث'}</span>
    </Button>
  );
}
