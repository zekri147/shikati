// ما يحتاج انتباهاً في الشيكات: أسبابه ونصوصها، وما يظهر منه لكل مستخدم في شاشة «الشيكات»، وعدده في الرئيسية.
// المتأخر علامة على الشيك نفسه، لا سبب يُكتب (28/12/2026).
import { load as loadKey } from '@/lib/storage';
import { heldByMe } from './custody';
import { LATE_DAYS } from './late';
import type { AlertKind, Cheque, ChequesData } from './types';

// القيمة المحفوظة على الجهاز، وإلا ما يناسب الدور
export const savedOr = (key: string, fallback: string) => { const v = loadKey(key, '\u0000'); return v === '\u0000' ? fallback : v; };
// الأسباب التي تُكتب على الشيك، مرتبة من الأعجل. المتأخر علامة في بطاقته، والملف الجبائي في صفحته للمدير.
// admin: المدير يرى التفصيل كما في زوهو، والموظف يرى جملة تقول ما يفعل
type Why = { rank: number; tone: 'alert' | 'warn'; text: (t: string | undefined, admin: boolean) => string };
const REASONS: Partial<Record<AlertKind, Why>> = {
  unknown_lock: { rank: 0, tone: 'alert', text: (_t, admin) => admin
    ? 'بانتظار التحقق: انقطع الرد أثناء إيداعه أو التراجع عن إيداعه. تحقق في زوهو، ثم احسمه في «الإدارة»، ثم «التحقق».'
    : 'انقطع الرد أثناء إيداعه أو التراجع عنه، فلا نعرف النتيجة. لا تعد المحاولة، وأبلغ المدير.' },
  rejected: { rank: 1, tone: 'alert', text: () => 'تابعه مع الزبون.' },
  endorse_incomplete: { rank: 2, tone: 'alert', text: () => 'تظهير غير مكتمل: لم تُنشأ دفعة المورد. افتح الشيك وأتمّ التظهير.' },
  wrong_account: { rank: 5, tone: 'warn', text: (t, admin) => admin && t ? t + '.' : 'سُجّل في حساب خطأ في زوهو. أبلغ المدير ليصحّحه.' },
  box: { rank: 6, tone: 'warn', text: (t, admin) => admin && t ? 'الصندوق غير مطابق: ' + t.replace(/\s*\|\s*/g, ' · ') : 'الصندوق المسجّل لا يطابق من استلم الشيك. أبلغ المدير.' },
};
export type Reason = { tone: 'alert' | 'warn' | 'info'; text: string };

// يخص الموظف: عميله، أو في عهدته، أو أودعه هو. والمدير يخصه الكل
const concerns = (c: Cheque, isAdmin: boolean) => isAdmin || !!c.own || !!c.custody?.mine || !!c.by_me;

// الشيكات التي عليها سبب مكتوب، الأعجل أولاً، ولكل شيك أسبابه كلها. التحويلات لها قسمها
export function needsOf(d: ChequesData, isAdmin: boolean): { c: Cheque; reasons: Reason[] }[] {
  const byId = new Map(d.all.map((c) => [c.id, c]));
  const out = new Map<string, { c: Cheque; kinds: Map<AlertKind, string | undefined> }>();
  for (const x of d.alerts) {
    const c = byId.get(x.id);
    if (!c || c.transfer || !REASONS[x.kind] || !concerns(c, isAdmin)) continue;
    const g = out.get(c.id) || { c, kinds: new Map() };
    if (!g.kinds.has(x.kind)) g.kinds.set(x.kind, x.text);
    out.set(c.id, g);
  }
  return [...out.values()].map(({ c, kinds }) => {
    const sorted = [...kinds].sort((a, b) => REASONS[a[0]]!.rank - REASONS[b[0]]!.rank);
    const reasons = sorted.map(([k, t]) => ({ tone: REASONS[k]!.tone, text: REASONS[k]!.text(t, isAdmin) }));
    return { c, reasons, rank: REASONS[sorted[0][0]]!.rank };
  }).sort((a, b) => a.rank - b.rank || b.c.days - a.c.days);
}

export const isLate = (c: Cheque) => c.days > LATE_DAYS;
export const inHandOf = (d: ChequesData) => [...d.agb_in_hand.items, ...d.rostomia_in_hand.items, ...d.no_destination.items];

// العدد على القسم في الرئيسية: ما عليه سبب، والمتأخر معك، وللمدير ما ينقصه تحديد الوجهة. وما سُلّم إليك يُعدّ وحده (custody)
export function countNeeds(d: ChequesData, isAdmin: boolean): number {
  const ids = new Set(needsOf(d, isAdmin).map((x) => x.c.id));
  for (const c of inHandOf(d)) if (heldByMe(c) && isLate(c) && c.lock !== 'done') ids.add(c.id);
  if (isAdmin) for (const c of d.no_destination.items) ids.add(c.id);
  return ids.size;
}
