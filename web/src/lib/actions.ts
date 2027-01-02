// أسماء العمليات كما تُكتب للمدير في «السجل» و«نشاط اليوم»
export const ACTION: Record<string, string> = {
  login: 'دخول', setup: 'الإعداد الأولي', 'client.error': 'شاشة تعطّلت في الهاتف',
  'user.create': 'إنشاء مستخدم', 'user.disable': 'إيقاف مستخدم', 'user.enable': 'تفعيل مستخدم', 'user.password': 'تغيير رمز سري', 'user.rep': 'تغيير رمز المندوب',
  'user.vendor': 'إذن دفعة المورد', 'user.section': 'إذن قسم', 'user.box': 'ربط صندوق', 'user.branch': 'فرع موظف', 'user.name': 'تغيير الاسم الظاهر', 'account.access': 'إذن حساب', 'user.pay': 'مصروف شخصي أو راتب', 'box.access': 'إعداد صندوق',
  'passkey.add': 'تفعيل البصمة', 'passkey.clear': 'حذف البصمة',
  register: 'تسجيل شيك', 'register.read': 'قراءة صورة', edit: 'تعديل شيك', 'undo.register': 'حذف شيك مسجّل',
  deposit: 'إيداع شيك', 'undo.deposit': 'تراجع عن إيداع', 'deposit.release': 'تحرير إيداع', 'deposit.reverted': 'إيداع أُلغي في زوهو', 'stuck.resolve': 'حسم عملية منقطعة',
  collect: 'تحصيل يدوي', 'collect.bank': 'تحصيل من إشعار البنك', 'undo.collect': 'تراجع عن تحصيل',
  endorse: 'تسليم شيك لمورد', 'undo.endorse': 'تراجع عن تسليم شيك لمورد',
  transfer: 'تحويل من زبون', 'undo.transfer': 'حذف تحويل من زبون',
  outcheque: 'شيك لمورد', 'edit.outcheque': 'تعديل شيك صادر', 'undo.outcheque': 'حذف شيك صادر',
  vendor_transfer: 'تحويل لمورد', 'undo.vendor_transfer': 'حذف تحويل لمورد',
  duty_cheque: 'شيك ضرائب أو كناس', 'undo.duty_cheque': 'حذف شيك ضرائب أو كناس', 'duty_cheque.photo': 'صورة شيك ضرائب',
  'custody.give': 'تسليم شيك لزميل', 'custody.accept': 'تأكيد استلام شيك', 'custody.refuse': 'رفض استلام شيك', 'custody.cancel': 'إلغاء تسليم شيك', 'custody.take': 'أخذ شيك في العهدة',
  cash_receipt: 'قبض نقدي', 'undo.cash_receipt': 'حذف قبض نقدي',
  cash_handover: 'تسليم نقد', 'cash_handover.refuse': 'رفض استلام نقد', 'cash_handover.cancel': 'إلغاء تسليم نقد', 'undo.cash_handover': 'حذف تسليم نقد',
  cash_count: 'إقفال صندوق', 'cash_count.accept': 'قبول فرق في صندوق', 'cash_count.recount': 'طلب إعادة عدّ صندوق', 'cash_count.unaccept': 'تراجع عن قبول فرق',
  'cash_count.settle': 'تسجيل فرق صندوق', 'cash_count.grace': 'تمديد مهلة العدّ', 'cash_count.open': 'فتح مطابقة للتصحيح',
  box_reconcile: 'مطابقة صندوق في زوهو', 'undo.box_reconcile': 'تراجع عن مطابقة صندوق',
  cash_expense: 'مصروف', 'cash_expense.refuse': 'رفض مصروف', 'cash_expense.cancel': 'إلغاء مصروف', 'cash_expense.photo': 'صورة وصل', 'undo.cash_expense': 'حذف مصروف',
  'bank.ingest': 'استقبال إشعارات البنك', 'bank.recheck': 'إعادة فحص إشعار البنك', 'bank.close': 'إغلاق إشعار البنك',
  'push.subscribe': 'تفعيل الإشعارات', 'push.unsubscribe': 'إيقاف الإشعارات', 'push.clear': 'حذف الإشعارات', 'notify.settings': 'إعدادات الإشعارات', 'notify.send': 'إشعار يدوي',
  // قسم التحصيل القديم، وأسطره باقية في السجل
  'coll.review': 'مراجعة زبون', 'coll.review.cancel': 'إلغاء مراجعة', 'coll.comment': 'تعليق مراجعة في زوهو', 'coll.comment.resolve': 'حسم تعليق مراجعة',
  'coll.ack.undo': 'تراجع عن إقرار دين', 'coll.dispute': 'اعتراض على دين', 'coll.dispute.comment': 'تعليق اعتراض في زوهو', 'coll.dispute.resolve': 'حسم تعليق اعتراض', 'coll.dispute.close': 'إغلاق اعتراض',
};
export const actionText = (a: string) => ACTION[a] || 'عملية أخرى';
