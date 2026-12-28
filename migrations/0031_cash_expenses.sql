-- المصروف النقدي من صندوق الموظف (بموافقة ZEKRI يوم 26/12/2026): مصروف واحد في زوهو، وصورة وصله.
-- السجل هو أيضاً القفل: المفتاح الأساسي معرّف الطلب الذي يولّده الهاتف، والانتقال من waiting إلى pending ذرّي.
--   waiting    فوق الحد، ينتظر موافقة المدير، ولا شيء في زوهو
--   pending    الكتابة في زوهو قيد التنفيذ
--   done       أُنشئ المصروف    failed  رفضه زوهو أو حسم المدير أنه لم يُنشأ
--   unknown    انقطع الرد بعد الإرسال: يجب التحقق في زوهو، ولا إعادة
--   refused    رفضه المدير      cancelled  ألغاه من سجّله قبل الموافقة    deleted  حُذف من زوهو
CREATE TABLE cash_expenses (
  request_id   TEXT PRIMARY KEY,
  state        TEXT NOT NULL CHECK (state IN ('waiting', 'pending', 'done', 'failed', 'unknown', 'refused', 'cancelled', 'deleted')),
  user_id      INTEGER,
  display_name TEXT,
  box          TEXT NOT NULL,
  box_name     TEXT NOT NULL,
  account_id   TEXT NOT NULL,
  kind         TEXT NOT NULL,
  amount       REAL NOT NULL,
  note         TEXT NOT NULL,
  date         TEXT NOT NULL,
  -- 1: كان في الصندوق في اليوم نفسه مصروف بالمبلغ نفسه، وأكّده الموظف
  again        INTEGER NOT NULL DEFAULT 0,
  -- none دون صورة    held محفوظة هنا ولم تصل إلى زوهو    sent في زوهو
  photo        TEXT NOT NULL DEFAULT 'none' CHECK (photo IN ('none', 'held', 'sent')),
  decided_by   TEXT,
  expense_id   TEXT,
  message      TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  -- وقت الإرسال إلى زوهو: منه يُعرف الطلب الذي توقف في وسطه (src/modules/stuck.ts)
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT
);
-- المصروف نفسه (النوع والمبلغ والوصف) لا يُسجَّل مرتين قبل أن ينتهي الأول
CREATE UNIQUE INDEX cash_expenses_open ON cash_expenses(box, account_id, amount, note) WHERE state IN ('waiting', 'pending', 'unknown');
CREATE INDEX cash_expenses_state ON cash_expenses(state);
CREATE INDEX cash_expenses_created ON cash_expenses(created_at);

-- صورة الوصل حتى تصل إلى زوهو، ثم تُحذف من هنا
CREATE TABLE expense_photos (
  request_id TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  data       TEXT NOT NULL
);
