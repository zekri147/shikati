-- المصروف الشخصي للمدير زكرياء (2/1/2027، بطلبه): حسابه الجاري 455-08 وتسبيقه 456-06.
-- 455-08 لم يعد حساباً أباً: نُقل فرعه 455-08A في زوهو إلى 455 مباشرة. يُكتب هنا لأن المزامنة تحتاج صلاحية قد لا تكون في الرمز
UPDATE other_accounts SET is_group = 0 WHERE account_id = '7418406000001453876';
UPDATE other_accounts SET parent_id = '7418406000001453884', parent_name = 'Partner Current Accounts (Partner''s Drawings)' WHERE account_id = '7418406000004453924';
-- صاحب صندوق «Cash Box – Zekri Ben Omer»، أو المدير النشط إن كان وحده ولم يُربط بعد
UPDATE users SET partner_current = '7418406000001453876', partner_advance = '7418406000001380088'
  WHERE role = 'admin' AND partner_current IS NULL AND box_account = '7418406000004604696'
    AND NOT EXISTS (SELECT 1 FROM users WHERE partner_current = '7418406000001453876' OR partner_advance = '7418406000001380088');
UPDATE users SET partner_current = '7418406000001453876', partner_advance = '7418406000001380088'
  WHERE role = 'admin' AND active = 1 AND partner_current IS NULL AND (SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1) = 1
    AND NOT EXISTS (SELECT 1 FROM users WHERE partner_current = '7418406000001453876' OR partner_advance = '7418406000001380088');
