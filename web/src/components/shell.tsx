import * as React from 'react';
import { Menu as MenuIcon, RefreshCw } from 'lucide-react';
import { relTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/dropdown';
import { toggleTheme, useTheme } from '@/lib/theme';
import { logout } from '@/lib/api';

// الشعار الأبيض على اللوح الأسود (قاعدة هوية إيلوناك: على الداكن يوضع الشعار الأبيض)
export function Logo() {
  return <img className="block h-[18px] w-auto" src="/img/logo-white.svg" alt="إيلوناك" />;
}

export type MenuLink = { href: string; label: string };

// رأس الصفحات خارج التطبيق (الإدارة والمساعدة والدخول والإعداد)، ميداني 2.0 منذ 3/12/2026 بطلب ZEKRI:
// لوح أسود بزاوية مقطوعة، فيه مربع الحرف الأول الأحمر للقائمة كما في «اليوم»، والعنوان الكبير، والشعار الأبيض يساراً.
// دون قائمة (bare) في الدخول والإعداد. وما تحت العنوان (الأرقام أو الشرح) في children
export function PageTop({ title, sub, name, links = [], showLogout = true, bare, children }: {
  title: React.ReactNode; sub?: React.ReactNode; name?: string; links?: MenuLink[]; showLogout?: boolean; bare?: boolean; children?: React.ReactNode;
}) {
  const initial = (name || '').trim().charAt(0);
  return (
    <header className="slab cut-hero bg-hero px-4 pb-8 pt-[calc(12px+env(safe-area-inset-top))] text-white [&_:focus-visible]:outline-white">
      <div className="mx-auto flex max-w-[760px] flex-col">
        <div className="flex min-h-11 items-center gap-3">
          {bare ? null : (
            <UserMenu name={name} links={links} showLogout={showLogout}>
              <button type="button" id="menu-btn" aria-label={name ? 'القائمة: ' + name : 'القائمة'}
                className="cut-sm flex size-11 flex-none items-center justify-center bg-brand text-lg font-bold text-white active:bg-brand-pressed">
                {initial || <MenuIcon aria-hidden className="size-5.5" />}
              </button>
            </UserMenu>
          )}
          <span className="flex-1" />
          <Logo />
        </div>
        <h1 className="m-0 mt-5 text-3xl font-bold leading-tight">{title}</h1>
        {sub ? <p className="mb-0 mt-1 text-base text-on-dark-muted">{sub}</p> : null}
        {children}
      </div>
    </header>
  );
}

// القائمة: الاسم، والروابط، والوضع، والخروج مفصولاً بخط. في التطبيق يفتحها مربع الحرف الأول في رأس «اليوم»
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
    <div role="status" aria-busy="true" className={cn('mt-4 flex flex-col gap-2 motion-safe:animate-pulse', className)}>
      <span className="sr-only">جارٍ التحميل…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="flex min-h-[60px] flex-col justify-center gap-2 bg-surface px-3 py-3">
          <div className="flex justify-between gap-6"><span className="h-3.5 bg-surface-alt" style={{ width: `${44 + ((i * 17) % 28)}%` }} /><span className="h-3.5 w-[24%] bg-surface-alt" /></div>
          <span className="h-3 bg-surface-alt" style={{ width: `${36 + ((i * 11) % 20)}%` }} />
        </div>
      ))}
    </div>
  );
}

export function ErrorBox({ children }: { children: React.ReactNode }) {
  return <div className="cut-sm mt-4 border-s-4 border-s-brand bg-surface px-3 py-3">{children}</div>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="border-2 border-dashed border-line-strong px-4 py-6 text-center text-base text-muted">{children}</div>;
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

// اللوح الأسود في أعلى الشاشة (ميداني 2.0، 3/12/2026): رأس «اليوم» وصفحة الشيك وصفحة العميل والإقرار.
// بعرض الشاشة كاملاً من حافتها العليا، وتُقطع زاويته السفلية اليمنى وحدها (هوية إيلوناك). يوضع أول عنصر داخل Main.
export function Slab({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('slab cut-hero -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] bg-hero px-4 pb-8 pt-[calc(12px+env(safe-area-inset-top))] text-white [&_:focus-visible]:outline-white', className)}>{children}</div>;
}

// صف أعلى اللوح في صفحات التفاصيل: الرجوع يميناً، والعنوان في الوسط، وزر اختياري يساراً
export function SlabTop({ onBack, extra, end }: { onBack: () => void; extra?: React.ReactNode; end?: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <SlabBack onClick={onBack} />
      {extra ? <span className="min-w-0 truncate text-base font-semibold">{extra}</span> : null}
      {end || <span aria-hidden className="size-11 flex-none" />}
    </div>
  );
}

// رأس الشاشة دون لوح (الإيداع والشيكات والتنبيهات والتحصيل): رجوع اختياري، ثم العنوان، ثم أداة اختيارية
export function ScreenHead({ title, onBack, end, className }: { title: React.ReactNode; onBack?: () => void; end?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-h-11 items-center gap-3', className)}>
      {onBack ? (
        <button type="button" onClick={onBack} aria-label="رجوع" className="flex size-11 flex-none items-center justify-center bg-surface text-foreground active:bg-surface-alt">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5.5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 6 6 6-6 6" /></svg>
        </button>
      ) : null}
      <h1 className="m-0 min-w-0 flex-1 text-2xl font-bold leading-tight">{title}</h1>
      {end}
    </div>
  );
}

// زر التحديث بوقت آخر تحديث: على اللوح الأحمر (onRed) أو في سطر الحالة. مساحة لمسه 44 بكسل
export function RefreshButton({ busy, loadedAt, onClick, onRed }: { busy: boolean; loadedAt: number; onClick: () => void; onRed?: boolean }) {
  return (
    <Button variant="ghost" disabled={busy} onClick={onClick}
      className={cn('flex-none gap-2 px-2 text-sm font-normal', onRed ? '-me-2 text-on-dark-muted hover:bg-press-on-dark active:bg-press-on-dark disabled:opacity-80' : 'text-muted')}
      aria-label={busy ? 'جارٍ التحديث…' : 'تحديث. آخر تحديث ' + (loadedAt ? relTime(loadedAt) : '')}>
      <RefreshCw aria-hidden className={cn('size-4.5', onRed ? 'text-white' : 'text-foreground', busy && 'animate-spin')} />
      <span className="whitespace-nowrap">{busy ? 'جارٍ التحديث…' : loadedAt ? relTime(loadedAt) : 'تحديث'}</span>
    </Button>
  );
}

// زر الرجوع على اللوح الأسود: مربع 44 بكسل
export function SlabBack({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="رجوع" className="flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5.5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 6 6 6-6 6" /></svg>
    </button>
  );
}
