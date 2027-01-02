-- «الحسابات الأخرى» من زوهو، ومن له مصروف شخصي، ومن يدفع الراتب (2/1/2027، بموافقة ZEKRI على المرحلة الثالثة).
-- كانت في الشيفرة (cashaccounts.ts و personal.ts و salary.ts)، وصارت قرارات المدير هنا. الأسماء تُقرأ من زوهو بعد أول مزامنة.
-- open: يحوّل إليه المدير النقد ويأخذه منه. لا يراه أي موظف. والحساب الجديد في زوهو يدخل مغلقاً وseen = 0 حتى يقرر.
-- is_group: حساب أب، فلا يُفتح أبداً. system: أنشأه زوهو ويكتب فيه بنفسه، فلا يُفتح
CREATE TABLE other_accounts (
  account_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '',
  parent_id TEXT NOT NULL DEFAULT '',
  parent_name TEXT NOT NULL DEFAULT '',
  is_group INTEGER NOT NULL DEFAULT 0,
  system INTEGER NOT NULL DEFAULT 0,
  open INTEGER NOT NULL DEFAULT 0,
  seen INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);

-- كل ما في زوهو اليوم: المفتوح هو القائمة السابقة نفسها، عدا حسابي الأب (455-08 و467-20) اللذين أُغلقا بموافقته
INSERT INTO other_accounts (account_id, name, code, type, parent_id, parent_name, is_group, system, open) VALUES
  ('7418406000000093253', 'Goods In Transit', '380', 'other_current_asset', '', '', 0, 1, 0),
  ('7418406000000093016', 'Vendors Advance', '409', 'other_current_asset', '', '', 1, 0, 0),
  ('7418406000014277002', 'Emma Advance – Import Costs', '409-01', 'other_current_asset', '7418406000000093016', 'Vendors Advance', 0, 0, 0),
  ('7418406000000005001', 'Customer Advance', '419', 'other_current_liability', '', '', 0, 1, 0),
  ('7418406000005389164', 'Employee Liabilities', '421', 'other_current_liability', '', '', 1, 0, 0),
  ('7418406000007147056', 'Salary Payable – Brahim (SALAIRE BRAHIM)', '421-01', 'other_current_liability', '7418406000005389164', 'Employee Liabilities', 0, 0, 1),
  ('7418406000005389022', 'Salary Payable – Samir', '421-02', 'other_current_liability', '7418406000005389164', 'Employee Liabilities', 0, 0, 1),
  ('7418406000004453131', 'Salary Payable – Yacine (SALAIRE YACINE)', '421-03', 'other_current_liability', '7418406000005389164', 'Employee Liabilities', 0, 0, 1),
  ('7418406000013708095', 'Meal Allowance Payable – Yacine (CUISINE YACINE)', '421-04', 'other_current_liability', '7418406000005389164', 'Employee Liabilities', 0, 0, 1),
  ('7418406000000035003', 'Employee Reimbursements', '421-09', 'other_current_liability', '', '', 0, 1, 0),
  ('7418406000012788558', 'Labor Final Spool Liability', '421-AT', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000013370002', 'Profit Commissions Payable', '428', 'other_current_liability', '', '', 1, 0, 0),
  ('7418406000013371002', 'Profit Commissions Payable – Zekri', '428-01', 'other_current_liability', '7418406000013370002', 'Profit Commissions Payable', 0, 0, 0),
  ('7418406000014689013', 'Profit Commissions Payable – Badr', '428-02', 'other_current_liability', '7418406000013370002', 'Profit Commissions Payable', 0, 0, 0),
  ('7418406000012821002', 'Workshop Commissions Payable', '428-AT', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000001101049', 'IRG', '442', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000000000370', 'Advance Tax', '444', 'other_current_asset', '', '', 0, 1, 0),
  ('7418406000000000376', 'Tax Payable', '445', 'other_current_liability', '', '', 0, 1, 0),
  ('7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', '455', 'other_current_liability', '', '', 1, 0, 0),
  ('7418406000001453651', 'Partner Current Account – Amin', '455-01', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000001453916', 'Partner Current Account – Azzeddine (Drawings – Azzeddine)', '455-02', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000001453932', 'Partner Current Account – Bouras Mohamed (Drawings – Bouras Mohamed)', '455-03', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000000362790', 'Partner Current Account – Elouaret Omar (Drawings – ELOUARET OMAR)', '455-04', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000001453924', 'Partner Current Account – Mama Zilouka (Drawings – Mama Zilouka)', '455-05', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000001453896', 'Partner Current Account – Mustapha (Drawings – Mustapha)', '455-06', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000001453904', 'Partner Current Account – Smail', '455-07', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 0, 0, 1),
  ('7418406000001453876', 'Partner Current Account – Zakaria (Drawings – Zakaria)', '455-08', 'other_current_liability', '7418406000001453884', 'Partner Current Accounts (Partner''s Drawings)', 1, 0, 0),
  ('7418406000004453924', 'Zakaria – Loan to Ismail (Self ILA ISMAIL)', '455-08A', 'other_current_liability', '7418406000001453876', 'Partner Current Account – Zakaria (Drawings – Zakaria)', 0, 0, 0),
  ('7418406000001380072', 'Partner Advances (Masarif)', '456', 'other_asset', '', '', 1, 0, 0),
  ('7418406000001380096', 'Partner Advance – Amine (Masarif Amine)', '456-01', 'other_asset', '7418406000001380072', 'Partner Advances (Masarif)', 0, 0, 1),
  ('7418406000001380296', 'Partner Advance – Azzedine (Masarif Azzedine)', '456-02', 'other_asset', '7418406000001380072', 'Partner Advances (Masarif)', 0, 0, 1),
  ('7418406000001380108', 'Partner Advance – Mustapha (Masarif Mustapha)', '456-03', 'other_asset', '7418406000001380072', 'Partner Advances (Masarif)', 0, 0, 1),
  ('7418406000001380510', 'Partner Advance – Omar (Masarif Omar)', '456-04', 'other_asset', '7418406000001380072', 'Partner Advances (Masarif)', 0, 0, 1),
  ('7418406000001380080', 'Partner Advance – Smail (Masarif Smail)', '456-05', 'other_asset', '7418406000001380072', 'Partner Advances (Masarif)', 0, 0, 1),
  ('7418406000001380088', 'Partner Advance – Zakaria (Masarif Zakaria)', '456-06', 'other_asset', '7418406000001380072', 'Partner Advances (Masarif)', 0, 0, 1),
  ('7418406000012797008', 'Badr Profit Share Payable', '457-01', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000001074494', 'Investment Profit Payable (INVESTMENT PROFIT)', '457-02', 'other_liability', '', '', 0, 0, 0),
  ('7418406000001101145', 'Sadaka Payable (ELO-DONATION)', '457-03', 'other_liability', '', '', 0, 0, 1),
  ('7418406000001472834', 'Zakat Payable (ZAKAT)', '457-10', 'other_current_liability', '', '', 1, 0, 0),
  ('7418406000001472842', 'Zakat Payable – Mustapha (ZAKAT-MUSTAPHA)', '457-14', 'other_current_liability', '7418406000001472834', 'Zakat Payable (ZAKAT)', 0, 0, 1),
  ('7418406000001472858', 'Zakat Payable – Omar (ZAKAT-OMAR)', '457-15', 'other_current_liability', '7418406000001472834', 'Zakat Payable (ZAKAT)', 0, 0, 1),
  ('7418406000001472890', 'Zakat Payable – Smail (ZAKAT-SMAIL)', '457-16', 'other_current_liability', '7418406000001472834', 'Zakat Payable (ZAKAT)', 0, 0, 1),
  ('7418406000001472850', 'Zakat Payable – Zakaria (ZAKAT-ZAKARIA)', '457-17', 'other_current_liability', '7418406000001472834', 'Zakat Payable (ZAKAT)', 0, 0, 1),
  ('7418406000013876051', 'Sadaka Advances (PREPAID SADAKAT)', '467-02', 'other_current_asset', '', '', 0, 0, 0),
  ('7418406000000864007', 'Advance – Ihsan (SELF IHSAN)', '467-03', 'other_current_asset', '', '', 0, 0, 1),
  ('7418406000008112097', 'Misappropriated Cash (CASH مختلس)', '467-04', 'other_current_asset', '', '', 0, 0, 0),
  ('7418406000005110504', 'Retention Receivable', '467-05', 'other_current_asset', '', '', 0, 0, 0),
  ('7418406000005110508', 'Retention Payable', '467-11', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000013883009', 'Rent Payable – Staff Housing', '467-12', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000001658003', 'Self Liabilities', '467-20', 'other_current_liability', '', '', 1, 0, 0),
  ('7418406000008889198', 'Bouras Alhadi', '467-21', 'other_current_liability', '7418406000001658003', 'Self Liabilities', 0, 0, 1),
  ('7418406000001074087', 'Accountant Payable – Said (COMPTABLE SAID)', '468-01', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000001101109', 'TAMAYOUZ', '468-02', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000000003001', 'Opening Balance Adjustments', '471-01', 'other_current_liability', '', '', 0, 1, 0),
  ('7418406000000045001', 'Dimension Adjustments', '471-02', 'other_liability', '', '', 0, 1, 0),
  ('7418406000013706020', 'Prepaid Expenses', '486', 'other_current_asset', '', '', 1, 0, 0),
  ('7418406000013740002', 'Prepaid Rent – Algiers Showroom (PREPAID RENT ALGER)', '486-01', 'other_current_asset', '7418406000013706020', 'Prepaid Expenses', 0, 0, 1),
  ('7418406000013694028', 'Prepaid Rent – El Eulma Showroom (PREPAID RENT SHOWROOM EULMA)', '486-02', 'other_current_asset', '7418406000013706020', 'Prepaid Expenses', 0, 0, 1),
  ('7418406000013725051', 'Prepaid Rent – El Eulma Warehouse (PREPAID RENT OUANAS)', '486-03', 'other_current_asset', '7418406000013706020', 'Prepaid Expenses', 0, 0, 1),
  ('7418406000013709021', 'Prepaid Zoho Books Subscription (PREPAID ZOHO BOOKS)', '486-04', 'other_current_asset', '7418406000013706020', 'Prepaid Expenses', 0, 0, 0),
  ('7418406000000261404', 'Bank – AGB', '512-01', 'bank', '', '', 0, 0, 1),
  ('7418406000000261410', 'Bank – CPA', '512-02', 'bank', '', '', 0, 0, 1),
  ('7418406000012824004', 'Bank – CPA Workshop', '512-03', 'bank', '', '', 0, 0, 0),
  ('7418406000000903878', 'Bank Ammar Rostomia', '512-04', 'bank', '', '', 0, 0, 1),
  ('7418406000005799357', 'BDL Dinar Account (BDL DINAR)', '512-05', 'other_current_asset', '', '', 0, 0, 0),
  ('7418406000005799284', 'Euro Holdings (CAISSE EURO)', '515', 'other_current_asset', '', '', 1, 0, 0),
  ('7418406000005799292', 'Euro – BDL Account (BDL EURO)', '515-01', 'other_current_asset', '7418406000005799284', 'Euro Holdings (CAISSE EURO)', 0, 0, 0),
  ('7418406000005799288', 'Euro – Cash (CASH EURO)', '515-02', 'other_current_asset', '7418406000005799284', 'Euro Holdings (CAISSE EURO)', 0, 0, 0),
  ('7418406000000035001', 'USDT', '518-01', 'other_current_asset', '', '', 0, 1, 0),
  ('7418406000007147213', 'USDT ZEKRI', '518-02', 'other_current_asset', '', '', 0, 0, 0),
  ('7418406000003134728', 'Cash – Touggourt (CAISSE TOUGGOURT)', '531-09', 'other_current_asset', '', '', 0, 0, 1),
  ('7418406000001014996', 'Customer-Vendor Offset – Payments & Journals (Customer-Vendor Clearing)', '58-02', 'other_current_liability', '', '', 0, 0, 0),
  ('7418406000000093362', 'Sales to Customers (Cash)', '58-03', 'other_current_asset', '', '', 0, 1, 0);

-- المصروف الشخصي: حسابه الجاري (455) وتسبيقه (456). فارغان: لا مصروف شخصي له. والحساب لشريك واحد
ALTER TABLE users ADD COLUMN partner_current TEXT;
ALTER TABLE users ADD COLUMN partner_advance TEXT;
-- يدفع راتب سمير من صندوقه
ALTER TABLE users ADD COLUMN pays_salary INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX users_partner ON users(partner_current) WHERE partner_current IS NOT NULL;

-- كما كان: لصاحبي صندوقي أمين وإسماعيل
UPDATE users SET partner_current = '7418406000001453651', partner_advance = '7418406000001380096', pays_salary = 1 WHERE role = 'rep' AND box_account = '7418406000000000361';
UPDATE users SET partner_current = '7418406000001453904', partner_advance = '7418406000001380080', pays_salary = 1 WHERE role = 'rep' AND box_account = '7418406000000260478';
-- ومن لم يُربط بصندوقه بعد يُعرف برمزه، فيجده مفتوحاً حين يُربط. المعرّف الأصغر وحده إن تكرر الرمز
UPDATE users SET partner_current = '7418406000001453651', partner_advance = '7418406000001380096', pays_salary = 1
  WHERE id = (SELECT MIN(id) FROM users WHERE role = 'rep' AND active = 1 AND rep_code = 'AMINE' AND partner_current IS NULL) AND NOT EXISTS (SELECT 1 FROM users WHERE partner_current = '7418406000001453651');
UPDATE users SET partner_current = '7418406000001453904', partner_advance = '7418406000001380080', pays_salary = 1
  WHERE id = (SELECT MIN(id) FROM users WHERE role = 'rep' AND active = 1 AND rep_code = 'SMAIL' AND partner_current IS NULL) AND NOT EXISTS (SELECT 1 FROM users WHERE partner_current = '7418406000001453904');
