-- الإدارة المبسّطة (2/1/2027، بموافقة ZEKRI على الصورة): لكل صندوق نوع وشخص واحد، ولا شيء غيرهما.
-- kind: ‏work فيه القبض والمصروف والتسليم، وstore للتخزين: يدخله المال ويخرج منه فقط. والمغلق open = 0.
-- owner_id: من معه الصندوق. الموظف له صندوق أو أكثر، أو لا شيء. وكان الربط في users.box_account، لصندوق واحد.
-- توقف استعمال give_all وbox_users وusers.box_account: التسليم ممكن إلى كل صندوق عمل، والموظف يرى صناديقه وحدها.
ALTER TABLE box_rules ADD COLUMN kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'store'));
ALTER TABLE box_rules ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX box_rules_owner ON box_rules (owner_id);

UPDATE box_rules SET owner_id = (SELECT id FROM users WHERE box_account = account_id) WHERE open = 1;
-- المدير هو زكرياء: صندوقه «Cash Box – Zakaria» (531-07)، لا «Cash Box – Zekri Ben Omer» (531-08) الذي بقي من موظف رحل
UPDATE box_rules SET owner_id = (SELECT id FROM users WHERE role = 'admin' AND active = 1), open = 1
  WHERE account_id = '7418406000000260460' AND (SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1) = 1;
UPDATE box_rules SET owner_id = NULL WHERE account_id = '7418406000004604696' AND owner_id IN (SELECT id FROM users WHERE role = 'admin');
UPDATE users SET branch = 'EL EULMA' WHERE branch IS NULL AND role = 'admin' AND id IN (SELECT owner_id FROM box_rules);
-- من لم يبقَ له صندوق لا يُفتح له القسم
DELETE FROM user_sections WHERE section = 'box' AND user_id NOT IN (SELECT owner_id FROM box_rules WHERE owner_id IS NOT NULL);

-- للتخزين: الخزنتان، وصندوقا زكري بن عمر والورشة إن لم يكونا مع أحد
UPDATE box_rules SET kind = 'store' WHERE account_id IN ('7418406000008443015', '7418406000000811491')
  OR (owner_id IS NULL AND account_id IN ('7418406000004604696', '7418406000012813002'));
