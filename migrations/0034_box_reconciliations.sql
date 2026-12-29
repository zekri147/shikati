-- مطابقة الصندوق في زوهو (بموافقة ZEKRI يوم 29/12/2026): حين يطابق عدّ الموظف رصيد زوهو، يُنشئ التطبيق المطابقة هناك.
-- كل محاولة سطر، والسطر المفتوح هو قفل الصندوق: لا مطابقتان معاً.
--   pending   تُكتب الآن في زوهو
--   done      طُوبقت، ومعرّفها في زوهو معروف
--   covered   لا حركات جديدة: مطابقة سابقة في زوهو تنتهي بالرصيد نفسه، فلم يُكتب شيء
--   failed    لم تُطابَق، والسبب في why وmessage
--   unknown   انقطع الرد: لا يُعاد الطلب، ويُقرأ زوهو لمعرفة ما حدث
--   undone    حُذفت من زوهو
CREATE TABLE box_reconciliations (
  key          TEXT PRIMARY KEY,
  box          TEXT NOT NULL,
  -- الإقفال الذي أُنشئت منه (cash_counts)
  count_id     INTEGER NOT NULL,
  state        TEXT NOT NULL CHECK (state IN ('pending', 'done', 'covered', 'failed', 'unknown', 'undone')),
  -- create إنشاء، وundo تراجع. يلزم حين ينقطع الرد
  op           TEXT NOT NULL DEFAULT 'create' CHECK (op IN ('create', 'undo')),
  why          TEXT,
  message      TEXT,
  reconciliation_id TEXT,
  start_date   TEXT,
  end_date     TEXT,
  closing      REAL,
  moves        INTEGER,
  -- من أقفل، ومن تراجع
  display_name TEXT,
  undone_by    TEXT,
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT
);
CREATE UNIQUE INDEX box_reconciliations_open ON box_reconciliations(box) WHERE state IN ('pending', 'unknown');
CREATE INDEX box_reconciliations_box ON box_reconciliations(box, started_at);
CREATE INDEX box_reconciliations_count ON box_reconciliations(count_id);
