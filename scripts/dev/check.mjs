// فحص سريع لأهم ما يعد به التطبيق، بالخادم الوهمي وقاعدة مؤقتة (npm run check). لا يصل إلى زوهو ولا إلى قاعدة العمل.
// ما يفحصه: لا دخول دون إذن، ولا عملية مرتين، ولا إعادة بعد انقطاع، ولا عملية معلّقة حين يُرفض الطلب،
// وإقفال الصندوق (الفرق وقراره وتذكير المساء، دون أي كتابة في زوهو)،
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
ok('المدير يقبله مرة واحدة', (await boss('/api/m/box/close/decide', { id: gap.id, action: 'accept' })).s === 200 && (await boss('/api/m/box/close/decide', { id: gap.id, action: 'recount' })).s === 409);
r = (await shut(186500)).d;
ok('والمقبول يُحسب في الإقفال القادم', r.state === 'match' && (await state()).last.carry === -1000, r);
ok('ويزول حين يطابق زوهو نفسه', (await shut(187500)).d.state === 'match' && (await state()).last.carry === 0);
await shut(180000); r = (await shut(187500)).d;
ok('من غيّر عدّه بعد أن رأى الفرق: يعرف المدير', (await state()).last.first === 180000, r);
await shut(186000, { reason: 'لا أعرف', seen: -1500 });
await boss('/api/m/box/close/decide', { id: (await boss('/api/m/box/list')).d.gaps[0].id, action: 'recount' });
ok('طلب إعادة العدّ يصل الموظف', (await state()).state === 'recount' && (await amine('/api/m/box/close/count')).d.n === 1);
ok('ولا كتابة في زوهو إلا التسليم نفسه', w1 === w0 && (await writes()) === w1 + 1, [w0, w1, await writes()]);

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
