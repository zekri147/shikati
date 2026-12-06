-- إشعارات بنك AGB بالبريد (بطلب ZEKRI وموافقته يوم 6/12/2026): يرسلها سكربت غوغل في حسابه
-- (relay/agb-bank-mail.gs) من الملف النصي المرفق بكل رسالة. سطر لكل عملية في الإشعار.
-- العمليات:
--   cheque    تحصيل شيك (ENCAISSEMENT CHQ أو CHEQUE): يُحصَّل آلياً إن طابق شيكاً مودعاً بالرقم والمبلغ
--   transfer  تحويل وارد (Virt…): اقتراح للمدير فقط، لا تحصيل آلي
--   other     العمولات والخصم وغيرها: تُحفظ للعرض فقط
-- الحالات:
--   new       لم يُعالج بعد
--   done      حصّله التطبيق من هذا الإشعار (payment_id)
--   already   الشيك «محصّل» من قبل
--   suggest   تحويل يطابقه تحويل ينتظر التحصيل (payment_id): يحصّله المدير بنفسه
--   review    يحتاج نظر المدير، والسبب في reason
--   unknown   انقطع الرد بعد طلب التحصيل: يحسمه المدير في «التحقق» (جدول collections)، ولا يُعاد
--   closed    أغلقه المدير بعد المراجعة
--   info      عملية لا تخص الشيكات (other)
CREATE TABLE bank_notices (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ref           TEXT NOT NULL,
  line_no       INTEGER NOT NULL,
  message_id    TEXT,
  kind          TEXT NOT NULL CHECK (kind IN ('cheque', 'transfer', 'other')),
  direction     TEXT NOT NULL CHECK (direction IN ('CT', 'DT')),
  label         TEXT NOT NULL,
  cheque_number TEXT,
  party         TEXT,
  amount        REAL NOT NULL,
  op_date       TEXT NOT NULL,
  value_date    TEXT,
  state         TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'done', 'already', 'suggest', 'review', 'unknown', 'closed', 'info')),
  reason        TEXT,
  payment_id    TEXT,
  customer      TEXT,
  message       TEXT,
  received_at   TEXT NOT NULL DEFAULT (datetime('now')),
  checked_at    TEXT,
  handled_at    TEXT,
  UNIQUE (ref, line_no)
);
CREATE INDEX bank_notices_state ON bank_notices(state);
CREATE INDEX bank_notices_payment ON bank_notices(payment_id);
