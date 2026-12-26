// ما ينتظر المستخدم في كل قسم (26/12/2026): أعداد بطاقات الرئيسية وأسطر العمليات. قراءة فقط.
// من قائمة الشيكات وحالة الإقرار المحفوظتين على الهاتف فوراً، ثم من الخادم. وللمدير ما ينتظر التحقق.
import { useEffect, useMemo, useState } from 'react';
import { ackLeft, useAckStatus } from './ack';
import { api, type Me } from './api';
import { readCache, writeCache } from './cache';
import { can, hasAck, opsOf, type CountKey, type Place } from './places';
import { countAlerts, savedScope } from '@/features/cheques/alerts';
import { bankNeeds, type BankData } from '@/lib/bankneeds';
import type { ChequesData } from '@/features/cheques/types';

export type Counts = Record<CountKey, number>;
const FRESH_MS = 20_000;

export function useCounts(me: Me): Counts {
  const isAdmin = me.user.role === 'admin';
  const key = 'cheques:' + me.user.username;
  const vKey = 'verify:' + me.user.username;
  const [data, setData] = useState<ChequesData | null>(() => readCache<ChequesData>(key)?.data || null);
  const [verify, setVerify] = useState(() => (isAdmin ? readCache<number>(vKey)?.data || 0 : 0));
  const ack = useAckStatus();
  useEffect(() => {
    let off = false;
    const get = (force: boolean) => {
      const c = readCache<ChequesData>(key);
      if (c && !force && Date.now() - c.at < FRESH_MS) setData(c.data);
      else if (can(me, 'cheques') || can(me, 'transfers')) {
        // إن تعذّر الطلب تبقى آخر الأعداد: الشاشة نفسها تعرض الخطأ حين تُفتح
        api<ChequesData>('/api/m/cheques').then((d) => { writeCache(key, d); if (!off) setData(d); }).catch(() => {});
      }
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
  return useMemo(() => ({
    custody: data ? data.all.filter((c) => c.custody?.incoming).length : 0,
    alerts: data ? countAlerts(data, savedScope(me)) : 0,
    // التحويل ينتظر المدير وحده: هو من يحصّله
    transfers: data && isAdmin ? data.agb_pending_collection.items.filter((c) => c.transfer && !c.clock).length : 0,
    ack: hasAck(me) ? ackLeft(ack) : 0,
    verify,
  }), [data, ack, verify, me]);
}

// مجموع القسم. والمندوب المقفل على الإقرار: ما يستطيع فتحه الآن وحده
export const placeCount = (p: Place, me: Me, n: Counts, locked: boolean) => opsOf(p, me).reduce((t, o) => t + (o.count && (o.free || !locked) ? n[o.count] : 0), 0);
