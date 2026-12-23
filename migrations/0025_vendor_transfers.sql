-- التحويلات البنكية إلى الموردين (بطلب ZEKRI يوم 23/12/2026): دفعة مورد بطريقة «تحويل بنكي» من حساب البنك مباشرة.
-- السجل هو أيضاً القفل ضد الضغط المزدوج وضد تكرار التحويل، كالجدول transfers:
--   المفتاح الأساسي معرّف الطلب الذي يولّده الهاتف، والفهرس الفريد على المورد والبنك والمرجع.
--   pending  قيد التنفيذ   done  أُنشئت الدفعة   failed  لم تُنشأ، فيمكن المحاولة
--   unknown  انقطع الرد بعد إرسال الدفعة: يجب التحقق في زوهو قبل أي محاولة جديدة
--   deleted  حُذفت الدفعة من زوهو (تراجع من التطبيق، أو حُذفت في زوهو مباشرة)
CREATE TABLE vendor_transfers (
  request_id   TEXT PRIMARY KEY,
  state        TEXT NOT NULL CHECK (state IN ('pending', 'done', 'failed', 'unknown', 'deleted')),
  user_id      INTEGER,
  username     TEXT,
  display_name TEXT,
  vendor_id    TEXT NOT NULL,
  vendor       TEXT,
  bank         TEXT NOT NULL,
  reference    TEXT,
  amount       REAL NOT NULL,
  date         TEXT NOT NULL,
  payment_id   TEXT,
  message      TEXT,
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT
);
CREATE UNIQUE INDEX vendor_transfers_reference ON vendor_transfers(vendor_id, bank, reference)
  WHERE reference IS NOT NULL AND state IN ('pending', 'done', 'unknown');
CREATE INDEX vendor_transfers_started ON vendor_transfers(started_at);
CREATE INDEX vendor_transfers_payment ON vendor_transfers(payment_id);
