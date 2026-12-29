-- إقفال الصندوق آخر اليوم (بموافقة ZEKRI يوم 29/12/2026): الموظف يعدّ ما في يده، فيُقارن برصيد صندوقه في زوهو.
-- في قاعدة التطبيق وحدها: لا كتابة في زوهو. آخر سطر لكل صندوق هو حالته، والأقدم سجلّه.
--   match     مطابق
--   diff      فيه فرق كتب الموظف سببه، وينتظر قرار المدير
--   accepted  قبل المدير الفرق: يُحسب في الإقفال القادم حتى يُسجَّل في زوهو
--   recount   طلب المدير إعادة العدّ
--   replaced  عدّ جديد حلّ محله قبل قرار المدير
--   try       عدّ ظهر فيه فرق ولم يُحفظ: الموظف يبحث عمّا نسيه. ليس حالة للصندوق، ومنه يعرف المدير أول ما عُدّ
CREATE TABLE cash_counts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id   TEXT NOT NULL UNIQUE,
  state        TEXT NOT NULL CHECK (state IN ('match', 'diff', 'accepted', 'recount', 'replaced', 'try')),
  box          TEXT NOT NULL,
  user_id      INTEGER,
  display_name TEXT,
  -- اليوم بتوقيت الجزائر
  day          TEXT NOT NULL,
  counted      REAL NOT NULL,
  -- الرصيد في زوهو وقت العدّ، وما سُلّم ولم يُؤكَّد (خرج من اليد وبقي في الرصيد)
  book         REAL NOT NULL,
  given        REAL NOT NULL DEFAULT 0,
  -- فرق قبله المدير من قبل ولم يُسجَّل في زوهو بعد
  carry        REAL NOT NULL DEFAULT 0,
  -- ‎counted − (book − given + carry): السالب نقص
  diff         REAL NOT NULL DEFAULT 0,
  reason       TEXT,
  -- أول عدّ إن خالف المحفوظ: غيّر الموظف ما عدّه بعد أن رأى الفرق
  first_counted REAL,
  decided_by   TEXT,
  decided_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX cash_counts_box ON cash_counts(box, id);
CREATE INDEX cash_counts_state ON cash_counts(state);
