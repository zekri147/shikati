// خادم زوهو وهمي للتجربة المحلية فقط. لا يتصل بزوهو الحقيقي ولا يحتوي بيانات حقيقية.
//
// يقلّد: وسيط الرموز في غوغل، وقائمة الدفعات، وقراءة دفعة، والإيداع، والتحقق منه،
// وحذفه، وتحديث الحقول المخصصة، وصورة الشيك، والعملاء، والفواتير، وتسجيل الشيك.
//
// التشغيل:
//   node scripts/dev/mock-zoho.mjs          (يستمع على المنفذ 8788)
//   cp scripts/dev/dev.vars.mock .dev.vars
//   npm run db:migrate:local && npm run dev
//
// سيناريوهات حسب آخر رقم في معرّف الدفعة 74184000000000XN:
//   1 نجاح عادي              2 له إيداع سابق في زوهو     3 حالته «محصّل»
//   4 ينقطع الرد بعد الإيداع  5 الإيداع لا يُربط فيُحذف      6 تحديث الحالة يفشل بعد الإيداع
//   7 زوهو يرفض الإيداع       8 الإيداع ينجح بعد تأخير 1.5 ثانية، وحذفه (التراجع) يُنفَّذ ثم ينقطع الرد
//
// شيكات إضافية بحالات أخرى لتجربة «كل الشيكات» و«التنبيهات» وصفحة التفاصيل
// (معرّفاتها تنتهي بـ 0 أو 9، فلا تدخل في سيناريوهات الإيداع أعلاه):
//   ..10 روستمية في الحوزة           ..19 مودع في AGB      ..20 محصّل
//   ..29 مظهّر لمورد                  ..30 مرفوض            ..39 في صندوق نقدي بالخطأ
//   ..40 شيك ضمان                     ..49 AGB متأخر
//   ..50 في الحوزة وسجلّه فيه تحصيل آلي   ..59 مودع وسجلّه فيه تحصيل آلي (التراجع ممنوع)
//
// أدوات إضافية:
//   GET /__log             سجل طلبات الكتابة والصور
//   التراجع: DELETE للإيداع ودفعة المورد ودفعة العميل، و GET /vendorpayments?amount=
//   GET /__revert/<id>     حذف الإيداع وإرجاع الحالة «في الحوزة» (كأن المدير ألغاه في زوهو)
//
// القبض النقدي (payment_mode: Cash) حسب المبلغ: 7777 زوهو يرفض، و4444 يُنشأ ثم ينقطع الرد، و6666 ينقطع الرد عند حذفه.
// المصروف النقدي (POST /expenses) حسب المبلغ: 7777 زوهو يرفض، و4444 يُنشأ ثم ينقطع الرد، و6666 ينقطع الرد عند حذفه، و5757 الرمز 57 (صلاحية ناقصة).
// وشيك الضرائب أو كناس مصروف من البنك: السيناريوهات نفسها بالمبلغ. وفي زوهو من قبل الشيك 7250403 من AGB و0196467 من CPA.
// وصورة الوصل: 5151 تُرفض أول مرة ثم تُقبل، و5252 يرد زوهو بالنجاح دون حفظها.
// تسجيل شيك جديد (POST /customerpayments) حسب آخر رقم في رقم الشيك:
//   4 ينقطع الرد بعد الإرسال    7 زوهو يرفض التسجيل    غير ذلك: نجاح
// والتحويل البنكي (payment_mode «Bank Transfer») حسب آخر حرف في المرجع:
//   4 ينقطع الرد بعد الإرسال    7 زوهو يرفض التسجيل    غير ذلك: نجاح
//   ثم إيداعه (POST /banktransactions): 5 زوهو يرفض الإيداع (فيحذف التطبيق الدفعة)
//   3 يرفض الإيداع ويرفض حذف الدفعة    6 ينقطع الرد بعد الإيداع    9 تحديث الحالة بعد الإيداع يفشل
//   وكقاعدة التحقق في زوهو: التحويل نحو ELONAC في غير حساب الحوزة يُرفض، ونحو ROSTOMIA كذلك إن شُغّل بـ MOCK_RULE_ROSTOMIA=1
//   (القاعدة قبل استثناء الرستمية). تحويل الرستمية يُسجَّل في حسابها مباشرة، فلا تعمل معه سيناريوهات الإيداع.
//   وGET /customerpayments يحترم filter_by (الشيكات أو التحويلات).
// قسم التحصيل: GET /contacts دون بحث يعيد العملاء المدينين بحقل «Owner» (cf_owner)،
// وGET /invoices?status=unpaid يعيد كل الفواتير غير المسدّدة. المندوبون: AMINE وZAKARIA وSMAIL،
// وعميل بلا مندوب، وعميل برصيد افتتاحي فقط، وآخر بفواتير ورصيد افتتاحي معاً، وSARL BATIMETAL له شيكات ودين معاً.
// تعليق المراجعة (POST /contacts/<id>/comments) حسب نص الملاحظة:
//   «#قطع» ينقطع الرد بعد الإرسال    «#رفض» زوهو يرفض بالرمز 57 (صلاحية ناقصة)    غير ذلك: نجاح
// ودفعة المورد عند التظهير وشيك الشركة الصادر (POST /vendorpayments) حسب آخر رقم في رقم الشيك:
//   8 زوهو يرفض دفعة المورد     6 ينقطع الرد بعد الإرسال
// وتعديلها (PUT) بالأرقام نفسها. وحذف شيك الشركة حسب المبلغ: 13 زوهو يرفض، و14 يُحذف وينقطع الرد
// والتحويل إلى مورد كذلك، حسب آخر رقم في المرجع. والمورد «ORWELD FOREIGN» حسابه بالدولار، فيرفضه التطبيق.
// وقائمة «صادرة» (GET /vendorpayments?filter_by=PaymentMode.Check): شيكات من الشركة (AGB وCPA، ومنها ..34 مطابَق مع كشف البنك و..35 له استرداد)، ودفعة المورد القديمة للمظهّر ..29
// ورصيد البنك (GET /bankaccounts/<id>): AGB فيه 1 297 175.87، وCPA فيه 120 000، والرستمية تفشل قراءته.
// وخدمة إشعارات وهمية: POST /push/<اسم> يحفظ الإشعار المشفّر، وGET /__push يعرض ما وصل
// (PUSH_ALLOW_LOCAL=1 في .dev.vars يسمح بهذا العنوان المحلي).
// ويقلّد أيضاً واجهة كلود (POST /v1/messages) فيعيد قراءة ثابتة لصورة الشيك،
// واتجاهها 180 درجة (MOCK_ROTATION) فتظهر الصورة السليمة مقلوبة، دليلاً على أن التدوير يُطبَّق.
// والمستفيد MOCK_PAYEE (افتراضياً «SARL ELONAC» فالوجهة بنك AGB، وأي اسم آخر للرستمية). وإشعار التحويل:
// المبلغ 185000 وتاريخ قبل يومين والمرجع VIR-2611-0042.

import http from 'node:http';
import fs from 'node:fs';
import { CHART, OTHER_CHART } from './mock-chart.mjs';

const PORT = Number(process.env.MOCK_PORT || 8788);
// GET /__rec/<refuse|refuse-put|cut-post|cut-put|cut-delete|scope|off>: ما يحدث في كتابة المطابقة القادمة (scope يبقى حتى off). وGET /__recs/<صندوق>: مطابقاته
// GET /__credit/<direct|chart|off>: من أين يُقرأ رصيد الحساب الجاري للشريك، أو لا يُقرأ
// GET /__cut/<all|write|off>: زوهو يرد 401 والوسيط لا يعمل، لكل الطلبات أو للكتابة وحدها
let cut = 'off';
const pushes = [];
const RELAY_KEY = 'k'.repeat(40);
const TOKEN = 'T';
const CIH = '7418406000000000358';
const ACCOUNT_NAMES = {
  [CIH]: 'Cheques in Hand', '7418406000000261404': 'Bank – AGB', '7418406000000903878': 'Bank Ammar Rostomia', '7418406000000261410': 'Bank – CPA',
};
const JPG = fs.readFileSync(new URL('./cheque-sample.jpg', import.meta.url));

const CUSTOMERS = ['SARL COMINOX', 'EURL HOUSE FIX', 'SARL WELD FIXE', 'SARL BATIMETAL', 'EURL SOUDURE PLUS', 'SARL INOX ALGER', 'SARL TECHNO FER', 'EURL AL AMANE'];
const AMOUNTS = [366600.39, 835400, 263700, 120000, 50000, 99000, 150000, 77000];
// التواريخ نسبية إلى اليوم حتى تبقى التنبيهات صالحة في أي يوم تُشغَّل فيه التجربة
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const DATES = [day(-6), day(-12), day(-2), day(-17), day(-1), day(-4), day(-8), day(-3)];

const payments = {};
for (let n = 1; n <= 8; n++) {
  const id = `74184000000000${String(n).padStart(2, '0')}`;
  payments[id] = {
    payment_id: id, payment_number: `P${n}`, customer_id: `74184000001000${String(n).padStart(2, '0')}`, customer_name: CUSTOMERS[n - 1],
    amount: AMOUNTS[n - 1], date: DATES[n - 1], account_id: CIH, payment_mode: 'Check',
    location_name: n % 2 ? 'ALGER' : 'EL EULMA', location_id: 'LOC1', currency_id: 'DZD1',
    account_name: 'Cheques in Hand', created_by: 'AMINE', invoice_numbers: `BL-26/10${n}0`,
    invoices: [
      { invoice_id: 'i1', invoice_number: `BL-26/10${n}0`, date: day(-30), amount_applied: AMOUNTS[n - 1] - 1000, total: AMOUNTS[n - 1] - 1000, balance: 0 },
      { invoice_id: 'i2', invoice_number: `BL-26/10${n}1`, date: day(-20), amount_applied: 1000, total: 50000, balance: 49000 },
    ],
    deposit_details: [], has_attachment: true,
    documents: [{ document_id: `D${id}`, file_type: 'jpg', file_name: 'cheque.jpg' }],
    last_modified_time: new Date(Date.now() - n * 3_600_000).toISOString(),
    custom_field_hash: {
      cf_5d7197: 'في الحوزة', cf_d_pos_vers: 'ELONAC', cf_n_cheque: `72431${String(n).padStart(2, '0')}`, cf_fffaad: `${day(-6)} — سطر قديم`,
      cf_023de7: '✔ كاملة',
    },
  };
}

// شيكات بحالات أخرى
const extra = (id, n, over, cf) => {
  payments[id] = {
    payment_id: id, payment_number: `P${n}`, customer_id: `74184000001000${String(n).padStart(2, '0')}`, customer_name: over.customer, amount: over.amount,
    date: over.date, account_id: over.account_id || CIH, account_name: over.account_name || 'Cheques in Hand',
    payment_mode: 'Check', location_name: over.location || 'ALGER', location_id: 'LOC1', currency_id: 'DZD1',
    created_by: 'ZEKRI', invoice_numbers: `BL-26/2${n}`,
    invoices: [{ invoice_id: `i${n}`, invoice_number: `BL-26/2${n}`, date: over.date, amount_applied: over.amount, total: over.amount, balance: 0 }],
    deposit_details: over.deposit_details || [], has_attachment: over.image !== false,
    documents: over.image === false ? [] : [{ document_id: `D${id}`, file_type: 'jpg', file_name: 'cheque.jpg' }],
    last_modified_time: new Date(Date.now() - n * 1_800_000).toISOString(),
    custom_field_hash: { cf_023de7: '✔ كاملة', ...cf },
  };
};
extra('7418400000000010', 10, { customer: 'SARL ROSTOM BATI', amount: 410000, date: day(-3) },
  { cf_5d7197: 'في الحوزة', cf_d_pos_vers: 'ROSTOMIA', cf_n_cheque: '5512010' });
extra('7418400000000019', 19, { customer: 'EURL METAL PRO', amount: 225000, date: day(-9), location: 'EL EULMA',
  deposit_details: [{ deposit_id: '7418400000077019', date: day(-5), account_name: 'Bank – AGB', amount: 225000 }] },
  { cf_5d7197: 'مودع في البنك', cf_d_pos_vers: 'ELONAC', cf_n_cheque: '5512019',
    cf_fffaad: `${day(-5)} — إيداع في AGB من تطبيق شيكاتي (أمين)` });
extra('7418400000000020', 20, { customer: 'SARL COMINOX', amount: 180000, date: day(-25),
  deposit_details: [{ deposit_id: '7418400000077020', date: day(-20), account_name: 'Bank – AGB', amount: 180000 }] },
  { cf_5d7197: 'محصّل', cf_d_pos_vers: 'ELONAC', cf_n_cheque: '5512020',
    cf_fffaad: `${day(-20)} — إيداع في AGB من تطبيق شيكاتي (أمين)\n${day(-17)} — تحصيل آلي عبر رسالة AGB` });
extra('7418400000000029', 29, { customer: 'EURL HOUSE FIX', amount: 835400, date: day(-4), location: 'EL EULMA',
  account_id: '7418406000009849106', account_name: 'Endorsed Cheques' },
  { cf_5d7197: 'مظهّر لمورد', cf_d_pos_vers: 'Autre Fournisseur', cf_n_cheque: '0499308',
    cf_fffaad: `[END|741840600001|741840600002]\nظُهّر للمورد SARL ACIER بتاريخ ${day(-3)} باعتماد الإدارة` });
extra('7418400000000030', 30, { customer: 'SARL TECHNO FER', amount: 95000, date: day(-15) },
  { cf_5d7197: 'مرفوض', cf_d_pos_vers: 'ELONAC', cf_n_cheque: '5512030' });
extra('7418400000000039', 39, { customer: 'EURL SANS DATE', amount: 60000, date: day(-10), image: false,
  account_id: '7418406000000000999', account_name: 'Caisse ALGER' },
  { cf_5d7197: 'في الحوزة', cf_n_cheque: '0000000',
    cf_023de7: '✖ ينقص: NIF · NIS · ART', cf_51a7f5: 'Caisse ALGER → AMINE | مُنشئ العملية: SAMIR',
    cf_drive: 'https://drive.google.com/file/d/abc123/view' });
extra('7418400000000040', 40, { customer: 'SARL GARANTIE', amount: 1000000, date: day(-40) },
  { cf_5d7197: 'شيك ضمان', cf_n_cheque: '5512040' });
extra('7418400000000049', 49, { customer: 'SARL ECHU AGB', amount: 133000, date: day(-12), location: 'EL EULMA' },
  { cf_5d7197: 'في الحوزة', cf_d_pos_vers: 'ELONAC', cf_n_cheque: '5512049' });
// رسالة البنك أكّدت التحصيل، ثم عادت الحالة يدوياً في زوهو: الإيداع يكتب «محصّل»، والتراجع ممنوع
extra('7418400000000050', 50, { customer: 'SARL SMS AVANT', amount: 366600.39, date: day(-8) },
  { cf_5d7197: 'في الحوزة', cf_d_pos_vers: 'ELONAC', cf_n_cheque: '5512050',
    cf_fffaad: `${day(-6)} — إيداع في AGB من تطبيق شيكاتي (أمين)\n${day(-3)} — تحصيل آلي عبر رسالة AGB\n${day(-2)} — تراجع عن الإيداع من تطبيق شيكاتي (ZEKRI)` });
extra('7418400000000059', 59, { customer: 'SARL SMS APRES', amount: 210000, date: day(-9),
  deposit_details: [{ deposit_id: '7418400000077059', date: day(-5), account_name: 'Bank – AGB', amount: 210000 }] },
  { cf_5d7197: 'مودع في البنك', cf_d_pos_vers: 'ELONAC', cf_n_cheque: '5512059',
    cf_fffaad: `${day(-5)} — إيداع في AGB من تطبيق شيكاتي (أمين)\n${day(-2)} — تحصيل آلي عبر رسالة AGB` });
payments['7418400000000002'].deposit_details = [{ deposit_id: 'x' }];
payments['7418400000000003'].custom_field_hash.cf_5d7197 = 'محصّل';

const CONTACTS = [
  ...CUSTOMERS.map((name, i) => ({ contact_id: `74184000001000${String(i + 1).padStart(2, '0')}`, contact_name: name, contact_type: 'customer', ...(i === 0 ? { mobile: '+213-0550123456', phone: '036112233' } : i === 1 ? { mobile: '', phone: '036112233' } : {}) })),
  { contact_id: '7418400000100090', contact_name: 'SARL NOUVEAU CLIENT', contact_type: 'customer' },
  // رصيد افتتاحي: الأول معه فاتورتان، والثاني دينه كله افتتاحي بلا فواتير، والثالث في موقعين دُفع بعضه (لا يُربط)
  { contact_id: '7418400000100094', contact_name: 'ANCIEN SOLDE', contact_type: 'customer', outstanding_ob_receivable_amount: 185000, opening_balances: [{ ob_invoice_id: '7418400000300094', opening_balance_amount: 200000 }] },
  { contact_id: '7418400000100095', contact_name: 'SOLDE SEUL', contact_type: 'customer', outstanding_ob_receivable_amount: 1100000, opening_balances: [{ ob_invoice_id: '7418400000300095', opening_balance_amount: 2100000 }] },
  { contact_id: '7418400000100096', contact_name: 'SOLDE DEUX SITES', contact_type: 'customer', outstanding_ob_receivable_amount: 50000, opening_balances: [{ ob_invoice_id: '7418400000300096', opening_balance_amount: 40000 }, { ob_invoice_id: '7418400000300097', opening_balance_amount: 60000 }] },
  // مورد يحمل اسم عميل: يجب ألا يظهر في بحث العملاء
  { contact_id: '7418400000100091', contact_name: 'SARL COMINOX', contact_type: 'vendor' },
  { contact_id: '7418400000100092', contact_name: 'SARL ACIER FOURNISSEUR', contact_type: 'vendor' },
  { contact_id: '7418400000100093', contact_name: 'ORWELD FOREIGN', contact_type: 'vendor', currency_code: 'USD' },
];
// فواتير غير مدفوعة لكل عميل، الأقدم أولاً
const INVOICES = {};
for (const c of CONTACTS.filter((x) => x.contact_type === 'customer')) {
  INVOICES[c.contact_id] = [
    { invoice_id: `${c.contact_id}1`, invoice_number: `BL-26/${c.contact_id.slice(-2)}01`, date: day(-40), balance: 120000, customer_id: c.contact_id },
    { invoice_id: `${c.contact_id}2`, invoice_number: `BL-26/${c.contact_id.slice(-2)}02`, date: day(-20), balance: 300000, customer_id: c.contact_id },
  ];
}
INVOICES['7418400000100095'] = [];
// ما تُطبَّق عليه الدفعة: فواتير العميل ورصيده الافتتاحي (بمعرّفه، ولا يظهر في GET /invoices)
const openInv = (id) => { const c = CONTACTS.find((x) => x.contact_id === id); return (c?.opening_balances || []).map((o) => ({ invoice_id: o.ob_invoice_id, invoice_number: 'Customer opening balance', date: '2025-01-01', balance: c.outstanding_ob_receivable_amount })); };
const payable = (id) => [...(INVOICES[id] || []), ...openInv(id)];
// العملاء المدينون لقسم التحصيل: [الاسم، المندوب، الهاتف، الرصيد الافتتاحي، الفواتير [أيام قبل الاستحقاق، الرصيد]]
const COLL = [
  ['SARL VM SOUDAGE', 'AMINE', '+213-0561765718', 0, [[-130, 400000], [-60, 250000], [10, 120000]]],
  ['ABDELKARIM ADRAR', 'SMAIL', '+213661460848', 0, [[-95, 1100000]]],
  ['EMAD ALIBRAHIM', 'ZAKARIA', '+213-0556198025', 0, [[-12, 856050], [5, 400000]]],
  ['SARL NSA EQUIPEMENTS', 'AMINE', '0550112233', 0, [[23, 832518]]],
  ['GUESSMI LAKHDAR', 'AMINE', '', 0, [[-45, 500]]],
  ['EURL OUEST METAL', 'AMINE', '0770445566', 185000, []],
  ['SARL INOX CONSTANTINE', 'ZAKARIA', '0661778899', 90000, [[-35, 210000]]],
  ['ETS BENALI SOUDURE', 'AMINE', '0551223344', 0, [[-8, 64500], [-3, 30000]]],
  ['CLIENT SANS OWNER', '', '0555000111', 0, [[-200, 75000]]],
  ['SARL TECHNO SUD', 'SMAIL', '0699887766', 0, [[-20, 318000]]],
];
const DEBTORS = [];
const COLL_INVOICES = [];
COLL.forEach(([name, owner, mobile, opening, invs], i) => {
  const id = `74184000002000${String(i + 1).padStart(2, '0')}`;
  let bal = opening;
  invs.forEach(([dueIn, b], k) => {
    bal += b;
    COLL_INVOICES.push({ invoice_id: `${id}${k}`, invoice_number: `BL-26/${900 + i * 3 + k}`, customer_id: id, customer_name: name,
      date: day(dueIn - 30), due_date: day(dueIn), balance: b, status: dueIn < 0 ? 'overdue' : 'sent', location_name: i % 2 ? 'EL EULMA' : 'ALGER' });
  });
  DEBTORS.push({ contact_id: id, contact_name: name, contact_type: 'customer', outstanding_receivable_amount: bal, mobile, phone: '',
    cf_owner: owner, custom_field_hash: { cf_owner: owner } });
});
// عميل له شيكات ودين معاً (معرّف الشيك رقم 4، SARL BATIMETAL)، لقسم «شيكاته» في صفحة العميل وتصفية «عملائي»
COLL_INVOICES.push({ invoice_id: '74184000001000041', invoice_number: 'BL-26/950', customer_id: '7418400000100004', customer_name: 'SARL BATIMETAL',
  date: day(-50), due_date: day(-20), balance: 260000, status: 'overdue', location_name: 'EL EULMA' });
DEBTORS.push({ contact_id: '7418400000100004', contact_name: 'SARL BATIMETAL', contact_type: 'customer', outstanding_receivable_amount: 260000, unused_credits_receivable_amount: 37000,
  mobile: '0550998877', phone: '', cf_owner: 'AMINE', custom_field_hash: { cf_owner: 'AMINE' } });
DEBTORS.sort((a, b) => b.outstanding_receivable_amount - a.outstanding_receivable_amount);
// عميل بلا رصيد في آخر القائمة، كما يعيده زوهو
DEBTORS.push({ contact_id: '7418400000200099', contact_name: 'SARL PAYE', contact_type: 'customer', outstanding_receivable_amount: 0, cf_owner: 'AMINE' });

let newSeq = 100;
// فواتير غير مدفوعة لكل مورد
const BILLS = {};
for (const c of CONTACTS.filter((x) => x.contact_type === 'vendor')) {
  BILLS[c.contact_id] = [
    { bill_id: `${c.contact_id}7`, bill_number: `FA-${c.contact_id.slice(-2)}01`, date: day(-50), balance: 200000, vendor_id: c.contact_id },
    { bill_id: `${c.contact_id}8`, bill_number: `FA-${c.contact_id.slice(-2)}02`, date: day(-25), balance: 500000, vendor_id: c.contact_id },
  ];
}
const vendorPayments = {};

// الصناديق: أسماؤها ورموزها كما في زوهو، والأرصدة للتجربة. إسماعيل بالسالب. وحسابات نقدية ليست صناديق لا تظهر
const BOXES = [
  ['7418406000000261404', 'Bank – AGB', '512-01', 'bank', 1297175.87], [CIH, 'Cheques in Hand', '511-01', 'cash', 183250],
  ['7418406000009849106', 'Endorsed Cheques', '511-02', 'cash', 0], ['7418406000013460006', 'Customer-Vendor Offset', '58-01', 'cash', 0],
  ['7418406000000000361', 'Cash Box – Amine', '531-01', 'cash', 192500], ['7418406000006154296', 'Cash Box – Brahim', '531-02', 'cash', 10000],
  ['7418406000000260478', 'Cash Box – Smail', '531-03', 'cash', -8000], ['7418406000012813002', 'Cash Box – Workshop', '531-04', 'cash', 0],
  ['7418406000002900904', 'Cash Box – Yacine', '531-05', 'cash', 0], ['7418406000000260460', 'Cash Box – Zakaria', '531-07', 'cash', 29000],
  ['7418406000004604696', 'Cash Box – Zekri Ben Omer', '531-08', 'cash', 0],
  ['7418406000008443015', 'COFFER ALGER', '530-01', 'cash', 12855000], ['7418406000000811491', 'COFFER EL EULMA', '530-02', 'cash', 3000000],
];
// حسابات أخرى يحوّل إليها المدير: أسماؤها في حركة الصندوق
const OTHERS = Object.fromEntries(OTHER_CHART.map((a) => [a[0], [a[1], a[2]]]));
// حركات كل صندوق: نمط يتكرر، والرصيد بعد كل حركة محسوب من الرصيد الحالي إلى الوراء. صندوق أمين 260 حركة (صفحتان)
const BOX_PATTERN = [
  ['expense', 'credit', 30000, '', '624-02', 'Transport of Goods'], ['customer_payment', 'debit', 51750, 'SARL COMINOX', '', ''],
  ['customer_payment', 'debit', 38000, 'عميل نقدي', '', ''], ['expense', 'credit', 100000, '', '455-01', 'Partner Current Account – Amin'],
  ['vendor_payment', 'credit', 32500, 'SARL ACIER FOURNISSEUR', '', ''], ['expense', 'credit', 8000, '', '62V-02E', 'Coolray – Maintenance'],
  ['transfer_fund', 'credit', 660500, '', '530-01', 'COFFER ALGER', 'JARD CAISSE 2026'], ['vendorpayment_refund', 'debit', 740000.01, 'BADR', '', ''],
  ['expense', 'credit', 2800, '', '624-01', 'Delivery Companies Fees', '', 'توصيل طلبية إلى سطيف'], ['fancy_type', 'debit', 1000, '', '', '', ''],
];
// القبض النقدي المسجّل من التطبيق: يزيد رصيد الصندوق، وحركته فوق النمط
const cashIn = (id) => Object.values(payments).filter((p) => p.payment_mode === 'Cash' && p.account_id === id).reverse();
// تسليم النقد (transfer_fund): يخرج من صندوق ويدخل آخر
const fundsOf = (id) => Object.entries(txns).filter(([, t]) => t.transaction_type === 'transfer_fund' && (t.from_account_id === id || t.to_account_id === id)).reverse();
// المصروف المسجّل من التطبيق
const expenses = {};
const spentOf = (id) => Object.values(expenses).filter((x) => x.paid_through_account_id === id).reverse();
const boxBalance = (b) => Math.round((b[4] - spentOf(b[0]).reduce((t, x) => t + x.amount, 0) + cashIn(b[0]).reduce((t, p) => t + p.amount, 0) + fundsOf(b[0]).reduce((t, [, f]) => t + (f.to_account_id === b[0] ? f.amount : -f.amount), 0)) * 100) / 100;
// الحساب الجاري للشريك: ما له، ينقص بما يخرج إليه. أمين له 100 000، وزكرياء 130 000 أعطى منها سلفة 100 000 (455-08A)، وإسماعيل لا شيء
// وما بقي من راتب سمير (421-02): 20 000، ينقص بما يُدفع له مصروفاً من أي صندوق
const CREDIT = { '7418406000001453651': 100000, '7418406000001453904': 0, '7418406000001453876': 130000, '7418406000004453924': -100000, '7418406000005389022': 20000, '7418406000004453131': 80000, '7418406000007147056': 33162 };
const creditLeft = (id) => CREDIT[id] - Object.values(expenses).filter((x) => x.account_id === id).reduce((t, x) => t + x.amount, 0) + fundsOf(id).reduce((t, [, f]) => t + (f.from_account_id === id ? f.amount : -f.amount), 0);
// GET /__credit/<how>: direct من عنوان الرصيد، أو chart من شجرة الحسابات وحدها، أو off لا يُقرأ (الرمز 57)
let creditFrom = 'direct';
// شجرة حسابات المصاريف. GET /__chart/<how>: on، أو off الرمز دون صلاحية، أو short رد ناقص.
// و/__chart/new/<id>/<group>/<name> حساب جديد، و/__chart/other/<id>/<group>/<name>?code=455-09 حساب آخر، و/__chart/name/<id>/<name> تغيير اسم، و/__chart/gone/<id> إيقاف، و/__chart/back/<id> إعادته
let chartNow = 'on';
const chartNew = [], chartNames = {}, chartGone = new Set();
const typeName = (t) => t.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
function boxMoves(id) {
  const box = BOXES.find((b) => b[0] === id);
  const n = { '7418406000000000361': 260, '7418406000000260478': 6, '7418406000000260460': 3 }[id] || 0;
  let left = box ? boxBalance(box) : 0;
  const spent = spentOf(id).map((x) => {
    const running_balance = Math.round(left * 100) / 100;
    left += x.amount;
    return { transaction_id: x.expense_id, date: x.date, amount: x.amount, transaction_type: 'expense', transaction_type_formatted: 'Expense', debit_or_credit: 'credit', payee: '', offset_account_name: OTHERS[x.account_id]?.[1] || CHART.find((a) => a[0] === x.account_id)?.[2] || 'Transport of Goods', offset_account_code: '624-02', reference_number: '', description: x.description, running_balance };
  });
  const funds = fundsOf(id).map(([tid, f]) => {
    const running_balance = Math.round(left * 100) / 100;
    const isIn = f.to_account_id === id;
    left -= isIn ? f.amount : -f.amount;
    const oid = isIn ? f.from_account_id : f.to_account_id;
    const other = BOXES.find((b) => b[0] === oid) || (OTHERS[oid] && [oid, OTHERS[oid][1], OTHERS[oid][0]]);
    return { transaction_id: tid, date: f.date, amount: f.amount, transaction_type: 'transfer_fund', transaction_type_formatted: 'Transfer Fund', debit_or_credit: isIn ? 'debit' : 'credit', payee: '', offset_account_name: other?.[1], offset_account_code: other?.[2], reference_number: '', description: f.description, running_balance };
  });
  const cash = cashIn(id).map((p) => {
    const running_balance = Math.round(left * 100) / 100;
    left -= p.amount;
    return { transaction_id: p.payment_id, date: p.date, amount: p.amount, transaction_type: 'customer_payment', transaction_type_formatted: 'Customer Payment', debit_or_credit: 'debit', payee: p.customer_name, reference_number: '', description: p.description, running_balance };
  });
  return spent.concat(funds, cash, Array.from({ length: n }, (_, i) => {
    const [transaction_type, debit_or_credit, amount, payee, offset_account_code, offset_account_name, reference_number = '', description = ''] = BOX_PATTERN[(id.endsWith('478') ? i + 5 : i) % BOX_PATTERN.length];
    const running_balance = Math.round(left * 100) / 100;
    left -= debit_or_credit === 'debit' ? amount : -amount;
    return { transaction_id: `9${id.slice(-6)}${9999 - i}`, date: day(-Math.floor(i / 4)), amount, transaction_type, transaction_type_formatted: typeName(transaction_type), debit_or_credit, payee, offset_account_code, offset_account_name, reference_number, description, running_balance };
  }));
}

// مطابقات الصناديق: الأحدث أولاً. لكل صندوق مطابقة قديمة أُنشئت في زوهو، تترك آخر 3 حركات مفتوحة. وياسين مطابقته قديمة جداً، والبقية بلا مطابقة
const recs = {};
const synth = (tid) => tid.startsWith('9');
const childOf = (tid) => (synth(tid) ? [`${tid}1`] : (payments[tid]?.invoices || []).map((_, i) => `${tid}${i + 1}`));
// معرّفات الحركة كما تقبلها المطابقة: الدفعة المربوطة بأسطرها
const recIds = (t) => (t.transaction_type === 'customer_payment' && childOf(t.transaction_id).length ? childOf(t.transaction_id) : [t.transaction_id]);
let recSeq = 0;
function recsOf(id) {
  if (!recs[id]) {
    const all = boxMoves(id).filter((t) => synth(t.transaction_id));
    const keep = { '7418406000000000361': 3, '7418406000000260460': 1 }[id];
    recs[id] = keep === undefined ? [] : [{ reconciliation_id: `74184000099000${id.slice(-3)}`, start_date: day(-40), end_date: all[keep].date < day(-1) ? all[keep].date : day(-1), closing: all[keep].running_balance,
      status: 'reconciled', ids: new Set(all.slice(keep).flatMap(recIds)) }];
    if (id === '7418406000002900904') recs[id] = [{ reconciliation_id: '7418400009900904', start_date: day(-200), end_date: day(-150), closing: 0, status: 'reconciled', ids: new Set() }];
  }
  return recs[id];
}
const recState = (id, t) => { const r = recsOf(id).find((x) => recIds(t).some((i) => x.ids.has(i))); return r ? r.status : ''; };
// التجربة: ما يحدث في كتابة المطابقة القادمة (GET /__rec/<how>)
let recNext = '';

const log = [];
const txns = {};
// إيداعات سابقة، ودفعة مورد قديمة للشيك المظهّر ..29 (لتجربة التراجع عما أُنشئ قبل التطبيق)
txns['7418400000077019'] = { date: day(-9), line_items: [{ transaction_id: '7418400000000019' }], imported_transactions: [] };
txns['7418400000077020'] = { date: day(-20), line_items: [{ transaction_id: '7418400000000020' }], imported_transactions: [] };
vendorPayments['7418400000990029'] = {
  payment_id: '7418400000990029', payment_number: '278', vendor_name: 'BADR', amount: 835400,
  paid_through_account_id: '7418406000009849106', reference_number: 'cheque house fix', cf_n_cheque: '499308',
  payment_mode: 'Check', date: day(-3), location_name: 'EL EULMA', cf_5d7197: 'سُلّم للمورد', cf_c3f811: 'CHQ-0499308 - EURL HOUSE FIX',
};
// شيكات الشركة الصادرة لموردين (قائمة «صادرة»): من AGB ومن CPA، وتحويلات: من AGB، ومن صندوق، وبعملة أجنبية
vendorPayments['7418400000990031'] = {
  payment_id: '7418400000990031', payment_number: '301', vendor_id: '7418400000100091', vendor_name: 'SARL COMINOX', amount: 345000,
  paid_through_account_id: '7418406000000261404', reference_number: '7250408', cf_n_cheque: '7250408', payment_mode: 'Check',
  date: day(-1), location_name: 'ALGER', cf_5d7197: 'سُلّم للمورد', cf_0370c8: 'Bank – AGB',
};
vendorPayments['7418400000990032'] = {
  payment_id: '7418400000990032', payment_number: '302', vendor_id: '7418400000100092', vendor_name: 'SARL ACIER FOURNISSEUR', amount: 811900.59,
  paid_through_account_id: '7418406000000261410', reference_number: '0120044', cf_n_cheque: '120044', payment_mode: 'Check',
  date: day(-12), location_name: 'EL EULMA', cf_5d7197: 'سُلّم للمورد', cf_0370c8: 'Bank – CPA',
};
// دفعة مطابقة مع كشف البنك وأخرى لها استرداد: لا تعديل ولا حذف من التطبيق
vendorPayments['7418400000990034'] = {
  payment_id: '7418400000990034', payment_number: '304', vendor_id: '7418400000100091', vendor_name: 'SARL COMINOX', amount: 90000,
  paid_through_account_id: '7418406000000261404', reference_number: '7250401', cf_n_cheque: '7250401', payment_mode: 'Check',
  date: day(-20), location_name: 'ALGER', cf_5d7197: 'سُلّم للمورد', cf_0370c8: 'Bank – AGB', imported_transactions: [{ imported_transaction_id: '1' }],
};
vendorPayments['7418400000990035'] = {
  payment_id: '7418400000990035', payment_number: '305', vendor_id: '7418400000100091', vendor_name: 'SARL COMINOX', amount: 70000,
  paid_through_account_id: '7418406000000261404', reference_number: '7250402', cf_n_cheque: '7250402', payment_mode: 'Check',
  date: day(-21), location_name: 'ALGER', cf_5d7197: 'سُلّم للمورد', cf_0370c8: 'Bank – AGB', vendorpayment_refunds: [{ refund_id: '1' }],
};
vendorPayments['7418400000990033'] = {
  payment_id: '7418400000990033', payment_number: '303', vendor_id: '7418400000100092', vendor_name: 'SARL ACIER FOURNISSEUR', amount: 50000,
  paid_through_account_id: '7418406000000261404', reference_number: 'VIR', payment_mode: 'Bank Transfer', date: day(-2), location_name: 'ALGER',
};
vendorPayments['7418400000990036'] = {
  payment_id: '7418400000990036', payment_number: '306', vendor_id: '7418400000100092', vendor_name: 'BADR', amount: 400000,
  paid_through_account_id: '7418406000000260460', paid_through_account_name: 'Cash Box – Zakaria', reference_number: '', payment_mode: 'Bank Transfer',
  date: day(-40), location_name: 'EL EULMA',
};
vendorPayments['7418400000990037'] = {
  payment_id: '7418400000990037', payment_number: '307', vendor_id: '7418400000100092', vendor_name: 'ORWELD', amount: 34436, bcy_amount: 4654221.38,
  currency_code: 'USD', exchange_rate: 135.155691137182, paid_through_account_id: '7418406000000903878', reference_number: '0045-2025/MAISA',
  payment_mode: 'Bank Transfer', date: day(-60), location_name: 'EL EULMA',
};
// تحويلات قديمة من عملاء سُجّلت في زوهو قبل التطبيق (قائمة «واردة»): في حساب الرستمية دون حالة، وفي الحوزة مودع، وفي الحوزة دون وجهة ولا حالة
[['81', '7418406000000903878', '', '', 1000000, -45], ['82', '7418406000000000358', 'مودع في البنك', 'ROSTOMIA', 303550, -35], ['83', '7418406000000000358', '', '', 600000, -38]]
  .forEach(([n, account_id, st, dest, amount, d]) => {
    payments[`74184000000009${n}`] = {
      payment_id: `74184000000009${n}`, payment_number: `9${n}`, customer_id: '7418400000100004', customer_name: 'SARL BATIMETAL', amount, date: day(d),
      account_id, account_name: ACCOUNT_NAMES[account_id] || '', payment_mode: 'Bank Transfer', location_name: 'ALGER', reference_number: '', invoice_numbers: 'BL-26/0412',
      invoices: [], documents: [], deposit_details: [], last_modified_time: day(d),
      custom_field_hash: { cf_n_cheque: '0000000', cf_5d7197: st, cf_d_pos_vers: dest },
    };
  });
// باقي الفاتورة بعد كل ما طُبِّق عليها من دفعات الموردين
const billLeft = (b) => Math.max(0, Math.round(((b.balance || 0) - Object.values(vendorPayments).flatMap((v) => v.bills || [])
  .filter((x) => x.bill_id === b.bill_id).reduce((s, x) => s + x.amount_applied, 0)) * 100) / 100);
// دفعة المورد كما في قراءتها المفردة من زوهو: الحقول المخصصة، والفواتير بمعرّف تطبيقها وباقيها
function vendorDetail(v) {
  const bills = (v.bills || []).map((b) => {
    const src = (BILLS[v.vendor_id] || []).find((x) => x.bill_id === b.bill_id) || {};
    return { bill_id: b.bill_id, bill_payment_id: b.bill_payment_id || `P${v.payment_id}${b.bill_id}`, bill_number: src.bill_number, date: src.date,
      amount_applied: b.amount_applied, balance: billLeft(src), is_opening_balance: false };
  });
  const used = bills.reduce((s, b) => s + b.amount_applied, 0);
  const cf = Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith('cf_')));
  return { vendorpayment_refunds: [], imported_transactions: [], documents: [], currency_code: 'DZD', created_by_name: 'admin', last_modified_time: 'v1',
    ...v, bills, balance: Math.round((v.amount - used) * 100) / 100, custom_field_hash: cf, date: v.date || day(0),
    location_name: v.location_name || (v.location_id === '7418406000000093098' ? 'EL EULMA' : 'ALGER') };
}
let txnSeq = 0;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let body = '';
  const raw = [];
  req.on('data', (c) => { body += c; raw.push(c); });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const send = (obj, status = 200) => { res.statusCode = status; res.end(JSON.stringify(obj)); };
    const path = url.pathname;
    const rawBody = Buffer.concat(raw);
    let m;

    if (path === '/relay') {
      const j = JSON.parse(body || '{}');
      if (cut !== 'off') return send({ error: 'HTTP 500' }, 500);
      // لتجربة أخطاء الوسيط: MOCK_RELAY=denied (نسخة الوسيط القديمة عند كثرة الطلبات) أو many أو html
      if (process.env.MOCK_RELAY === 'denied') return send({ error: 'HTTP 400' });
      if (process.env.MOCK_RELAY === 'many') return send({ error: 'too_many_requests' });
      if (process.env.MOCK_RELAY === 'html') { res.setHeader('Content-Type', 'text/html'); res.end('<html>error</html>'); return; }
      return send(j.key === RELAY_KEY ? { access_token: TOKEN, expires_in: 3600 } : { error: 'forbidden' });
    }
    if (path === '/__log') return send(log);
    if ((m = path.match(/^\/__rec\/([a-z-]+)$/))) { recNext = m[1] === 'off' ? '' : m[1]; return send({ rec: recNext }); }
    if ((m = path.match(/^\/__recs\/(\d+)$/))) return send(recsOf(m[1]).map((x) => ({ ...x, ids: [...x.ids].length })));
    // GET /__date/<حركة>/<تاريخ>: كأن العملية سُجّلت في ذلك اليوم
    if (url.pathname.startsWith('/__date/')) { const [, , tx, when] = url.pathname.split('/'); (expenses[tx] || payments[tx]).date = when; return send({ ok: true }); }
    if ((m = path.match(/^\/__credit\/(direct|chart|off)$/))) { creditFrom = m[1]; return send({ creditFrom }); }
    if ((m = path.match(/^\/__chart\/(on|off|short)$/))) { chartNow = m[1]; return send({ chartNow }); }
    if ((m = path.match(/^\/__chart\/(new|other|name|gone|back)\/(\d+)(?:\/(\d+))?(?:\/(.+))?$/))) {
      if (m[1] === 'new') chartNew.push([m[2], '', decodeURIComponent(m[4]), 'expense', m[3] || '']);
      if (m[1] === 'other') chartNew.push([m[2], url.searchParams.get('code'), decodeURIComponent(m[4]), url.searchParams.get('type') || 'other_current_liability', m[3] || '']);
      if (m[1] === 'name') chartNames[m[2]] = decodeURIComponent(m[4]);
      if (m[1] === 'gone') chartGone.add(m[2]);
      if (m[1] === 'back') chartGone.delete(m[2]);
      return send({ ok: true });
    }
    // صندوق جديد في زوهو: ‎/__box/<id>/<code>/<name>
    if ((m = path.match(/^\/__box\/(\d+)\/([\d-]+)\/(.+)$/))) { BOXES.push([m[1], decodeURIComponent(m[3]), m[2], 'cash', 0]); return send({ ok: true }); }
    if ((m = path.match(/^\/__cut\/(all|write|off)$/))) { cut = m[1]; return send({ cut }); }
    if (path.startsWith('/books/') && (cut === 'all' || (cut === 'write' && req.method !== 'GET'))) return send({ code: 57, message: 'You are not authorized' }, 401);
    // خدمة إشعارات وهمية (Web Push): تحفظ ما يصلها مشفّراً، و/push/gone ترد 410 كاشتراك منتهٍ
    if ((m = path.match(/^\/push\/([a-z0-9-]+)$/)) && req.method === 'POST') {
      if (m[1] === 'gone') { res.statusCode = 410; return res.end(); }
      pushes.push({ to: m[1], headers: { authorization: req.headers.authorization, encoding: req.headers['content-encoding'], ttl: req.headers.ttl }, body: Buffer.from(rawBody).toString('base64') });
      res.statusCode = 201; return res.end();
    }
    if (path === '/__push') return send(pushes);

    // واجهة كلود الوهمية: قراءة ثابتة للشيك
    if (path.startsWith('/v1/messages') && req.method === 'POST') {
      const key = req.headers['x-api-key'] || String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (key !== 'mock-key') return send({ type: 'error', error: { type: 'authentication_error', message: 'bad key' } }, 401);
      // الاتجاه: 180 لتجربة تدوير الصورة المقلوبة (يمكن تغييره بالمتغير MOCK_ROTATION)
      // إشعار التحويل البنكي: مخطط المخرجات فيه «reference». والمستفيد MOCK_PAYEE (افتراضياً ELONAC: الوجهة بنك AGB)
      const transfer = body.includes('"reference"');
      const reading = transfer
        ? { amount: 185000, date: day(-2), reference: 'VIR-2611-0042', note: '' }
        : { amount: 250000, cheque_number: '6309259', drawer: 'EURL HOUSE FIX', payee: process.env.MOCK_PAYEE ?? 'SARL ELONAC', payee_blank: false, note: '', rotation: process.env.MOCK_ROTATION || '180' };
      log.push(transfer ? 'CLAUDE read transfer' : 'CLAUDE read');
      return setTimeout(() => send({
        id: 'msg_mock', type: 'message', role: 'assistant', model: 'claude-opus-5-5',
        content: [{ type: 'text', text: JSON.stringify(reading) }],
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      }), 800);
    }
    if ((m = path.match(/^\/__revert\/(\d+)$/))) {
      const p = payments[m[1]];
      if (!p) return send({ error: 'nf' }, 404);
      p.deposit_details = [];
      p.custom_field_hash.cf_5d7197 = 'في الحوزة';
      return send({ ok: true });
    }
    if (req.headers.authorization !== `Zoho-oauthtoken ${TOKEN}`) return send({ code: 57, message: 'not authorized' }, 401);

    if ((m = path.match(/^\/books\/v3\/contacts\/(\d+)\/comments$/)) && req.method === 'POST') {
      const j = JSON.parse(body || '{}');
      log.push(`COMMENT ${m[1]} ${j.description}`);
      if (String(j.description).includes('#رفض')) return send({ code: 57, message: 'You are not authorized to perform this operation' }, 401);
      if (String(j.description).includes('#قطع')) { req.socket.destroy(); return; }
      return send({ code: 0, message: 'Comment added.', contact_comment: { comment_id: `9${Date.now()}`, description: j.description } }, 201);
    }
    // عميل واحد: مندوبه في الحقل «Owner». العملاء من 01 إلى 04 لأمين وزكرياء، والباقي بلا مندوب
    if ((m = path.match(/^\/books\/v3\/contacts\/(\d+)$/)) && req.method === 'GET') {
      const c = CONTACTS.find((x) => x.contact_id === m[1]) || DEBTORS.find((x) => x.contact_id === m[1]);
      if (!c) return send({ code: 1002, message: 'Contact does not exist.' }, 404);
      const n = Number(m[1].slice(-2));
      const owner = c.cf_owner ?? (n <= 2 ? 'AMINE' : n <= 4 ? 'ZAKARIA' : '');
      return send({ code: 0, contact: { outstanding_receivable_amount: 750000, ...c, currency_code: c.currency_code || 'DZD', cf_owner: owner, custom_field_hash: { cf_owner: owner } } });
    }
    if (path === '/books/v3/contacts' && req.method === 'GET' && !url.searchParams.get('search_text')) {
      const page = Number(url.searchParams.get('page') || 1);
      return send({ code: 0, contacts: page === 1 ? DEBTORS : [], page_context: { page, has_more_page: false } });
    }
    if (path === '/books/v3/contacts' && req.method === 'GET') {
      const q = (url.searchParams.get('search_text') || '').toLowerCase();
      const words = q.split(/\s+/).filter((w) => w.length > 1 && !['sarl', 'eurl', 'spa'].includes(w));
      const contacts = CONTACTS.filter((c) => words.some((w) => c.contact_name.toLowerCase().includes(w)));
      return send({ code: 0, contacts });
    }
    if ((m = path.match(/^\/books\/v3\/bankaccounts\/(\d+)\/balance$/)) && req.method === 'GET') {
      if (creditFrom !== 'direct' || !(m[1] in CREDIT)) return send({ code: 5, message: 'Invalid URL Passed' }, 404);
      return send({ code: 0, bank_balance: { balance: creditLeft(m[1]), bcy_balance: creditLeft(m[1]), bank_balance: 0 } });
    }
    if (path === '/books/v3/chartofaccounts' && req.method === 'GET' && url.searchParams.get('filter_by') === 'AccountType.Active') {
      log.push('CHART');
      if (chartNow === 'off') return send({ code: 57, message: 'You are not authorized to perform this operation' }, 401);
      const rows = [...CHART, ...OTHER_CHART, ...chartNew].filter((a) => !chartGone.has(a[0]));
      const list = chartNow === 'short' ? rows.slice(0, 5) : rows;
      const kids = new Set(list.map((a) => a[4]));
      return send({ code: 0, page_context: { page: 1, has_more_page: false }, chartofaccounts: list.map(([id, account_code, name, account_type, parent_account_id, system]) => ({
        account_id: id, account_name: chartNames[id] || name, account_code, account_type, parent_account_id, is_system_account: !!system, parent_account_name: rows.find((x) => x[0] === parent_account_id)?.[2] || '', is_active: true, is_child_present: kids.has(id) })) });
    }
    if (path === '/books/v3/chartofaccounts' && req.method === 'GET') {
      if (creditFrom === 'off') return send({ code: 57, message: 'You are not authorized to perform this operation' }, 401);
      return send({ code: 0, chartofaccounts: Object.keys(CREDIT).map((id) => ({ account_id: id, current_balance: creditLeft(id) })) });
    }
    // رصيد حساب البنك (بطاقة تأكيد الشيك الصادر): AGB يكفي، وCPA لا يكفي لشيك القراءة (250 000)، والرستمية تفشل قراءته
    if ((m = path.match(/^\/books\/v3\/bankaccounts\/(\d+)$/)) && req.method === 'GET') {
      const balances = { '7418406000000261404': 1297175.87, '7418406000000261410': 120000 };
      if (!(m[1] in balances)) return send({ code: 1002, message: 'Bank account read failed (mock)' }, 500);
      return send({ code: 0, bankaccount: { account_id: m[1], account_name: ACCOUNT_NAMES[m[1]], balance: balances[m[1]], bank_balance: 0 } });
    }
    // قسم «الصندوق»: كل الحسابات النقدية والبنكية، وحركات صندوق صفحة صفحة (الأحدث أولاً)
    if (path === '/books/v3/bankaccounts' && req.method === 'GET') {
      log.push('BOXES');
      return send({ code: 0, bankaccounts: BOXES.map((b) => ({ account_id: b[0], account_name: b[1], account_code: b[2], account_type: b[3], balance: boxBalance(b) })) });
    }
    if (path === '/books/v3/banktransactions' && req.method === 'GET') {
      const id = url.searchParams.get('account_id');
      const per = Number(url.searchParams.get('per_page')), page = Number(url.searchParams.get('page') || 1);
      log.push(`BOXMOVES ${id} ${page}`);
      const all = boxMoves(id).map((t) => ({ ...t, reconcile_status: recState(id, t) }));
      return send({ code: 0, banktransactions: all.slice((page - 1) * per, page * per), page_context: { page, per_page: per, has_more_page: all.length > page * per } });
    }
    // المطابقة: مسودة ثم إقفال، والحذف لآخرها وحدها
    if ((m = path.match(/^\/books\/v3\/bankaccounts\/(\d+)\/reconciliations(?:\/(\d+))?$/))) {
      const [, id, rid] = m;
      const list = recsOf(id);
      const how = req.method === 'GET' ? '' : recNext;
      if (req.method === 'GET') {
        return send({ code: 0, reconciliations: list.map((x, i) => ({ reconciliation_id: x.reconciliation_id, start_date: x.start_date, end_date: x.end_date, opening_balances: -(list[i + 1]?.closing || 0), closing_balances: x.closing, status: x.status, is_last_reconcile: i === 0 })) });
      }
      log.push(`REC ${req.method} ${id} ${rid || ''} ${body}`);
      if (how === 'refuse') { recNext = ''; return send({ code: 9, message: 'Reconciliation rejected (mock)' }, 400); }
      if (how === 'scope') return send({ code: 57, message: 'You are not authorized to perform this operation' }, 401);
      if (req.method === 'DELETE') {
        if (list[0]?.reconciliation_id !== rid) return send({ code: 9, message: 'Only the last reconciliation can be undone.' }, 400);
        list.shift();
        if (how === 'cut-delete') { recNext = ''; req.socket.destroy(); return; }
        return send({ code: 0, message: 'Your last reconciliation has been undone.' });
      }
      const j = JSON.parse(body);
      if (req.method === 'POST') {
        const all = boxMoves(id);
        const lines = all.flatMap((t) => { const kids = recIds(t); return kids[0] === t.transaction_id ? [{ ...t }] : kids.map((k, i) => ({ ...t, transaction_id: k, parent_transaction_id: t.transaction_id, amount: synth(t.transaction_id) ? t.amount : payments[t.transaction_id].invoices[i].amount_applied })); });
        const picked = j.transactions_to_be_reconciled.map((k) => lines.find((l) => l.transaction_id === k));
        if (picked.some((x) => !x)) return send({ code: 1043, message: 'Invalid Data' }, 400);
        if (list[0] && j.start_date <= list[0].end_date) return send({ code: 9, message: 'Start date overlaps (mock)' }, 400);
        const rec = { reconciliation_id: `7418400009901${String(++recSeq).padStart(3, '0')}`, start_date: j.start_date, end_date: j.end_date, closing: j.closing_balance, status: 'in_progress', ids: new Set(j.transactions_to_be_reconciled) };
        const opening = list[0]?.closing || 0;
        list.unshift(rec);
        if (how === 'cut-post') { recNext = ''; req.socket.destroy(); return; }
        return send({ code: 0, reconciliation: { reconciliation_id: rec.reconciliation_id, opening_balance: opening, opening_balance_debit_or_credit: 'debit', closing_balance: rec.closing, status: rec.status, transactions: picked } }, 201);
      }
      const rec = list.find((x) => x.reconciliation_id === rid);
      if (!rec) return send({ code: 1002, message: 'not found' }, 404);
      if (how === 'refuse-put') { recNext = ''; return send({ code: 9, message: 'Finalize rejected (mock)' }, 400); }
      if (j.save_option === 'reconcile') rec.status = 'reconciled';
      if (how === 'cut-put') { recNext = ''; req.socket.destroy(); return; }
      return send({ code: 0, reconciliation: { reconciliation_id: rid, status: rec.status } });
    }
    // المصروف النقدي ووصله
    if (path === '/books/v3/expenses' && req.method === 'POST') {
      const j = JSON.parse(body);
      log.push(`EXPENSE ${body}`);
      if (j.amount === 5757) return send({ code: 57, message: 'You are not authorized to perform this operation' }, 401);
      if (j.amount === 7777) return send({ code: 9, message: 'Expense rejected (mock)' }, 400);
      const id = `74184000000880${String(++txnSeq + 50).padStart(2, '0')}`;
      expenses[id] = { ...j, expense_id: id, total: j.amount, status: 'nonbillable', expense_receipt_name: '', imported_transactions: [] };
      if (j.amount === 4444) { req.socket.destroy(); return; }
      return send({ code: 0, expense: { expense_id: id } });
    }
    // قائمة مصاريف البنك: كزوهو الحقيقي، فيها اسم الحساب دون معرّفه. وفيها شيكات سُجّلت بغير التطبيق: الرقم مرة في المرجع ومرة في الوصف
    if (path === '/books/v3/expenses' && req.method === 'GET') {
      const names = { '7418406000000260838': 'Government Taxes', '7418406000001633207': 'Training Tax (Tax Formation)', '7418406000001633247': 'CNAS – Smail', '7418406000003447043': 'CASNOS – Touggourt' };
      const old = [
        { expense_id: '7418406000014030025', date: day(-33), paid: '7418406000000261404', account_name: 'Government Taxes', total: 31557, reference_number: 'CHQ 7250403', description: 'شيك AGB رقم 7250403' },
        { expense_id: '7418406000014030026', date: day(-62), paid: '7418406000000261410', account_name: 'CNAS – Smail', total: 25200, reference_number: '', description: 'chq 196467' },
      ];
      const paid = url.searchParams.get('paid_through_account_id');
      const list = [...Object.values(expenses).map((x) => ({ expense_id: x.expense_id, date: x.date, paid: x.paid_through_account_id, account_name: names[x.account_id] || 'Other', total: x.total, reference_number: x.reference_number || '', description: x.description })), ...old]
        .filter((x) => !paid || x.paid === paid).map(({ paid: _, ...x }) => x);
      return send({ code: 0, expenses: list, page_context: { has_more_page: false } });
    }
    if ((m = path.match(/^\/books\/v3\/expenses\/(\d+)(\/receipt)?$/))) {
      const x = expenses[m[1]];
      if (!x) return send({ code: 1002, message: 'not found' }, 404);
      if (m[2] && req.method === 'POST') {
        log.push(`RECEIPT ${m[1]} ${body.length} bytes ${/name="receipt"/.test(body)}`);
        if (x.amount === 5151 && !x.tried) { x.tried = true; return send({ code: 1, message: 'Receipt rejected (mock)' }, 400); }
        if (x.amount !== 5252) x.expense_receipt_name = 'recu.jpg';
        return send({ code: 0, message: 'The expense receipt has been attached.' });
      }
      if (m[2]) { if (!x.expense_receipt_name) return send({ code: 1004 }, 404); res.setHeader('Content-Type', 'image/jpeg'); res.end(JPG); return; }
      if (req.method === 'GET') return send({ code: 0, expense: x });
      if (req.method === 'DELETE') {
        log.push(`DELETE EXPENSE ${m[1]}`);
        delete expenses[m[1]];
        if (x.amount === 6666) { req.socket.destroy(); return; }
        return send({ code: 0 });
      }
    }
    if (path === '/books/v3/bills' && req.method === 'GET') {
      return send({ code: 0, bills: (BILLS[url.searchParams.get('vendor_id')] || []).map((b) => ({ ...b, balance: billLeft(b) })).filter((b) => b.balance > 0) });
    }
    if (path === '/books/v3/vendorpayments' && req.method === 'POST') {
      const j = JSON.parse(body);
      log.push(`VENDORPAY ${body}`);
      const chq = String(j.reference_number || '');
      if (chq.endsWith('8')) return send({ code: 9, message: 'Vendor payment rejected (mock)' }, 400);
      const id = `74184000009${String(++newSeq).padStart(5, '0')}`;
      vendorPayments[id] = { ...j, payment_id: id, payment_number: `VP${newSeq}`, vendor_name: (CONTACTS.find((c) => c.contact_id === j.vendor_id) || {}).contact_name,
        paid_through_account_id: j.paid_through_account_id, ...Object.fromEntries((j.custom_fields || []).flatMap((f) => [[f.api_name, f.value], [`${f.api_name}_unformatted`, f.value]])), cf_n_cheque: String((j.custom_fields || []).find((f) => f.api_name === 'cf_n_cheque')?.value ?? '') };
      if (chq.endsWith('6')) { req.socket.destroy(); return; }
      return send({ code: 0, vendorpayment: { payment_id: id } });
    }
    if (path === '/books/v3/vendorpayments' && req.method === 'GET') {
      const amt = Number(url.searchParams.get('amount'));
      const ven = url.searchParams.get('vendor_id');
      const mode = { 'PaymentMode.Cash': 'Cash', 'PaymentMode.Check': 'Check', 'PaymentMode.BankTransfer': 'Bank Transfer' }[url.searchParams.get('filter_by')];
      const list = Object.values(vendorPayments).filter((v) => (!amt || Number(v.amount) === amt) && (!ven || v.vendor_id === ven) && (!mode || (v.payment_mode || 'Check') === mode))
        .map((v) => ({ ...v, location_name: v.location_name || 'ALGER', date: v.date || day(0) }));
      return send({ code: 0, vendorpayments: list, page_context: { has_more_page: false } });
    }
    if ((m = path.match(/^\/books\/v3\/vendorpayments\/(\d+)$/)) && req.method === 'GET') {
      if (!vendorPayments[m[1]]) return send({ code: 1002, message: 'not found' }, 404);
      return send({ code: 0, vendorpayment: vendorDetail(vendorPayments[m[1]]) });
    }
    if ((m = path.match(/^\/books\/v3\/vendorpayments\/(\d+)$/)) && req.method === 'PUT') {
      const v = vendorPayments[m[1]];
      if (!v) return send({ code: 1002, message: 'not found' }, 404);
      const j = JSON.parse(body);
      log.push(`EDIT VENDORPAY ${m[1]} ${body}`);
      const chq = String(j.reference_number || '');
      if (chq.endsWith('8')) return send({ code: 9, message: 'Vendor payment edit rejected (mock)' }, 400);
      // كما في زوهو: الفاتورة المطبَّقة من قبل تحتاج معرّف تطبيقها
      const applied = vendorDetail(v).bills;
      if ((j.bills || []).some((b) => !b.bill_payment_id && applied.some((x) => x.bill_id === b.bill_id))) {
        return send({ code: 9, message: 'The amount entered is more than the balance due for the selected bills.' }, 400);
      }
      const { custom_fields: cfs = [], location_id: loc, ...rest } = j;
      Object.assign(v, rest, Object.fromEntries(cfs.map((f) => [f.api_name, String(f.value)])), { last_modified_time: `edit-${++newSeq}` });
      if (loc) v.location_name = loc === '7418406000000093289' ? 'ALGER' : 'EL EULMA';
      if (chq.endsWith('6')) { req.socket.destroy(); return; }
      return send({ code: 0, vendorpayment: { payment_id: m[1] } });
    }
    if ((m = path.match(/^\/books\/v3\/vendorpayments\/(\d+)$/)) && req.method === 'DELETE') {
      if (!vendorPayments[m[1]]) return send({ code: 1002, message: 'not found' }, 404);
      log.push(`DELETE VENDORPAY ${m[1]}`);
      if (vendorPayments[m[1]].payment_mode === 'Check' && Number(vendorPayments[m[1]].amount) === 13) return send({ code: 9, message: 'Vendor payment delete rejected (mock)' }, 400);
      if (vendorPayments[m[1]].payment_mode === 'Check' && Number(vendorPayments[m[1]].amount) === 14) { delete vendorPayments[m[1]]; req.socket.destroy(); return; }
      delete vendorPayments[m[1]];
      return send({ code: 0, message: 'The payment has been deleted.' });
    }
    if (path === '/books/v3/invoices' && req.method === 'GET' && url.searchParams.get('status') === 'unpaid') {
      return send({ code: 0, invoices: COLL_INVOICES, page_context: { page: 1, has_more_page: false } });
    }
    if (path === '/books/v3/invoices' && req.method === 'GET') {
      return send({ code: 0, invoices: INVOICES[url.searchParams.get('customer_id')] || [] });
    }
    if (path === '/books/v3/customerpayments' && req.method === 'POST') {
      const j = JSON.parse(body);
      const cf = Object.fromEntries((j.custom_fields || []).map((f) => [f.api_name, f.value]));
      log.push(`CREATE ${body}`);
      const cash = j.payment_mode === 'Cash';
      if (cash && j.amount === 7777) return send({ code: 9, message: 'Cash payment rejected (mock)' }, 400);
      if (cash) cf.cf_n_cheque = '0000000';
      const chq = String(cf.cf_n_cheque || '');
      // التحويل البنكي: حسب آخر حرف في المرجع، 4 ينقطع الرد بعد الإرسال، و7 زوهو يرفض
      const transfer = j.payment_mode === 'Bank Transfer';
      const ref = String(j.reference_number || '');
      if (transfer && j.account_id !== CIH && ['ELONAC', ...(process.env.MOCK_RULE_ROSTOMIA ? ['ROSTOMIA'] : [])].includes(cf.cf_d_pos_vers)) {
        return send({ code: 9, message: 'Payment Mode: تحويل بنكي نحو ELONAC أو ROSTOMIA: يجب أن يُسجّل في Cheques in Hand' }, 400);
      }
      if (transfer && ref.endsWith('7')) return send({ code: 9, message: 'Payment Mode: قاعدة تحقق (تجربة): الحساب لا يطابق الوجهة' }, 400);
      if (!/^\d{7}$/.test(chq)) return send({ code: 9, message: 'Payment Mode: رقم الشيك إجباري: اكتب رقم الشيك (7 أرقام) قبل حفظ الدفعة' }, 400);
      if (!transfer && chq.endsWith('7')) return send({ code: 9, message: 'Payment Mode: الدفعة بشيك: يجب اختيار وجهة الشيك في حقل Déposé vers' }, 400);
      // معرّف لا يخص العميل، أو مبلغ أكبر من باقيه: يرفضه زوهو
      if (j.invoices.some((i) => !((payable(j.customer_id).find((x) => x.invoice_id === i.invoice_id)?.balance ?? 0) >= i.amount_applied))) return send({ code: 9, message: 'The amount entered is more than the balance due for the selected invoices.' }, 400);
      const id = `74184000000${String(++newSeq).padStart(5, '0')}`;
      const contact = CONTACTS.find((c) => c.contact_id === j.customer_id);
      payments[id] = {
        payment_id: id, payment_number: `N${newSeq}`, customer_id: j.customer_id, customer_name: contact ? contact.contact_name : '?',
        amount: j.amount, date: j.date, account_id: j.account_id, account_name: ACCOUNT_NAMES[j.account_id] || 'Endorsed Cheques',
        payment_mode: j.payment_mode || 'Check', reference_number: j.reference_number || '', payment_refunds: [], location_name: j.location_id === '7418406000000093289' ? 'ALGER' : 'EL EULMA', location_id: j.location_id,
        currency_id: 'DZD1', created_by: 'ZEKRI', description: j.description,
        invoice_numbers: j.invoices.map((i) => i.invoice_id).join(','),
        invoices: j.invoices.map((i) => {
          const inv = payable(j.customer_id).find((x) => x.invoice_id === i.invoice_id) || {};
          return { invoice_id: i.invoice_id, invoice_number: inv.invoice_number, date: inv.date, amount_applied: i.amount_applied, total: inv.balance, balance: (inv.balance || 0) - i.amount_applied };
        }),
        deposit_details: [], has_attachment: false, documents: [], last_modified_time: new Date().toISOString(),
        custom_field_hash: { ...cf, cf_023de7: '✔ كاملة', cf_a1dfce: `CHQ-${chq}`, cf_a1dfce_unformatted: `74184000008${String(newSeq).padStart(5, '0')}` },
      };
      if (cash ? j.amount === 4444 : transfer ? ref.endsWith('4') : chq.endsWith('4')) { req.socket.destroy(); return; }
      return send({ code: 0, payment: { payment_id: id } });
    }
    if ((m = path.match(/^\/books\/v3\/customerpayments\/(\d+)\/attachment$/)) && req.method === 'POST') {
      const p = payments[m[1]];
      if (!p) return send({ code: 1002, message: 'not found' }, 404);
      log.push(`ATTACH ${m[1]} ${body.length} bytes`);
      p.has_attachment = true;
      p.documents = [...(p.documents || []), { document_id: `D${m[1]}`, file_type: 'jpg', file_name: 'cheque.jpg', attachment_order: (p.documents || []).length + 1 }];
      return send({ code: 0, message: 'The document has been attached.' });
    }
    if ((m = path.match(/^\/books\/v3\/vendorpayments\/(\d+)\/attachment$/)) && req.method === 'POST') {
      if (!vendorPayments[m[1]]) return send({ code: 1002, message: 'not found' }, 404);
      log.push(`ATTACH VENDORPAY ${m[1]} ${body.length} bytes`);
      const vd = vendorPayments[m[1]];
      vd.has_attachment = true;
      vd.documents = [...(vd.documents || []), { document_id: `D${m[1]}`, file_type: 'jpg', file_name: 'cheque.jpg', attachment_order: (vd.documents || []).length + 1 }];
      vd.last_modified_time = `att-${++newSeq}`;
      return send({ code: 0, message: 'The document has been attached.' });
    }

    if (path === '/books/v3/customerpayments' && req.method === 'GET') {
      const cust = url.searchParams.get('customer_id');
      // طريقة الدفع كما في زوهو: الشيكات وحدها، أو التحويلات وحدها
      const mode = { 'PaymentMode.Cash': 'Cash', 'PaymentMode.Check': 'Check', 'PaymentMode.BankTransfer': 'Bank Transfer' }[url.searchParams.get('filter_by')];
      const list = Object.values(payments).filter((p) => (!cust || p.customer_id === cust) && (!mode || (p.payment_mode || 'Check') === mode))
        .map((p) => ({ ...p, ...p.custom_field_hash }));
      return send({ code: 0, customerpayments: list, page_context: { has_more_page: false } });
    }
    if ((m = path.match(/^\/books\/v3\/documents\/(D\d+)$/))) {
      log.push(`IMG ${m[1]}`);
      res.setHeader('Content-Type', 'image/jpeg');
      return res.end(JPG);
    }
    if (path.includes('/attachment') || path.includes('/documents/')) return send({ code: 1004, message: 'not found' }, 404);

    if ((m = path.match(/^\/books\/v3\/customerpayments\/(\d+)$/))) {
      const p = payments[m[1]];
      if (!p && synth(m[1]) && req.method === 'GET') { const t = BOXES.flatMap((b) => boxMoves(b[0])).find((x) => x.transaction_id === m[1]); return send({ code: 0, payment: { payment_id: m[1], amount: t?.amount, invoices: [{ invoice_payment_id: `${m[1]}1`, amount_applied: t?.amount }] } }); }
      if (!p) return send({ code: 1002, message: 'not found' }, 404);
      if (req.method === 'GET') return send({ code: 0, payment: { ...p, invoices: (p.invoices || []).map((i, k) => ({ ...i, invoice_payment_id: `${m[1]}${k + 1}` })) } });
      if (req.method === 'DELETE') {
        log.push(`DELETE PAYMENT ${m[1]}`);
        if (p.deposit_details.length) return send({ code: 9, message: 'The payment has been deposited. Delete the deposit first.' }, 400);
        if (p.payment_mode === 'Bank Transfer' && p.reference_number.endsWith('3')) return send({ code: 9, message: 'refus (تجربة)' }, 400);
        if (p.payment_mode === 'Cash' && p.amount === 6666) { delete payments[m[1]]; req.socket.destroy(); return; }
        delete payments[m[1]];
        return send({ code: 0, message: 'The payment has been deleted.' });
      }
      if (req.method === 'PUT') {
        log.push(`PUT ${m[1]} ${body}`);
        const tr = p.payment_mode === 'Bank Transfer';
        if (tr ? p.reference_number.endsWith('9') : m[1].endsWith('6')) return send({ code: 9, message: 'fail' }, 400);
        for (const f of JSON.parse(body).custom_fields) p.custom_field_hash[f.api_name] = f.value;
        // تعديل الشيك: الحقول الأساسية والفواتير
        const j = JSON.parse(body);
        if (j.date) {
          if (!/^\d{7}$/.test(String(p.custom_field_hash.cf_n_cheque))) return send({ code: 9, message: 'رقم الشيك إجباري (7 أرقام)' }, 400);
          // زوهو يرفض إعادة إرسال الفواتير الحالية كما هي
          if (j.invoices && j.amount === p.amount) return send({ code: 9, message: 'The amount entered is more than the balance due for the selected invoices.' }, 400);
          Object.assign(p, { date: j.date, account_id: j.account_id, location_id: j.location_id, description: j.description ?? p.description,
            account_name: j.account_id === CIH ? 'Cheques in Hand' : 'Endorsed Cheques',
            location_name: j.location_id === '7418406000000093289' ? 'ALGER' : 'EL EULMA' });
        }
        if (j.amount !== undefined) {
          p.amount = j.amount;
          p.invoices = j.invoices.map((i) => {
            const inv = payable(p.customer_id).find((x) => x.invoice_id === i.invoice_id) || (p.invoices || []).find((x) => x.invoice_id === i.invoice_id) || {};
            return { invoice_id: i.invoice_id, invoice_number: inv.invoice_number, date: inv.date, amount_applied: i.amount_applied, total: inv.total || inv.balance, balance: 0 };
          });
          log.push(`EDIT ${m[1]} amount=${j.amount} invoices=${j.invoices.length}`);
        }
        p.last_modified_time = new Date().toISOString();
        return send({ code: 0 });
      }
    }
    if (path === '/books/v3/banktransactions' && req.method === 'POST') {
      const j = JSON.parse(body);
      // تسليم النقد بين صندوقين حسب المبلغ: 7777 زوهو يرفض، و4444 ينقطع الرد بعد الإنشاء، و6666 يُحذف وينقطع الرد
      if (j.transaction_type === 'transfer_fund') {
        log.push(`FUND ${body}`);
        if (j.amount === 7777) return send({ code: 9, message: 'Transfer rejected (mock)' }, 400);
        const id = `74184000000770${String(++txnSeq + 50).padStart(2, '0')}`;
        txns[id] = { ...j, transaction_id: id, imported_transactions: [] };
        if (j.amount === 4444) { req.socket.destroy(); return; }
        return send({ code: 0, banktransaction: { transaction_id: id } });
      }
      const pid = j.line_items[0].transaction_id;
      log.push(`POST ${pid} ${body}`);
      // التحويل البنكي: السيناريو حسب آخر حرف في مرجعه، لا في معرّف دفعته
      const tp = payments[pid]?.payment_mode === 'Bank Transfer' ? payments[pid] : null;
      const key = tp ? tp.reference_number.slice(-1) : pid.slice(-1);
      if (tp ? key === '6' : key === '4') {
        if (tp) { const id = `74184000000770${String(++txnSeq + 50).padStart(2, '0')}`; txns[id] = { date: j.date, line_items: j.line_items }; tp.deposit_details = [{ deposit_id: id, deposit_bank_id: j.to_account_id, account_name: ACCOUNT_NAMES[j.to_account_id] }]; }
        req.socket.destroy(); return;
      }
      if (tp ? key === '5' || key === '3' : key === '7') return send({ code: 1001, message: 'Validation error' }, 400);
      const create = () => {
        const id = `74184000000770${String(++txnSeq + 50).padStart(2, '0')}`;
        txns[id] = { date: j.date, line_items: !tp && key === '5' ? [{ transaction_id: 'other' }] : j.line_items };
        payments[pid].deposit_details = [{ deposit_id: id, deposit_bank_id: j.to_account_id, account_name: ACCOUNT_NAMES[j.to_account_id] }];
        send({ code: 0, banktransaction: { transaction_id: id } });
      };
      if (!tp && key === '8') { setTimeout(create, 1500); return; }
      return create();
    }
    if ((m = path.match(/^\/books\/v3\/banktransactions\/(\d+)$/))) {
      if (!txns[m[1]]) return send({ code: 1002, message: 'not found' }, 404);
      if (req.method === 'GET') return send({ code: 0, banktransaction: txns[m[1]] });
      if (req.method === 'DELETE') {
        log.push(`DELETE ${m[1]}`);
        const gone = txns[m[1]];
        delete txns[m[1]];
        if (gone.transaction_type === 'transfer_fund') { if (gone.amount === 6666) { req.socket.destroy(); return; } return send({ code: 0 }); }
        const owner = Object.values(payments).find((p) => p.deposit_details.some((d) => d.deposit_id === m[1]));
        for (const p of Object.values(payments)) p.deposit_details = p.deposit_details.filter((d) => d.deposit_id !== m[1]);
        // الدفعة المنتهية بـ 8: الحذف يُنفَّذ ثم ينقطع الرد (تجربة التراجع المنقطع)
        if (owner && owner.payment_mode !== 'Bank Transfer' && String(owner.payment_id).endsWith('8')) { req.socket.destroy(); return; }
        return send({ code: 0 });
      }
    }
    send({ code: 404 }, 404);
  });
}).listen(PORT, () => console.log(`mock zoho on http://127.0.0.1:${PORT}`));
