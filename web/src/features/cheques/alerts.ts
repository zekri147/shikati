// التنبيهات («ما يحتاج متابعة»): أسبابها وترتيبها ونطاقها، وعددها على قسم الشيكات في الرئيسية.
import type { Me } from '@/lib/api';
import { load as loadKey } from '@/lib/storage';
import { URGENT_DAYS } from './ui';
import type { AlertKind, Cheque, ChequesData } from './types';

// نطاق التنبيهات: «لي» (عملائي وعهدتي) أو كل الشركة. المندوب يبدأ على «لي» (8/11/2026، بطلب ZEKRI)
export const SCOPE_KEY = 'shikati-alerts-scope';
export const SCOPES: [string, string, string][] = [['mine', 'عملائي وعهدتي', 'عملائي'], ['', 'كل الشركة', 'كل الشركة']];
// القيمة المحفوظة على الجهاز، وإلا ما يناسب الدور
export const savedOr = (key: string, fallback: string) => { const v = loadKey(key, '\u0000'); return v === '\u0000' ? fallback : v; };
// أسباب التنبيه مرتبة من الأعجل. كل شيك يظهر مرة واحدة في مجموعة أعجل أسبابه، وتحته أسبابه كلها.
// text: سطر السبب تحت البطاقة. «متأخر» و«تحصيل متأخر» تظهر في شارة البطاقة نفسها، فلا سطر لهما.
// quiet: لا يُحسب في العدد.
export type Tier = 'urgent' | 'follow' | 'info';
// admin: المدير يرى التفصيل كما في زوهو، والموظف يرى جملة تقول ما يفعل
export const REASONS: Record<AlertKind, { rank: number; tier: Tier; text: (t: string | undefined, admin: boolean) => string | null; quiet?: boolean }> = {
  unknown_lock: { rank: 0, tier: 'urgent', text: (_t, admin) => admin
    ? 'بانتظار التحقق: انقطع الرد أثناء إيداعه أو التراجع عن إيداعه. تحقق في زوهو، ثم احسمه في «الإدارة»، ثم «التحقق».'
    : 'انقطع الرد أثناء إيداعه أو التراجع عنه، فلا نعرف النتيجة. لا تعد المحاولة، وأبلغ المدير.' },
  rejected: { rank: 1, tier: 'urgent', text: () => 'تابعه مع العميل.' },
  endorse_incomplete: { rank: 2, tier: 'urgent', text: () => 'تظهير غير مكتمل: لم تُنشأ دفعة المورد. افتح الشيك وأتمّ التظهير.' },
  // سُلّم إليك شيك: تأكيده وعدده في «تسليم واستلام»، وهنا تذكير به وحده (روابط الإشعارات القديمة تفتح هذه الشاشة)
  handover: { rank: 2.9, tier: 'follow', text: (t) => `سلّمه إليك ${t || 'زميل'}. أكّد استلامه أو ارفضه من «تسليم واستلام».`, quiet: true },
  collect_late: { rank: 3, tier: 'follow', text: () => null },
  late: { rank: 4, tier: 'follow', text: () => null },
  wrong_account: { rank: 5, tier: 'follow', text: (t, admin) => admin && t ? t + '.' : 'سُجّل في حساب خطأ في زوهو. أبلغ المدير ليصحّحه.' },
  box: { rank: 6, tier: 'follow', text: (t, admin) => admin && t ? 'الصندوق غير مطابق: ' + t.replace(/\s*\|\s*/g, ' · ') : 'الصندوق المسجّل لا يطابق من استلم الشيك. أبلغ المدير.' },
  // نص زوهو يبدأ بـ«ينقص:»، فلا تتكرر الكلمة بعد «ناقص»
  fiscal: { rank: 7, tier: 'info', text: (t) => { const rest = (t || '').replace(/^\s*(ينقص|ناقص)\s*:?\s*/, ''); return 'الملف الجبائي للعميل ناقص' + (rest ? ': ' + rest : '.'); }, quiet: true },
};
// التأخر بعد 14 يوماً عاجل، كما يرسمه شريط البطاقة الأحمر
export function reasonOf(kind: AlertKind, c: Cheque): { rank: number; tier: Tier } {
  const late = kind === 'late' ? c.days : kind === 'collect_late' ? c.deposit_days || 0 : 0;
  return late > URGENT_DAYS ? { rank: 2.5, tier: 'urgent' } : REASONS[kind];
}
export const TIERS: { id: Tier; title: string; tone: 'alert' | 'warn' | 'info' }[] = [
  { id: 'urgent', title: 'عاجل', tone: 'alert' },
  { id: 'follow', title: 'للمتابعة', tone: 'warn' },
  { id: 'info', title: 'للعلم', tone: 'info' },
];

// النطاق المحفوظ على الهاتف، أو ما يناسب الدور. من لا رمز مندوب له يرى الشركة كلها
export const savedScope = (me: Me) => ((me.user.rep_code || '').trim() ? savedOr(SCOPE_KEY, me.user.role === 'admin' ? '' : 'mine') : '');
// عدد الشيكات التي تحتاج متابعة: الشيكات لا الأسباب، دون التنبيهات الهادئة، ودون التحويلات لأن لها قسمها
export function countAlerts(d: ChequesData, scope: string): number {
  const byId = new Map(d.all.map((c) => [c.id, c]));
  return new Set(d.alerts.filter((x) => {
    const c = byId.get(x.id);
    return !!c && !c.transfer && !!REASONS[x.kind] && !REASONS[x.kind].quiet && (!scope || !!c.own);
  }).map((x) => x.id)).size;
}
