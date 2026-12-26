// الرئيسية وشاشات الأقسام (26/12/2026، بطلب ZEKRI): الرئيسية تعرض الأقسام وحدها بعدد ما ينتظر في كل قسم،
// والقسم يعرض عملياته. الخريطة نفسها في lib/places.ts، والأعداد في lib/counts.ts.
import { ChevronLeft, Lock } from 'lucide-react';
import { Note, ScreenHead, Slab, Logo } from '@/components/shell';
import { toast } from '@/components/toast';
import type { Me } from '@/lib/api';
import { placeCount, useCounts } from '@/lib/counts';
import { longDate, todayIso } from '@/lib/format';
import { opsOf, placeHash, placesOf, type AccountAct, type Op, type Place } from '@/lib/places';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

const greeting = () => (new Date().getHours() < 12 ? 'صباح الخير' : 'مساء الخير');
const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

const Count = ({ n }: { n: number }) => <span className="num min-w-7 flex-none bg-brand px-2 text-center text-base font-semibold leading-7 text-white">{n}</span>;

export function HomeScreen({ me, locked }: { me: Me; locked: boolean }) {
  const counts = useCounts(me);
  return (
    <>
      <Slab>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span className="text-sm text-on-dark-muted">{longDate(todayIso())}</span>
          <Logo />
        </div>
        <h1 className="m-0 mt-3 text-2xl font-bold leading-snug [overflow-wrap:anywhere]">{greeting()}، <bdi>{firstName(me.user.display_name || me.user.username)}</bdi></h1>
      </Slab>
      <nav aria-label="الأقسام" className="mt-4">
        <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 min-[300px]:grid-cols-2">
          {placesOf(me).map((p) => {
            const n = placeCount(p, me, counts, locked);
            return (
              <li key={p.id} className="flex">
                <a href={placeHash(p.id)} data-place={p.id} aria-label={n ? `${p.title}، ${n} تنتظرك` : p.title}
                  className="cut flex min-h-[124px] w-full flex-col justify-between bg-surface p-4 text-foreground no-underline active:bg-surface-alt">
                  <span className="flex items-start justify-between gap-2">
                    <p.Icon aria-hidden className="size-7 flex-none" strokeWidth={1.6} />
                    {n ? <Count n={n} /> : null}
                  </span>
                  <span className="text-xl font-bold leading-snug">{p.title}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {/* لم يفتح له المدير أي قسم */}
      {placesOf(me).length === 1 ? <Note className="mt-4">لا أقسام مفتوحة لك بعد. اطلب من المدير فتح ما تحتاجه.</Note> : null}
    </>
  );
}

export function PlaceScreen({ place, me, locked, onAct }: { place: Place; me: Me; locked: boolean; onAct: (a: AccountAct) => void }) {
  const counts = useCounts(me);
  const theme = useTheme();
  const row = 'op-row flex min-h-[72px] w-full items-center gap-4 bg-surface px-4 py-3 text-start text-foreground no-underline active:bg-surface-alt';
  const inner = (o: Op, shut: boolean) => {
    const n = o.count ? counts[o.count] : 0;
    const sub = shut ? 'تُفتح بعد إقرار الدين' : o.act === 'theme' ? (theme === 'dark' ? 'داكن الآن، المس للفاتح' : 'فاتح الآن، المس للداكن') : o.sub;
    return (
      <>
        <o.Icon aria-hidden className={cn('size-6 flex-none', shut && 'text-soft', o.danger && 'text-danger')} strokeWidth={1.7} />
        <span className="flex min-w-0 flex-1 flex-col leading-snug">
          <span className={cn('text-base font-bold', shut && 'text-muted', o.danger && 'text-danger')}>{o.title}</span>
          {sub ? <span className="text-sm text-muted">{sub}</span> : null}
        </span>
        {n && !shut ? <Count n={n} /> : null}
        {shut ? <Lock aria-hidden className="size-4.5 flex-none text-soft" /> : o.act ? null : <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />}
      </>
    );
  };
  return (
    <>
      <ScreenHead title={place.title} up="home" />
      <ul className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
        {opsOf(place, me).map((o) => {
          const shut = locked && !o.free;
          return (
            <li key={o.id}>
              {o.act ? <button type="button" className={row} onClick={() => onAct(o.act!)}>{inner(o, false)}</button>
                : shut ? <button type="button" className={row} onClick={() => toast('أكمل إقرار الدين أولاً، من قسم «العملاء».', 'warn')}>{inner(o, true)}</button>
                  : <a href={o.href} data-op={o.id} className={row}>{inner(o, false)}</a>}
            </li>
          );
        })}
      </ul>
    </>
  );
}
