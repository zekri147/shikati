// الرئيسية وشاشات الأقسام (26/12/2026، بطلب ZEKRI): الرئيسية تعرض الأقسام وحدها بعدد ما ينتظر في كل قسم،
// والقسم يعرض عملياته. الخريطة نفسها في lib/places.ts، والأعداد في lib/counts.ts.
import { ChevronLeft, Moon, Sun } from 'lucide-react';
import { Money, PLAIN_LI, PlainHead, PlainList, PLAIN_ROW, TOP_TOOL } from '@/components/plain';
import { Logo, Note, ScreenHead } from '@/components/shell';
import type { Me } from '@/lib/api';
import { placeCount, useCounts } from '@/lib/counts';
import { useGlance } from '@/lib/glance';
import { fmtAmount, longDate, todayIso } from '@/lib/format';
import { opsOf, placeHash, placesOf, type AccountAct, type Op, type Place } from '@/lib/places';
import { toggleTheme, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

const greeting = () => (new Date().getHours() < 12 ? 'صباح الخير' : 'مساء الخير');
const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

const Count = ({ n }: { n: number }) => <span className="num min-w-7 flex-none bg-brand px-2 text-center text-base font-semibold leading-7 text-white">{n}</span>;

export function HomeScreen({ me }: { me: Me }) {
  const { n: counts, data } = useCounts(me);
  const glance = useGlance(me, counts, data);
  const dark = useTheme() === 'dark';
  const ThemeIcon = dark ? Sun : Moon;
  return (
    <>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <Logo />
        <button type="button" onClick={toggleTheme} aria-label={dark ? 'الوضع الفاتح' : 'الوضع الداكن'} className={cn(TOP_TOOL, '-me-2')}>
          <ThemeIcon aria-hidden className="size-6" strokeWidth={1.7} />
        </button>
      </div>
      <p className="m-0 mt-5 text-base text-muted">{longDate(todayIso())}</p>
      <h1 className="m-0 text-3xl font-bold leading-snug [overflow-wrap:anywhere]">{greeting()}، <bdi>{firstName(me.user.display_name || me.user.username)}</bdi></h1>
      <nav aria-label="الأقسام" className="mt-4">
        <PlainList>
          {placesOf(me).map((p) => {
            const n = placeCount(p, me, counts);
            const g = glance[p.id];
            return (
              <li key={p.id} className={PLAIN_LI}>
                <a href={placeHash(p.id)} data-place={p.id} aria-label={[p.title, n ? `${n} تنتظرك` : '', g ? `${g.text}${g.amount === undefined ? '' : ' ' + fmtAmount(g.amount)}` : '', ...(g?.why || [])].filter(Boolean).join('، ')}
                  className="row-in flex min-h-24 items-center gap-4 py-5 text-foreground no-underline">
                  <span className="relative grid size-13 flex-none place-items-center bg-tile">
                    <p.Icon aria-hidden className="size-6.5" strokeWidth={1.6} />
                    {n ? <span className="num absolute -end-2 -top-2 min-w-5.5 bg-brand px-1 text-center text-sm font-semibold leading-[22px] text-white">{n}</span> : null}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="text-xl font-bold leading-snug">{p.title}</span>
                      {g?.amount === undefined ? null : <Money value={g.amount} className="text-lg max-[360px]:text-base" />}
                    </span>
                    {g || p.sub ? <span className="text-sm text-muted">{g ? g.text : p.sub!(me)}</span> : null}
                    {g?.why.length ? <span className="text-sm font-semibold text-danger">{g.why.join('، ')}</span> : null}
                  </span>
                </a>
              </li>
            );
          })}
        </PlainList>
      </nav>
      {/* لم يفتح له المدير أي قسم */}
      {placesOf(me).length === 1 ? <Note className="mt-4">لا أقسام مفتوحة لك بعد. اطلب من المدير فتح ما تحتاجه.</Note> : null}
    </>
  );
}

export function PlaceScreen({ place, me, onAct }: { place: Place; me: Me; onAct: (a: AccountAct) => void }) {
  const { n: counts } = useCounts(me);
  const theme = useTheme();
  const row = cn('op-row w-full text-start', PLAIN_ROW);
  const inner = (o: Op) => {
    const n = o.count ? counts[o.count] : 0;
    const sub = o.act === 'theme' ? (theme === 'dark' ? 'داكن الآن، المس للفاتح' : 'فاتح الآن، المس للداكن') : o.sub;
    return (
      <>
        {o.group ? null : <span className="grid size-11 flex-none place-items-center bg-tile"><o.Icon aria-hidden className={cn('size-5.5', o.danger && 'text-danger')} strokeWidth={1.7} /></span>}
        <span className="flex min-w-0 flex-1 flex-col leading-snug">
          <span className={cn('text-base font-semibold', o.danger && 'text-danger')}>{o.title}</span>
          {sub ? <span className="text-sm text-muted">{sub}</span> : null}
        </span>
        {n ? <Count n={n} /> : null}
        {o.act ? null : <ChevronLeft aria-hidden className="size-5 flex-none text-soft" />}
      </>
    );
  };
  const ops = opsOf(place, me);
  return (
    <>
      <ScreenHead title={place.title} up="home" />
      {[...new Set(ops.map((o) => o.group))].map((g) => <section key={g || ''} className={g ? 'mt-7' : 'mt-4'}>{g ? <PlainHead title={g} /> : null}<PlainList>
        {ops.filter((o) => o.group === g).map((o) => (
          <li key={o.id} className={PLAIN_LI}>
            {o.act ? <button type="button" className={row} onClick={() => onAct(o.act!)}>{inner(o)}</button>
              : <a href={o.href} data-op={o.id} className={row}>{inner(o)}</a>}
          </li>
        ))}
      </PlainList></section>)}
    </>
  );
}
