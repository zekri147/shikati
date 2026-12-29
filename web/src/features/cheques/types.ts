// أشكال بيانات الخادم (src/modules/cheques.ts وdetail.ts) كما تصل إلى الواجهة
export type Cheque = {
  id: string; number: string; customer: string; amount: number; cheque_number: string; date: string; days: number;
  location: string; status: string; destination: string; account: string; invoices: string;
  has_image?: boolean; lock?: string; clock?: string; deposit_date?: string; deposit_days?: number; v?: string; custody?: Custody;
  // «لي» لصاحب رمز المندوب: في عهدته أو سُلّم إليه، أو عميله
  own?: boolean;
  // أودعه المستخدم نفسه من التطبيق
  by_me?: boolean;
  customer_id?: string;
  // تحويل بنكي من عميل: اسم البنك (منذ 24/11/2026)
  transfer?: string;
  // للمدير: تاريخ إشعار بنك AGB الذي ذكره ولم يُحصَّل به آلياً (تحويل مقترح، أو شيك للمراجعة)
  bank_seen?: string;
  // الشيك المظهّر: اسم المورد الذي سُلّم له (منذ 7/12/2026)، ومعرّف دفعة المورد
  vendor?: string; vp?: string;
};
// العهدة: من يحمل الشيك، بالنسبة إلى المستخدم الحالي (src/modules/custody.ts)
export type Custody = { holder: string | null; mine: boolean; to: string | null; incoming: boolean; outgoing: boolean; from: string | null };
export type Section = { items: Cheque[]; count: number; total: number };
export type AlertKind = 'rejected' | 'late' | 'collect_late' | 'endorse_incomplete' | 'wrong_account' | 'unknown_lock' | 'box' | 'fiscal' | 'handover';
export type ChequesData = {
  generated_at: string; today: string; can_deposit: boolean;
  // أيام التأخر من إعدادات المدير (late.ts)
  late_days?: number;
  // قائمة الشيكات الصادرة: للمدير ولمن أذن له بدفعات الموردين
  can_out?: boolean;
  rejected: Section; agb_in_hand: Section; rostomia_in_hand: Section; no_destination: Section;
  agb_pending_collection: Section; agb_recent: Section; rostomia_recent?: Section; all: Cheque[];
  // التحويلات التي ليست في all، لقائمة «واردة» وحدها (تغيب في البيانات المحفوظة قبل 23/12/2026)
  other_transfers?: Cheque[];
  alerts: { kind: AlertKind; id: string; text?: string }[];
};
export type Line = { number: string; date: string; balance: number; applied: number };
// شيك صادر لمورد (src/modules/outgoing.ts): شيك الشركة من حساب البنك، أو شيك عميل مظهّر، أو تحويل بنكي
export type OutCheque = {
  id: string; vendor: string; amount: number; date: string; cheque_number: string; kind: 'company' | 'endorsed' | 'transfer' | 'duty';
  bank: string; status: string; location: string; customer?: string; cheque_id?: string;
  // شيك ضرائب أو كناس: المورد مكانه النوع، وتفاصيله في بطاقته (duty.tsx)
  duty?: { state: 'pending' | 'done' | 'unknown'; note: string; by: string | null; photo: 'none' | 'held' | 'sent'; remove: boolean; resend: boolean; blocker: string | null };
};
