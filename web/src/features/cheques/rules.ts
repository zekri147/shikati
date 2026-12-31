// من يفعل ماذا بالشيك، كما يراه الهاتف. الخادم يفحص القواعد نفسها ويرفض ما يخالفها.
import { heldByMe } from './custody';
import type { Cheque } from './types';

// شيكات العملية الواحدة على الأكثر: إيداعاً أو تسليماً أو تحصيلاً
export const MAX_BATCH = 15;

export const isRost = (c: Cheque | undefined) => c?.destination === 'ROSTOMIA';
// مودع في البنك ينتظر التحصيل: يحصّله المدير يدوياً (بطلب ZEKRI يوم 24/11/2026)
export const inBank = (c: Cheque | undefined) => c?.status === 'مودع في البنك';
// تسليم لم يُؤكَّد: الشيك مقفل على الجميع، المدير أيضاً (بطلب ZEKRI يوم 23/11/2026)
export const inTransit = (c: Cheque) => !!c.custody?.to;
// يُحدَّد للإيداع وللتسليم إلى زميل: ما في عهدتي (بطلب ZEKRI يوم 9/11/2026)، وللمدير أي شيك، دون تسليم معلّق
export const canPick = (c: Cheque, isAdmin: boolean) => !inTransit(c) && (isAdmin || heldByMe(c));
export const whyNotHeld = (c: Cheque) => {
  const k = c.custody;
  if (k?.incoming) return 'سُلّم إليك: أكّد استلامه من شاشة «من الزبائن»، ثم أودِعه.';
  if (k?.outgoing) return 'سلّمته وينتظر تأكيد المستلم، فلا تودعه.';
  if (k?.to) return `سُلّم إلى ${k.to} وينتظر تأكيده، فلا يُودَع قبل ذلك.`;
  if (!k?.holder) return 'عهدته غير محددة: إن كان معك، افتحه واضغط «هو في عهدتي».';
  return `في عهدة ${k.holder}: يودعه هو، أو يسلّمه إليك.`;
};

const MAIN_STATUSES = ['في الحوزة', 'مودع في البنك', 'محصّل', 'مظهّر لمورد', 'مرفوض'];
export const STATUS_FILTERS: [string, string][] = [['', 'كل الحالات'], ['في الحوزة', 'في الحوزة'], ['مودع في البنك', 'في البنك'], ['محصّل', 'محصّل'],
  ['مظهّر لمورد', 'مظهّر'], ['مرفوض', 'مرفوض'], ['other', 'أخرى']];
export const byStatus = (c: Cheque, s: string) => !s || (s === 'other' ? !MAIN_STATUSES.includes(c.status) : c.status === s);
