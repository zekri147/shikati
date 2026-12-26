// خريطة الأقسام والعمليات (26/12/2026، بطلب ZEKRI): الرئيسية، ثم القسم، ثم العملية. لا اختصار ينقل من قسم إلى آخر.
// كل قسم أو عملية جديدة تُضاف هنا وحده، فتظهر في الرئيسية وفي شاشة قسمها، وتأخذ شاشتها زر الرجوع إليه.
// القسم الذي لم يُبنَ لا يُكتب هنا، فلا يظهر «قريباً».
import { TRIAL } from './trial';
import { ArrowDownToLine, ArrowLeftRight, Bell, BellRing, BookCheck, Building2, ClipboardList, Fingerprint, HandCoins, HelpCircle, Landmark, List, LogOut, PenLine,
  ReceiptText, Scale, Send, ShieldCheck, SunMoon, TriangleAlert, UserRound, Users, UsersRound, type LucideIcon } from 'lucide-react';
import type { Me, SectionId } from './api';

export const HOME = '#home';
export const ACK = '#coll/ack';
export const CUSTODY = '#cheques/custody';
export const ALERTS = '#cheques/alerts';
export type PlaceId = 'cheques' | 'transfers' | 'customers' | 'vendors' | 'admin' | 'me';
export const placeHash = (id: PlaceId) => '#s/' + id;

// ما ينتظر المستخدم: يُحسب في counts.ts. العدد على العملية التي يُنهى منها، ومجموعها على القسم
export type CountKey = 'custody' | 'alerts' | 'transfers' | 'ack' | 'verify';
// account: ليست شاشة، بل فعل في «حسابي» (النافذة أو الوضع أو الخروج) تنفّذه places.tsx
export type AccountAct = 'passkey' | 'notify' | 'theme' | 'logout';
export type Op = {
  id: string; title: string; sub: string; Icon: LucideIcon; href?: string; act?: AccountAct; count?: CountKey;
  // تبقى مفتوحة للمندوب قبل أن ينهي إقرار الدين
  free?: boolean; show?: (me: Me) => boolean; danger?: boolean;
};
export type Place = { id: PlaceId; title: string; Icon: LucideIcon; show: (me: Me) => boolean; ops: Op[] };

// إذن كل قسم لكل موظف (26/12/2026، بطلب ZEKRI): الخادم يرسل ما فُتح له، ويرفض غيره. قسم جديد يأخذ اسمه في src/sections.ts
export const can = (me: Me, s: SectionId) => me.user.sections.includes(s);
const hasColl = (me: Me) => can(me, 'customers') && me.modules.some((m) => m.id === 'coll');
const isAdmin = (me: Me) => me.user.role === 'admin';
export const hasAck = (me: Me) => !!(me.user.rep_code || '').trim() && hasColl(me);

export const PLACES: Place[] = [
  { id: 'cheques', title: 'الشيكات', Icon: ReceiptText, show: (me) => can(me, 'cheques'), ops: [
    { id: 'new', title: 'تسجيل شيك من عميل', sub: 'صوّر الشيك، فيُسجَّل في عهدتك', Icon: PenLine, href: '#cheques/new', free: true },
    { id: 'deposit', title: 'إيداع', sub: 'ما سلّمته لبنك AGB أو للرستمية', Icon: Landmark, href: '#cheques' },
    { id: 'custody', title: 'تسليم واستلام', sub: 'بينك وبين زملائك', Icon: Send, href: CUSTODY, count: 'custody', free: true },
    { id: 'all', title: 'كل الشيكات', sub: 'بحث وتصفية بالحالة', Icon: List, href: '#cheques/all' },
    { id: 'alerts', title: 'ما يحتاج متابعة', sub: 'المرفوض والمتأخر وما فيه خطأ', Icon: TriangleAlert, href: ALERTS, count: 'alerts' },
  ] },
  { id: 'transfers', title: 'التحويلات', Icon: ArrowLeftRight, show: (me) => can(me, 'transfers'), ops: [
    { id: 'new', title: 'تسجيل تحويل من عميل', sub: 'صوّر إشعار التحويل', Icon: ArrowDownToLine, href: '#cheques/transfer', free: true },
    { id: 'list', title: 'قائمة التحويلات', sub: 'ما وصل من العملاء وما ينتظر التحصيل', Icon: List, href: '#cheques/transfers', count: 'transfers' },
  ] },
  { id: 'customers', title: 'العملاء', Icon: UsersRound, show: hasColl, ops: [
    { id: 'debts', title: 'الديون', sub: 'الأرصدة والفواتير والاتصال', Icon: HandCoins, href: '#coll' },
    { id: 'ack', title: 'إقرار الدين', sub: 'كل أسبوعين، عميلاً بعد عميل', Icon: BookCheck, href: ACK, count: 'ack', free: true, show: hasAck },
  ] },
  { id: 'vendors', title: 'الموردون', Icon: Building2, show: (me) => can(me, 'vendors'), ops: [
    { id: 'cheque', title: 'شيك لمورد', sub: 'شيك الشركة من أحد بنوكها', Icon: PenLine, href: '#cheques/out/new', free: true },
    { id: 'transfer', title: 'تحويل لمورد', sub: 'من حساب البنك إلى المورد', Icon: ArrowLeftRight, href: '#cheques/out/transfer', free: true },
    { id: 'paid', title: 'ما دُفع لهم', sub: 'الشيكات والتحويلات والشيكات المظهّرة', Icon: List, href: '#cheques/out' },
  ] },
  { id: 'admin', title: 'الإدارة', Icon: ShieldCheck, show: isAdmin, ops: [
    { id: 'users', title: 'المستخدمون', sub: 'الحسابات والأدوار والأذونات', Icon: Users, href: '#admin/users' },
    { id: 'verify', title: 'التحقق', sub: 'العمليات المنقطعة وإشعارات البنك', Icon: TriangleAlert, href: '#admin/verify', count: 'verify' },
    { id: 'reconcile', title: 'المطابقة', sub: 'إيداعات الأسبوع مع زوهو', Icon: Scale, href: '#admin/reconcile' },
    { id: 'ack', title: 'تقرير الإقرار', sub: 'إقرار المندوبين لكل دورة', Icon: BookCheck, href: '#admin/ack' },
    { id: 'notify', title: 'إعدادات الإشعارات', sub: 'المواعيد، وإشعار يدوي للفريق', Icon: BellRing, href: '#admin/notify', show: () => !TRIAL },
    { id: 'audit', title: 'السجل', sub: 'آخر 200 عملية في التطبيق', Icon: ClipboardList, href: '#admin/audit' },
  ] },
  { id: 'me', title: 'حسابي', Icon: UserRound, show: () => true, ops: [
    { id: 'passkey', title: 'الدخول بالبصمة', sub: 'على هذا الهاتف', Icon: Fingerprint, act: 'passkey', free: true },
    { id: 'notify', title: 'إشعارات الهاتف', sub: 'تفعيل وتجربة وإيقاف', Icon: Bell, act: 'notify', free: true, show: () => !TRIAL },
    { id: 'theme', title: 'الوضع', sub: '', Icon: SunMoon, act: 'theme', free: true },
    { id: 'help', title: 'المساعدة', sub: 'طريقة الاستعمال خطوة بخطوة', Icon: HelpCircle, href: '/help', free: true },
    { id: 'logout', title: 'خروج', sub: '', Icon: LogOut, act: 'logout', free: true, danger: true },
  ] },
];

export const placesOf = (me: Me) => PLACES.filter((p) => p.show(me));
export const opsOf = (p: Place, me: Me) => p.ops.filter((o) => !o.show || o.show(me));
export const placeTitle = (id: PlaceId) => PLACES.find((p) => p.id === id)!.title;
export const placeOfHash = (h: string) => { const m = h.match(/^#s\/([a-z]+)$/); return m ? PLACES.find((p) => p.id === m[1]) || null : null; };
// هل فُتح للمستخدم قسم هذه الشاشة: يحكم الروابط القديمة والإشعارات. صفحة الدفعة (‎#cheques/c/…) شيك أو تحويل، والخادم يفحص نوعها
export function openFor(me: Me, h: string): boolean {
  if (/^#admin(\/|$)/.test(h)) return isAdmin(me);
  if (/^#coll(\/|$)/.test(h)) return hasColl(me);
  if (/^#cheques\/c\//.test(h)) return can(me, 'cheques') || can(me, 'transfers');
  if (/^#cheques\/transfers?$/.test(h)) return can(me, 'transfers');
  if (/^#cheques\/out(\/|$)/.test(h)) return can(me, 'vendors');
  return /^#cheques(\/|$)/.test(h) && can(me, 'cheques');
}
// ما يفتحه المندوب قبل أن ينهي إقرار الدين: الرئيسية والأقسام والعمليات الموسومة free. والباقي ينتظر
export const openWhileLocked = (h: string) => h === HOME || !!placeOfHash(h) || PLACES.some((p) => p.ops.some((o) => o.free && o.href === h));
