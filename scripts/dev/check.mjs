// فحص سريع لأهم ما يعد به التطبيق، بالخادم الوهمي وقاعدة مؤقتة (npm run check). لا يصل إلى زوهو ولا إلى قاعدة العمل.
// ما يفحصه: لا دخول دون إذن، ولا عملية مرتين، ولا إعادة بعد انقطاع، ولا عملية معلّقة حين يُرفض الطلب،
// وإقفال الصندوق (الفرق وقراره وتذكير المساء)، ومطابقته في زوهو (مرة واحدة، والتراجع، والانقطاع)،
// وشاشات المدير («نشاط اليوم» و«السجل» و«الربط») وإشعار الانقطاع.
import { spawn, execFileSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes, randomUUID, createECDH } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const APP = 8797, MOCK = 8798, PW = 'TestPass123';
const B = `http://localhost:${APP}`, Z = `http://localhost:${MOCK}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midani-check-'));
const cli = 'node_modules/wrangler/wrangler-dist/cli.js';
const d1 = (...a) => execFileSync('node', [cli, 'd1', ...a, '--local', '--persist-to', dir], { stdio: 'pipe', env: { ...process.env, CI: '1' } }).toString();
const kids = [];
const stop = () => { for (const k of kids) { try { process.kill(-k.pid); } catch { /* توقف وحده */ } } fs.rmSync(dir, { recursive: true, force: true }); };
process.on('exit', stop);
process.on('SIGINT', () => process.exit(130));

let bad = 0, n = 0;
const ok = (name, cond, got) => { n++; if (!cond) { bad++; console.log('✗ ' + name, got === undefined ? '' : JSON.stringify(got).slice(0, 300)); } else console.log('✓ ' + name); };

// ——— التشغيل ———
d1('migrations', 'apply', 'shikati');
const salt = randomBytes(16);
d1('execute', 'shikati', '--command', `INSERT INTO users (username, display_name, role, pw_hash, pw_salt, pw_iter) VALUES ('admin1', 'المدير', 'admin', '${pbkdf2Sync(PW, salt, 100000, 32, 'sha256').toString('base64')}', '${salt.toString('base64')}', 100000)`);
const vars = fs.readFileSync(new URL('./dev.vars.mock', import.meta.url), 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l))
  .map((l) => l.replace(/"/g, '').replace('8788', String(MOCK)).replace('=', ':'));
kids.push(spawn('node', [new URL('./mock-zoho.mjs', import.meta.url).pathname], { env: { ...process.env, MOCK_PORT: String(MOCK) }, stdio: 'ignore', detached: true }));
kids.push(spawn('node', [cli, 'dev', '--port', String(APP), '--inspector-port', String(APP + 2), '--test-scheduled', '--persist-to', dir, ...vars.flatMap((v) => ['--var', v])], { stdio: 'ignore', detached: true }));
let up = false;
for (let i = 0; i < 60 && !up; i++) { up = await fetch(B + '/login').then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 500)); }
if (!up) { console.log('✗ لم يعمل الخادم'); process.exit(1); }

const raw = (p, o = {}) => fetch(B + p, { ...o, headers: { origin: B, 'content-type': 'application/json', ...o.headers } });
const login = async (username) => {
  const r = await raw('/api/login', { method: 'POST', body: JSON.stringify({ username, password: PW }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (p, body) => { const q = await raw(p, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { cookie } }); return { s: q.status, d: await q.json().catch(() => null) }; };
};
const log = async (w) => (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith(w)).length;
const cut = (how) => fetch(`${Z}/__cut/${how}`);

const boss = await login('admin1');
for (const [username, display_name, rep_code] of [['amine', 'أمين', 'AMINE'], ['yacine', 'ياسين', 'YACINE']]) await boss('/api/admin/users', { username, display_name, role: 'rep', rep_code, password: PW });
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
const tick = async (h) => { await fetch(`${B}/cdn-cgi/handler/scheduled?time=${Date.parse(`${today}T${h}:00:00Z`)}`); };
const pushed = async () => (await (await fetch(Z + '/__push')).json()).length;
await tick('13');
r = (await boss('/api/admin/health')).d;
ok('الربط سليم والمهمة عملت', r.zoho.ok && !!r.cron.at, r);
// ——— إقفال الصندوق ———
const BOX = '7418406000000000361', ZAK = '7418406000000260460';
const users = (await boss('/api/admin/users')).d.users;
const uy = users.find((u) => u.username === 'yacine').id;
for (const [id, account] of [[uid, BOX], [uy, ZAK]]) { await boss(`/api/admin/users/${id}/box`, { account }); await boss(`/api/admin/users/${id}/section`, { section: 'box', on: true }); }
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
ok('أنواع المصروف بأسماء زوهو', r.kinds.length === 19 && cars.length === 13 && ![...r.kinds, ...cars].some((k) => ARABIC.test(k.title + (k.hint || ''))), r.kinds);
ok('السيارة لازمة لحسابات السيارات', (await amine('/api/m/box/expense/preview', { kind: 'vehicle', amount: 100, note: 'وقود' })).s === 400);
r = await amine('/api/m/box/expense/preview', { kind: 'vehicle', car: 'geely-fuel', amount: 100, note: 'وقود' });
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
ok('المدير لا يُقفل صندوق موظف', (await boss('/api/m/box/close', { request_id: randomUUID(), counted: 1 })).s === 403);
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
ok('والسبب دون الفرق نفسه لا يكفي', (await shut(186500, { reason: 'فكة ناقصة', seen: -500 })).d.state === 'gap');
r = (await shut(186500, { reason: 'فكة ناقصة', seen: -1000 })).d;
ok('مع السبب يُقفل، ويصل المدير إشعار', r.state === 'diff' && (await pushedTo('boss')) === b0 + 1, r);
const gap = (await boss('/api/m/box/list')).d.gaps[0];
ok('الموظف لا يقبل فرق نفسه', (await amine('/api/m/box/close/decide', { id: gap.id, action: 'accept' })).s === 403);
ok('المدير يقبله مرة واحدة', (await boss('/api/m/box/close/decide', { id: gap.id, action: 'accept' })).s === 200 && (await boss('/api/m/box/close/decide', { id: gap.id, action: 'accept' })).s === 409);
ok('ويتراجع عن قبوله فيعود السؤال', (await boss('/api/m/box/close/decide', { id: gap.id, action: 'unaccept' })).s === 200 && (await boss('/api/m/box/list')).d.gaps[0]?.id === gap.id && (await boss('/api/m/box/close/decide', { id: gap.id, action: 'accept' })).s === 200);
r = (await shut(186500)).d;
ok('والمقبول يُحسب في الإقفال القادم', r.state === 'match' && (await state()).last.carry === -1000, r);
ok('ويزول حين يطابق زوهو نفسه', (await shut(187500)).d.state === 'match' && (await state()).last.carry === 0);
await shut(180000); r = (await shut(187500)).d;
ok('من غيّر عدّه بعد أن رأى الفرق: يعرف المدير', (await state()).last.first === 180000, r);
await shut(186000, { reason: 'لا أعرف', seen: -1500 });
await boss('/api/m/box/close/decide', { id: (await boss('/api/m/box/list')).d.gaps[0].id, action: 'recount' });
ok('طلب إعادة العدّ يصل الموظف', (await state()).state === 'recount' && (await amine('/api/m/box/close/count')).d.n === 1);
ok('ولا كتابة في زوهو إلا التسليم نفسه', w1 === w0 && (await writes()) === w1 + 1, [w0, w1, await writes()]);

// ——— تحويل المدير بين صندوق وحساب آخر ———
const SAFE = '7418406000000811491', DRAW = '7418406000001453876', CPA = '7418406000000261410';
const pay = (o, who = boss) => who('/api/m/box/handover', { request_id: randomUUID(), from: SAFE, to: DRAW, amount: 100000, ...o });
const safeNow = async () => (await boss('/api/m/box/list')).d.boxes.find((b) => b.id === SAFE).balance;
const f0 = await log('FUND'), s0 = await safeNow();
ok('الحسابات الأخرى للمدير وحده', (await boss('/api/m/box/handover/boxes')).d.accounts.length === 33 && !(await amine('/api/m/box/handover/boxes')).d.accounts);
ok('والموظف لا يحوّل إليها', (await pay({}, amine)).s === 400 && (await log('FUND')) === f0);
ok('بين حسابين آخرين، أو إلى حساب خارج القائمة، أو فوق الرصيد: مرفوض', (await pay({ from: CPA })).s === 400 && (await pay({ to: '7418406000000000388' })).s === 400 && (await pay({ amount: 9e8 })).s === 409 && (await log('FUND')) === f0);
const twice = { request_id: randomUUID() };
r = await Promise.all([pay(twice), pay(twice), pay(twice)]);
ok('ثلاث لمسات: تحويل واحد، وينقص الصندوق', r.some((x) => x.s === 200) && (await log('FUND')) === f0 + 1 && (await safeNow()) === s0 - 100000, r);
const moved = (await boss('/api/m/box/handovers')).d.handovers.find((h) => h.account);
ok('ويُحذف فيعود المبلغ', moved?.remove && (await boss('/api/m/box/handovers/undo', { id: moved.id })).s === 200 && (await safeNow()) === s0, moved);
ok('ومن بنك إلى الخزنة', (await pay({ from: CPA, to: SAFE, amount: 50000 })).s === 200 && (await safeNow()) === s0 + 50000);
ok('المنقطع لا يُعاد، ويظهر في «التحقق»', (await pay({ amount: 4444 })).s === 504 && (await pay({ amount: 4444 })).s === 409 && (await log('FUND')) === f0 + 3 && JSON.stringify((await boss('/api/admin/stuck')).d).includes('Drawings – Zakaria'));

// ——— صندوق المدير نفسه ———
const OWN = '7418406000002900904';
const bid = users.find((u) => u.role === 'admin').id;
const link = (account) => boss(`/api/admin/users/${bid}/box`, { account });
const spend = (o = {}) => boss('/api/m/box/expense', { request_id: randomUUID(), kind: 'goods', amount: 4000, note: 'نقل بضاعة', ...o });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const own = async () => (await boss('/api/m/box/list')).d.boxes.find((b) => b.id === OWN).balance;
let posts = await writes();
ok('المدير بلا صندوق مربوط: لا قبض ولا مصروف', (await boss('/api/m/box/list')).d.mine === '' && (await spend()).s === 409 && (await writes()) === posts);
await link(OWN);
ok('وبعد الربط يظهر صندوقه', (await boss('/api/m/box/list')).d.mine === OWN && (await boss('/api/m/box/expense/options')).d.limit === null);
await pay({ from: SAFE, to: OWN, amount: 100000 });
posts = await writes();
ok('مصروفه لا يتجاوز رصيده، والوصل إجباري فوق 5,000', (await spend({ amount: 100001, image: PNG })).s === 409 && (await spend({ amount: 6000 })).s === 400 && (await writes()) === posts);
const once = { request_id: randomUUID(), amount: 30000, image: PNG };
r = await Promise.all([spend(once), spend(once), spend(once)]);
ok('فوق 20,000 يُسجَّل فوراً، ومرة واحدة', r.some((x) => x.d?.state === 'done') && (await own()) === 70000, r);
ok('والموظف ينتظر الموافقة كما كان', (await amine('/api/m/box/expense/preview', { kind: 'goods', amount: 30000, note: 'نقل بضاعة' })).d?.approval === true);
r = await boss('/api/m/box/receipt', { request_id: randomUUID(), customer_id: '7418400000100001', amount: 1500, location: 'EL EULMA' });
ok('ويقبض في صندوقه', r.s === 200 && (await own()) === 71500, r);
ok('ويحذف القبض والمصروف', (await boss('/api/m/box/receipts/undo', { payment_id: r.d.payment_id })).s === 200 && (await boss('/api/m/box/expenses/undo', { id: once.request_id })).s === 200 && (await own()) === 100000);
await pay({ from: OWN, to: SAFE, amount: 100000 }); await link('');

// ——— المطابقة في زوهو ———
const recs = async (b = BOX) => (await fetch(`${Z}/__recs/${b}`)).json();
const next = (how) => fetch(`${Z}/__rec/${how}`);
const sync = (who = amine, box) => who('/api/m/box/close/zoho', { action: 'sync', box });
const undoRec = (who = boss) => who('/api/m/box/close/zoho', { action: 'undo', box: BOX });
const zs = async () => (await state()).zoho.state;
// ما انقطع رده: يُعامل كأنه مضت عليه دقائق
const older = () => d1('execute', 'shikati', '--command', "UPDATE box_reconciliations SET started_at = datetime('now', '-10 minutes') WHERE state IN ('pending', 'unknown')");
const old = (await recs())[0];
ok('لا مطابقة مع فرق ولا طلب إعادة عدّ', (await sync()).d.zoho.state === null && (await log('REC ')) === 0);
await shut(187500);
ok('العدّ المطابق ينتظر مطابقته', (await zs()) === 'todo');
await Promise.all([sync(), sync(), sync()]);
r = await recs();
ok('ثلاثة طلبات: مطابقة واحدة مكتملة حتى اليوم', (await log('REC ')) === 2 && r.length === 2 && r[0].status === 'reconciled' && r[0].end_date === today && r[0].closing === 187500 && r[0].start_date > old.end_date && r[0].ids === 4 && (await zs()) === 'done', r);
await tick('13'); await sync(); await sync(boss, BOX);
ok('ولا تتكرر من المهمة ولا من المدير', (await log('REC ')) === 2);
r = await boss('/api/m/box/handovers/undo', { id: ho.id });
ok('حركة مطابَقة لا تُحذف', r.s === 409 && /المطابقة/.test(r.d.error), r);
await shut(187500); await sync();
ok('عدّ ثانٍ بالمبلغ نفسه: لا كتابة', (await log('REC ')) === 2 && (await zs()) === 'covered');
await shut(187000, { reason: 'نقصت فكة', seen: -500 });
r = await recs();
ok('عدّ جديد بفرق يلغي مطابقة يومه', r.length === 1 && r[0].reconciliation_id === old.reconciliation_id && (await state()).zoho.live === null, r);
await shut(187500); await next('refuse'); await sync();
ok('رفض زوهو: يبقى الإقفال، ولا يعيد الموظف', (await state()).state === 'match' && (await zs()) === 'failed' && (await sync()).d.zoho.state === 'failed' && (await recs()).length === 1);
await next('refuse-put'); await sync(boss, BOX);
ok('رفض الإقفال: لا تبقى مسودة', (await recs()).length === 1 && (await zs()) === 'failed');
await next('scope'); r = (await sync(boss, BOX)).d; await next('off');
ok('رمز دون الصلاحية: يقوله للمدير', r.zoho.state === 'failed' && /تجديد/.test(r.zoho.message), r);
await next('cut-put'); await sync(boss, BOX);
const w2 = await log('REC ');
await sync(boss, BOX); await tick('13');
ok('انقطع الرد: بانتظار التحقق ولا يُعاد', (await zs()) === 'unknown' && (await log('REC ')) === w2 && (await boss('/api/admin/stuck')).d.items.some((x) => x.kind === 'box_reconcile'));
older(); await tick('13');
ok('ثم يعرف بالقراءة أنها تمّت', (await zs()) === 'done' && (await log('REC ')) === w2, [(await state()).zoho, w2, await log('REC ')]);
ok('التراجع للمدير وحده', (await undoRec(amine)).s === 403 && (await recs()).length === 2);
await next('cut-delete');
ok('تراجع انقطع رده: لا يُعاد', (await undoRec()).s === 504 && (await undoRec()).s === 409);
older(); await sync();
ok('ثم يعرف أنه تمّ', (await zs()) === 'undone' && (await recs()).length === 1, [(await state()).zoho, await recs()]);
await tick('13');
ok('وما تراجع عنه المدير لا يعود وحده', (await recs()).length === 1 && (await undoRec()).s === 409);
await next('cut-post'); await sync(boss, BOX); older(); await sync(boss, BOX);
r = await recs();
ok('مسودة بقيت بعد انقطاع: تُحذف ثم تُطابَق من جديد', r.length === 2 && r[0].status === 'reconciled' && (await zs()) === 'done', r);
r = await boss('/api/m/box/close/decide', { id: (await state()).last.id, action: 'recount' });
ok('طلب إعادة عدّ مطابق يلغي مطابقته', r.s === 200 && !r.d.warning && (await recs()).length === 1 && (await state()).state === 'recount', r);
await amine('/api/m/box/handover', { request_id: randomUUID(), to: ZAK, amount: 500 }); await shut(187000);
await sync();
ok('تسليم لم يُؤكَّد: تنتظر', (await zs()) === 'waits' && (await recs()).length === 1);
await yacine('/api/m/box/handovers/act', { id: (await yacine('/api/m/box/handovers')).d.handovers.find((h) => h.accept).id, action: 'accept' });
await tick('13');
r = await recs();
ok('وبعد التأكيد تكملها المهمة وحدها', r.length === 2 && r[0].closing === 187000 && (await zs()) === 'done', r);
await boss(`/api/admin/users/${uy}/box`, { account: '7418406000006154296' });
await yacine('/api/m/box/close', { request_id: randomUUID(), counted: 10000 });
r = (await sync(yacine)).d;
ok('صندوق بلا نقطة بداية: لا يُطابَق', r.zoho.state === 'failed' && /يبدأ/.test(r.zoho.message) && (await recs('7418406000006154296')).length === 0, r);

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

console.log(bad ? `فشل ${bad} من ${n}` : `نجح الفحص كله: ${n}`);
process.exit(bad ? 1 : 0);
