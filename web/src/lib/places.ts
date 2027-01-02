// خريطة الأقسام والعمليات (26/12/2026، بطلب ZEKRI): الرئيسية، ثم القسم، ثم العملية. لا اختصار ينقل من قسم إلى آخر.
// كل قسم أو عملية جديدة تُضاف هنا وحده، فتظهر في الرئيسية وفي شاشة قسمها، وتأخذ شاشتها زر الرجوع إليه.
// القسم الذي لم يُبنَ لا يُكتب هنا، فلا يظهر «قريباً».
import { TRIAL } from './trial';
import { ArrowDownToLine, ArrowUpFromLine, Bell, BellRing, ChartColumn, ClipboardList, Fingerprint, HandCoins, HelpCircle, ListChecks, LogOut, Vault,
  Scale, ShieldCheck, SunMoon, TriangleAlert, UserRound, Users, Wallet, type LucideIcon } from 'lucide-react';
import type { Me, SectionId } from './api';

export const HOME = '#home';
export type PlaceId = 'cheques' | 'vendors' | 'box' | 'customers' | 'admin' | 'me';
export const placeHash = (id: PlaceId): string => PLACES.find((p) => p.id === id)?.screen || '#s/' + id;

// ما ينتظر المستخدم: يُحسب في counts.ts. العدد على العملية التي يُنهى منها، ومجموعها على القسم
export type CountKey = 'custody' | 'alerts' | 'transfers' | 'cash' | 'expense' | 'gap' | 'verify' | 'accounts' | 'boxes';
// account: ليست شاشة، بل فعل في «حسابي» (النافذة أو الوضع أو الخروج) تنفّذه places.tsx
export type AccountAct = 'passkey' | 'notify' | 'theme' | 'logout';
export type Op = {
  id: string; title: string; sub: string; Icon: LucideIcon; href?: string; act?: AccountAct; count?: CountKey;
  show?: (me: Me) => boolean; danger?: boolean;
  // عنوان مجموعة العمليات في شاشة القسم. والمجمّعة أسطر بلا رموز
  group?: string;
};
// screen: قسم له شاشة واحدة بدل قائمة العمليات، و‎counts ما ينتظر فيه
// sub: ما في القسم، تحت اسمه في الرئيسية
export type Place = { id: PlaceId; title: string; sub?: (me: Me) => string; Icon: LucideIcon; show: (me: Me) => boolean; ops: Op[]; screen?: string; counts?: CountKey[] };

// إذن كل قسم لكل موظف (26/12/2026، بطلب ZEKRI): الخادم يرسل ما فُتح له، ويرفض غيره. قسم جديد يأخذ اسمه في src/sections.ts
export const can = (me: Me, s: SectionId) => me.user.sections.includes(s);
const hasColl = (me: Me) => can(me, 'customers') && me.modules.some((m) => m.id === 'coll');
const isAdmin = (me: Me) => me.user.role === 'admin';

export const PLACES: Place[] = [
  // الأقسام الثلاثة الأولى بسؤال واحد: ممن المال أو لمن؟ (28/12/2026، بموافقة ZEKRI). وقبلها قُسّم الوارد حسب الوسيلة والصادر حسب الطرف.
  // كلها شاشة واحدة: العمليات والبحث والقائمة معاً. ما وصل: features/cheques/home.tsx، وما دُفع: outlist.tsx، والديون: features/coll
  { id: 'cheques', title: 'من الزبائن', sub: (me) => [can(me, 'cheques') && 'شيكات', can(me, 'transfers') && 'تحويلات'].filter(Boolean).join(' و'), Icon: ArrowDownToLine,
    show: (me) => can(me, 'cheques') || can(me, 'transfers'), screen: '#cheques', counts: ['custody', 'alerts', 'transfers'], ops: [] },
  { id: 'vendors', title: 'للموردين', sub: () => 'شيكات وتحويلات وضرائب', Icon: ArrowUpFromLine, show: (me) => can(me, 'vendors'), screen: '#cheques/out', ops: [] },
  { id: 'box', title: 'الصندوق', sub: () => 'النقد', Icon: Wallet, show: (me) => can(me, 'box'), screen: '#box', counts: ['cash', 'expense', 'gap'], ops: [] },
  { id: 'customers', title: 'ديون الزبائن', sub: () => 'الأرصدة والفواتير', Icon: HandCoins, show: hasColl, screen: '#coll', ops: [] },
  { id: 'admin', title: 'الإدارة', sub: () => 'الموظفون والصناديق والحسابات', Icon: ShieldCheck, show: isAdmin, ops: [
    // ثلاثة أبواب للتحكم، ثم ما يُتابَع (2/1/2027، بموافقة ZEKRI على الصورة)
    { id: 'users', group: 'أتحكم في', title: 'الموظفون', sub: 'ماذا يستعمل كل واحد', Icon: Users, href: '#admin/users' },
    { id: 'boxes', group: 'أتحكم في', title: 'الصناديق', sub: 'مع من كل صندوق', Icon: Vault, href: '#admin/boxes', count: 'boxes' },
    { id: 'accounts', group: 'أتحكم في', title: 'الحسابات', sub: 'من يسجّل في كل حساب', Icon: ListChecks, href: '#admin/accounts', count: 'accounts' },
    { id: 'day', group: 'أتابع', title: 'نشاط اليوم', sub: '', Icon: ChartColumn, href: '#admin/day' },
    { id: 'verify', group: 'أتابع', title: 'التحقق', sub: '', Icon: TriangleAlert, href: '#admin/verify', count: 'verify' },
    { id: 'reconcile', group: 'أتابع', title: 'المطابقة', sub: '', Icon: Scale, href: '#admin/reconcile' },
    { id: 'notify', group: 'أتابع', title: 'إعدادات الإشعارات', sub: '', Icon: BellRing, href: '#admin/notify', show: () => !TRIAL },
    { id: 'audit', group: 'أتابع', title: 'السجل', sub: '', Icon: ClipboardList, href: '#admin/audit' },
  ] },
  { id: 'me', title: 'حسابي', sub: () => 'البصمة والمساعدة', Icon: UserRound, show: () => true, ops: [
    { id: 'passkey', title: 'الدخول بالبصمة', sub: 'على هذا الهاتف', Icon: Fingerprint, act: 'passkey' },
    { id: 'notify', title: 'إشعارات الهاتف', sub: 'تفعيل وتجربة وإيقاف', Icon: Bell, act: 'notify', show: () => !TRIAL },
    { id: 'theme', title: 'الوضع', sub: '', Icon: SunMoon, act: 'theme' },
    { id: 'help', title: 'المساعدة', sub: 'طريقة الاستعمال خطوة بخطوة', Icon: HelpCircle, href: '/help' },
    { id: 'logout', title: 'خروج', sub: '', Icon: LogOut, act: 'logout', danger: true },
  ] },
];

export const placesOf = (me: Me) => PLACES.filter((p) => p.show(me));
export const opsOf = (p: Place, me: Me) => p.ops.filter((o) => !o.show || o.show(me));
// شاشة صندوق المستخدم: تعود إليها نماذجه. والمدير يرى في القسم كل الصناديق، وصندوقه شاشة بعده
export const boxHome = (me: Me) => (isAdmin(me) ? '#box/mine' : '#box');
export const placeTitle = (id: PlaceId) => PLACES.find((p) => p.id === id)!.title;
export const placeOfHash = (h: string) => { const m = h.match(/^#s\/([a-z]+)$/); return m ? PLACES.find((p) => p.id === m[1] && !p.screen) || null : null; };
// عنوان قسم صار شاشة واحدة، أو ضُمّ إلى غيره: يفتح مكانه الجديد
export const movedTo = (h: string) => { const m = h.match(/^#s\/([a-z]+)$/); return m ? (m[1] === 'transfers' ? '#cheques' : PLACES.find((p) => p.id === m[1])?.screen || '') : ''; };
// هل فُتح للمستخدم قسم هذه الشاشة: يحكم الروابط القديمة والإشعارات. صفحة الدفعة (‎#cheques/c/…) شيك أو تحويل، والخادم يفحص نوعها
export function openFor(me: Me, h: string): boolean {
  if (/^#admin(\/|$)/.test(h)) return isAdmin(me);
  if (/^#coll(\/|$)/.test(h)) return hasColl(me);
  if (/^#box(\/|$)/.test(h)) return can(me, 'box');
  if (/^#cheques(\/all|\/c\/.*)?$/.test(h)) return can(me, 'cheques') || can(me, 'transfers');
  if (/^#cheques\/transfers?$/.test(h)) return can(me, 'transfers');
  if (/^#cheques\/out(\/|$)/.test(h)) return can(me, 'vendors');
  return /^#cheques(\/|$)/.test(h) && can(me, 'cheques');
}
