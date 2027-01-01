// سطر الحالة تحت كل قسم في الرئيسية (29/12/2026، بموافقة ZEKRI): أهم رقم فيه، ثم سبب العدد الأحمر.
// الشيكات من البيانات التي قرأتها الأعداد (counts.ts)، والصندوق والديون بطلب صغير لكل منهما. آخر قيمة على الهاتف تُعرض فوراً.
// قسم بلا رقم يفيد الموظف لا يُذكر هنا، فيبقى تحته وصفه.
import { useEffect, useState } from 'react';
import { api, type Me } from './api';
import { readCache, writeCache } from './cache';
import type { Counts } from './counts';
import { chequeWord, countNoun, customersWord, sum, todayIso, transferWord } from './format';
import { can, placesOf, type PlaceId } from './places';
import { inHandOf, isLate, needsOf } from '@/features/cheques/alerts';
import { heldByMe } from '@/features/cheques/custody';
import type { ChequesData } from '@/features/cheques/types';

export type Glance = { text: string; amount?: number; why: string[] };
// أكثر من سببين يطيل البطاقة: الباقي في القسم نفسه
const MAX_WHY = 2;
const COLL_FRESH_MS = 10 * 60_000; // الديون وما دُفع للموردين: لا يتغيران كل دقيقة
type BoxStatus = { linked: boolean; balance?: number };
type DayStatus = { today: string; total: number };
type OutStatus = { count: number; total: number };
type CollStatus = { count: number; total: number; old: number };

const one = (n: number, a: string, b: string, c: string, many = c) => (n === 1 ? a : n === 2 ? b : n % 100 >= 3 && n % 100 <= 10 ? c : many);

function chequesGlance(me: Me, n: Counts, d: ChequesData): Glance | undefined {
  if (!can(me, 'cheques')) return undefined;
  const admin = me.user.role === 'admin';
  const inHand = inHandOf(d).filter((c) => c.lock !== 'done');
  const mine = inHand.filter(heldByMe);
  const needs = new Set(needsOf(d, admin).map((x) => x.c.id));
  const late = mine.filter((c) => isLate(c) && !needs.has(c.id)).length;
  const noDest = admin ? d.no_destination.items.length : 0;
  const why = [
    n.custody ? `${one(n.custody, 'شيك', 'شيكان', chequeWord(n.custody))} ${one(n.custody, 'ينتظر', 'ينتظران', 'تنتظر', 'ينتظر')} جوابك` : '',
    needs.size ? `${needs.size === 1 ? 'شيك' : chequeWord(needs.size)} للمتابعة` : '',
    late ? `${late === 1 ? 'شيك' : chequeWord(late)} ${one(late, 'متأخر', 'متأخران', 'متأخرة', 'متأخراً')}` : '',
    noDest ? `${noDest === 1 ? 'شيك' : chequeWord(noDest)} دون وجهة` : '',
    n.transfers ? `${n.transfers === 1 ? 'تحويل' : transferWord(n.transfers)} للتحصيل` : '',
  ];
  const head = admin ? inHand : mine;
  return { text: admin ? (head.length ? `لم يُودَع: ${chequeWord(head.length)}` : 'كل الشيكات أُودعت') : head.length ? `معك ${chequeWord(head.length)}` : 'لا شيكات معك', amount: head.length ? sum(head) : undefined, why: why.filter(Boolean).slice(0, MAX_WHY) };
}

export function useGlance(me: Me, n: Counts, data: ChequesData | null): Partial<Record<PlaceId, Glance>> {
  const bKey = 'boxline:' + me.user.username;
  const cKey = 'collline:' + me.user.username;
  const oKey = 'outline:' + me.user.username;
  const dKey = 'dayline:' + me.user.username;
  const admin = me.user.role === 'admin';
  const hasBox = can(me, 'box');
  const hasOut = can(me, 'vendors');
  const hasColl = placesOf(me).some((p) => p.id === 'customers');
  const [box, setBox] = useState(() => (hasBox ? readCache<BoxStatus>(bKey)?.data || null : null));
  const [paid, setPaid] = useState(() => (hasOut ? readCache<OutStatus>(oKey)?.data || null : null));
  const [day, setDay] = useState(() => (admin ? readCache<DayStatus>(dKey)?.data || null : null));
  const [coll, setColl] = useState(() => (hasColl ? readCache<CollStatus>(cKey)?.data || null : null));
  useEffect(() => {
    let off = false;
    const get = () => {
      if (document.visibilityState !== 'visible') return;
      // إن تعذّر الطلب تبقى آخر قيمة: الشاشة نفسها تعرض الخطأ حين تُفتح
      if (hasBox) api<BoxStatus>('/api/m/box/status').then((r) => { writeCache(bKey, r); if (!off) setBox(r); }).catch(() => {});
      // ما وصل اليوم من الزبائن، للمدير: من قاعدة التطبيق وحدها، لا من زوهو
      if (admin) api<{ today: string; week: { date: string; total: number }[] }>('/api/admin/day').then((r) => {
        const d = { today: r.today, total: r.week.find((w) => w.date === r.today)?.total || 0 };
        writeCache(dKey, d); if (!off) setDay(d);
      }).catch(() => {});
      const o = readCache<OutStatus>(oKey);
      if (hasOut && !(o && Date.now() - o.at < COLL_FRESH_MS)) api<OutStatus>('/api/m/cheques/out/month').then((r) => { writeCache(oKey, r); if (!off) setPaid(r); }).catch(() => {});
      const c = readCache<CollStatus>(cKey);
      if (hasColl && !(c && Date.now() - c.at < COLL_FRESH_MS)) api<CollStatus>('/api/m/coll/status').then((r) => { writeCache(cKey, r); if (!off) setColl(r); }).catch(() => {});
    };
    get();
    document.addEventListener('visibilitychange', get);
    window.addEventListener('mydani:push', get);
    return () => { off = true; document.removeEventListener('visibilitychange', get); window.removeEventListener('mydani:push', get); };
  }, [bKey, cKey, dKey, oKey, admin, hasBox, hasColl, hasOut]);

  const out: Partial<Record<PlaceId, Glance>> = {};
  const ch = data ? chequesGlance(me, n, data) : undefined;
  if (ch) out.cheques = ch;
  if (hasOut && paid) out.vendors = paid.count ? { text: 'دُفع هذا الشهر', amount: paid.total, why: [] } : { text: 'لم يُدفع شيء هذا الشهر', why: [] };
  if (hasBox && box) {
    const why = [
      n.cash ? (n.cash === 1 ? 'نقد ينتظر تأكيدك' : `${n.cash === 2 ? 'تسليمان' : countNoun(n.cash, 'تسليمات', 'تسليماً')} ${one(n.cash, '', 'ينتظران', 'تنتظر', 'ينتظر')} تأكيدك`) : '',
      n.expense ? (n.expense === 1 ? 'مصروف ينتظر موافقتك' : `${n.expense === 2 ? 'مصروفان' : countNoun(n.expense, 'مصاريف', 'مصروفاً')} ${one(n.expense, '', 'ينتظران', 'تنتظر', 'ينتظر')} موافقتك`) : '',
      n.gap ? (!admin ? 'طُلبت منك إعادة العدّ' : n.gap === 1 ? 'فرق ينتظر قرارك' : `${n.gap === 2 ? 'فرقان' : countNoun(n.gap, 'فروق', 'فرقاً')} ${one(n.gap, '', 'ينتظران', 'تنتظر', 'ينتظر')} قرارك`) : '',
    ].filter(Boolean);
    out.box = box.linked ? { text: admin ? 'في كل الصناديق' : 'في صندوقك', amount: box.balance || 0, why } : { text: 'لم يُربط صندوقك بعد', why };
  }
  if (hasColl && coll) out.customers = coll.count
    ? { text: 'مجموعها', amount: coll.total, why: coll.old ? [`${customersWord(coll.old)} فوق 90 يوماً`] : [] } : { text: 'لا ديون مفتوحة', why: [] };
  // رقم الأمس المحفوظ لا يُعرض على أنه اليوم
  if (admin && day) {
    const today = day.today === todayIso() ? day.total : 0;
    const why = [n.verify ? (n.verify === 1 ? 'عملية تنتظر التحقق' : `${n.verify === 2 ? 'عمليتان' : countNoun(n.verify, 'عمليات', 'عملية')} ${n.verify === 2 ? 'تنتظران' : 'تنتظر'} التحقق`) : '', n.accounts ? (n.accounts === 1 ? 'حساب جديد في زوهو' : n.accounts === 2 ? 'حسابان جديدان في زوهو' : `${countNoun(n.accounts, 'حسابات', 'حساباً')} جديدة في زوهو`) : ''].filter(Boolean);
    out.admin = today ? { text: 'وصل اليوم من الزبائن', amount: today, why } : { text: 'لم يصل شيء اليوم بعد', why };
  }
  return out;
}
