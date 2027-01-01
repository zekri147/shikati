-- الصناديق يتحكم فيها المدير من التطبيق (1/1/2027، بموافقة ZEKRI): من يسلّم إلى كل صندوق، ومن يرى رصيده. الخادم في src/modules/boxaccess.ts.
-- الأسماء والأرصدة من زوهو، وهنا قراراته وحدها. صندوق في زوهو بلا سطر هنا جديد: مغلق حتى يقرر.
-- open: مستعمل في التطبيق. give_all: يسلّم إليه كل الموظفين، وإلا فمن في box_users وحدهم (والمدير دائماً)
CREATE TABLE box_rules (
  account_id TEXT PRIMARY KEY,
  open INTEGER NOT NULL DEFAULT 0,
  give_all INTEGER NOT NULL DEFAULT 0
);
-- give: يسلّم إلى هذا الصندوق. view: يرى رصيده وحركاته ولا يسجّل فيه
CREATE TABLE box_users (
  account_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  can TEXT NOT NULL CHECK (can IN ('give', 'view')),
  PRIMARY KEY (account_id, user_id, can)
);

-- صناديق اليوم كما هي: يسلّم الكل إلى صناديق الموظفين، والورشة والخزنتان للمدير وحده
INSERT INTO box_rules (account_id, open, give_all) VALUES
  ('7418406000000000361', 1, 1),  -- Cash Box – Amine
  ('7418406000006154296', 1, 1),  -- Cash Box – Brahim
  ('7418406000000260478', 1, 1),  -- Cash Box – Smail
  ('7418406000002900904', 1, 1),  -- Cash Box – Yacine
  ('7418406000000260460', 1, 1),  -- Cash Box – Zakaria
  ('7418406000004604696', 1, 1),  -- Cash Box – Zekri Ben Omer
  ('7418406000012813002', 1, 0),  -- Cash Box – Workshop
  ('7418406000008443015', 1, 0),  -- COFFER ALGER
  ('7418406000000811491', 1, 0);  -- COFFER EL EULMA
INSERT OR IGNORE INTO box_rules (account_id, open, give_all) SELECT box_account, 1, 1 FROM users WHERE box_account IS NOT NULL;
