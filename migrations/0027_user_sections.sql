-- إذن كل قسم لكل موظف (بطلب ZEKRI وموافقته يوم 26/12/2026).
-- وجود السطر يعني أن القسم مفتوح للموظف، وغيابه يعني أنه مغلق. فكل قسم جديد لاحقاً يبدأ مغلقاً للجميع حتى يفتحه المدير.
-- المدير له كل الأقسام دائماً، فلا أسطر له. الأقسام في src/sections.ts.
CREATE TABLE user_sections (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  PRIMARY KEY (user_id, section)
);
-- يوم النشر لا يتغير شيء لأحد: كل موظف يبدأ بما يفتحه اليوم.
INSERT INTO user_sections (user_id, section) SELECT id, 'cheques' FROM users WHERE role = 'rep';
INSERT INTO user_sections (user_id, section) SELECT id, 'transfers' FROM users WHERE role = 'rep';
INSERT INTO user_sections (user_id, section) SELECT id, 'customers' FROM users WHERE role = 'rep' AND TRIM(COALESCE(rep_code, '')) != '';
-- دفعة المورد (can_vendor، منذ 25/11/2026) صارت إذن قسم «الموردون». العمود القديم يبقى دون استعمال.
INSERT INTO user_sections (user_id, section) SELECT id, 'vendors' FROM users WHERE role = 'rep' AND can_vendor = 1;
