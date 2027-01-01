-- حسابات المصاريف يفتحها المدير من التطبيق (1/1/2027، بموافقة ZEKRI): كانت قائمة في الشيفرة.
-- الأسماء والمجموعات من زوهو (src/modules/expenseaccounts.ts). access: من يسجّل فيه. والحساب الجديد يدخل مغلقاً.
-- type فارغ: لم يُقرأ من زوهو بعد. seen = 0: حساب جديد ينتظر قرار المدير. pos: ترتيبه في النموذج، والأكثر استعمالاً أولاً.
CREATE TABLE expense_accounts (
  account_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '',
  parent_id TEXT NOT NULL DEFAULT '',
  parent_name TEXT NOT NULL DEFAULT '',
  is_group INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  access TEXT NOT NULL DEFAULT 'closed' CHECK (access IN ('closed', 'all', 'some')),
  hint TEXT NOT NULL DEFAULT '',
  pos INTEGER,
  seen INTEGER NOT NULL DEFAULT 1
);
-- من يسجّل في حساب «لموظفين محددين»
CREATE TABLE expense_account_users (
  account_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (account_id, user_id)
);

-- الحسابات المفتوحة اليوم تبقى مفتوحة للجميع، بترتيبها
INSERT INTO expense_accounts (account_id, name, code, parent_id, parent_name, access, pos) VALUES
  ('7418406000001347255', 'Transport of Goods', '624-02', '7418406000013553344', 'Transport & Delivery', 'all', 1),
  ('7418406000000260750', 'Delivery Companies Fees', '624-01', '7418406000013553344', 'Transport & Delivery', 'all', 2),
  ('7418406000000570274', 'Forklift Rental (Clark)', '613-04', '7418406000013557088', 'Rent', 'all', 3),
  ('7418406000013574302', 'Staff Housing Supplies', '607-04', '7418406000013572123', 'Non-stock Purchases', 'all', 4),
  ('7418406000000260862', 'Internet & Phone', '626-01', '7418406000013579046', 'Telecom & Subscriptions', 'all', 5),
  ('7418406000001155054', 'Meal Expenses', '607-06', '7418406000013572123', 'Non-stock Purchases', 'all', 6),
  ('7418406000000260734', 'Office Supplies', '607-01', '7418406000013572123', 'Non-stock Purchases', 'all', 7),
  ('7418406000000260742', 'Warehouse Supplies', '607-02', '7418406000013572123', 'Non-stock Purchases', 'all', 8),
  ('7418406000000260726', 'Utilities', '607-05', '7418406000013572123', 'Non-stock Purchases', 'all', 9),
  ('7418406000001134477', 'Electricity', '607-08', '7418406000013572123', 'Non-stock Purchases', 'all', 10),
  ('7418406000013547252', 'Premises Maintenance', '615-01', '7418406000013574298', 'Maintenance & Repairs', 'all', 11),
  ('7418406000014365012', 'Equipment Maintenance', '615-03', '7418406000013574298', 'Maintenance & Repairs', 'all', 12),
  ('7418406000000811905', 'Travel & Missions (Voyage)', '625-01', '7418406000013580027', 'Travel & Parking', 'all', 13),
  ('7418406000000996119', 'Parking', '625-02', '7418406000013580027', 'Travel & Parking', 'all', 14),
  ('7418406000000260870', 'Gifts & Customer Relations', '623-03', '7418406000000260758', 'Marketing', 'all', 15),
  ('7418406000009849062', 'After-Sales Service', '615-02', '7418406000013574298', 'Maintenance & Repairs', 'all', 16),
  ('7418406000000260854', 'Packaging & Design', '623-02', '7418406000000260758', 'Marketing', 'all', 17),
  ('7418406000013566296', 'Small Equipment (up to 30,000 DA)', '607-03', '7418406000013572123', 'Non-stock Purchases', 'all', 18),
  ('7418406000000260782', 'Scudo – Fuel', '62V-01C', '7418406000000260428', 'Vehicle Expenses', 'all', 19),
  ('7418406000000260790', 'Scudo – Maintenance', '62V-01E', '7418406000000260428', 'Vehicle Expenses', 'all', 20),
  ('7418406000002900470', 'Coolray – Fuel', '62V-02C', '7418406000000260428', 'Vehicle Expenses', 'all', 21),
  ('7418406000002900478', 'Coolray – Maintenance', '62V-02E', '7418406000000260428', 'Vehicle Expenses', 'all', 22),
  ('7418406000000260798', 'Coxi – Fuel', '62V-04C', '7418406000000260428', 'Vehicle Expenses', 'all', 23),
  ('7418406000000260806', 'Coxi – Maintenance', '62V-04E', '7418406000000260428', 'Vehicle Expenses', 'all', 24),
  ('7418406000013585022', 'Geely – Fuel (Vehicle-Zakaria)', '62V-03C', '7418406000000260428', 'Vehicle Expenses', 'all', 25),
  ('7418406000013570600', 'Geely – Maintenance', '62V-03E', '7418406000000260428', 'Vehicle Expenses', 'all', 26),
  ('7418406000007213590', 'VMS – Fuel', '62V-05C', '7418406000000260428', 'Vehicle Expenses', 'all', 27),
  ('7418406000007213594', 'VMS – Maintenance', '62V-05E', '7418406000000260428', 'Vehicle Expenses', 'all', 28),
  ('7418406000001879130', 'Hyster – Fuel', '62V-06C', '7418406000000260428', 'Vehicle Expenses', 'all', 29),
  ('7418406000001879138', 'Hyster – Maintenance', '62V-06E', '7418406000000260428', 'Vehicle Expenses', 'all', 30),
  ('7418406000000235558', 'Fuel – No Specific Vehicle', '607-07', '7418406000013572123', 'Non-stock Purchases', 'all', 31);

-- فرع الموظف: موقع مصاريفه في زوهو. كان يُعرف من رقم الصندوق في الشيفرة: صندوقا أمين وإسماعيل في الجزائر والباقي في العلمة
ALTER TABLE users ADD COLUMN branch TEXT CHECK (branch IN ('ALGER', 'EL EULMA'));
UPDATE users SET branch = CASE WHEN box_account IN ('7418406000000000361', '7418406000000260478') THEN 'ALGER' ELSE 'EL EULMA' END WHERE box_account IS NOT NULL;
