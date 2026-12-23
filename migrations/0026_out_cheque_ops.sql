-- تعديل شيكات الشركة الصادرة وحذفها (بطلب ZEKRI وموافقته يوم 23/12/2026).
-- سجل العملية هو أيضاً قفلها، والمفتاح دفعة المورد في زوهو، فيشمل الشيكات المسجّلة قبل التطبيق (لا سطر لها في out_cheques):
--   pending  قيد التنفيذ   done  تمّت   failed  لم تتم، فيمكن المحاولة
--   unknown  انقطع الرد بعد إرسال التعديل أو الحذف: لا عملية جديدة على الشيك حتى يحسمه المدير
-- البنك والرقم والمبلغ هي القيم بعد العملية، فيأخذها out_cheques حين تُحسم المنقطعة.
CREATE TABLE out_cheque_ops (
  payment_id    TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('edit', 'delete')),
  state         TEXT NOT NULL CHECK (state IN ('pending', 'done', 'failed', 'unknown')),
  user_id       INTEGER,
  username      TEXT,
  display_name  TEXT,
  vendor        TEXT,
  bank          TEXT,
  cheque_number TEXT,
  amount        REAL,
  summary       TEXT,
  message       TEXT,
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT
);
CREATE INDEX out_cheques_payment ON out_cheques(vendor_payment_id);
