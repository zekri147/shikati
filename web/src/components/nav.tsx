import { useEffect, useSyncExternalStore } from 'react';
import { ChevronLeft, HandCoins, House, Landmark, List, ScanLine, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useFixedBottom } from '@/lib/layout';
import { customersWord } from '@/lib/format';

// عدد التنبيهات: يكتبه قسم الشيكات، ويقرؤه جرس «اليوم» وشريط التنقل
let alerts = 0;
const subs = new Set<() => void>();
export function setAlertCount(n: number) { if (n !== alerts) { alerts = n; subs.forEach((s) => s()); } }
export const useAlertCount = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => alerts);

// الشريط العائم (66 بكسل) وفراغه عن حافة الشاشة (16 بكسل): الأشرطة الثابتة فوقه تقرأ المجموع من --nav-h
const BAR_H = 64;
const GAP = 16;
const NAV_H = BAR_H + GAP;
const STRIP_H = 44;

type Tab = { id: string; label: string; href: string; Icon: LucideIcon; center?: boolean };

// شريط التنقل العائم (ميداني 2.0، 3/12/2026، بطلب ZEKRI): اليوم، والتحصيل، وزر التصوير الأحمر في الوسط،
// والإيداع، والشيكات. التبويب الحالي لوح أبيض فيه اسمه، والباقي رموز بأسمائها للقارئ.
// التنبيهات في جرس «اليوم». يختفي في صفحات التفاصيل والتسجيل، ولمن له قسم واحد.
// المندوب الذي لم يُنهِ إقرار الدين (locked): لا تبويبات، بل سطر واحد يعيده إلى الإقرار (8/11/2026).
export function AppNav({ hash, modules, locked, left }: { hash: string; modules: string[]; locked: boolean; left: number }) {
  const tabs: Tab[] = [];
  const cheques = modules.includes('cheques');
  const coll = modules.includes('coll');
  if (cheques) tabs.push({ id: 'today', label: 'اليوم', href: '#cheques/today', Icon: House });
  if (coll) tabs.push({ id: 'coll', label: 'التحصيل', href: '#coll', Icon: HandCoins });
  if (cheques) {
    tabs.push(
      { id: 'new', label: 'صوّر شيكاً', href: '#cheques/new', Icon: ScanLine, center: true },
      { id: 'deposit', label: 'الإيداع', href: '#cheques', Icon: Landmark },
      { id: 'all', label: 'الشيكات', href: '#cheques/all', Icon: List },
    );
  }
  const h = hash.replace(/^#/, '');
  // صفحات التفاصيل وشاشة الإقرار وشاشة التسجيل لها أشرطتها، فيختفي التنقل
  const detail = /\/c\//.test(h) || h.startsWith('coll/ack') || h === 'cheques/new';
  const strip = locked && !detail;
  const shown = (tabs.length > 1 || strip) && !detail;
  const current = h.startsWith('coll') ? 'coll' : h === 'cheques/all' || h === 'cheques/out' ? 'all' : h === 'cheques/today' ? 'today'
    : h === 'cheques/alerts' ? '' : h.startsWith('cheques') ? 'deposit' : modules[0] === 'coll' ? 'coll' : 'today';
  const height = strip ? STRIP_H : NAV_H;
  useFixedBottom(height, shown);
  useEffect(() => {
    document.documentElement.style.setProperty('--nav-h', `${shown ? height : 0}px`);
  }, [shown, height]);
  if (!shown) return null;

  if (strip) {
    // سطر القفل: بقية التطبيق تنتظر إقرار الدين، والتسجيل وحده مفتوح
    return (
      <nav aria-label="التنقل بين الشاشات" style={{ viewTransitionName: 'bottomnav' } as React.CSSProperties}
        className="bottomnav fixed inset-x-0 bottom-0 z-20 border-t border-line-strong bg-surface pb-[env(safe-area-inset-bottom)]">
        <a href="#coll/ack" className="ack-strip flex min-h-11 items-center gap-2 border-s-3 border-s-brand bg-brand-tint px-4 text-sm font-semibold text-foreground no-underline active:bg-surface-alt">
          <span className="min-w-0 flex-1">إقرار الدين: بقي {customersWord(left)}. أكمله لتفتح باقي التطبيق.</span>
          <ChevronLeft aria-hidden className="size-4.5 flex-none text-soft" />
        </a>
      </nav>
    );
  }

  const cols = tabs.map((t) => (t.id === current ? '1.7fr' : t.center ? '1.15fr' : '1fr')).join(' ');
  return (
    <nav aria-label="التنقل بين الشاشات" style={{ viewTransitionName: 'bottomnav', bottom: `calc(${GAP}px + env(safe-area-inset-bottom))` } as React.CSSProperties}
      className="bottomnav fixed inset-x-4 z-20 mx-auto max-w-[728px]">
      <div className="cut grid h-16 items-center gap-1 bg-bar px-2 transition-[grid-template-columns] duration-200 dark:outline dark:outline-1 dark:outline-line-strong"
        style={{ gridTemplateColumns: cols }}>
        {tabs.map(({ id, label, href, Icon, center }) => {
          const on = id === current;
          if (center) {
            // زر التصوير: العمل الأكثر تكراراً، أحمر في الوسط قريباً من الإبهام
            return (
              <a key={id} href={href} data-view={id} aria-label={label}
                className="tab cut-md flex h-[52px] items-center justify-center bg-brand text-white active:bg-brand-pressed">
                <Icon aria-hidden className="size-6.5" strokeWidth={1.8} />
              </a>
            );
          }
          return (
            <a key={id} href={href} data-view={id} aria-current={on ? 'page' : undefined} aria-label={on ? undefined : label}
              className={cn('tab flex h-12 min-w-0 items-center justify-center gap-2 text-base font-bold no-underline transition-colors duration-150',
                on ? 'cut-sm bg-white text-ink-black' : 'text-on-dark-muted active:bg-press-on-dark')}>
              {/* الشاشة الضيقة (تكبير الخط 150%): اسم الشاشة الحالية وحده، حتى لا يُقصّ */}
              <Icon aria-hidden className={cn('size-5.5 flex-none', on && 'max-[340px]:hidden')} strokeWidth={on ? 2 : 1.7} />
              {on ? <span className="truncate">{label}</span> : null}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
