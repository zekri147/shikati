// ما تشترك فيه شاشات قوائم الشيكات: البيانات وتحديثها (useCheques)، والتحديد (usePicks)،
// وإطار القائمة (ListPage: الرأس والرقم وشريط الأدوات)، وشريط العملية أسفلها (PickBar).
// ما يجب أن يبقى حين يفتح الموظف شيكاً ويرجع يُحفظ هنا في Screen، لا في الشاشة نفسها: هي تُبنى من جديد عند الرجوع.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Money, Hero } from '@/components/plain';
import { PullToRefresh } from '@/components/pull';
import { ListTools } from '@/components/search';
import { ErrorBox, RefreshButton, ScreenHead, SkeletonList } from '@/components/shell';
import { toast } from '@/components/toast';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { api, errText, type Me } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { norm, sum } from '@/lib/format';
import { haptic } from '@/lib/motion';
import { load as loadKey, save as saveKey } from '@/lib/storage';
import { savedOr } from './alerts';
import type { Recipient } from './deposit';
import { setLate } from './late';
import { canPick, inBank, MAX_BATCH } from './rules';
import type { RunRequest } from './runs';
import type { Cheque, ChequesData } from './types';

const STALE_MS = 60_000;
export const PAGE = 60;
const LOC_KEY = 'shikati-location';
const CUSTODY_KEY = 'shikati-custody';
export const LOCATIONS = [{ value: '', label: 'الكل' }, { value: 'الجزائر', label: 'الجزائر' }, { value: 'العلمة', label: 'العلمة' }];

// ——— البيانات ———
// آخر بيانات على الهاتف تُعرض فوراً، ثم تُحدَّث. الإيداع ينتظر البيانات الجديدة (fresh).
// still: لا تحديث من نفسه أثناء التأكيد أو التحديد
export function useCheques(me: Me, still: () => boolean) {
  const cacheKey = 'cheques:' + me.user.username;
  const [cached] = useState(() => readCache<ChequesData>(cacheKey));
  const [data, setData] = useState<ChequesData | null>(cached ? cached.data : null);
  setLate(data);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(cached ? cached.at : 0);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const running = useRef<Promise<boolean> | null>(null);
  const stillRef = useRef(still);
  stillRef.current = still;

  // يعود بـ true إن وصلت بيانات جديدة. التحديث المطلوب بعد عملية لا يضيع إن كان قبله تحديث جارٍ: ينتظره ثم يقرأ
  const load = useCallback(async (refresh: boolean): Promise<boolean> => {
    if (running.current && !refresh) return false;
    while (running.current) await running.current;
    const read = (async () => {
      try {
        const d = await api<ChequesData>('/api/m/cheques' + (refresh ? '?refresh=1' : ''));
        setData(d);
        setLoadedAt(Date.now());
        setFresh(true);
        setError('');
        writeCache(cacheKey, d);
        return true;
      } catch (e) {
        setData((old) => { if (old) toast(errText(e), 'err'); else setError(errText(e)); return old; });
        return false;
      }
    })();
    running.current = read;
    setBusy(true);
    const ok = await read;
    running.current = null;
    setBusy(false);
    return ok;
  }, [cacheKey]);

  useEffect(() => { load(false); }, [load]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    // حين يعود الموظف إلى التطبيق
    const onVis = () => { if (document.visibilityState === 'visible' && !stillRef.current() && Date.now() - loadedAt > STALE_MS) load(false); };
    // إشعار تسليم وصل والتطبيق مفتوح (lib/page.tsx): تحديث فوري، فيظهر «ينتظر جوابك»
    const onPush = () => { if (!stillRef.current()) load(false); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('mydani:push', onPush);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('mydani:push', onPush); };
  }, [load, loadedAt]);
  return { data, fresh, error, loadedAt, busy, load };
}

// ——— التحديد ———
export function usePicks(data: ChequesData | null, isAdmin: boolean) {
  const [map, setMap] = useState<Map<string, Cheque>>(new Map());
  const set = useCallback((items: Cheque[]) => setMap((m) => (items.length || m.size ? new Map(items.map((c) => [c.id, c])) : m)), []);
  // ما لم يعد قابلاً للعملية يخرج من التحديد
  useEffect(() => {
    if (!data) return;
    const available = new Set([...data.agb_in_hand.items, ...data.rostomia_in_hand.items, ...data.no_destination.items].filter((c) => !c.lock && canPick(c, isAdmin)).map((c) => c.id));
    if (isAdmin) for (const c of data.agb_pending_collection.items) if (!c.clock) available.add(c.id);
    setMap((m) => {
      const n = new Map([...m].filter(([id]) => available.has(id)));
      return n.size === m.size ? m : n;
    });
  }, [data]);
  const toggle = (c: Cheque) => {
    haptic();
    setMap((m) => {
      const n = new Map(m);
      if (n.has(c.id)) n.delete(c.id);
      // التحصيل لا يجتمع مع الإيداع: لكل منهما شاشته، فالتحديد القديم من شاشة أخرى يسقط
      else if (n.size && inBank(c) !== inBank(n.values().next().value)) return new Map([[c.id, c]]);
      else if (n.size >= MAX_BATCH) { toast(`يمكن تحديد ${MAX_BATCH} شيكاً على الأكثر في المرة الواحدة.`, 'warn'); return m; }
      else n.set(c.id, c);
      return n;
    });
  };
  const items = [...map.values()];
  return { size: map.size, has: (id: string) => map.has(id), set, toggle, clear: () => set([]), inHand: items.filter((c) => !inBank(c)), banked: items.filter(inBank) };
}

// ——— ما تأخذه كل شاشة ———
// اختيارات تبقى بين الشاشات: الموقع، وطول القائمة، وتصفية العهدة، وبنك الإيداع ومكان الرستمية
type Keep = { loc: string; limit: number; custody: string; hand: string; dest: '' | 'rost'; rostTo: Recipient };
export function useKeepers(isAdmin: boolean) {
  const [keep, setKeep] = useState<Keep>(() => ({
    loc: loadKey(LOC_KEY), limit: PAGE, dest: '', rostTo: '',
    // تصفية الإيداع بالعهدة للمدير وحده. الموظف يرى ما في عهدته
    custody: isAdmin ? savedOr(CUSTODY_KEY, '') : 'mine',
    // «سلّمت»: ما في عهدتي، والمدير يستطيع عرض ما عند غيره ليسلّمه
    hand: 'mine',
  }));
  const put = (x: Partial<Keep>) => {
    if (x.loc !== undefined) saveKey(LOC_KEY, x.loc);
    if (x.custody !== undefined) saveKey(CUSTODY_KEY, x.custody);
    setKeep((k) => ({ ...k, ...x }));
  };
  return { keep, put };
}

export type Screen = Omit<ReturnType<typeof useCheques>, 'data'> & ReturnType<typeof useKeepers> & {
  me: Me; isAdmin: boolean; data: ChequesData | null; transfers: Cheque[];
  picks: ReturnType<typeof usePicks>;
  // بعد العملية: ما تمّ ينطوي (leaving)، ثم يُخفى (gone) حتى تصل البيانات الجديدة
  leaving: Set<string>; gone: Set<string>;
  // تبدأ عملية على المحدد (runs.tsx)
  start: (r: RunRequest) => void;
};

export const matches = (c: Cheque, loc: string, q: string) =>
  (!loc || c.location === loc) &&
  (!q || norm(c.customer).includes(q) || norm(c.cheque_number).includes(q) || norm(c.invoices).includes(q) || norm(c.number) === q || norm(c.vendor).includes(q));

export const LocationPick = ({ x }: { x: Screen }) => (
  <Segmented label="الموقع" className="min-w-0 flex-[2]" value={x.keep.loc} options={LOCATIONS} onChange={(loc) => x.put({ loc, limit: PAGE })} />
);

// إطار القائمة: الرأس، ثم الرقم الكبير (hero) أو سطر الحالة (status) ومعه زر التحديث، ثم شريط الأدوات، ثم المحتوى.
// onSearch: يعرض شريط الموقع والعدسة. filter: زر تصفية إضافي فيه
export function ListPage({ x, title, head, hero, status, onSearch, filter, rows = 8, children }: {
  x: Screen; title: React.ReactNode;
  // رأس الشاشة كله بدل العنوان والرقم (الإيداع)
  head?: React.ReactNode;
  hero?: { label: string; value: number | null }; status?: React.ReactNode;
  onSearch?: (q: string) => void; filter?: React.ReactNode; rows?: number; children: React.ReactNode;
}) {
  const refresh = <RefreshButton busy={x.busy} loadedAt={x.loadedAt} onClick={() => x.load(true)} />;
  return (
    <>
      <PullToRefresh busy={x.busy} onRefresh={() => x.load(true)} disabled={x.picks.size > 0} />
      {head || <ScreenHead title={title} up="cheques" />}
      {head ? null : hero && x.data ? <Hero {...hero} end={refresh} /> : (
        <div className="mt-2 flex min-h-11 items-center justify-between gap-3">
          <div className="min-w-0 text-sm text-muted" aria-live="polite">{x.data ? status : null}</div>
          {refresh}
        </div>
      )}
      {onSearch ? (
        <ListTools className={head || (hero && x.data) ? 'mt-4' : 'mt-2'} placeholder="بحث باسم الزبون أو رقم الشيك أو الفاتورة" onSearch={(v) => { onSearch(norm(v)); x.put({ limit: PAGE }); }}>
          <LocationPick x={x} />
          {filter}
        </ListTools>
      ) : null}
      {x.error && !x.data ? <ErrorBox onRetry={() => x.load(true)}>{x.error}</ErrorBox> : !x.data ? <SkeletonList rows={rows} /> : <div aria-live="polite">{children}</div>}
    </>
  );
}

// الشريط الثابت أسفل الشاشة حين يُحدَّد شيء
export const PickBar = ({ children }: { children: React.ReactNode }) => (
  <div className="actionbar fixed inset-x-0 bottom-0 z-[21] mx-auto flex max-w-[760px] animate-bar-in flex-col gap-2 border-t border-line bg-background px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-2">{children}</div>
);
// المحدد ومجموعه و«إلغاء»
export const PickSum = ({ label, items, onClear }: { label: string; items: Cheque[]; onClear: () => void }) => (
  <div className="flex items-center justify-between gap-2">
    <div className="flex flex-wrap items-baseline gap-x-2 text-base leading-snug">
      <span className="font-semibold">{label}</span>
      <Money value={sum(items)} className="text-base" />
    </div>
    <Button variant="ghost" className="-me-2 min-w-11 px-2 text-sm text-muted" onClick={onClear}>إلغاء</Button>
  </div>
);
