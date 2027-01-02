// ما ينتظر المستخدم في كل قسم (26/12/2026): أعداد بطاقات الرئيسية وأسطر العمليات. قراءة فقط.
// من قائمة الشيكات المحفوظة على الهاتف فوراً، ثم من الخادم. وللمدير ما ينتظر التحقق.
import { useEffect, useMemo, useState } from 'react';
import { api, type Me } from './api';
import { readCache, writeCache } from './cache';
import { can, opsOf, type CountKey, type Place } from './places';
import { countNeeds } from '@/features/cheques/alerts';
import { bankNeeds, type BankData } from '@/lib/bankneeds';
import { setLate } from '@/features/cheques/late';
import type { ChequesData } from '@/features/cheques/types';

export type Counts = Record<CountKey, number>;
const FRESH_MS = 20_000;

export function useCounts(me: Me): { n: Counts; data: ChequesData | null } {
  const isAdmin = me.user.role === 'admin';
  const key = 'cheques:' + me.user.username;
  const vKey = 'verify:' + me.user.username;
  const [data, setData] = useState<ChequesData | null>(() => readCache<ChequesData>(key)?.data || null);
  const [verify, setVerify] = useState(() => (isAdmin ? readCache<number>(vKey)?.data || 0 : 0));
  // حسابات وصناديق جديدة في زوهو تنتظر قرار المدير
  const aKey = 'accounts:' + me.user.username;
  const [accounts, setAccounts] = useState(() => (isAdmin ? readCache<number>(aKey)?.data || 0 : 0));
  const bKey = 'boxes-new:' + me.user.username;
  const [boxes, setBoxes] = useState(() => (isAdmin ? readCache<number>(bKey)?.data || 0 : 0));
  const cKey = 'cash:' + me.user.username;
  const [cash, setCash] = useState(() => (can(me, 'box') ? readCache<number>(cKey)?.data || 0 : 0));
  const eKey = 'expense:' + me.user.username;
  const [expense, setExpense] = useState(() => (isAdmin ? readCache<number>(eKey)?.data || 0 : 0));
  const gKey = 'gap:' + me.user.username;
  const [gap, setGap] = useState(() => (can(me, 'box') ? readCache<number>(gKey)?.data || 0 : 0));
  useEffect(() => {
    let off = false;
    const get = (force: boolean) => {
      const c = readCache<ChequesData>(key);
      if (c && !force && Date.now() - c.at < FRESH_MS) setData(c.data);
      else if (can(me, 'cheques') || can(me, 'transfers')) {
        // إن تعذّر الطلب تبقى آخر الأعداد: الشاشة نفسها تعرض الخطأ حين تُفتح
        api<ChequesData>('/api/m/cheques').then((d) => { writeCache(key, d); if (!off) setData(d); }).catch(() => {});
      }
      if (can(me, 'box')) api<{ n: number }>('/api/m/box/handovers/count').then(({ n }) => { writeCache(cKey, n); if (!off) setCash(n); }).catch(() => {});
      // فرق ينتظر قرار المدير، أو إعادة عدّ طلبها من الموظف
      if (can(me, 'box')) api<{ n: number }>('/api/m/box/close/count').then(({ n }) => { writeCache(gKey, n); if (!off) setGap(n); }).catch(() => {});
      // المصروف فوق الحد ينتظر المدير وحده
      if (isAdmin) api<{ n: number }>('/api/m/box/expenses/count').then(({ n }) => { writeCache(eKey, n); if (!off) setExpense(n); }).catch(() => {});
      if (isAdmin) api<{ n: number; boxes: number }>('/api/admin/accounts/count').then((r) => { writeCache(aKey, r.n - r.boxes); writeCache(bKey, r.boxes); if (!off) { setAccounts(r.n - r.boxes); setBoxes(r.boxes); } }).catch(() => {});
      if (isAdmin) {
        Promise.all([api<{ items: unknown[] }>('/api/admin/stuck'), api<BankData>('/api/admin/bank')])
          .then(([s, b]) => { const n = s.items.length + bankNeeds(b); writeCache(vKey, n); if (!off) setVerify(n); }).catch(() => {});
      }
    };
    get(false);
    const onVis = () => { if (document.visibilityState === 'visible') get(false); };
    // إشعار تسليم وصل والتطبيق مفتوح: العدد يزيد فوراً
    const onPush = () => get(true);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('mydani:push', onPush);
    return () => { off = true; document.removeEventListener('visibilitychange', onVis); window.removeEventListener('mydani:push', onPush); };
  }, [key, me.user.sections.join()]);
  setLate(data);
  const n = useMemo(() => ({
    custody: data ? data.all.filter((c) => c.custody?.incoming).length : 0,
    alerts: data ? countNeeds(data, isAdmin) : 0,
    // التحويل ينتظر المدير وحده: هو من يحصّله
    transfers: data && isAdmin ? data.agb_pending_collection.items.filter((c) => c.transfer && !c.clock).length : 0,
    cash, expense, gap, verify, accounts, boxes,
  }), [data, cash, expense, gap, verify, accounts, boxes, me]);
  return { n, data };
}

// مجموع القسم
export const placeCount = (p: Place, me: Me, n: Counts) => opsOf(p, me).reduce((t, o) => t + (o.count ? n[o.count] : 0), (p.counts || []).reduce((t, k) => t + n[k], 0));
