// عناوين شاشات الشيكات والتحويلات ودفعات الموردين (أقسامها في lib/places.ts). ما بعد # يحدد الشاشة:
//   #cheques شاشة القسم الواحدة، و#cheques/all البحث فيها، و#cheques/new التسجيل، و#cheques/deposit الإيداع، و#cheques/give التسليم لزميل
//   للمدير: #cheques/by/<الحامل> و#cheques/nodest و#cheques/bank
//   #cheques/transfer تسجيل تحويل، و#cheques/transfers قائمة التحويلات
//   #cheques/out ما دُفع للموردين، و#cheques/out/new و#cheques/out/transfer و#cheques/out/duty دفعة لمورد
//   #cheques/c/<معرّف الدفعة> و#cheques/out/c/<دفعة المورد> صفحتا التفاصيل
import type { PlaceId } from '@/lib/places';

export type View = 'home' | 'all' | 'deposit' | 'custody' | 'by' | 'nodest' | 'bank' | 'transfers' | 'out' | 'new' | 'transfer' | 'outnew' | 'outtransfer' | 'duty' | 'detail' | 'outdetail';
export type Route = { view: View; id?: string };

const VIEWS: Record<string, View> = {
  'cheques/all': 'all', 'cheques/deposit': 'deposit', 'cheques/give': 'custody', 'cheques/nodest': 'nodest', 'cheques/bank': 'bank', 'cheques/new': 'new',
  'cheques/transfer': 'transfer', 'cheques/transfers': 'transfers', 'cheques/out': 'out', 'cheques/out/new': 'outnew', 'cheques/out/transfer': 'outtransfer', 'cheques/out/duty': 'duty',
};
// قوائم المدير، من شاشة القسم
const ADMIN_VIEWS: View[] = ['by', 'nodest', 'bank'];

// شاشات التسجيل: نوع كل منها من عنوانها، والعودة إلى قسمها
export type Form = { party: 'customer' | 'vendor'; method: 'cheque' | 'transfer' | 'duty'; place: PlaceId };
export const FORMS: Partial<Record<View, Form>> = {
  new: { party: 'customer', method: 'cheque', place: 'cheques' }, transfer: { party: 'customer', method: 'transfer', place: 'cheques' },
  outnew: { party: 'vendor', method: 'cheque', place: 'vendors' }, outtransfer: { party: 'vendor', method: 'transfer', place: 'vendors' },
  duty: { party: 'vendor', method: 'duty', place: 'vendors' },
};

function parse(hash: string): Route {
  let h = hash.replace(/^#/, '');
  try { h = decodeURIComponent(h); } catch { /* عنوان غير صالح: شاشة القسم */ }
  const m = h.match(/^cheques\/c\/(\d{10,25})$/);
  if (m) return { view: 'detail', id: m[1] };
  const o = h.match(/^cheques\/out\/c\/(\d{10,25})$/);
  if (o) return { view: 'outdetail', id: o[1] };
  const w = h.match(/^cheques\/by\/(.+)$/);
  if (w) return { view: 'by', id: w[1] };
  // وما عداها شاشة القسم، ومنه العناوين القديمة (custody وalerts) في إشعارات وصلت قبل 28/12/2026
  return { view: VIEWS[h] || 'home' };
}
export function routeOf(hash: string, isAdmin: boolean): Route {
  const r = parse(hash);
  return !isAdmin && ADMIN_VIEWS.includes(r.view) ? { view: 'home' } : r;
}
