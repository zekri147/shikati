-- المطابقة اليومية (2/1/2027، بموافقة ZEKRI على الصورتين): الصندوق لا يُقفل بفرق معلّق، فالفرق يُسجَّل في زوهو حتى يصير 0.
-- salary_account: حساب راتب الموظف نفسه (Salary Payable)، يختاره المدير من صفحته، وعليه يُسجَّل نقص صندوقه بعد موافقته.
ALTER TABLE users ADD COLUMN salary_account TEXT;
UPDATE users SET salary_account = '7418406000004453131' WHERE role = 'rep' AND id = (SELECT owner_id FROM box_rules WHERE account_id = '7418406000002900904');
UPDATE users SET salary_account = '7418406000007147056' WHERE role = 'rep' AND id = (SELECT owner_id FROM box_rules WHERE account_id = '7418406000006154296');

-- العدّ الذي سُجّل هذا المصروف أو التحويل لفرقه. والفرق الواحد لا يُسجَّل مرتين
ALTER TABLE cash_expenses ADD COLUMN count_id INTEGER;
ALTER TABLE cash_handovers ADD COLUMN count_id INTEGER;
CREATE UNIQUE INDEX cash_expenses_count ON cash_expenses(count_id) WHERE count_id IS NOT NULL AND state IN ('pending', 'unknown', 'done');
CREATE UNIQUE INDEX cash_handovers_count ON cash_handovers(count_id) WHERE count_id IS NOT NULL AND state IN ('pending', 'unknown', 'done');
-- الفرق كما كان قبل تسجيله: diff يصير 0
ALTER TABLE cash_counts ADD COLUMN gap REAL;

-- count_from: من هذا اليوم تُحسب المهلة (3 أيام دون عدّ)، فلا يتوقف صندوق لحركات قبل أن يأخذه صاحبه. grace_until: مدّد له المدير
ALTER TABLE box_rules ADD COLUMN count_from TEXT;
ALTER TABLE box_rules ADD COLUMN grace_until TEXT;
UPDATE box_rules SET count_from = date('now');

-- لم يعد الفرق يُقبل ويُحمل إلى الإقفال القادم: ما قُبل ولم يُسجَّل يُعدّ من جديد
UPDATE cash_counts SET state = 'recount', decided_at = datetime('now') WHERE state = 'accepted' OR (state = 'match' AND carry != 0);
