-- تسليم النقد بين الصناديق (بموافقة ZEKRI يوم 26/12/2026): تحويل واحد في زوهو من صندوق إلى صندوق، بعد أن يؤكد المستلم.
-- السجل هو أيضاً القفل: المفتاح الأساسي معرّف الطلب الذي يولّده الهاتف، والانتقال من waiting إلى pending ذرّي، فلا يُكتب التحويل مرتين.
--   waiting    ينتظر تأكيد المستلم، ولا شيء في زوهو
--   pending    أكّده المستلم (أو سلّم المدير من خزنة)، والكتابة في زوهو قيد التنفيذ
--   done       أُنشئ التحويل    failed  رفضه زوهو أو حسم المدير أنه لم يُنشأ
--   unknown    انقطع الرد بعد الإرسال: يجب التحقق في زوهو، ولا إعادة
--   refused    رفضه المستلم     cancelled  ألغاه من سلّمه قبل التأكيد    deleted  حُذف التحويل من زوهو
CREATE TABLE cash_handovers (
  request_id   TEXT PRIMARY KEY,
  state        TEXT NOT NULL CHECK (state IN ('waiting', 'pending', 'done', 'failed', 'unknown', 'refused', 'cancelled', 'deleted')),
  user_id      INTEGER,
  display_name TEXT,
  from_box     TEXT NOT NULL,
  from_name    TEXT NOT NULL,
  to_box       TEXT NOT NULL,
  to_name      TEXT NOT NULL,
  amount       REAL NOT NULL,
  note         TEXT,
  confirmed_by TEXT,
  date         TEXT,
  txn_id       TEXT,
  message      TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  -- وقت الإرسال إلى زوهو: منه يُعرف الطلب الذي توقف في وسطه (src/modules/stuck.ts)
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT
);
-- المبلغ نفسه بين الصندوقين أنفسهما لا يُسلَّم مرتين قبل أن ينتهي الأول
CREATE UNIQUE INDEX cash_handovers_open ON cash_handovers(from_box, to_box, amount) WHERE state IN ('waiting', 'pending', 'unknown');
CREATE INDEX cash_handovers_state ON cash_handovers(state);
CREATE INDEX cash_handovers_created ON cash_handovers(created_at);
