-- شيكات الشركة للضرائب وكناس وكاسنوس (بموافقة ZEKRI يوم 28/12/2026): مصروف في زوهو من حساب البنك، لا دفعة مورد.
-- السجل هو أيضاً القفل، كما في out_cheques: معرّف الطلب مفتاح أساسي، والبنك مع رقم الشيك لا يتكرران.
--   pending  قيد التنفيذ    done  أُنشئ المصروف    failed  لم يُنشأ، فيتحرر الرقم    deleted  حُذف من زوهو، فيتحرر الرقم
--   unknown  انقطع الرد بعد الإرسال: يجب التحقق في زوهو، ولا إعادة
CREATE TABLE duty_cheques (
  request_id    TEXT PRIMARY KEY,
  state         TEXT NOT NULL CHECK (state IN ('pending', 'done', 'failed', 'unknown', 'deleted')),
  user_id       INTEGER,
  display_name  TEXT,
  kind          TEXT NOT NULL,
  account_id    TEXT NOT NULL,
  bank          TEXT NOT NULL,
  cheque_number TEXT NOT NULL,
  amount        REAL NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  -- تاريخ الشيك، وهو تاريخ المصروف في زوهو
  date          TEXT NOT NULL,
  -- none دون صورة    held في expense_photos ولم تصل إلى زوهو    sent في زوهو
  photo         TEXT NOT NULL DEFAULT 'none' CHECK (photo IN ('none', 'held', 'sent')),
  expense_id    TEXT,
  message       TEXT,
  -- وقت التسجيل: منه «في يومه» للحذف، والطلب الذي توقف في وسطه (src/modules/stuck.ts)
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT
);
CREATE UNIQUE INDEX duty_cheques_number ON duty_cheques(bank, cheque_number) WHERE state NOT IN ('failed', 'deleted');
CREATE INDEX duty_cheques_started ON duty_cheques(started_at);
