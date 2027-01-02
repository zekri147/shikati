# خريطة الملفات

كل ملف جديد يأخذ سطره هنا.

| الملف | دوره |
|---|---|
| `src/index.ts` | توجيه الطلبات وحماية الصفحات |
| `src/auth.ts` | الدخول والجلسات والأدوار وحد المحاولات |
| `src/passkey.ts` | الدخول بالبصمة: التفعيل والتحقق من التوقيع |
| `src/push.ts` | إشعارات الهاتف: الاشتراك والتوقيع والتشفير والإرسال |
| `src/notify.ts` | ما يُرسل من إشعارات ومتى: العهدة فوراً، والمهمة المجدولة ثلاث مرات في الساعة |
| `scripts/dev/meter.ts` | عدّاد استعلامات القاعدة في الفحص، حتى لا يبلغ طلب 50 |
| `src/notifysettings.ts` | إعدادات الإشعارات للمدير والإشعار اليدوي |
| `web/src/pages/admin-notify.tsx` | تبويب «الإشعارات» في صفحة الإدارة |
| `src/trial.ts` | قفل نسخة التجربة: لا كتابة في زوهو |
| `web/src/components/trial.tsx` و`web/src/lib/trial.ts` | شريط نسخة التجربة، وعلامتها في الواجهة. الأيقونات في `web/trial/icons` |
| `scripts/ci-guard.mjs` | يوقف النشر الآلي على التطبيق أو الفرع أو القاعدة الخطأ |
| `src/admin.ts` | صفحة الإدارة: الموظفون والإيداعات والسجل والفحص |
| `src/modules/day.ts` و`web/src/pages/admin-day.tsx` | «نشاط اليوم» للمدير: عمليات اليوم لكل موظف وما وصل في أيام الأسبوع، من قاعدة التطبيق |
| `src/health.ts` و`web/src/pages/admin-health.tsx` | حالة الربط: زوهو والمهمة المجدولة وبريد البنك، وإشعار الانقطاع |
| `web/src/pages/admin-log.tsx` و`web/src/lib/actions.ts` | «السجل» ببطاقات، والأسماء العربية للعمليات |
| `web/intro.html` و`web/public/intro.js` | افتتاحية الشعار عند فتح التطبيق: الرسم والتشغيل. الحركة في `web/src/index.css` |
| `web/src/lib/version.ts` | تحميل النسخة الجديدة بعد النشر في لحظة آمنة، والشاشة التي حُذف ملفها |
| `web/src/components/guard.tsx` | بطاقة الشاشة المعطّلة وسطر «بلا إنترنت» |
| `scripts/dev/check.mjs` | الفحص الآلي للخادم (`npm run check`) |
| `scripts/dev/screens.mjs` | فحص الشاشات في متصفح (`npm run check:screens`، وجزء من `npm run check`) |
| `scripts/dev/boot.mjs` | تشغيل التطبيق على الخادم الوهمي للفحصين، لكل منهما منفذاه |
| `web/src/components/record.tsx` | قطعة التسجيل الواحدة: حفظ النموذج، والمعاينة، وبطاقة التأكيد وقواعد منع التكرار |
| `web/src/components/recorded.tsx` | بطاقة ما بعد التسجيل: الوصل بواتساب ونصّه المعتمد، و«سجّل شيكاً آخر لنفس الزبون» |
| `web/src/lib/draft.ts` | مسودات النماذج وآخر الزبائن على الهاتف |
| `src/sections.ts` | إذن كل قسم لكل موظف: الأقسام والفحص وما يُفتح للحساب الجديد |
| `src/modules/stuck.ts` | تبويب «التحقق»: العمليات المنقطعة من كل الأنواع وحسمها بعد التحقق في زوهو، في قاعدة التطبيق وحدها |
| `src/reps.ts` | المندوبون في زوهو بلا حساب، وإنشاء حساباتهم برمز سري مولَّد |
| `src/zoho.ts` | رمز الوصول عبر الوسيط، وطلبات زوهو |
| `src/phone.ts` | رقم الزبون بصيغة دولية، ورقم الوصل بواتساب (المحمول وحده) |
| `src/modules/cheques.ts` | تصنيف الشيكات في الأقسام، وقائمة كل الشيكات، والتنبيهات |
| `src/modules/detail.ts` | صفحة تفاصيل الشيك، قراءة فقط |
| `src/modules/fields.ts` | قراءة حقول الشيك بصيغة موحّدة |
| `src/modules/deposit.ts` | تسجيل الإيداع، كتابة في زوهو |
| `src/modules/register.ts` | تسجيل شيك جديد، كتابة في زوهو |
| `src/modules/endorse.ts` | التظهير لمورد ودفعة المورد، كتابة في زوهو |
| `src/modules/outcheque.ts` | شيك الشركة الصادر لمورد، للمدير، كتابة في زوهو |
| `src/modules/dutycheque.ts` | شيك ضرائب أو كناس: التسجيل والصورة والحذف، كتابة في زوهو |
| `src/modules/zohoexpense.ts` | المصروف في زوهو: إنشاؤه وصورته وحذفه، للمصروف النقدي ولشيك الضرائب |
| `web/src/features/cheques/duty.tsx` | نموذج شيك الضرائب وبطاقة تأكيده، وبطاقة الشيك المسجّل |
| `src/modules/outedit.ts` | تفاصيل شيك الشركة الصادر وتعديله وحذفه، كتابة في زوهو |
| `web/src/features/cheques/outdetail.tsx` | صفحة شيك الشركة الصادر، ونموذج تعديله وبطاقتا التعديل والحذف |
| `src/modules/outgoing.ts` | الشيكات والتحويلات الصادرة لموردين واسم المورد على الشيك المظهّر، قراءة فقط |
| `web/src/features/cheques/outlist.tsx` | قائمة «صادرة» في شاشة الشيكات وتبديل «واردة أو صادرة» |
| `web/src/features/cheques/outcheque.tsx` | نموذج «شيك منّا لمورد» في شاشة التسجيل وبطاقة تأكيده |
| `src/modules/transfer.ts` | التحويل البنكي من عميل وحذفه، كتابة في زوهو |
| `web/src/features/cheques/transfer.tsx` | نموذج التحويل البنكي من عميل أو إلى مورد (`party`)، وقائمتاهما والحذف |
| `src/modules/vendortransfer.ts` | التحويل البنكي إلى مورد وقائمته وحذفه، كتابة في زوهو |
| `src/modules/cashin.ts` | التحصيل اليدوي لشيكات ELONAC المودعة في AGB، للمدير، كتابة في زوهو |
| `src/modules/bankmail.ts` | إشعارات بريد AGB: الاستقبال والقراءة والتحصيل الآلي بالرقم والمبلغ، وقسمها في «التحقق» |
| `web/src/pages/admin-bank.tsx` | قسم «إشعارات بنك AGB» في تبويب «التحقق» بصفحة الإدارة |
| `relay/agb-bank-mail.gs` | سكربت غوغل يرسل إشعارات AGB من بريد ZEKRI إلى التطبيق، والإعداد في `BANKMAIL.md` |
| `web/src/features/cheques/collect.tsx` | بطاقة تأكيد التحصيل اليدوي، من قسم «بانتظار التحصيل» ومن صفحة الشيك |
| `src/modules/undo.ts` | التراجع عن آخر عملية على الشيك، حذف في زوهو |
| `src/modules/edit.ts` | تعديل الشيك بعد تسجيله، كتابة في زوهو |
| `src/modules/custody.ts` | العهدة: من يحمل الشيك، في قاعدة التطبيق وحدها |
| `web/src/features/cheques/custody.tsx` | قسم العهدة في صفحة الشيك، وبطاقة التسليم، و«ينتظر جوابك» |
| `web/src/features/cheques/edit.tsx` | نموذج تعديل الشيك وبطاقة تأكيده |
| `src/modules/banksms.ts` | تأكيد البنك للتحصيل من سجل الدفعة |
| `src/modules/depositdate.ts` | تاريخ الإيداع: من الحقل، أو من المعاملة البنكية للشيكات القديمة |
| `src/modules/ocr.ts` | قراءة صورة الشيك بواجهة كلود |
| `src/modules/image.ts` | صورة الشيك المرفقة بالدفعة |
| `src/modules/reconcile.ts` | مطابقة الأسبوع للمدير، قراءة فقط |
| `src/modules/box.ts` | قسم «الصندوق»: رصيد الصناديق وحركاتها، قراءة فقط |
| `src/modules/cashreceipt.ts` | القبض النقدي من عميل وقائمته وحذفه، كتابة في زوهو |
| `src/modules/cashhandover.ts` | تسليم النقد بين الصناديق: التسليم والتأكيد والرفض والإلغاء والحذف، كتابة في زوهو |
| `src/modules/cashaccounts.ts` | الحسابات الأخرى من زوهو: ما يدخلها وما لا يُفتح ومجموعاتها، ومزامنتها |
| `src/modules/otheraccounts.ts` | شاشة المدير لها: فتحها وإغلاقها، والجديد منها |
| `src/modules/cashexpense.ts` | المصروف النقدي: التسجيل وموافقة المدير والصورة والحذف، كتابة في زوهو |
| `src/modules/expenseaccounts.ts` | حسابات المصروف النقدي: قراءتها من زوهو، ومن يسجّل في كل منها، وما لا يُفتح أبداً. قراءة فقط من زوهو |
| `src/modules/boxaccess.ts` | الصناديق: نوع كل صندوق ومع من هو. لا كتابة في زوهو |
| `web/src/pages/admin-accounts.tsx` | «الحسابات» في «الإدارة»: المصاريف، وصفحة الحساب |
| `web/src/pages/admin-boxes.tsx` | «الصناديق» في «الإدارة»، وصفحة الصندوق |
| `web/src/lib/mybox.ts` و`web/src/features/box/which.tsx` | الصندوق الذي اختاره من معه أكثر من واحد، واسمه فوق النماذج |
| `web/src/pages/admin-others.tsx` | تبويب «الأخرى» في «الحسابات» |
| `src/useraccess.ts` | صفحة الموظف: صناديقه وحساباته ومصروفه الشخصي، وما يُنسخ للموظف الجديد من زميله |
| `web/src/pages/admin-user.tsx` | صفحة الموظف، وحساباته، ونموذج موظف جديد |
| `web/src/pages/admin-ask.tsx` | بطاقة التأكيد في شاشات «الإدارة» |
| `web/src/lib/access.ts` | كلمات الأذونات المشتركة في شاشات «الإدارة» |
| `scripts/dev/mock-chart.mjs` | شجرة الحسابات للخادم الوهمي: المصاريف والحسابات الأخرى |
| `src/modules/personal.ts` | المصروف الشخصي: من له وحساباه (`payOf`)، ورصيد الحساب الجاري، والتحويل إلى حساب الشريك وحذفه، كتابة في زوهو |
| `src/modules/salary.ts` | راتب سمير: حسابه، وما بقي له. الكتابة في `cashexpense.ts` |
| `src/modules/boxclose.ts` | المطابقة اليومية: العدّ والفرق وتسجيله، ومهلة 3 أيام، وفتح آخر مطابقة، وحالة كل صندوق. تكتب في زوهو عبر `cashexpense.ts` و`personal.ts` و`cashhandover.ts` و`boxreconcile.ts` |
| `src/modules/boxreconcile.ts` | مطابقة الصندوق في زوهو والتراجع عنها، كتابة في زوهو |
| `src/modules/reconciled.ts` | هل دخلت حركة في مطابقة، قبل حذفها. قراءة فقط |
| `web/src/features/box/gap.tsx` | شاشة المدير لفرق موظف: العدّ والحساب، ثم «وافق وسجّله» أو «اطلب إعادة العدّ» |
| `web/src/features/box/matched.tsx` | «مطابق حتى…» وشاشة آخر مطابقة وفتحها للتصحيح |
| `web/src/features/box/close.tsx` | شاشة العدّ وختم النتيجة، وحالة الإقفال في الصندوق، وبطاقتا المدير: الإقفال والمطابقة في زوهو |
| `src/modules/boxheld.ts` | ما خرج من الصندوق ولم يظهر في رصيده بعد: تسليمات ومصاريف |
| `web/src/features/box/expense.tsx` | نموذج المصروف وبطاقة تأكيده، وبطاقة المصروف المسجّل: الموافقة والصورة والحذف |
| `web/src/features/box/pick.tsx` | الاختيار من لوحة سفلية في نماذج الصندوق |
| `web/src/features/box/handover.tsx` | نموذج تسليم النقد، وبطاقة التسليم: التأكيد والرفض والإلغاء والحذف |
| `web/src/features/box/receipt.tsx` | نموذج القبض النقدي وبطاقة تأكيده، وبطاقة القبض المسجّل والحذف |
| `web/src/features/box/BoxModule.tsx` | شاشة «الصندوق» الواحدة: صندوق الموظف بعملياته، وكل الصناديق للمدير، وصندوقه هو (`#box/mine`) |
| `web/src/features/box/ledger.tsx` | قائمة الصندوق الواحدة: مطابقة عمليات التطبيق بحركات زوهو، وسطر الحركة وبطاقتها |
| `src/modules/collect.ts` | قسم التحصيل: أرصدة العملاء لكل مندوب، قراءة فقط |
| `web/src/features/coll/CollModule.tsx` | شاشة الديون وصفحة العميل |
| `web/src/features/cheques/ChequesModule.tsx` | موجّه قسم الشيكات: يقرأ العنوان ويفتح شاشته، ويحمل ما تشترك فيه |
| `web/src/features/cheques/routes.ts` | عناوين الشاشات ونماذج التسجيل |
| `web/src/features/cheques/rules.ts` | من يفعل ماذا بالشيك كما يراه الهاتف، والتصفية بالحالة |
| `web/src/features/cheques/screen.tsx` | المشترك بين القوائم: البيانات وتحديثها، والتحديد، والإطار، وشريط العملية |
| `web/src/features/cheques/runs.tsx` | تنفيذ الإيداع والتسليم والتحصيل على المحدد، وتحديث القائمة بعدها |
| `web/src/features/cheques/depositpage.tsx` | شاشة «أودعت» |
| `web/src/features/cheques/givepage.tsx` | شاشة «سلّمت لزميل»، وتصفية المدير بالعهدة |
| `web/src/features/cheques/lists.tsx` | نتائج البحث، والتحويلات، وقوائم المدير |
| `web/src/features/cheques/home.tsx` | شاشة «الشيكات» الواحدة: للموظف وللمدير، والبحث |
| `web/src/components/plain.tsx` | قطع الشكل الجديد لكل الشاشات: الرأس والمبلغ ومربعات العمليات والأسطر ومربع السؤال |
| `web/src/features/cheques/ui.tsx` | بطاقة الشيك والأقسام والشارات، مشتركة بين الشاشات |
| `web/src/features/cheques/media.tsx` | صورة الشيك واتجاهها، والعارض، وتصغير الصورة |
| `web/src/features/cheques/pickers.tsx` | بحث العميل والمورد، وتوزيع الفواتير |
| `web/src/features/cheques/detail.tsx` | صفحة تفاصيل الشيك، والتظهير، والتراجع |
| `web/src/features/cheques/register.tsx` | شاشة تسجيل شيك جديد |
| `web/src/components/ui/` | المكونات الأساسية بنمط shadcn/ui: الزر والشارة والحقل وبطاقة التأكيد واللوحة السفلية والقائمة |
| `web/src/components/shell.tsx` | الشريط العلوي والقائمة والتذييل والملاحظات |
| `web/src/components/search.tsx` | شريط الأدوات الموحّد فوق القوائم: التصفية والعدسة |
| `web/src/components/ui/datefield.tsx` | حقل التاريخ: اليوم وأمس وتاريخ آخر، والتاريخ مكتوباً بالعربية |
| `web/src/components/ui/switch.tsx` | مفتاح التشغيل والإيقاف بكلمته، في إعدادات الإشعارات وأقسام الموظف |
| `web/src/lib/motion.ts` و`web/src/lib/hash.ts` | الحركة: الانتقال بين الصفحات والعنصر المشترك والاهتزاز، وحفظ موضع التمرير |
| `web/src/components/pull.tsx` | السحب للتحديث |
| `web/src/lib/places.ts` | خريطة الأقسام والعمليات: منها الرئيسية وشاشة القسم والرجوع |
| `web/src/lib/glance.ts` | سطر الحالة تحت كل قسم في الرئيسية |
| `web/src/lib/counts.ts` | عدد ما ينتظر في كل قسم وعملية |
| `web/src/pages/places.tsx` | الشاشة الرئيسية وشاشة القسم |
| `web/src/features/cheques/alerts.ts` | أسباب ما يحتاج انتباهاً في الشيكات، ولمن يظهر، وعدده في الرئيسية |
| `web/src/features/cheques/deposit.tsx` | السحب للتأكيد، وشاشة الإيداع الجاري ثم «تم» |
| `web/src/lib/push.ts` | تفعيل إشعارات الهاتف وإيقافها من جهة الواجهة |
| `web/src/lib/cache.ts` | آخر بيانات على الهاتف للعرض الفوري، تُمسح عند الخروج |
| `web/src/index.css` | رموز الألوان والخطوط (Tailwind) |
| `web/src/pages/` | صفحات الدخول والإعداد والإدارة والتطبيق |
| `web/*.html` | مداخل الصفحات. نص المساعدة ثابت في `web/help.html` |
| `vite.config.ts` | بناء الواجهة إلى `dist/` |
| `migrations/` | جداول القاعدة. لا تعدّل ملفاً طُبّق، بل أضف ملفاً جديداً |
