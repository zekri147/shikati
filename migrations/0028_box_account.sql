-- ربط كل موظف بصندوقه في زوهو (بطلب ZEKRI وموافقته يوم 26/12/2026): معرّف الحساب، يختاره المدير بيده من «المستخدمون».
-- لا يُستنتج من الاسم أبداً. الفهرس يمنع أن يُربط صندوق واحد بموظفين.
ALTER TABLE users ADD COLUMN box_account TEXT;
CREATE UNIQUE INDEX users_box_account ON users (box_account) WHERE box_account IS NOT NULL;
