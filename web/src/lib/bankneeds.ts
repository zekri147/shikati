// إشعارات بنك AGB كما يعيدها الخادم (src/modules/bankmail.ts)، وعدد ما يحتاج المدير منها
export type BankRow = {
  id: number; ref: string; kind: 'cheque' | 'transfer'; label: string; cheque_number: string | null; party: string | null;
  amount: number; op_date: string; state: string; reason: string | null; payment_id: string | null; customer: string | null;
  message: string | null; received_at: string; handled_at: string | null;
};
export type BankData = {
  configured: boolean; last_received: string | null; last_op: string | null;
  month: { count: number; total: number }; open: BankRow[]; recent: BankRow[];
};

// ما يحتاج المدير، لعدد «بانتظار التحقق». المنقطع يظهر في قائمة العمليات المنقطعة أعلاه، فلا يُعدّ مرتين
export const bankNeeds = (b: BankData | null) => (b?.open || []).filter((r) => r.state === 'review').length;
