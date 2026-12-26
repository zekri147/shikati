-- القبض النقدي من العملاء (بموافقة ZEKRI يوم 26/12/2026): دفعة عميل نقدية في صندوق الموظف المربوط به.
-- السجل هو أيضاً القفل ضد الضغط المزدوج: المفتاح الأساسي معرّف الطلب الذي يولّده الهاتف، والفهرس الفريد يمنع
-- إعادة قبض لم تُعرف نتيجته (العميل والمبلغ واليوم والصندوق أنفسها) حتى يحسمه المدير.
--   pending  قيد التنفيذ   done  أُنشئت الدفعة   failed  لم تُنشأ، فيمكن المحاولة
--   unknown  انقطع الرد بعد إرسال الدفعة: يجب التحقق في زوهو قبل أي محاولة جديدة
--   deleted  حُذفت الدفعة من زوهو (تراجع من التطبيق، أو حُذفت في زوهو مباشرة)
CREATE TABLE cash_receipts (
  request_id   TEXT PRIMARY KEY,
  state        TEXT NOT NULL CHECK (state IN ('pending', 'done', 'failed', 'unknown', 'deleted')),
  user_id      INTEGER,
  username     TEXT,
  display_name TEXT,
  box          TEXT NOT NULL,
  customer_id  TEXT NOT NULL,
  customer     TEXT,
  amount       REAL NOT NULL,
  date         TEXT NOT NULL,
  payment_id   TEXT,
  message      TEXT,
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT
);
CREATE UNIQUE INDEX cash_receipts_open ON cash_receipts(box, customer_id, amount, date) WHERE state IN ('pending', 'unknown');
CREATE INDEX cash_receipts_started ON cash_receipts(started_at);
CREATE INDEX cash_receipts_payment ON cash_receipts(payment_id);
