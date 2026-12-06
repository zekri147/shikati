// شاشة «اليوم» (ميداني 2.0، 3/12/2026، بطلب ZEKRI): أول ما يراه الموظف عند فتح التطبيق.
// ما في عهدته الآن ومجموعه، وأقدم شيك معه، ثم الإيداع والتسليم، ثم ما يحتاجه الآن: استلام ينتظر تأكيده،
// وإقرار الدين، والشيكات المتأخرة والمرفوضة. قراءة فقط من بيانات قسم الشيكات وحالة الإقرار: لا كتابة في زوهو.
import { useRef } from 'react';
import { Bell, ChevronLeft, Landmark, ScanLine, Send } from 'lucide-react';
import { Amount, BigAmount, Ltr, Num } from '@/components/ltr';
import { useAlertCount } from '@/components/nav';
import { UserMenu, type MenuLink } from '@/components/shell';
import { ackLeft, type AckStatus } from '@/lib/ack';
import type { Me } from '@/lib/api';
import { chequeWord, customersWord, daysCount, longDate, sum, todayIso } from '@/lib/format';
import { load as loadKey } from '@/lib/storage';
import { markShared } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { DEST_LABELS, LATE_DAYS, URGENT_DAYS, detailHash } from './ui';
import { heldByMe } from './custody';
import type { Cheque, ChequesData } from './types';

const greeting = () => (new Date().getHours() < 12 ? 'صباح الخير' : 'مساء الخير');
const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

export function TodayPage({ me, data, links, ack, hasAck }: { me: Me; data: ChequesData | null; links: MenuLink[]; ack: AckStatus | null; hasAck: boolean }) {
  const alerts = useAlertCount();
  const name = me.user.display_name || me.user.username;
  const isAdmin = me.user.role === 'admin';
  const loc = loadKey('shikati-location');

  // في عهدتي: الشيكات في الحوزة التي أحملها، دون ما سلّمته وينتظر تأكيد المستلم
  const held = data ? [...data.agb_in_hand.items, ...data.rostomia_in_hand.items, ...data.no_destination.items].filter(heldByMe) : [];
  held.sort((a, b) => b.days - a.days);
  const near = held.filter((c) => c.days > LATE_DAYS && c.days <= URGENT_DAYS).length;
  const late = held.filter((c) => c.days > URGENT_DAYS).length;
  // الجاهز للإيداع في بنك AGB: في عهدتي، دون قفل ولا تسليم معلّق
  const ready = data ? data.agb_in_hand.items.filter((c) => heldByMe(c) && !c.lock && !c.custody?.to) : [];

  return (
    <>
      <div className={cn('relative -mx-4 -mt-[calc(16px+env(safe-area-inset-top))] px-4 pt-[calc(12px+env(safe-area-inset-top))] text-white', !held.length && 'pb-6')}>
        {/* اللوح الأسود: يمتد تحت نصف بطاقة الشيك إن وُجدت، وإلا يحيط بالمحتوى كله */}
        <div aria-hidden className={cn('cut-hero absolute inset-x-0 top-0 bg-hero', held.length ? 'bottom-20' : 'bottom-0')} />
        <div className="relative">
          <header className="flex items-center gap-3">
            <UserMenu name={name} links={links}>
              <button type="button" id="menu-btn" aria-label={'القائمة: ' + name}
                className="cut-sm flex size-11 flex-none items-center justify-center bg-brand text-lg font-bold text-white active:bg-brand-pressed">
                {name.trim().charAt(0)}
              </button>
            </UserMenu>
            <div className="flex min-w-0 flex-1 flex-col">
              {/* لا قصّ بالنقاط: الاسم اللاتيني في آخر السطر العربي كان يُقصّ من أوله («RI…»)، فينزل إلى سطر ثانٍ */}
              <span className="text-lg font-bold leading-snug [overflow-wrap:anywhere]">{greeting()}، <bdi>{firstName(name)}</bdi></span>
              <span className="text-sm text-on-dark-muted">{longDate(todayIso())}{loc ? ' · ' + loc : ''}</span>
            </div>
            <a href="#cheques/alerts" aria-label={alerts ? `التنبيهات، ${chequeWord(alerts)} تحتاج متابعة` : 'التنبيهات'}
              className="relative flex size-11 flex-none items-center justify-center bg-hero-raised text-white active:bg-press-on-dark">
              <Bell aria-hidden className="size-5.5" strokeWidth={1.7} />
              {alerts ? <span className="num absolute -top-2 -start-2 min-w-6 bg-brand px-1 text-center text-sm font-semibold leading-6 text-white">{alerts}</span> : null}
            </a>
          </header>

          {/* ما في العهدة: المجموع وأقدم شيك، أو حالة فارغة واحدة صغيرة (6/12/2026) فيصعد «يحتاجك الآن» */}
          {!data ? (
            <section aria-label="ما في عهدتك" className="mt-6 flex flex-col gap-2">
              <span className="text-sm text-on-dark-muted">في عهدتك الآن</span>
              <span aria-hidden className="block h-12 w-56 bg-hero-raised" />
            </section>
          ) : held.length ? (
            <>
              <section aria-label="ما في عهدتك" className="mt-6 flex animate-rise flex-col gap-1">
                <span className="text-sm text-on-dark-muted">في عهدتك الآن</span>
                <BigAmount value={sum(held)} className="text-4xl max-[360px]:text-3xl" unitClassName="text-on-dark-muted opacity-100" />
                <span className="mt-1 flex flex-wrap gap-x-4 text-sm text-white">
                  <span>{chequeWord(held.length)}</span>
                  {late ? <span className="flex items-center gap-2"><span aria-hidden className="size-2 bg-brand" />{late === 1 ? 'واحد' : <Num>{late}</Num>} تجاوز 14 يوماً</span> : null}
                  {near ? <span className="flex items-center gap-2"><span aria-hidden className="size-2 bg-warning" />{near === 1 ? 'واحد يقترب' : <><Num>{near}</Num> تقترب</>} من 14 يوماً</span> : null}
                </span>
              </section>
              <TodayDone data={data} isAdmin={isAdmin} />
              <div className="mt-5 animate-rise [animation-delay:80ms]"><ChequeStack c={held[0]} more={held.length - 1} /></div>
            </>
          ) : (
            <>
              <a href="#cheques/new" className="cut-md mt-6 flex min-h-[72px] animate-rise items-center gap-3 bg-hero-raised px-4 py-3 text-white no-underline active:bg-press-on-dark">
                <span aria-hidden className="cut-sm flex size-11 flex-none items-center justify-center bg-brand"><ScanLine className="size-5.5" strokeWidth={1.8} /></span>
                <span className="flex min-w-0 flex-1 flex-col leading-snug">
                  <span className="text-base font-bold">لا شيك في عهدتك الآن</span>
                  <span className="text-sm text-on-dark-muted">صوّر الشيك الذي تستلمه، فيدخل عهدتك</span>
                </span>
                <ChevronLeft aria-hidden className="size-5 flex-none text-on-dark-muted" />
              </a>
              <TodayDone data={data} isAdmin={isAdmin} />
            </>
          )}
        </div>
      </div>

      <div className="mt-4 grid animate-rise grid-cols-1 gap-3 [animation-delay:160ms] min-[340px]:grid-cols-[1.15fr_1fr]">
        <a href="#cheques" className="cut-md flex min-h-16 items-center gap-3 bg-hero px-4 py-2 text-white no-underline active:bg-hero-raised dark:bg-surface-alt">
          <Landmark aria-hidden className="size-5.5 flex-none" strokeWidth={1.7} />
          <span className="flex min-w-0 flex-col leading-snug">
            <span className="text-base font-bold">أودِع الجاهز</span>
            <span className="truncate text-sm text-on-dark-muted">{ready.length ? <>{chequeWord(ready.length)} · <Amount value={sum(ready)} /></> : 'لا شيء لبنك AGB'}</span>
          </span>
        </a>
        <a href="#cheques" className="cut-md flex min-h-16 items-center gap-3 bg-surface px-4 py-2 text-foreground no-underline active:bg-surface-alt">
          <Send aria-hidden className="size-5.5 flex-none rtl:-scale-x-100" strokeWidth={1.7} />
          <span className="min-w-0 text-base font-bold">سلّم لزميل</span>
        </a>
      </div>

      <NeedsYou data={data} ack={hasAck ? ack : null} isAdmin={isAdmin} alerts={alerts} />
    </>
  );
}

// عمل اليوم (6/12/2026، بطلب ZEKRI): ما استُلم اليوم (تاريخ الاستلام) وما أُودع اليوم (تاريخ الإيداع في زوهو، فيشمل
// ما أودعته دالة رسائل البنك). للمدير كل الشيكات، وللمندوب شيكاته (عهدته أو عملاؤه). قراءة فقط من قائمة الشيكات
function TodayDone({ data, isAdmin }: { data: ChequesData; isAdmin: boolean }) {
  const today = todayIso();
  const mine = data.all.filter((c) => !c.transfer && (isAdmin || c.own));
  const got = mine.filter((c) => (c.date || '').slice(0, 10) === today);
  const dep = mine.filter((c) => (c.deposit_date || '').slice(0, 10) === today);
  const cell = (label: string, list: Cheque[]) => (
    <div className="flex min-w-0 flex-col">
      <dt className="text-sm text-on-dark-muted">{label}</dt>
      <dd className="m-0 truncate text-base font-semibold text-white">
        {list.length ? <>{chequeWord(list.length)} <span className="text-sm font-normal text-on-dark-muted">· <Amount value={sum(list)} /></span></> : 'لا شيء بعد'}
      </dd>
    </div>
  );
  return (
    <dl aria-label="عمل اليوم" className="m-0 mt-4 grid animate-rise grid-cols-2 gap-3 border-t border-line-on-dark pt-3 [animation-delay:40ms]">
      {cell('استُلم اليوم', got)}
      {cell('أُودع اليوم', dep)}
    </dl>
  );
}

// بطاقة أقدم شيك في العهدة، حمراء، وخلفها بطاقتان تدلّان على عدد الباقي. المسها لتفاصيله
function ChequeStack({ c, more }: { c: Cheque; more: number }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const dest = c.destination ? DEST_LABELS[c.destination] || c.destination : 'الوجهة غير محددة';
  return (
    <a ref={ref} href={detailHash(c.id)} onClick={() => markShared(c.id, ref.current)}
      aria-label={`أقدم شيك في عهدتك: ${c.customer}، افتح التفاصيل`}
      className="relative block text-white no-underline">
      {more > 1 ? <span aria-hidden className="cut absolute inset-x-6 top-0 h-[150px] bg-hero-raised" /> : null}
      {more > 0 ? <span aria-hidden className="cut absolute inset-x-3 top-3 h-[150px] bg-chip-off" /> : null}
      <span className={cn('cut relative flex min-h-[150px] flex-col bg-brand px-4 pb-3 pt-4 active:bg-brand-pressed', more > 0 && 'mt-6')}>
        <span className="flex items-center justify-between gap-2 text-sm">
          <span className="truncate opacity-90">شيك · {dest}{c.location ? ' · ' + c.location : ''}</span>
          <span className="flex flex-none items-center gap-2 bg-press-on-brand px-2">
            <span aria-hidden className="size-1.5 bg-white" />{c.days ? 'منذ ' + daysCount(c.days) : 'اليوم'}
          </span>
        </span>
        <Ltr className="mt-3 block truncate text-base font-semibold" ><span data-vt="cust">{c.customer}</span></Ltr>
        <span data-vt="amt"><BigAmount value={c.amount} className="text-2xl leading-tight" unitClassName="text-base opacity-90" /></span>
        <span className="mt-auto flex items-center justify-between border-t border-dashed border-line-on-dark pt-2 text-sm">
          <Num className="tracking-[.2em] opacity-90">{c.cheque_number ? 'N° ' + c.cheque_number : 'رقم غير مسجّل'}</Num>
          <span className="opacity-90">{more ? `و${chequeWord(more)} غيره` : 'المس للتفاصيل'}</span>
        </span>
      </span>
    </a>
  );
}

type Need = { key: string; href: string; node: React.ReactNode };

// «يحتاجك الآن»: بطاقات في شبكة من عمودين، أعجلها أولاً. لا تمرير أفقي. اسم العميل في سطرين على الأكثر
function NeedsYou({ data, ack, isAdmin, alerts }: { data: ChequesData | null; ack: AckStatus | null; isAdmin: boolean; alerts: number }) {
  if (!data) return null;
  const needs: Need[] = [];

  // استلام ينتظر تأكيدي: بطاقة لكل من سلّمني
  const incoming = data.all.filter((c) => c.custody?.incoming);
  const byFrom = new Map<string, Cheque[]>();
  for (const c of incoming) { const f = c.custody?.from || 'زميل'; byFrom.set(f, [...(byFrom.get(f) || []), c]); }
  for (const [from, list] of byFrom) {
    needs.push({ key: 'in-' + from, href: '#cheques/alerts', node: (
      <>
        <span className="flex items-center gap-2">
          <span aria-hidden className="flex size-8 flex-none items-center justify-center bg-hero text-sm font-bold text-white dark:bg-surface-alt">{from.charAt(0)}</span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{from}</span>
          <span className="bg-warning-tint px-2 text-sm font-semibold text-warning">ينتظرك</span>
        </span>
        <span className="mt-2 text-base font-bold">سلّمك {list.length === 1 ? 'شيكاً' : list.length === 2 ? 'شيكين' : chequeWord(list.length)}</span>
        <Amount value={sum(list)} className="text-sm text-muted" />
        <Go>طابِق وأكّد</Go>
      </>
    ) });
  }

  // إقرار الدين: حلقة التقدّم، ما دام في الصورة عملاء لم يُقَرّ بدينهم
  const left = ackLeft(ack);
  if (ack && left > 0) {
    const pct = ack.total ? ack.done / ack.total : 0;
    needs.push({ key: 'ack', href: '#coll/ack', node: (
      <>
        <span className="flex items-center gap-3">
          <Ring pct={pct} label={`${ack.done}/${ack.total}`} />
          <span className="text-base font-bold leading-snug">أقرّ بدين عملائك</span>
        </span>
        <span className="mt-1 text-sm text-muted">بقي {customersWord(left)}</span>
        <Go>أكمل</Go>
      </>
    ) });
  }

  // الشيكات المتأخرة في عهدتي، ثم المرفوضة لعملائي (وللمدير كلها): أعجلها أولاً، وثلاثة على الأكثر
  const lateHeld = [...data.agb_in_hand.items, ...data.rostomia_in_hand.items].filter((c) => heldByMe(c) && c.days > LATE_DAYS).sort((a, b) => b.days - a.days);
  for (const c of lateHeld.slice(0, 2)) {
    const urgent = c.days > URGENT_DAYS;
    needs.push({ key: 'late-' + c.id, href: detailHash(c.id), node: (
      <>
        <span className="flex items-start justify-between gap-2">
          <Ltr className="line-clamp-2 min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{c.customer}</Ltr>
          <span className={cn('flex-none px-2 text-sm font-semibold', urgent ? 'bg-brand-tint text-danger' : 'bg-warning-tint text-warning')}>{urgent ? 'عاجل' : 'متأخر'}</span>
        </span>
        <span className="mt-2 text-base font-bold">شيك معك منذ {daysCount(c.days)}</span>
        <Amount value={c.amount} className="text-sm text-muted" />
        {/* أربعة عشر خطاً: يوم لكل خط حتى يصير التأخر عاجلاً */}
        <span aria-hidden className="mt-auto grid grid-cols-14 gap-0.5 pt-2">
          {Array.from({ length: 14 }, (_, i) => <span key={i} className={cn('h-1.5', i < Math.min(14, c.days) ? (urgent ? 'bg-brand' : 'bg-warning') : 'bg-chip-off')} />)}
        </span>
      </>
    ) });
  }
  const rejected = data.rejected.items.filter((c) => isAdmin || c.own).slice(0, 1);
  for (const c of rejected) {
    needs.push({ key: 'rej-' + c.id, href: detailHash(c.id), node: (
      <>
        <span className="flex items-start justify-between gap-2">
          <Ltr className="line-clamp-2 min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{c.customer}</Ltr>
          <span className="flex-none bg-brand-tint px-2 text-sm font-semibold text-danger">مرفوض</span>
        </span>
        <span className="mt-2 text-base font-bold">شيك رفضه البنك</span>
        <Amount value={c.amount} className="text-sm text-muted" />
        <Go>تابعه مع العميل</Go>
      </>
    ) });
  }

  return (
    <section aria-labelledby="needs-h" className="mt-6 animate-rise [animation-delay:240ms]">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="needs-h" className="m-0 text-lg font-bold">يحتاجك الآن</h2>
        {alerts ? <a href="#cheques/alerts" className="flex min-h-11 items-center gap-1 text-sm font-semibold text-danger no-underline">كل التنبيهات <Num>{String(alerts)}</Num><ChevronLeft aria-hidden className="size-4" /></a> : null}
      </div>
      {needs.length ? (
        <ul className="m-0 mt-2 grid list-none grid-cols-1 gap-3 p-0 min-[300px]:grid-cols-2">
          {/* البطاقة الأخيرة وحدها في صفها تأخذ العرض كاملاً، فلا يبقى نصف الصف فارغاً */}
          {needs.map((n, i) => (
            <li key={n.key} className={cn('flex', needs.length % 2 === 1 && i === needs.length - 1 && 'min-[300px]:col-span-2')}>
              <a href={n.href} className="cut flex min-h-[132px] w-full flex-col bg-surface p-3 text-foreground no-underline active:bg-surface-alt">{n.node}</a>
            </li>
          ))}
        </ul>
      ) : <p className="m-0 mt-2 bg-surface px-4 py-4 text-base text-muted">لا شيء ينتظرك الآن. الشيك الذي تستلمه: صوّره من الزر الأحمر في الأسفل.</p>}
    </section>
  );
}

const Go = ({ children }: { children: React.ReactNode }) => (
  <span className="mt-auto flex items-center gap-1 pt-2 text-sm font-bold text-danger">{children}<ChevronLeft aria-hidden className="size-4" /></span>
);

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
