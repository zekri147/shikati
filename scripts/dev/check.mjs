// فحص سريع لأهم ما يعد به التطبيق، بالخادم الوهمي وقاعدة مؤقتة (npm run check). لا يصل إلى زوهو ولا إلى قاعدة العمل.
// ما يفحصه: لا دخول دون إذن، ولا عملية مرتين، ولا إعادة بعد انقطاع، ولا عملية معلّقة حين يُرفض الطلب،
// والمصروف الشخصي (الحساب حسب الرصيد، والموافقة، والحذف)، وإقفال الصندوق (الفرق وقراره وتذكير المساء)، ومطابقته في زوهو (مرة واحدة، والتراجع، والانقطاع)،
// وحسابات المصاريف (من يسجّل في كل حساب، والجديد من زوهو مغلق، والفرع)،
// وشاشات المدير («نشاط اليوم» و«السجل» و«الربط») وإشعار الانقطاع.
import { randomBytes, randomUUID, createECDH } from 'node:crypto';
import fs from 'node:fs';
import { boot, counter, PW } from './boot.mjs';

const { ok, end } = counter();
const { B, Z, d1, d1Max, raw, login, log, cut, boss } = await boot(8797, 8798);
const [amine, yacine] = await Promise.all(['amine', 'yacine'].map(login));
const today = new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
const image = 'data:image/jpeg;base64,' + fs.readFileSync(new URL('./cheque-sample.jpg', import.meta.url)).toString('base64');

// ——— الدخول والإذن ———
ok('دون دخول: مرفوض', (await raw('/api/m/cheques')).status === 401);
ok('طلب من موقع آخر: مرفوض', (await raw('/api/login', { method: 'POST', body: '{}', headers: { origin: 'https://example.com' } })).status === 403);
for (const p of ['day', 'health', 'audit', 'stuck']) ok(`شاشة المدير ${p} مغلقة للموظف`, (await amine('/api/admin/' + p)).s === 403);
ok('قسم مغلق: مرفوض', (await amine('/api/m/box/moves')).s === 403);

// ——— تسجيل شيك ———
const REG = '/api/m/cheques/register';
const cheque = (cheque_number, o = {}) => ({ request_id: randomUUID(), customer_id: '7418400000100001', customer: 'SARL COMINOX', amount: 25000, cheque_number, destination: 'ELONAC', location: 'EL EULMA', date: today, image, ...o });
const one = cheque('4100001');
const three = await Promise.all([amine(REG, one), amine(REG, one), amine(REG, one)]);
ok('ثلاث ضغطات: شيك واحد في زوهو', (await log('CREATE')) === 1 && three.some((r) => r.s === 200), three);
ok('الرقم نفسه مرة ثانية: مرفوض', (await amine(REG, cheque('4100001'))).s === 409);
let r = await amine(REG, cheque('4100007'));
ok('زوهو رفض: رفض صريح', r.s !== 200 && r.s !== 504, r);
r = await amine(REG, cheque('4100004'));
ok('انقطع الرد: بانتظار التحقق', r.s === 504, r);
ok('ولا يُعاد بطلب جديد', (await amine(REG, cheque('4100004'))).s === 409);
ok('ويظهر للمدير في «التحقق»', (await boss('/api/admin/stuck')).d.items.length === 1);
await cut('write');
r = await amine(REG, cheque('4100011'));
await cut('off');
ok('الرمز مرفوض والوسيط متوقف: رفض صريح لا انقطاع', r.s !== 200 && r.s !== 504, r);
ok('فلا تبقى عملية معلّقة جديدة', (await boss('/api/admin/stuck')).d.items.length === 1);
r = await amine(REG, cheque('4100011'));
ok('وتنجح الإعادة حين يعود', r.s === 200, r);

// رقم الوصل بواتساب: المحمول بصيغة دولية، والثابت لا يُعطى
const phoneOf = async (customer_id) => (await amine(REG + '/preview', { customer_id, amount: 1000 })).d.phone;
ok('رقم واتساب: المحمول وحده', (await phoneOf('7418400000100001')) === '213550123456' && (await phoneOf('7418400000100002')) === '' && (await phoneOf('7418400000100090')) === '');

// ——— الإيداع ———
const om = await boss('/api/m/cheques/out/month'), ol = (await boss('/api/m/cheques/out')).d.items.filter((o) => o.date.slice(0, 7) === new Date(Date.now() + 36e5).toISOString().slice(0, 7));
ok('«دُفع هذا الشهر» في الرئيسية يطابق شاشة «للموردين»', om.s === 200 && om.d.count === ol.length && Math.abs(om.d.total - ol.reduce((t, o) => t + o.amount, 0)) < 0.01, om);
const view = (await amine('/api/m/cheques?refresh=1')).d;
const mine = view.all.find((c) => c.cheque_number === '4100001');
const other = view.agb_in_hand.items.find((c) => !c.custody?.mine);
const dep = (c) => ({ payment_id: c.id, amount: c.amount, cheque_number: c.cheque_number, date: today });
ok('شيك ليس في عهدته: لا يودعه', (await yacine('/api/m/cheques/deposit', dep(mine))).s === 403);
ok('ولا شيك بلا حامل', !other || (await amine('/api/m/cheques/deposit', dep(other))).s === 403);
const before = await log('POST 7');
const deps = await Promise.all([amine('/api/m/cheques/deposit', dep(mine)), amine('/api/m/cheques/deposit', dep(mine))]);
ok('ضغطتان: إيداع واحد', (await log('POST 7')) === before + 1 && deps.filter((x) => x.s === 200).length === 1, deps);

// ——— شاشات المدير ———
r = (await boss('/api/admin/day')).d;
ok('نشاط اليوم: ما سُجّل وما انقطع، دون المرفوض', r.ops.filter((o) => o.kind === 'register').length === 3 && r.ops.some((o) => o.state === 'unknown'), r.ops);
ok('مجموع اليوم مما تمّ وحده', r.week.find((w) => w.date === today).total === 50000, r.week);
ok('والإيداع في بنك AGB', r.ops.some((o) => o.kind === 'deposit' && o.place === 'AGB' && o.who === 'أمين'));
ok('ومن لم يسجّل شيئاً', r.idle.join() === 'ياسين', r.idle);
ok('يوم بعد اليوم: مرفوض', (await boss('/api/admin/day?date=2099-01-01')).s === 400);
const uid = (await boss('/api/admin/users')).d.users.find((u) => u.username === 'amine').id;
r = (await boss('/api/admin/audit?user=' + uid)).d.entries;
ok('السجل لموظف واحد', r.length > 3 && r.every((e) => e.display_name === 'أمين'));
ok('والأقدم من سطر', (await boss('/api/admin/audit?before=' + r[1].id)).d.entries.every((e) => e.id < r[1].id));
await amine('/api/client-error', { message: 'TypeError: x', where: '#box' });
ok('شاشة تعطّلت: سطر في السجل', (await boss('/api/admin/audit')).d.entries[0].action === 'client.error');

// ——— الربط: المهمة الآلية، وإشعار الانقطاع ———
const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
const sub = await boss('/api/push/subscribe', { endpoint: Z + '/push/boss', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }, label: 'فحص' });
// ساعة كاملة من المهمة: البريد والتنظيف، ثم الإشعارات، ثم المطابقة
const tick = async (h) => { for (const m of ['00', '05', '10']) await fetch(`${B}/cdn-cgi/handler/scheduled?time=${Date.parse(`${today}T${h}:${m}:00Z`)}`); };
const pushed = async () => (await (await fetch(Z + '/__push')).json()).length;
await tick('13');
r = (await boss('/api/admin/health')).d;
ok('الربط سليم والمهمة عملت', r.zoho.ok && !!r.cron.at, r);
// ——— إقفال الصندوق ———
const BOX = '7418406000000000361', ZAK = '7418406000000260460';
const users = (await boss('/api/admin/users')).d.users;
const uy = users.find((u) => u.username === 'yacine').id;
const setBox = (id, o, who = boss) => who('/api/admin/boxes/' + id, { kind: 'work', owner: null, branch: '', ...o });
// الموظف بصندوق واحد: يُؤخذ منه ما معه، ثم يُعطى هذا
const link = async (owner, account, branch) => { for (const b of (await boss('/api/admin/boxes')).d.boxes) if (b.owner === owner && b.id !== account) await setBox(b.id, {}); return setBox(account, { owner, branch }); };
for (const [id, account, branch] of [[uid, BOX, 'ALGER'], [uy, ZAK, 'EL EULMA']]) { await link(id, account, branch); await boss(`/api/admin/users/${id}/section`, { section: 'box', on: true }); }
await amine('/api/push/subscribe', { endpoint: Z + '/push/amine', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }, label: 'فحص' });
const pushedTo = async (who) => (await (await fetch(Z + '/__push')).json()).filter((x) => JSON.stringify(x).includes(who)).length;
const shut = (counted, o = {}) => amine('/api/m/box/close', { request_id: randomUUID(), counted, ...o });
const state = async () => (await amine('/api/m/box/moves')).d.close;
const writes = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => /^(FUND|POST|PUT|DELETE) /.test(l)).length;
const w0 = await writes();
// ——— أسماء زوهو كما هي (29/12/2026) ———
const ARABIC = /[\u0600-\u06ff]/;
r = (await amine('/api/m/box/expense/options')).d;
const cars = r.kinds.find((k) => k.cars)?.cars || [];
ok('أنواع المصروف بأسماء زوهو', r.kinds.length === 19 && cars.length === 13 && ![...r.kinds, ...cars].some((k) => ARABIC.test(k.title)), r.kinds);
ok('السيارة لازمة لحسابات السيارات', (await amine('/api/m/box/expense/preview', { kind: 'vehicle', amount: 100, note: 'وقود' })).s === 400);
r = await amine('/api/m/box/expense/preview', { kind: 'vehicle', car: '7418406000013585022', amount: 100, note: 'وقود' });
ok('واسم حساب السيارة كما في زوهو', r.d?.label === 'Geely – Fuel (Vehicle-Zakaria)', r);
r = (await boss('/api/m/box/list')).d;
ok('الصناديق بأسماء زوهو', r.boxes.length === 9 && !r.boxes.some((b) => ARABIC.test(b.title)), r.boxes);
r = (await boss('/api/m/box/moves?account=7418406000000000361')).d;
ok('الحركات بنوعها وحسابها في زوهو', r.title === 'Cash Box – Amine' && r.moves.some((m) => m.type === 'Expense' && m.what === 'Transport of Goods') && !r.moves.some((m) => ARABIC.test(m.type)), r.moves.slice(0, 3));

ok('صندوق لم يُعدّ بعد', (await state()).state === 'never');
await tick('17');
ok('السادسة مساءً: تذكير لمن تحرّك صندوقه', (await pushedTo('amine')) === 1, await pushedTo('amine'));
const same = { request_id: randomUUID() };
const shuts = await Promise.all([shut(192500, same), shut(192500, same), shut(192500, same)]);
ok('مطابق، ولو ضغط ثلاثاً', shuts.every((x) => x.s === 200 && x.d.state === 'match') && (await state()).state === 'match', shuts);
ok('المدير لا يُقفل صندوق موظف، ولو سمّاه في الطلب', (await boss('/api/m/box/close', { request_id: randomUUID(), counted: 1, box: BOX })).s === 409 && (await state()).last.by === 'أمين');
ok('عدد غير صالح: مرفوض', (await shut(-5)).s === 400 && (await shut('192500')).s === 400);
const w1 = await writes();
await amine('/api/m/box/handover', { request_id: randomUUID(), to: ZAK, amount: 5000 });
ok('سلّم بعد الإقفال: يُطلب عدّ جديد', (await state()).state === 'changed');
ok('وما سلّمه خرج من يده قبل التأكيد', (await shut(187500)).d.state === 'match');
const ho = (await yacine('/api/m/box/handovers')).d.handovers.find((h) => h.accept);
await yacine('/api/m/box/handovers/act', { id: ho.id, action: 'accept' });
ok('وتأكيد المستلم لا يغيّر الإقفال', (await state()).state === 'match', await state());
const b0 = await pushedTo('boss');
r = (await shut(186500)).d;
ok('فرق: يُعرض ولا يُحفظ', r.state === 'gap' && r.diff === -1000 && r.expected === 187500 && r.moves.length > 0 && (await state()).state === 'match', r);
ok('والإرسال بفرق غير الذي رآه لا يُحفظ', (await shut(186500, { act: 'send', seen: -500 })).d.state === 'gap');
ok('ولا يسجّله الموظف على نفسه', r.way.kind === 'salary' && (await shut(186500, { act: 'settle', seen: -1000 })).d.state === 'gap' && (await state()).state === 'match', r);
r = (await shut(186500, { act: 'send', seen: -1000 })).d;
ok('أرسله إلى المدير: يصله إشعار، ولا شيء في زوهو', r.state === 'diff' && (await pushedTo('boss')) === b0 + 1 && (await writes()) === w1 + 1, r);
const gap = (await boss('/api/m/box/list')).d.gaps[0];
const settle = (who = boss, o = {}) => who('/api/m/box/close/decide', { id: gap.id, action: 'settle', ...o });
const detail = async (id = gap.id) => (await boss('/api/m/box/close/gap?id=' + id)).d;
const YWAGE = '7418406000004453131', onWage = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('EXPENSE')).map((l) => JSON.parse(l.slice(8))).filter((x) => x.account_id === YWAGE);
ok('القرار للمدير وحده، والشاشة أيضاً', (await settle(amine)).s === 403 && (await amine('/api/m/box/close/gap?id=' + gap.id)).s === 403);
ok('دون حساب راتب: لا يُسجَّل شيء', (await settle()).s === 409 && (await detail()).target === null && (await onWage()).length === 0);
ok('حساب الراتب: من حسابات الرواتب وحدها، ولموظف واحد', (await boss(`/api/admin/users/${uid}/pay`, { wage: BOX })).s === 400 && (await boss(`/api/admin/users/${uid}/pay`, { wage: YWAGE })).s === 200 && (await boss(`/api/admin/users/${uy}/pay`, { wage: YWAGE })).s === 409);
r = await detail();
ok('المدير يرى العدّ والحساب وما بقي له', r.counted === 186500 && r.expected === 187500 && r.tries >= 1 && /Yacine/.test(r.target.title) && r.target.left === 80000 && !r.blocked, r);
await Promise.all([settle(), settle(), settle()]);
r = await onWage();
ok('وافق ثلاث لمسات: راتب واحد بتاريخ العدّ من صندوقه', r.length === 1 && r[0].amount === 1000 && r[0].paid_through_account_id === BOX && r[0].date === today && /ووافق عليه/.test(r[0].description), r);
r = await state();
ok('فصار الفرق 0 وأُقفل الصندوق', r.state === 'match' && r.last.diff === 0 && r.last.gap === -1000 && r.upto === today && (await boss('/api/m/box/list')).d.gaps.length === 0, r);
const gx = (await amine('/api/m/box/expenses')).d.expenses.find((x) => x.gap);
ok('ولا يحذفه الموظف، ويحذفه المدير', gx.salary && !gx.remove && (await amine('/api/m/box/expenses/undo', { id: gx.id })).s >= 403 && (await boss('/api/m/box/expenses/undo', { id: gx.id })).s === 200 && (await state()).state === 'changed', gx);
r = (await shut(188200)).d;
ok('زيادة: لا تُحسب له', r.diff === 700 && r.way.kind === 'surplus');
await shut(188200, { act: 'send', seen: 700 });
const plus = (await boss('/api/m/box/list')).d.gaps[0];
const SRC = (await detail(plus.id)).accounts.find((a) => a.id === '7418406000000261410').id;
ok('والمدير يختار حسابها أولاً', (await settle(boss, { id: plus.id })).s === 400);
await Promise.all([settle(boss, { id: plus.id, account: SRC }), settle(boss, { id: plus.id, account: SRC })]);
r = (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('FUND')).map((l) => JSON.parse(l.slice(5))).filter((f) => f.amount === 700);
ok('فتُسجَّل تحويلاً واحداً إلى صندوقه', r.length === 1 && r[0].from_account_id === SRC && r[0].to_account_id === BOX && (await state()).state === 'match', r);
await boss('/api/m/box/handovers/undo', { id: (await boss('/api/m/box/handovers')).d.handovers.find((h) => h.amount === 700).id });
await shut(187500);
await boss(`/api/admin/users/${uid}/pay`, { wage: '' });
await shut(180000); r = (await shut(187500)).d;
ok('من غيّر عدّه بعد أن رأى الفرق: يعرف المدير', (await state()).last.first === 180000, r);
const w3 = await writes();
await shut(186000, { act: 'send', seen: -1500 });
await boss('/api/m/box/close/decide', { id: (await boss('/api/m/box/list')).d.gaps[0].id, action: 'recount' });
ok('طلب إعادة العدّ يصل الموظف', (await state()).state === 'recount' && (await amine('/api/m/box/close/count')).d.n === 1);
ok('والعدّ نفسه لا يكتب في زوهو', w1 === w0 && (await writes()) === w3, [w0, w1, w3]);

// ——— تحويل المدير بين صندوق وحساب آخر ———
const SAFE = '7418406000000811491', DRAW = '7418406000001380088', CPA = '7418406000000261410';
const pay = (o, who = boss) => who('/api/m/box/handover', { request_id: randomUUID(), from: SAFE, to: DRAW, amount: 100000, ...o });
const safeNow = async () => (await boss('/api/m/box/list')).d.boxes.find((b) => b.id === SAFE).balance;
const f0 = await log('FUND'), s0 = await safeNow();
ok('الحسابات الأخرى للمدير وحده، وحسابا الأب ليسا بينها', (await boss('/api/m/box/handover/boxes')).d.accounts.length === 31 && !(await boss('/api/m/box/handover/boxes')).d.accounts.some((a) => ['7418406000001453876', '7418406000001658003'].includes(a.id)) && !(await amine('/api/m/box/handover/boxes')).d.accounts);
ok('والموظف لا يحوّل إليها', (await pay({}, amine)).s === 400 && (await log('FUND')) === f0);
ok('بين حسابين آخرين، أو إلى حساب خارج القائمة، أو فوق الرصيد: مرفوض', (await pay({ from: CPA })).s === 400 && (await pay({ to: '7418406000000000388' })).s === 400 && (await pay({ to: '7418406000001453876' })).s === 409 && (await pay({ from: '7418406000001658003', to: SAFE })).s === 409 && (await pay({ amount: 9e8 })).s === 409 && (await log('FUND')) === f0);
const twice = { request_id: randomUUID() };
r = await Promise.all([pay(twice), pay(twice), pay(twice)]);
ok('ثلاث لمسات: تحويل واحد، وينقص الصندوق', r.some((x) => x.s === 200) && (await log('FUND')) === f0 + 1 && (await safeNow()) === s0 - 100000, r);
const moved = (await boss('/api/m/box/handovers')).d.handovers.find((h) => h.account);
ok('ويُحذف فيعود المبلغ', moved?.remove && (await boss('/api/m/box/handovers/undo', { id: moved.id })).s === 200 && (await safeNow()) === s0, moved);
ok('ومن بنك إلى الخزنة', (await pay({ from: CPA, to: SAFE, amount: 50000 })).s === 200 && (await safeNow()) === s0 + 50000);
ok('المنقطع لا يُعاد، ويظهر في «التحقق»', (await pay({ amount: 4444 })).s === 504 && (await pay({ amount: 4444 })).s === 409 && (await log('FUND')) === f0 + 3 && JSON.stringify((await boss('/api/admin/stuck')).d).includes('Advance – Zakaria'));

// ——— المطابقة في زوهو ———
const recs = async (b = BOX) => (await fetch(`${Z}/__recs/${b}`)).json();
const next = (how) => fetch(`${Z}/__rec/${how}`);
const sync = (who = amine, box) => who('/api/m/box/close/zoho', { box });
// فتح آخر مطابقة للتصحيح: تُحذف من زوهو
const undoRec = async (who = boss) => who('/api/m/box/close/open', { id: (await state()).last.id, box: BOX });
const zs = async () => (await state()).zoho.state;
// ما انقطع رده: يُعامل كأنه مضت عليه دقائق
const older = () => d1('execute', 'shikati', '--command', "UPDATE box_reconciliations SET started_at = datetime('now', '-10 minutes') WHERE state IN ('pending', 'unknown')");
const old = (await recs())[0];
ok('لا مطابقة مع فرق ولا طلب إعادة عدّ', (await sync()).d.zoho.state === null && (await log('REC')) === 0);
await shut(187500);
ok('العدّ المطابق ينتظر مطابقته', (await zs()) === 'todo');
await Promise.all([sync(), sync(), sync()]);
r = await recs();
ok('ثلاثة طلبات: مطابقة واحدة مكتملة حتى اليوم', (await log('REC')) === 2 && r.length === 2 && r[0].status === 'reconciled' && r[0].end_date === today && r[0].closing === 187500 && r[0].start_date > old.end_date && r[0].ids === 4 && (await zs()) === 'done', r);
await tick('13'); await sync(); await sync(boss, BOX);
ok('ولا تتكرر من المهمة ولا من المدير', (await log('REC')) === 2);
r = await boss('/api/m/box/handovers/undo', { id: ho.id });
ok('حركة مطابَقة لا تُحذف', r.s === 409 && /المطابقة/.test(r.d.error), r);
await shut(187500); await sync();
ok('عدّ ثانٍ بالمبلغ نفسه: لا كتابة', (await log('REC')) === 2 && (await zs()) === 'covered');
await shut(187000, { act: 'send', seen: -500 });
r = await recs();
ok('عدّ جديد بفرق يلغي مطابقة يومه', r.length === 1 && r[0].reconciliation_id === old.reconciliation_id && (await state()).zoho.live === null, r);
await shut(187500); await next('refuse'); await sync();
ok('رفض زوهو: يبقى الإقفال، ولا يعيد الموظف', (await state()).state === 'match' && (await zs()) === 'failed' && (await sync()).d.zoho.state === 'failed' && (await recs()).length === 1);
await next('refuse-put'); await sync(boss, BOX);
ok('رفض الإقفال: لا تبقى مسودة', (await recs()).length === 1 && (await zs()) === 'failed');
await next('scope'); r = (await sync(boss, BOX)).d; await next('off');
ok('رمز دون الصلاحية: يقوله للمدير', r.zoho.state === 'failed' && /تجديد/.test(r.zoho.message), r);
await next('cut-put'); await sync(boss, BOX);
const w2 = await log('REC');
await sync(boss, BOX); await tick('13');
ok('انقطع الرد: بانتظار التحقق ولا يُعاد', (await zs()) === 'unknown' && (await log('REC')) === w2 && (await boss('/api/admin/stuck')).d.items.some((x) => x.kind === 'box_reconcile'));
older(); await tick('13');
ok('ثم يعرف بالقراءة أنها تمّت', (await zs()) === 'done' && (await log('REC')) === w2, [(await state()).zoho, w2, await log('REC')]);
const ro = await pushedTo('boss');
ok('مطابقة غير الأخيرة لا تُفتح، ولا يفتحها غير صاحبها', (await amine('/api/m/box/close/open', { id: gap.id })).s === 409 && (await yacine('/api/m/box/close/open', { id: (await state()).last.id, box: BOX })).s === 403 && (await recs()).length === 2);
ok('الموظف يفتح آخر مطابقة له، ويعلم المدير', (await undoRec(amine)).s === 200 && (await recs()).length === 1 && (await state()).state === 'recount' && (await state()).last.opened && (await pushedTo('boss')) === ro + 1 && (await amine('/api/m/box/close/count')).d.n === 0);
ok('ومرة واحدة', (await undoRec(amine)).s === 409);
await shut(187500); await sync();
ok('وبعد العدّ تعود المطابقة', (await recs()).length === 2 && (await zs()) === 'done');
d1('execute', 'shikati', '--command', `UPDATE cash_counts SET day = date('${today}', '-4 days') WHERE box = '${BOX}'`);
ok('وبعد 3 أيام يفتحها المدير وحده', (await undoRec(amine)).s === 409 && (await recs()).length === 2 && /المدير/.test((await amine('/api/m/box/close/history')).d.blocker) && (await boss('/api/m/box/close/history?account=' + BOX)).d.blocker === null);
// حذف الموظف لما سجّله في يوم سابق: بعد فتح المطابقة وحدها، وما بعد المطابقة التي قبلها فقط
const oldX = [randomUUID(), randomUUID()];
for (const [i, id] of oldX.entries()) await amine('/api/m/box/expense', { request_id: id, kind: '7418406000001347255', amount: 131 + i, note: 'نقل' });
const back = (n) => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const aged = async (table, id, txn, n) => { d1('execute', 'shikati', '--command', `UPDATE ${table} SET date = '${back(n)}' WHERE request_id = '${id}'`); await fetch(`${Z}/__date/${txn}/${back(n)}`); };
const dayOf = async (id, n) => aged('cash_expenses', id, (await amine('/api/m/box/expenses')).d.expenses.find((x) => x.id === id).txn, n);
const oldR = randomUUID(), payer = (await amine('/api/m/box/receipt/customers?q=COMINOX')).d;
await amine('/api/m/box/receipt', { request_id: oldR, customer_id: (payer.items || payer.customers)[0].id, amount: 300, location: 'EL EULMA' });
const rcp = (await amine('/api/m/box/receipts')).d.receipts.find((x) => x.id === oldR);
const delR = () => amine('/api/m/box/receipts/undo', { payment_id: rcp.payment_id });
const delX = (id, who = amine) => who('/api/m/box/expenses/undo', { id });
const seenX = async (id) => (await amine('/api/m/box/expenses')).d.expenses.find((x) => x.id === id).remove;
await shut((await state()).last ? 187500 - 263 + 300 : 0); await sync();
d1('execute', 'shikati', '--command', `UPDATE cash_counts SET day = date('${today}', '-5 days') WHERE box = '${BOX}' AND state = 'match' AND id != (SELECT MAX(id) FROM cash_counts WHERE box = '${BOX}')`);
await dayOf(oldX[0], 1); await dayOf(oldX[1], 6); await aged('cash_receipts', oldR, rcp.payment_id, 1);
ok('عملية من يوم سابق والمطابقة مقفلة: لا يحذفها الموظف', !(await seenX(oldX[0])) && (await delX(oldX[0])).s === 403 && (await delR()).s === 403);
r = await undoRec(amine);
ok('وبعد فتحها يظهر له الحذف لعمليات تلك الفترة وحدها', r.s === 200 && (await seenX(oldX[0])) && !(await seenX(oldX[1])) && (await delX(oldX[1])).s === 403 && (await delX(oldX[0], yacine)).s === 404, r);
const still = (await boss('/api/m/box/list')).d.boxes.find((x) => x.id === BOX).balance;
ok('فيحذف مصروفه وقبضه من اليوم السابق، ويتغيّر الرصيد', (await delX(oldX[0])).s === 200 && (await delR()).s === 200 && (await boss('/api/m/box/list')).d.boxes.find((x) => x.id === BOX).balance === still + 131 - 300);
ok('وبعد العدّ الجديد ينتهي الإذن، والأقدم للمدير', (await shut(187500 - 132)).d.state === 'match' && (await delX(oldX[1])).s === 403);
await undoRec(); ok('والمدير يحذف الأقدم', (await delX(oldX[1], boss)).s === 200);
await shut(187500); await sync();
d1('execute', 'shikati', '--command', `UPDATE cash_counts SET day = date('${today}', '-4 days') WHERE box = '${BOX}'`);
// 3 أيام دون عدّ
d1('execute', 'shikati', '--command', `UPDATE box_rules SET count_from = date('${today}', '-9 days') WHERE account_id = '${BOX}'`);
const paper = { kind: '7418406000001347255', amount: 120, note: 'نقل' };
const tries3 = async () => [(await amine('/api/m/box/expense', { request_id: randomUUID(), ...paper })).s, (await amine('/api/m/box/handover', { request_id: randomUUID(), to: ZAK, amount: 120 })).s].join();
r = await state();
ok('3 أيام دون عدّ: تتوقف «صرفت» و«سلّمت»، ويبقى «قبضت»', r.locked && r.days === 3 && (await tries3()) === '409,409' && (await amine('/api/m/box/receipt/customers?q=COMINOX')).s === 200, r);
ok('المهلة من المدير وحده', (await amine('/api/m/box/close/grace', { box: BOX })).s === 403 && (await boss('/api/m/box/close/grace', { box: BOX })).s === 200 && !(await state()).locked && (await amine('/api/m/box/expense/preview', paper)).s === 200);
d1('execute', 'shikati', '--command', `UPDATE box_rules SET grace_until = NULL WHERE account_id = '${BOX}'`);
await shut(187380);
ok('عدّ ووجد فرقاً: يعودان اليوم ليسجّل ما نسيه', !(await state()).locked && (await amine('/api/m/box/expense/preview', paper)).s === 200);
await shut(187500); await sync();
ok('وبعد العدّ يعودان، ويُخفى كل ما أُقفل', !(await state()).locked && (await state()).upto === today && (await recs()).length >= 2, await state());
await next('cut-delete');
ok('تراجع انقطع رده: لا يُعاد', (await undoRec()).s === 504 && (await undoRec()).s === 409);
older(); await sync();
ok('ثم يعرف أنه تمّ', (await zs()) === 'undone' && (await recs()).length === 1, [(await state()).zoho, await recs()]);
await tick('13');
ok('وما تراجع عنه المدير لا يعود وحده', (await recs()).length === 1 && (await state()).state === 'match');
await next('cut-post'); await sync(boss, BOX); older(); await sync(boss, BOX);
r = await recs();
ok('مسودة بقيت بعد انقطاع: تُحذف ثم تُطابَق من جديد', r.length === 2 && r[0].status === 'reconciled' && (await zs()) === 'done', r);
r = await undoRec();
ok('المدير يفتحها: تُلغى في زوهو ويُطلب عدّ جديد', r.s === 200 && (await recs()).length === 1 && (await state()).state === 'recount', r);
await amine('/api/m/box/handover', { request_id: randomUUID(), to: ZAK, amount: 500 }); await shut(187000);
await sync();
ok('تسليم لم يُؤكَّد: تنتظر', (await zs()) === 'waits' && (await recs()).length === 1);
await yacine('/api/m/box/handovers/act', { id: (await yacine('/api/m/box/handovers')).d.handovers.find((h) => h.accept).id, action: 'accept' });
await tick('13');
r = await recs();
ok('وبعد التأكيد تكملها المهمة وحدها', r.length === 2 && r[0].closing === 187000 && (await zs()) === 'done', r);
await link(uy, '7418406000006154296', 'EL EULMA');
await yacine('/api/m/box/close', { request_id: randomUUID(), counted: 10000 });
r = (await sync(yacine)).d;
ok('صندوق بلا نقطة بداية: لا يُطابَق', r.zoho.state === 'failed' && /يبدأ/.test(r.zoho.message) && (await recs('7418406000006154296')).length === 0, r);

// ——— تعديل رقم شيك إلى رقم حُذفت دفعته من زوهو مباشرة (1/1/2027) ———
// الباقي أولاً: الخادم الوهمي يرفض عمداً تعديل دفعة ينتهي معرّفها بـ 6
const [kept, gone] = [(await amine(REG, cheque('4100022'))).d.payment_id, (await amine(REG, cheque('4100021'))).d.payment_id];
await fetch(`${Z}/books/v3/customerpayments/${gone}`, { method: 'DELETE', headers: { authorization: 'Zoho-oauthtoken T' } });
const fix = { payment_id: kept, cheque_number: '4100021', amount: 25000, date: today, location: 'EL EULMA', destination: 'ELONAC' };
const edits = await log(`PUT ${kept}`);
r = await amine('/api/m/cheques/edit', fix);
ok('تعديل إلى رقم دفعة محذوفة: ينجح مرة واحدة', r.s === 200 && (await log(`PUT ${kept}`)) === edits + 1, r);
ok('وقفل التكرار يتبع الرقم الجديد', (await amine(REG, cheque('4100021'))).s === 409 && d1('execute', 'shikati', '--json', '--command', `SELECT cheque_number FROM registrations WHERE payment_id = '${kept}' AND state = 'done'`).includes('4100021'));

// ——— حفظ الملفات على الهاتف ———
const asset = (await (await raw('/login')).text()).match(/\/assets\/[\w.-]+\.js/)[0];
const kept1y = async (p) => { const x = await raw(p); return [x.status, x.headers.get('cache-control')].join(' '); };
ok('ملف الواجهة يُحفظ سنة', /^200 .*immutable/.test(await kept1y(asset)), await kept1y(asset));
ok('وملف حُذف بعد النشر لا يُحفظ خطؤه', (await kept1y('/assets/old-12345678.js')) === '404 no-store', await kept1y('/assets/old-12345678.js'));

// ——— المصروف الشخصي: لأمين هنا 100 000 في حسابه الجاري ———
const CUR = '7418406000001453651', ADV = '7418406000001380096';
const mineP = (amount, o = {}, who = amine) => who('/api/m/box/expense', { request_id: randomUUID(), kind: 'personal', amount, note: 'مصروف البيت', ...o });
const see = (amount) => amine('/api/m/box/expense/preview', { kind: 'personal', amount, note: 'مصروف البيت' });
const funds = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('FUND')).map((l) => JSON.parse(l.slice(5)));
const rowOf = async (amount, who = boss) => (await who('/api/m/box/expenses')).d.expenses.find((x) => x.amount === amount && x.personal);
const actP = (id, action, who = boss) => who('/api/m/box/expenses/act', { id, action });
const credit = (how) => fetch(`${Z}/__credit/${how}`);
const box0 = (await boss('/api/m/box/list')).d.boxes.find((b) => b.id === BOX).balance, n0 = (await funds()).length, e0 = await log('EXPENSE'), ring0 = await pushedTo('boss');
const access = async (id) => (await boss(`/api/admin/users/${id}/access`)).d;
const setPay = (id, body, who = boss) => who(`/api/admin/users/${id}/pay`, body);
ok('المصروف الشخصي: لا يأتي من ربط الصندوق، ولا يفتحه الموظف لنفسه', (await amine('/api/m/box/expense/options')).d.personal === false && (await mineP(100)).s === 403 && (await setPay(uid, { current: CUR, advance: ADV }, amine)).s === 403);
ok('ولا يُحفظ بحساب ليس له: أب، أو مصروف، أو دون تسبيق، أو معكوساً', (await setPay(uid, { current: '7418406000001453884', advance: ADV })).s === 400 && (await setPay(uid, { current: SAFE, advance: ADV })).s === 400 && (await setPay(uid, { current: CUR, advance: '' })).s === 400 && (await setPay(uid, { current: ADV, advance: CUR })).s === 400);
r = await setPay(uid, { current: CUR, advance: ADV });
ok('ويفتحه المدير، لشريك واحد في كل حساب', r.s === 200 && (await setPay(uy, { current: CUR, advance: '7418406000001380080' })).s === 409 && (await setPay(uy, { current: '7418406000001453904', advance: ADV })).s === 409, r);
ok('المصروف الشخصي: لصاحبه وحده', (await amine('/api/m/box/expense/options')).d.personal === true && (await yacine('/api/m/box/expense/options')).d.personal === false && (await mineP(100, {}, yacine)).s === 403 && (await mineP(100, {}, boss)).s === 409);
ok('ضمن رصيده: دون موافقة ولا صورة', (await see(60000)).d.approval === false && (await see(100000.01)).d.approval === true);
const oneP = { request_id: randomUUID() };
r = await Promise.all([mineP(60000, oneP), mineP(60000, oneP), mineP(60000, oneP)]);
let fs1 = (await funds()).slice(n0);
ok('ثلاث لمسات: تحويل واحد إلى حسابه الجاري، لا مصروف', r.some((x) => x.s === 200 && x.d.state === 'done') && fs1.length === 1 && fs1[0].from_account_id === BOX && fs1[0].to_account_id === CUR && fs1[0].date === today && (await log('EXPENSE')) === e0, [r, fs1]);
ok('ويصل المدير إشعار', (await pushedTo('boss')) === ring0 + 1);
ok('المبلغ نفسه اليوم: يُنبَّه ولا يُسجَّل دون تأكيد', (await see(60000)).d.repeated === 1 && (await mineP(60000)).s === 409);
r = await Promise.all([mineP(25000, { note: 'الأول' }), mineP(25001, { note: 'الثاني' })]);
ok('طلبان معاً لا يتجاوزان رصيده دون موافقة', (await funds()).slice(n0).filter((f) => f.to_account_id === CUR).reduce((t, f) => t + f.amount, 0) <= 100000 && r.filter((x) => x.s === 200 && x.d.state === 'done').length === 1, r);
for (const a of [25000, 25001]) { const x = await rowOf(a, amine); if (x?.state === 'waiting') await actP(x.id, 'cancel', amine); if (x?.state === 'done') await amine('/api/m/box/expenses/undo', { id: x.id }); }
fs1 = (await funds()).length;
r = await mineP(70000);
ok('فوق رصيده: ينتظر، ولا شيء في زوهو', r.d.state === 'waiting' && (await funds()).length === fs1, r);
let w = await rowOf(70000);
ok('ولا يتغيّر حساباه وله طلب ينتظر', (await setPay(uid, { current: '' })).s === 409 && (await setPay(uid, { current: CUR, advance: ADV })).s === 200);
ok('والموافقة للمدير وحده', w.approve && /Advance/.test(w.account) && (await rowOf(70000, amine)).account === null && (await actP(w.id, 'approve', amine)).s === 403 && (await funds()).length === fs1, w);
await credit('off');
ok('رصيد لا يُقرأ: لا يُسجَّل شيء، ولا من الموافقة', (await see(100)).s === 502 && (await mineP(100)).s === 502 && (await actP(w.id, 'approve')).s === 502 && (await rowOf(70000)).state === 'waiting' && (await funds()).length === fs1);
await credit('chart');
ok('وعنوان الرصيد مرفوض: يُقرأ من شجرة الحسابات', (await see(40000)).d.approval === false && (await see(40001)).d.approval === true);
await credit('direct');
await Promise.all([actP(w.id, 'approve'), actP(w.id, 'approve')]);
r = (await funds()).slice(fs1);
ok('وافق: تحويل واحد بالمبلغ كله إلى التسبيق', r.length === 1 && r[0].to_account_id === ADV && r[0].amount === 70000, r);
ok('ولا يحذفه غير صاحبه والمدير', (await yacine('/api/m/box/expenses/undo', { id: w.id })).s === 404);
await mineP(50000); w = await rowOf(50000);
await amine('/api/m/box/expenses/undo', { id: (await rowOf(60000)).id });
await actP(w.id, 'approve');
ok('حذف صاحبه في يومه، فكفى رصيده عند الموافقة: إلى الجاري', (await rowOf(50000)).state === 'done' && (await funds()).at(-1).to_account_id === CUR, await funds());
for (const a of [70000, 50000]) await boss('/api/m/box/expenses/undo', { id: (await rowOf(a)).id });
ok('وبعد الحذف يعود رصيد الصندوق', (await boss('/api/m/box/list')).d.boxes.find((b) => b.id === BOX).balance === box0);
fs1 = (await funds()).length;
ok('المنقطع لا يُعاد، ويظهر في «التحقق»', (await mineP(4444)).s === 504 && (await mineP(4444)).s === 409 && (await funds()).length === fs1 + 1 && (await boss('/api/admin/stuck')).d.items.some((x) => x.label === 'مصروف شخصي' && /تحويل/.test(x.check)));
ok('فوق رصيد الصندوق: مرفوض', (await mineP(9e6)).s === 409);

// ——— راتب سمير: بقي له 20 000، ويدفعه أمين أو إسماعيل (ياسين هنا بصندوق إسماعيل) ———
const SAL = '7418406000005389022', SMAIL = '7418406000000260478';
const hadBox = (await boss('/api/admin/users')).d.users.find((u) => u.id === uy).boxes[0];
const wage = (amount, o = {}, who = amine) => who('/api/m/box/expense', { request_id: randomUUID(), kind: 'salary', amount, ...o });
const wageSee = async (amount, who = amine) => (await who('/api/m/box/expense/preview', { kind: 'salary', amount })).d;
const wages = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('EXPENSE')).map((l) => JSON.parse(l.slice(8))).filter((x) => x.account_id === SAL);
const wageRow = async (amount, who = boss) => (await who('/api/m/box/expenses')).d.expenses.find((x) => x.amount === amount && x.salary);
await setPay(uid, { salary: true });
ok('راتب سمير: لا يُسجَّل من صندوق آخر', (await yacine('/api/m/box/expense/options')).d.salary === false && (await wage(100, {}, yacine)).s === 403 && (await yacine('/api/m/box/expense/salary')).s === 403 && (await boss('/api/m/box/expense/salary')).s >= 400);
await link(uy, SMAIL, 'ALGER');
ok('وأخذ الصندوق وحده لا يفتحه', (await yacine('/api/m/box/expense/options')).d.salary === false && (await wage(100, {}, yacine)).s === 403);
r = await setPay(uy, { salary: true });
ok('ولأمين وإسماعيل معاً، ويريان ما بقي له', r.s === 200 && (await yacine('/api/m/box/expense/options')).d.salary === true && (await amine('/api/m/box/expense/options')).d.salary === true && (await yacine('/api/m/box/expense/salary')).d.owed === 20000, r);
await pay({ from: SAFE, to: SMAIL, amount: 60000 });
ok('حتى ما بقي له: دون موافقة ولا صورة', (await wageSee(20000)).approval === false && (await wageSee(20000)).owed === 20000 && (await wageSee(20000.01)).approval === true);
await credit('off');
ok('وما بقي له لا يُقرأ: لا يُسجَّل شيء', (await amine('/api/m/box/expense/salary')).s === 502 && (await wage(100)).s === 502 && (await wages()).length === 0);
await credit('direct');
const ring1 = await pushedTo('boss');
r = await Promise.all([wage(20000), wage(20000, {}, yacine)]);
let ws = await wages();
ok('أمين وإسماعيل معاً: واحد يُسجَّل، والآخر لا يدفع دون علم المدير', ws.length === 1 && r.filter((x) => x.d.state === 'done').length === 1 && r.every((x) => x.d.state === 'done' || x.d.state === 'waiting' || x.s === 409), r);
ok('مصروف على ما علينا له، في الجزائر وبتاريخ اليوم', ws[0].location_id === '7418406000000093289' && ws[0].date === today && ws[0].amount === 20000 && [BOX, SMAIL].includes(ws[0].paid_through_account_id) && ws[0].description.startsWith('راتب سمير — '), ws);
ok('ويصل المدير إشعار', (await pushedTo('boss')) > ring1);
for (const x of (await boss('/api/m/box/expenses')).d.expenses.filter((x) => x.salary && x.state === 'waiting')) await actP(x.id, 'refuse');
r = await wage(3000, {}, yacine);
ok('بعد أن دُفع كله: ينتظر الموافقة', r.d.state === 'waiting' && (await wages()).length === 1 && (await amine('/api/m/box/expense/salary')).d.owed === 0, r);
const late = await wageRow(3000);
ok('ولا يوافق عليه غير المدير', late.approve && (await actP(late.id, 'approve', yacine)).s === 403 && (await wages()).length === 1);
await Promise.all([actP(late.id, 'approve'), actP(late.id, 'approve')]);
ws = await wages();
ok('وافق: مصروف واحد على الحساب نفسه', ws.length === 2 && ws[1].amount === 3000 && ws[1].paid_through_account_id === SMAIL, ws);
const first = (await boss('/api/m/box/expenses')).d.expenses.find((x) => x.salary && x.amount === 20000 && x.state === 'done');
for (const x of [first, late]) r = await boss('/api/m/box/expenses/undo', { id: x.id });
ok('وبعد الحذف يعود ما بقي له', r.s === 200 && (await amine('/api/m/box/expense/salary')).d.owed === 20000, r);
ok('المنقطع لا يُعاد، ويُحسب مما بقي له', (await wage(4444)).s === 504 && (await wages()).length === 3 && (await wage(4444)).s === 409 && (await wageSee(20000, yacine)).approval === true && (await boss('/api/admin/stuck')).d.items.some((x) => x.label === 'راتب' && /مصروف راتب/.test(x.check)));
ok('فوق رصيد الصندوق: مرفوض', (await wage(9e6)).s === 409);
await link(uy, hadBox, 'EL EULMA');
await setPay(uy, { salary: false });
ok('وإيقافه يسري من الطلب التالي', (await wage(100, {}, yacine)).s === 403 && (await yacine('/api/m/box/expense/salary')).s === 403);

// ——— المدير في صندوقه هو (1/1/2027) ———
const OWN = '7418406000004604696';
const myBox = async () => (await boss('/api/m/box/moves?account=mine&refresh=1')).d;
const bid = users.find((u) => u.username === 'admin1').id;
const spend = (amount, o = {}) => boss('/api/m/box/expense', { request_id: randomUUID(), kind: '7418406000001347255', amount, note: 'نقل سلعة', ...o });
ok('دون ربط: لا صندوق له، ولا يُسجَّل شيء', (await myBox()).linked === false && (await spend(100)).s === 409 && (await boss('/api/m/box/expense/options')).s === 409 && (await boss('/api/m/box/handover/boxes')).d.from === null);
await link(bid, OWN, 'EL EULMA');
ok('بعد الربط: صندوقه وحده منفصل عن صناديق الموظفين', (await boss('/api/m/box/list')).d.boxes.filter((b) => b.group === 'mine').map((b) => b.id).join() === OWN && (await myBox()).id === OWN);
ok('والموظف لا يفتح صندوق المدير', (await amine('/api/m/box/moves?account=' + OWN)).s === 403 && (await amine('/api/m/box/moves?account=mine')).d.id === BOX);
await pay({ to: OWN, amount: 100000 });
ok('من الخزنة إليه: فوراً', (await myBox()).balance === 100000);
const buyer = (await boss('/api/m/box/receipt/customers?q=COMINOX')).d.items?.[0] || (await boss('/api/m/box/receipt/customers?q=COMINOX')).d.customers[0];
r = await boss('/api/m/box/receipt', { request_id: randomUUID(), customer_id: buyer.id, amount: 5100, location: 'EL EULMA' });
ok('قبض في صندوقه', r.s === 200 && (await myBox()).balance === 105100 && (await myBox()).receipts.some((x) => x.amount === 5100), r);
const x0 = await log('EXPENSE'), rb = await pushedTo('boss'), big = { request_id: randomUUID(), image };
ok('صورة الوصل لازمة له أيضاً', (await spend(30000)).s === 400 && (await boss('/api/m/box/expense/options')).d.limit === null);
r = await Promise.all([spend(30000, big), spend(30000, big), spend(30000, big)]);
ok('فوق 20,000: يُسجَّل فوراً مرة واحدة، دون موافقة ولا إشعار له', r.some((x) => x.s === 200 && x.d.state === 'done') && (await log('EXPENSE')) === x0 + 1 && (await myBox()).balance === 75100 && (await pushedTo('boss')) === rb, r);
ok('وفوق رصيده: مرفوض', (await spend(75100.01, { image })).s === 409 && (await log('EXPENSE')) === x0 + 1);
const f2 = await log('FUND');
r = await boss('/api/m/box/handover', { request_id: randomUUID(), from: OWN, to: BOX, amount: 10000 });
const given = (await amine('/api/m/box/handovers')).d.handovers.find((h) => h.accept && h.amount === 10000);
ok('سلّم موظفاً: ينتظر تأكيده هو', r.d.state === 'waiting' && (await log('FUND')) === f2 && (await boss('/api/m/box/handover/boxes')).d.from.available === 65100 && (await boss('/api/m/box/handovers/act', { id: given.id, action: 'accept' })).s === 403, r);
ok('وبعد التأكيد يخرج من صندوقه', (await amine('/api/m/box/handovers/act', { id: given.id, action: 'accept' })).s === 200 && (await log('FUND')) === f2 + 1 && (await myBox()).balance === 65100);
await amine('/api/m/box/handover', { request_id: randomUUID(), to: OWN, amount: 2000 });
const got = (await myBox()).handovers.find((h) => h.accept);
ok('سلّمه موظف: يؤكده المدير', got.dir === 'in' && (await boss('/api/m/box/handovers/act', { id: got.id, action: 'accept' })).s === 200 && (await myBox()).balance === 67100, got);
const close = (counted, o = {}) => boss('/api/m/box/close', { request_id: randomUUID(), counted, ...o });
const rc = await pushedTo('boss');
ok('إقفال صندوقه: الفرق يُعرض أولاً', (await myBox()).close.state === 'never' && (await close(67000)).d.diff === -100);
ok('دون حسابيه: يُقال له أن يختارهما، ولا يُسجَّل شيء', (await close(67000)).d.way.kind === 'none' && (await close(67000, { act: 'settle', seen: -100 })).d.state === 'gap');
await setPay(bid, { current: '7418406000001453876', advance: '7418406000001380088' });
const fc = (await funds()).length, sameC = { request_id: randomUUID(), act: 'settle', seen: -100 };
r = await Promise.all([close(67000, sameC), close(67000, sameC), close(67000, sameC)]);
let fs3 = (await funds()).slice(fc);
ok('شريك: يسجّل الباقي على حسابه الجاري مرة واحدة، فيصير الفرق 0', r.some((x) => x.d.state === 'match') && fs3.length === 1 && fs3[0].amount === 100 && fs3[0].to_account_id === '7418406000001453876' && (await myBox()).close.state === 'match' && (await myBox()).close.last.gap === -100 && (await pushedTo('boss')) === rc, [r, fs3]);
r = (await myBox()).expenses.find((x) => x.gap);
ok('ويظهر مصروفاً شخصياً من الفرق، ويحذفه', r.personal && (await boss('/api/m/box/expenses/undo', { id: r.id })).s === 200 && (await myBox()).balance === 67100, r);
await setPay(bid, { current: '' });
ok('والعدّ المطابق يُقفل', (await close(67100)).d.state === 'match');
r = await boss('/api/m/box/close/zoho', {});
ok('ومطابقته من صندوقه دون أن يسمّيه', r.s === 200, r);
const mineX = (await myBox()).expenses.find((x) => x.amount === 30000);
ok('ويحذف ما سجّله', (await boss('/api/m/box/expenses/undo', { id: mineX.id })).s === 200 && (await myBox()).balance === 97100 && (await myBox()).close.state === 'changed');
// مصروفه الشخصي (2/1/2027): في هذا الخادم له 130 000 في حسابه الجاري، وسلفة 100 000 في فرعه، فالباقي له 30 000
const ZCUR = '7418406000001453876', ZADV = '7418406000001380088', mineZ = (amount) => mineP(amount, {}, boss);
ok('المصروف الشخصي للمدير: مغلق دون حسابيه، ولا يأخذ حساب غيره، ولا الراتب', (await boss('/api/m/box/expense/options')).d.personal === false && (await mineZ(100)).s === 403 && (await setPay(bid, { current: CUR, advance: ZADV })).s === 409 && (await setPay(bid, { salary: true })).s === 400);
ok('وبعد اختيارهما يجده في «صرفت»', (await setPay(bid, { current: ZCUR, advance: ZADV })).s === 200 && (await boss('/api/m/box/expense/options')).d.personal === true && (await access(bid)).personal.current === ZCUR);
await credit('chart');
ok('والسلفة مطروحة من أي طريق قُرئ الرصيد', /Current/.test((await boss('/api/m/box/expense/preview', { kind: 'personal', amount: 30000, note: 'مصروف البيت' })).d.onto) && /Advance/.test((await boss('/api/m/box/expense/preview', { kind: 'personal', amount: 30001, note: 'مصروف البيت' })).d.onto));
await credit('direct');
const z0 = (await funds()).length, rz = await pushedTo('boss'), seeZ = async (amount) => (await boss('/api/m/box/expense/preview', { kind: 'personal', amount, note: 'مصروف البيت' })).d;
ok('والحساب مكتوب قبل التأكيد: الجاري إن كفاه ما بقي بعد السلفة، وإلا التسبيق، دون موافقة', /Current Account – Zakaria/.test((await seeZ(20000)).onto) && /Advance – Zakaria/.test((await seeZ(30001)).onto) && (await seeZ(30001)).approval === false);
r = [await mineZ(20000), await mineZ(10001)];
fs1 = (await funds()).slice(z0);
ok('ويُسجَّل فوراً: تحويلان من صندوقه، الأول إلى الجاري وما لم يكفه إلى التسبيق، ولا إشعار له', r.every((x) => x.s === 200 && x.d.state === 'done') && fs1.map((f) => f.to_account_id).join() === [ZCUR, ZADV].join() && fs1.every((f) => f.from_account_id === OWN) && (await myBox()).balance === 67099 && (await pushedTo('boss')) === rz, [r, fs1]);
for (const a of [20000, 10001]) await boss('/api/m/box/expenses/undo', { id: (await rowOf(a)).id });
ok('ويحذفهما', (await myBox()).balance === 97100);

// ——— حسابات المصاريف يفتحها المدير (1/1/2027) ———
const accounts = async (refresh = true) => (await boss('/api/admin/accounts' + (refresh ? '?refresh=1' : ''))).d;
const chartNow = (x) => fetch(Z + '/__chart/' + x);
const acc = (id) => '/api/admin/accounts/' + id;
const kindIds = async (who) => { const k = (await who('/api/m/box/expense/options')).d.kinds; return k.flatMap((x) => (x.cars ? x.cars.map((c) => c.id) : [x.id])); };
const tryKind = (who, kind, car) => who('/api/m/box/expense/preview', { kind, car, amount: 100, note: 'تجربة' });
const DIGITAL = '7418406000001347640', OFFICE = '7418406000000260734', COGS = '7418406000000034003', DEPREC = '7418406000000308015', FRESH = '7418406000019000001', CAR2 = '7418406000019000002';
// فشل سابق في تجديد الرمز يُحفظ دقيقة، فيُمسح حتى يصل رد زوهو نفسه
d1('execute', 'shikati', '--command', "DELETE FROM cache WHERE key = 'zoho_token_fail'");
await chartNow('off');
r = await accounts();
ok('الرمز دون صلاحية: المفتوحة تعمل، والمدير يُقال له', r.problem === 'denied' && r.accounts.filter((a) => a.access === 'all').length === 31 && (await kindIds(amine)).length === 31, r.problem);
await chartNow('on');
r = await accounts();
ok('أول قراءة: 85 حساباً، والمفتوح للجميع هو ما كان وحده، ولا شيء يُعلن جديداً', r.accounts.length === 85 && r.accounts.filter((a) => a.access === 'all').length === 31 && !r.accounts.some((a) => a.fresh) && r.accounts.filter((a) => a.lock).length === 13, [r.accounts.length, r.accounts.filter((a) => a.lock).length]);
ok('حساب مغلق: لا يظهر للموظف، والخادم يرفضه ولو أُرسل إليه', !(await kindIds(amine)).includes(DIGITAL) && (await tryKind(amine, DIGITAL)).s === 403);
ok('ولا يُسجَّل فيه بطلب مباشر', (await amine('/api/m/box/expense', { request_id: randomUUID(), kind: DIGITAL, amount: 100, note: 'تجربة' })).s === 403);
ok('ما يُمنع دائماً لا يفتحه حتى المدير', (await boss(acc(COGS), { access: 'all' })).s === 403 && (await boss(acc(DEPREC), { access: 'all' })).s === 403 && (await tryKind(boss, COGS)).s !== 200);
ok('والشاشة مغلقة للموظف', (await amine('/api/admin/accounts')).s === 403 && (await amine(acc(DIGITAL), { access: 'all' })).s === 403);
r = await boss(acc(DIGITAL), { access: 'some', users: [] });
ok('أُطفئ للكل: المدير يجده في نموذجه دائماً، ولا يراه موظف ولا يسجّل فيه', r.s === 200 && (await boss('/api/admin/accounts')).d.accounts.find((a) => a.id === DIGITAL).access === 'closed' && (await kindIds(boss)).includes(DIGITAL) && (await tryKind(boss, DIGITAL)).s === 200 && !(await kindIds(amine)).includes(DIGITAL) && !(await kindIds(yacine)).includes(DIGITAL)
  && (await tryKind(yacine, DIGITAL)).s === 403, r);
await boss(acc(DIGITAL), { access: 'some', users: [uy], hint: 'اشتراكات' });
ok('ويراه وحده', (await kindIds(yacine)).includes(DIGITAL) && (await tryKind(yacine, DIGITAL)).s === 200 && !(await kindIds(amine)).includes(DIGITAL) && (await tryKind(amine, DIGITAL)).s === 403);
await boss(acc(DIGITAL), { access: 'all' });
ok('ثم للجميع', (await tryKind(amine, DIGITAL)).s === 200);
await boss(acc(DIGITAL), { access: 'closed' });
ok('ثم مغلق', (await tryKind(amine, DIGITAL)).s === 403 && (await tryKind(yacine, DIGITAL)).s === 403);
await chartNow(`new/${FRESH}/7418406000013572123/${encodeURIComponent('Printing')}`);
await chartNow(`new/${CAR2}/7418406000000260428/${encodeURIComponent('Dacia – Fuel')}`);
await chartNow(`name/${OFFICE}/${encodeURIComponent('Office & Paper')}`);
r = await accounts();
ok('حساب جديد في زوهو: مغلق، ويُنبَّه إليه المدير', r.accounts.filter((a) => a.fresh && a.access === 'closed').length === 2 && (await boss('/api/admin/accounts/count')).d.n === 2 && !(await kindIds(amine)).includes(FRESH));
const pushedNew = await pushedTo('boss');
await tick('14'); await tick('15');
ok('ويصله إشعار واحد', (await pushedTo('boss')) === pushedNew + 1, [pushedNew, await pushedTo('boss')]);
r = (await amine('/api/m/box/expense/options')).d.kinds.find((k) => k.id === OFFICE);
ok('والاسم المتغيّر يصل إلى الموظف', r?.title === 'Office & Paper', r);
await boss(acc(CAR2), { access: 'all' });
ok('وسيارة جديدة تدخل مع السيارات', (await amine('/api/m/box/expense/options')).d.kinds.find((k) => k.cars).cars.some((c) => c.id === CAR2) && (await boss('/api/admin/accounts/count')).d.n === 1);
await boss('/api/admin/accounts/seen', { ids: [FRESH] });
ok('وما أبقاه مغلقاً لا يُنبَّه إليه ثانية', (await accounts()).accounts.every((a) => !a.fresh) && (await boss('/api/admin/accounts/count')).d.n === 0);
await chartNow('short');
r = await accounts();
ok('رد ناقص من زوهو لا يُخفي الحسابات', r.problem === 'failed' && (await kindIds(amine)).length === 32, r.problem);
await chartNow('on'); await chartNow('gone/' + CAR2); await accounts();
ok('وما أُوقف في زوهو يختفي', !(await kindIds(amine)).includes(CAR2) && (await tryKind(amine, 'vehicle', CAR2)).s === 403);
// حساب الأب: مغلق دائماً، ولو كان مفتوحاً قبل أن يصير أباً
const RENT = '7418406000013557088', CHILD = '7418406000019000003';
ok('حساب الأب لا يُعرض ولا يُفتح ولا يُسجَّل فيه', !(await accounts()).accounts.some((a) => a.id === RENT) && (await boss(acc(RENT), { access: 'all' })).s === 404 && (await tryKind(boss, RENT)).s === 403 && (await tryKind(amine, RENT)).s === 403);
const TOP = '7418406000000000460';   // حساب أول بلا فروع
await boss(acc(TOP), { access: 'all' });
await chartNow(`new/${CHILD}/${TOP}/${encodeURIComponent('Hosting')}`); r = await accounts();
ok('مفتوح صار أباً: يُغلق، وفرعه الجديد مغلق', !r.accounts.some((a) => a.id === TOP) && r.accounts.find((a) => a.id === CHILD).access === 'closed' && (await tryKind(amine, TOP)).s === 403);
await chartNow('gone/' + CHILD); r = await accounts();
ok('ولا يعود مفتوحاً وحده إن حُذف فرعه', r.accounts.find((a) => a.id === TOP).access === 'closed' && (await tryKind(amine, TOP)).s === 403);
// طلب ينتظر الموافقة وأُغلق حسابه بعده
const waitId = randomUUID();
await amine('/api/m/box/expense', { request_id: waitId, kind: OFFICE, amount: 20001, note: 'ورق', image });
await boss(acc(OFFICE), { access: 'closed' });
const spent0 = await log('EXPENSE');
await chartNow('gone/' + OFFICE); await accounts();
ok('والموافقة بعد إيقاف الحساب في زوهو: لا شيء يُسجَّل، ويبقى منتظراً', (await boss('/api/m/box/expenses/act', { id: waitId, action: 'approve' })).s === 409 && (await log('EXPENSE')) === spent0 && (await boss('/api/m/box/expenses')).d.expenses.find((x) => x.id === waitId).state === 'waiting');
await chartNow('back/' + OFFICE); await accounts();
ok('وأُطفئ للموظف وحده: المدير يوافق إن أراد، ويُسجَّل في فرع صاحب الصندوق', !(await kindIds(amine)).includes(OFFICE) && (await boss('/api/m/box/expenses/act', { id: waitId, action: 'approve' })).s === 200 && (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('EXPENSE')).pop().includes('7418406000000093289'));
await boss('/api/m/box/expenses/undo', { id: waitId });
await boss(acc(OFFICE), { access: 'all' });
await yacine('/api/m/box/expense', { request_id: waitId.replace(/^.{4}/, 'abcd'), kind: OFFICE, amount: 100, note: 'ورق' });
ok('وموظف العلمة في العلمة', (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('EXPENSE')).pop().includes('7418406000000093098'));
await yacine('/api/m/box/expenses/undo', { id: waitId.replace(/^.{4}/, 'abcd') });

// ——— الصناديق: نوع كل صندوق، ومع من هو (2/1/2027) ———
const NEWB = '7418406000019500001', WORK = '7418406000012813002', BRA = '7418406000006154296';
const reread = () => d1('execute', 'shikati', '--command', "DELETE FROM cache WHERE key = 'box_accounts'");
const boxes = async () => (await boss('/api/admin/boxes')).d.boxes;
const boxAt = async (id) => (await boxes()).find((b) => b.id === id);
const givable = async (who) => (await who('/api/m/box/handover/boxes')).d.boxes.map((b) => b.id);
const tryGive = (who, to, o = {}) => who('/api/m/box/handover/preview', { to, amount: 100, ...o });
const secs = async (id) => (await boss('/api/admin/users')).d.users.find((u) => u.id === id).sections;
r = await boxes();
ok('يوم النشر: الخزنتان والورشة للتخزين، والباقي للعمل، ولا جديد', r.length === 9 && !r.some((b) => b.fresh || b.kind === 'closed') && r.filter((b) => b.kind === 'store').length === 3 && [SAFE, WORK].every((id) => r.find((b) => b.id === id).kind === 'store'), r);
r = await givable(amine);
ok('الموظف يسلّم إلى كل صندوق عمل، لا إلى التخزين', r.length === 5 && !r.some((x) => [BOX, WORK, SAFE].includes(x)) && (await tryGive(amine, WORK)).s === 403 && (await tryGive(amine, SAFE)).s === 403, r);
ok('وشاشة الصناديق للمدير وحده', (await amine('/api/admin/boxes')).s === 403 && (await setBox(WORK, {}, amine)).s === 403);
ok('نوع أو موظف غير معروف: لا يُحفظ', (await setBox(WORK, { kind: 'safe' })).s === 400 && (await setBox(WORK, { owner: 9999 })).s === 404 && (await boxAt(WORK)).kind === 'store');
await fetch(`${Z}/__box/${NEWB}/531-09/${encodeURIComponent('Cash Box – Karim')}`); reread();
r = await boxAt(NEWB);
ok('صندوق جديد في زوهو: مغلق، ويُنبَّه إليه المدير', r.fresh && r.kind === 'closed' && (await boss('/api/admin/accounts/count')).d.boxes === 1);
ok('ولا يراه موظف ولا يسلّم إليه أحد', !(await givable(amine)).includes(NEWB) && (await tryGive(amine, NEWB)).s === 403 && (await tryGive(boss, NEWB, { from: SAFE })).s === 409 && !(await boss('/api/m/box/list')).d.boxes.some((b) => b.id === NEWB));
const boxBell = await pushedTo('boss');
await tick('12'); await tick('13');
ok('وإشعار واحد للمدير عنه', (await pushedTo('boss')) === boxBell + 1, [boxBell, await pushedTo('boss')]);
await boss('/api/admin/boxes/seen', { ids: [NEWB, '7418406000019599999'] });
ok('وما أبقاه مغلقاً لا يُنبَّه إليه ثانية', !(await boxAt(NEWB)).fresh && (await boss('/api/admin/accounts/count')).d.boxes === 0);

// صندوقان لموظف واحد: كل طلب يقول أي صندوق، والخادم يفحص أنه له
await setBox(NEWB, { owner: uy });
const pushY = await yacine('/api/push/subscribe', { endpoint: Z + '/push/yacine', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }, label: 'فحص' });
const at = (id) => (path, body) => yacine(path, body, { 'X-Box': id });
const buy = { kind: OFFICE, amount: 100, note: 'ورق' };
r = (await yacine('/api/m/box/moves')).d;
ok('صندوق ثانٍ للموظف: يراهما ويختار', r.mine.map((b) => b.id).sort().join() === [BRA, NEWB].sort().join() && (await at(NEWB)('/api/m/box/moves')).d.id === NEWB && (await at(BRA)('/api/m/box/moves')).d.id === BRA && (await amine('/api/m/box/moves')).d.mine.length === 1, r.mine);
ok('وفي الرئيسية مجموعهما', (await yacine('/api/m/box/status')).d.n === 2);
ok('بلا اختيار لا يُكتب شيء: لا قبض ولا مصروف ولا تسليم ولا إقفال', (await yacine('/api/m/box/expense', { request_id: randomUUID(), ...buy })).s === 409 && (await yacine('/api/m/box/handover', { request_id: randomUUID(), to: BOX, amount: 10 })).s === 409 && (await yacine('/api/m/box/close', { request_id: randomUUID(), counted: 0 })).s === 409 && (await yacine('/api/m/box/receipt/preview', { customer_id: buyer.id, amount: 10 })).s === 409);
ok('وصندوق غيره يُرفض ولو أُرسل', (await at(BOX)('/api/m/box/expense', { request_id: randomUUID(), ...buy })).s === 403 && (await at(SAFE)('/api/m/box/handover', { request_id: randomUUID(), to: BOX, amount: 10 })).s === 403 && (await at(BOX)('/api/m/box/moves')).d.id !== BOX && (await yacine('/api/m/box/moves?account=' + BOX)).s === 403);
await pay({ from: SAFE, to: NEWB, amount: 700 });
const twoId = randomUUID();
r = await at(NEWB)('/api/m/box/expense', { request_id: twoId, ...buy });
ok('والمصروف من الصندوق المختار وحده', r.s === 200 && (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith('EXPENSE')).pop().includes(NEWB) && (await at(NEWB)('/api/m/box/moves?refresh=1')).d.balance === 600, r);
const f3 = await log('FUND');
r = await at(NEWB)('/api/m/box/handover', { request_id: randomUUID(), to: BRA, amount: 50 });
ok('وبين صندوقيه فوراً: هو من يسلّم ومن يستلم', r.s === 200 && r.d.state !== 'waiting' && (await log('FUND')) === f3 + 1, r);
ok('ومن يسلّم إلى أحدهما ينتظر تأكيده', (await amine('/api/m/box/handover', { request_id: randomUUID(), to: NEWB, amount: 30 })).d.state === 'waiting' && (await at(BRA)('/api/m/box/handovers')).d.handovers.some((h) => h.accept && h.amount === 30));
const both = await pushedTo('yacine');
await tick('17');
ok('وتذكير الإقفال لكل صندوق باسمه', pushY.s === 200 && (await pushedTo('yacine')) > both, [both, await pushedTo('yacine')]);

// ما لم ينتهِ يمنع تغيير صاحبه أو نوعه
ok('صندوق فيه تسليم لم ينتهِ: لا يتغيّر', (await setBox(NEWB, { kind: 'closed' })).s === 409 && (await setBox(NEWB, { owner: uid })).s === 409 && (await setBox(NEWB, { kind: 'store', owner: uy })).s === 409 && (await boxAt(NEWB)).owner === uy);
await at(NEWB)('/api/m/box/handovers/act', { id: (await at(NEWB)('/api/m/box/handovers')).d.handovers.find((h) => h.accept && h.amount === 30).id, action: 'accept' });
await setBox(NEWB, { kind: 'store', owner: uy });
ok('للتخزين: يرى رصيده، ولا قبض فيه ولا مصروف ولا تسليم ولا إقفال', (await at(NEWB)('/api/m/box/moves')).d.store === true && (await at(NEWB)('/api/m/box/expense', { request_id: randomUUID(), ...buy })).s === 409 && (await at(NEWB)('/api/m/box/handover', { request_id: randomUUID(), to: BOX, amount: 10 })).s === 409 && (await at(NEWB)('/api/m/box/close', { request_id: randomUUID(), counted: 0 })).s === 409 && !(await givable(amine)).includes(NEWB));
ok('وصندوق العمل الوحيد يعمل دون اختيار', (await tryGive(yacine, BOX)).s === 200);
await setBox(NEWB, { kind: 'work', owner: uid });
ok('أُعطي لغيره: يخرج من عنده فوراً، ويبقى له الآخر', (await yacine('/api/m/box/moves')).d.mine.length === 1 && (await at(NEWB)('/api/m/box/expense', { request_id: randomUUID(), ...buy })).s === 403 && (await secs(uy)).includes('box') && (await amine('/api/m/box/moves')).d.mine.length === 2);
await setBox(NEWB, { kind: 'closed' }); reread();
r = (await boss('/api/m/box/list')).d.boxes.find((b) => b.id === NEWB);
ok('مغلق وفيه مال: يبقى أمام المدير، يُفرغ ولا يُملأ', r?.closed && r.balance === 580 && (await tryGive(boss, NEWB, { from: SAFE })).s === 409 && !(await givable(yacine)).includes(NEWB), r);
await boss('/api/m/box/handover', { request_id: randomUUID(), from: NEWB, to: SAFE, amount: 580 }); reread();
ok('وبعد إفراغه يختفي', (await pay({ from: NEWB, to: SAFE, amount: 1 })).s === 409 && !(await boss('/api/m/box/list')).d.boxes.some((b) => b.id === NEWB));
await setBox(BRA, {});
ok('أُخذ منه آخر صندوق: يُغلق له القسم', (await yacine('/api/m/box/moves')).s === 403 && !(await secs(uy)).includes('box'));
await setBox(BRA, { owner: uy });
ok('وصندوق جديد له يفتحه', (await yacine('/api/m/box/moves')).d.id === BRA);
await boss(`/api/admin/users/${uy}/section`, { section: 'box', on: false });
await setBox(BRA, { owner: uy, branch: 'ALGER' });
ok('وحفظ الصندوق دون تغيير صاحبه لا يفتح قسماً أغلقه المدير', !(await secs(uy)).includes('box') && (await access(uy)).branch === 'ALGER');
ok('والفرع من صفحته', (await boss(`/api/admin/users/${uy}/branch`, { branch: 'EL EULMA' })).s === 200 && (await boss(`/api/admin/users/${uy}/branch`, { branch: 'X' })).s === 400 && (await access(uy)).branch === 'EL EULMA');
await boss(`/api/admin/users/${uy}/section`, { section: 'box', on: true });

// ——— الحسابات الأخرى من زوهو (2/1/2027) ———
const others = async () => (await boss('/api/admin/others?refresh=1')).d;
const oth = (id, open, who = boss) => who('/api/admin/others/' + id, { open });
const picks = async () => (await boss('/api/m/box/handover/boxes')).d.accounts.map((a) => a.id);
const EURO = '7418406000005799288', TAX = '7418406000000000376', NEWPAY = '7418406000019600001', KID = '7418406000019600002', BRAH = '7418406000007147056';
r = await others();
ok('الحسابات الأخرى: ما في زوهو دون أب ولا رأس مال ولا مخزون، والمفتوح 31', r.problem === '' && r.accounts.filter((a) => a.open).length === 31 && !r.accounts.some((a) => a.fresh || ['7418406000001453884', '7418406000001658003', '7418406000000000382', '7418406000000034001', '7418406000000000373'].includes(a.id)) && r.accounts.find((a) => a.id === CUR).partner === users.find((u) => u.id === uid).display_name, r.accounts.length);
ok('وهي للمدير وحده', (await amine('/api/admin/others')).s === 403 && (await oth(EURO, true, amine)).s === 403);
ok('حساب الأب وما يكتبه زوهو لا يُفتحان', (await oth('7418406000001658003', true)).s === 403 && (await oth(TAX, true)).s === 403 && !(await picks()).includes(TAX));
await oth(EURO, true); await oth(BRAH, false);
ok('المفتوح يظهر للمدير، والمغلق يختفي ويُرفض', (await picks()).includes(EURO) && !(await picks()).includes(BRAH) && (await pay({ to: BRAH, amount: 10 })).s === 409 && (await pay({ to: EURO, amount: 11 })).s === 200);
await oth(EURO, false);
r = (await boss('/api/m/box/handovers')).d.handovers.find((h) => h.amount === 11);
ok('وما حُوّل قبل إغلاقه يبقى معروفاً ويُحذف', r.account && r.remove && (await boss('/api/m/box/handovers/undo', { id: r.id })).s === 200, r);
await oth(BRAH, true);
await chartNow(`other/${NEWPAY}/7418406000005389164/${encodeURIComponent('Salary Payable – Karim')}?code=421-05`);
r = (await others()).accounts.find((a) => a.id === NEWPAY);
ok('حساب جديد في زوهو: مغلق في مجموعته، ويُنبَّه إليه المدير', r.fresh && !r.open && r.group === 'الأجور' && (await boss('/api/admin/accounts/count')).d.others === 1 && !(await picks()).includes(NEWPAY), r);
await oth(NEWPAY, true);
ok('وبعد فتحه يُحوَّل إليه', (await picks()).includes(NEWPAY) && (await boss('/api/admin/accounts/count')).d.others === 0);
await chartNow(`other/${KID}/${NEWPAY}/${encodeURIComponent('Karim – Bonus')}?code=421-05A`); await others();
ok('فرعي مفتوح صار تحته فرع: ليس أباً، فيبقى مفتوحاً، وفرعه الجديد مغلق', (await picks()).includes(NEWPAY) && !(await picks()).includes(KID));
const SADAKA = '7418406000001101145', SAD1 = '7418406000019600004';
await chartNow(`other/${SAD1}/${SADAKA}/${encodeURIComponent('Sadaka – Ramadan')}?code=457-03A`);
r = (await picks()).includes(SADAKA); await others();
ok('وحساب أول مفتوح صار أباً: يُغلق', r && !(await picks()).includes(SADAKA) && (await pay({ to: SADAKA, amount: 12 })).s === 409);
await boss('/api/admin/others/seen', { ids: [KID, SAD1] });
ok('وما أبقاه مغلقاً لا يُنبَّه إليه ثانية', (await boss('/api/admin/accounts/count')).d.others === 0 && !(await picks()).includes(KID));
// سلفة تحت حساب الشريك الجاري (2/1/2027، بطلب ZEKRI): الحساب فرعي، فلا يتوقف مصروفه الشخصي
const SUB = '7418406000019600003', AZ = '7418406000001453916';
await chartNow(`other/${SUB}/${CUR}/${encodeURIComponent('Amin – Loan')}?code=455-01A`); await others();
r = (await boss(`/api/admin/users/${uid}/access`)).d;
ok('حساب شريك صار تحته فرع: مصروفه الشخصي يعمل', !r.personal.stale && r.currents.some((a) => a.id === CUR) && (await amine('/api/m/box/expense/options')).d.personal === true, r.personal);
await chartNow('gone/' + SUB);
await setPay(uy, { current: AZ, advance: '7418406000001380296' }); await chartNow('gone/' + AZ); await others();
r = (await access(uy)).personal;
ok('وحساب شريك أُوقف في زوهو: لا مصروف شخصي، ويُقال للمدير', r.stale && (await yacine('/api/m/box/expense/options')).d.personal === false && (await mineP(77, {}, yacine)).s === 403, r);
await setPay(uy, { current: '' });

// ——— صفحة الموظف، وموظف جديد «يعمل مثل» (1/1/2027) ———
const allow = (id, what, on, who = boss) => who(`/api/admin/users/${id}/access`, { id: what, on });
r = await access(uy);
ok('صفحة الموظف: صناديقه وحساباته', r.boxes.filter((b) => b.owner === uy).map((b) => b.id).join() === BRA && r.accounts.filter((a) => a.on).length > 20, r);
ok('وهي للمدير وحده، ولا تُفتح منها حسابات المحاسبة', (await amine(`/api/admin/users/${uid}/access`)).s === 403 && (await allow(uid, DIGITAL, true, amine)).s === 403 && (await allow(uy, COGS, true)).s === 409 && (await allow(bid, OFFICE, false)).s === 400);
await allow(uy, OFFICE, false);
r = (await accounts()).accounts.find((a) => a.id === OFFICE);
ok('أُطفئ لواحد مما هو للجميع: يبقى لزملائه، والصفحتان تقولان الشيء نفسه', r.access === 'some' && !r.users.includes(uy) && r.users.includes(uid) && (await tryKind(yacine, OFFICE)).s === 403 && (await tryKind(amine, OFFICE)).s === 200, r);
await boss(acc(OFFICE), { access: 'closed' });
await allow(uy, OFFICE, true);
ok('ومغلق أُشعل لواحد: له وحده', (await accounts()).accounts.find((a) => a.id === OFFICE).users.join() === String(uy) && (await tryKind(yacine, OFFICE)).s === 200 && (await tryKind(amine, OFFICE)).s === 403);
await boss(`/api/admin/users/${uy}/section`, { section: 'vendors', on: true });
await boss(`/api/admin/users/${uy}/section`, { section: 'transfers', on: false });
const add = (o) => boss('/api/admin/users', { username: 'karim', display_name: 'كريم', role: 'rep', rep_code: 'KARIM', password: PW, ...o });
ok('موظف جديد: صندوق مع غيره أو دون فرع أو زميل غير موجود: لا يُنشأ', (await add({ like: uy, account: BOX, branch: 'ALGER' })).s === 409 && (await add({ account: NEWB })).s === 400 && (await add({ like: 9999 })).s === 400 && (await add({ account: SAFE, branch: 'ALGER' })).s === 400 && !(await boss('/api/admin/users')).d.users.some((u) => u.username === 'karim'));
await setPay(uy, { salary: true }); await setPay(uy, { current: '7418406000001453904', advance: '7418406000001380080' });
r = await add({ like: uy, account: NEWB, branch: 'EL EULMA' });
const uk = r.d.id, karim = await login('karim');
ok('يعمل مثل ياسين: أقسامه نفسها، ومعها الصندوق', r.s === 201 && (await secs(uk)).sort().join() === (await secs(uy)).sort().join() && (await secs(uk)).includes('vendors') && !(await secs(uk)).includes('transfers'), [r, await secs(uk)]);
ok('وحساباته', (await kindIds(karim)).includes(OFFICE));
r = await access(uk);
ok('والمصروف الشخصي ودفع الراتب لا يُنسخان', (await access(uy)).personal && (await access(uy)).salary && r.personal === null && r.salary === false && (await karim('/api/m/box/expense/options')).d.personal === false && (await karim('/api/m/box/expense/options')).d.salary === false);
r = await boxAt(NEWB);
ok('وصندوقه المغلق صار للعمل معه', r.kind === 'work' && r.owner === uk && (await access(uk)).branch === 'EL EULMA' && (await givable(amine)).includes(NEWB) && (await karim('/api/m/box/moves')).d.id === NEWB);
r = await add({ username: 'samir', display_name: 'سمير', rep_code: 'SAMIR' });
ok('ودون زميل: الأقسام المعتادة وحدها، واسم الدخول لا يتكرر', (await secs(r.d.id)).join() === 'cheques,transfers,customers' && (await add({ username: 'samir', rep_code: 'SAMIR2' })).s === 409);

// ——— انقطاع زوهو ———
await cut('all');
d1('execute', 'shikati', '--command', "DELETE FROM cache WHERE key NOT LIKE 'health:%'");
const p0 = await pushed();
await tick('14');
ok('انقطاع ساعة واحدة: لا إشعار', (await pushed()) === p0);
await tick('15'); await tick('16');
ok('ساعتان: إشعار واحد للمدير', (await pushed()) === p0 + 1, [sub, p0, await pushed()]);
ok('ويظهر في «الربط»', !(await boss('/api/admin/health')).d.zoho.ok);
await cut('off');

// ——— استعلامات القاعدة: كلاود فلير يوقف ما يتجاوز 50 في المرة ———
const most = await d1Max();
if (process.env.D1_MAX) console.log(most);
ok('المهمة الآلية بأجزائها الثلاثة دون 50 استعلاماً', ['cron:0', 'cron:5', 'cron:10'].every((k) => most[k] > 0 && most[k] < 50), most);
ok('وكل الصناديق دون 25', most['/api/m/box/list'] < 25, most['/api/m/box/list']);
ok('وكل طلب آخر دون 50', Object.values(most).every((n) => n < 50), Object.entries(most).filter(([, n]) => n >= 50));

end('نجح الفحص كله');
