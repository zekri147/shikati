// فحص الشاشات في متصفح حقيقي (npm run check:screens، وجزء من npm run check)، بالخادم الوهمي وقاعدة مؤقتة.
// يمشي في التطبيق من الرئيسية ويفتح كل رابط يجده، بحساب المدير وبحساب الموظف، فتدخل أي شاشة جديدة وحدها.
// في كل شاشة: لا خطأ في الشيفرة، ولا طلب فاشل، ولا شاشة فارغة أو معطّلة، ولا شيء يخرج عن عرض الهاتف الصغير.
// ثم ضمانات النموذج: ما كُتب يبقى حتى يُسجَّل، وما انقطع رده لا يعود، وآخر الزبائن.
// ثم العمليات على المحدد: الإيداع والتسليم والتحصيل.
import { createRequire } from 'node:module';
import { boot, counter, PW } from './boot.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('✗ لا متصفح للفحص: يحتاج Playwright. لم تُفحص الشاشات.'); process.exit(1); }

const { ok, end } = counter();
const { B, Z, boss, d1 } = await boot(8793, 8794);
// موظفان بكل الأقسام: أمين للجولة والمسودات، وياسين للتسجيل، حتى لا يغيّر أحدهما ما يراه الآخر
const users = (await boss('/api/admin/users')).d.users;
for (const [name, account] of [['amine', '7418406000000000361'], ['yacine', '7418406000000260460']]) {
  const { id } = users.find((u) => u.username === name);
  await boss('/api/admin/boxes/' + account, { kind: 'work', owner: id, branch: 'EL EULMA' });
  for (const section of ['cheques', 'transfers', 'customers', 'vendors', 'box']) await boss(`/api/admin/users/${id}/section`, { section, on: true });
}

// ولأمين مصروف شخصي، ويدفع راتب سمير
const pay = (body) => boss(`/api/admin/users/${users.find((u) => u.username === 'amine').id}/pay`, body);
await pay({ current: '7418406000001453651', advance: '7418406000001380096' }); await pay({ salary: true });

// وصندوق المدير نفسه، وفيه نقد
const OWN = '7418406000004604696';
await boss('/api/admin/boxes/' + OWN, { kind: 'work', owner: users.find((u) => u.username === 'admin1').id, branch: 'EL EULMA' });
await boss('/api/m/box/handover', { request_id: crypto.randomUUID(), from: '7418406000000811491', to: OWN, amount: 90000 });

const browser = await chromium.launch();
const SMALL = { width: 360, height: 740 };
async function open(username) {
  const c = await browser.newContext({ viewport: SMALL, serviceWorkers: 'block', reducedMotion: 'reduce' });
  // بطاقات أول دخول (الترحيب والبصمة والإشعارات) تغطي الشاشة
  await c.addInitScript(() => { for (const k of ['welcome-seen', 'passkey-asked', 'notify-asked']) localStorage.setItem('shikati-' + k, '1'); });
  const p = await c.newPage();
  p.setDefaultTimeout(8000);
  watch(p);
  await p.goto(B + '/login');
  await signIn(p, username);
  return { c, p };
}
async function signIn(p, username) {
  await p.fill('#username', username); await p.fill('#password', PW); await p.click('#login-btn');
  await p.waitForURL((u) => u.pathname === '/'); await p.waitForSelector('main h1');
}
// الانتقال نفسه: يُنتظر حتى يصل خبره إلى التطبيق وتُرسم الشاشة، وإلا فُحصت الشاشة السابقة
const go = (p, h) => p.evaluate((x) => new Promise((done) => {
  const drawn = () => requestAnimationFrame(() => requestAnimationFrame(() => done()));
  if (location.hash === x) { drawn(); return; }
  addEventListener('hashchange', () => setTimeout(drawn, 0), { once: true });
  location.hash = x;
}), h);
// networkidle وحده يصدق مرة واحدة بعد فتح الصفحة، ولا ينتظر ما يطلبه التطبيق بعدها: تُعدّ الطلبات الجارية، ولا ينتظر المعلّق منها أكثر من 5 ثوانٍ
const running = new WeakMap();
function watch(p) {
  const now = new Set(); running.set(p, now);
  p.on('request', (r) => now.add(r));
  for (const e of ['requestfinished', 'requestfailed']) p.on(e, (r) => now.delete(r));
}
const quiet = async (p) => { const now = running.get(p), end = Date.now() + 5000; for (let calm = 0; now && calm < 3 && Date.now() < end; calm = now.size ? 0 : calm + 1) await new Promise((ok) => setTimeout(ok, 25)); };
const settle = async (p) => { await p.waitForLoadState('networkidle'); await quiet(p); await p.waitForFunction(() => !document.querySelector('main [class*="animate-pulse"]')); };

// ——— افتتاحية الشعار: تظهر وتذهب وحدها، ولا تتكرر، واللمسة تتخطاها ولا تصل إلى ما تحتها ———
async function intro() {
  const on = (p) => p.evaluate(() => document.documentElement.classList.contains('intro') && getComputedStyle(document.getElementById('intro')).display === 'block');
  const gone = (p, ms) => p.waitForFunction(() => getComputedStyle(document.getElementById('intro')).display === 'none', null, { timeout: ms }).then(() => true, () => false);
  const fresh = async () => { const c = await browser.newContext({ viewport: SMALL, serviceWorkers: 'block' }); const p = await c.newPage(); const errors = []; p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); await p.goto(B + '/login'); return { c, p, errors }; };
  const a = await fresh();
  ok('الافتتاحية: تظهر عند الفتح', await on(a.p));
  ok('وتذهب وحدها قبل 4 ثوانٍ', await gone(a.p, 4000) && !a.errors.length, a.errors);
  await a.p.reload();
  ok('ولا تتكرر بين الصفحات', !(await on(a.p)));
  await a.c.close();
  const b = await fresh();
  const at = await b.p.locator('#login-btn').boundingBox();
  await b.p.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  ok('واللمسة تتخطاها ولا تضغط ما تحتها', await gone(b.p, 1000) && (await b.p.locator('form [role=alert]').innerText()).trim() === '');
  await b.c.close();
}

// ——— كل الشاشات ———
// الصفحات المتشابهة (الشيكات مثلاً) يكفي منها اثنتان
const shape = (h) => h.replace(/\d{6,}/g, '*').replace(/(cheques\/by\/).+/, '$1*');
async function walk(username, must) {
  const { c, p } = await open(username);
  let trouble = [];
  p.on('pageerror', (e) => trouble.push('خطأ: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) trouble.push('المتصفح: ' + m.text()); });
  p.on('response', (r) => { if (r.status() >= 400) trouble.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  const todo = ['#home'], seen = new Set(todo), times = {}, wrong = {};
  while (todo.length) {
    const h = todo.shift();
    trouble = [];
    try {
      await go(p, h);
      await settle(p);
      const at = await p.evaluate(() => decodeURIComponent(location.hash));
      if (at !== h) trouble.push('تحوّلت إلى ' + at);
    } catch (e) { trouble.push('لم تكتمل: ' + e.message.split('\n')[0]); }
    const s = await p.evaluate(() => ({
      text: document.querySelector('main')?.innerText.trim().length || 0,
      broken: /تعطّلت هذه الشاشة/.test(document.body.innerText),
      wide: [...document.querySelectorAll('main *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1) && !e.closest('.sr-only, [class*="overflow-"]'); }).slice(0, 2).map((e) => e.tagName + ' ' + (e.textContent || '').trim().slice(0, 40)),
      links: [...document.querySelectorAll('main a[href^="#"]')].map((a) => decodeURIComponent(a.getAttribute('href'))),
    }));
    // ما يُفتح بلمس السطر لا برابط: صفحة الشيك والزبون وشيك المورد. وفي قوائم التحديد اللمس يحدّد
    const row = p.locator('main li:not([data-selectable]) [data-vt="cust"]').first();
    if (await row.count()) {
      await row.click().catch((e) => trouble.push('سطر لا يُلمس: ' + e.message.split('\n')[0]));
      await p.waitForTimeout(100);
      s.links.push(await p.evaluate(() => decodeURIComponent(location.hash)));
    }
    if (s.text < 20) trouble.push('فارغة');
    if (s.broken) trouble.push('معطّلة');
    if (s.wide.length) trouble.push('خارج العرض: ' + s.wide.join(' | '));
    if (trouble.length) wrong[h] = trouble;
    for (const l of s.links) {
      const k = shape(l);
      if (seen.has(l) || (times[k] || 0) >= 2) continue;
      seen.add(l); times[k] = (times[k] || 0) + 1; todo.push(l);
    }
  }
  if (process.env.SHOW) console.log(username, [...seen].join(' '));
  const lost = must.filter((h) => !seen.has(h));
  ok(`${username}: فُتحت ${seen.size} شاشة دون خطأ`, !Object.keys(wrong).length, wrong);
  // إن ضاع الطريق إلى شاشة مهمة يفشل الفحص، ولا يمرّ لأنه لم يرها
  ok(`${username}: كل العمليات يوصل إليها رابط`, !lost.length, lost);
  await c.close();
}

// ——— ما كُتب لا يضيع، ولا يُسجَّل مرتين ———
const REG = '#cheques/new';
const field = (p, name) => p.locator(`main [data-field="${name}"] input`);
const jump = async (p, h) => { await go(p, h); await settle(p); };
async function fill(p, number, name = 'COMINOX') {
  await field(p, 'المبلغ').fill('25000'); await field(p, 'رقم الشيك').fill(number);
  if (name) { await field(p, 'الزبون').fill(name); await p.locator('main [data-field="الزبون"] li button').first().click(); }
  await p.locator('main [data-field="الموقع"]').getByText('العلمة').click();
}
const send = async (p) => { await p.locator('.formbar button').click(); await p.locator('[role=dialog]').getByRole('button', { name: 'تسجيل الشيك', exact: true }).click(); };
const value = async (p) => { await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p); return [await field(p, 'المبلغ').inputValue(), await field(p, 'رقم الشيك').inputValue()].join('/'); };

async function drafts() {
  const { c, p } = await open('amine');
  const photo = new URL('./cheque-sample.jpg', import.meta.url).pathname;
  await jump(p, REG);
  ok('نموذج جديد: فارغ بلا سؤال', (await value(p)) === '/' && !(await p.locator('[data-draft]').count()));
  await p.locator('main input[type=file]').last().setInputFiles(photo);
  await p.waitForSelector('main img[alt="صورة الشيك"]'); await settle(p);
  await fill(p, '4300001');
  await jump(p, '#cheques'); await jump(p, REG);
  await p.waitForSelector('main img[alt="صورة الشيك"]');
  ok('رجع قبل التسجيل: عاد ما كتبه مع الزبون والصورة', (await value(p)) === '25000/4300001' && !(await field(p, 'الزبون').count()) && (await p.locator('[data-draft]').count()) === 1);
  await p.reload();
  ok('وبعد إعادة التحميل', (await value(p)) === '25000/4300001');
  // انتهت الجلسة وهو في النموذج
  await c.clearCookies();
  await p.locator('.formbar button').click();
  await p.waitForURL((u) => u.pathname === '/login');
  await signIn(p, 'amine');
  ok('وبعد انتهاء الجلسة: يعود إلى النموذج نفسه', (await value(p)) === '25000/4300001' && p.url().endsWith(REG), p.url());
  await p.locator('[data-draft] button').click();
  ok('«ابدأ من جديد» يفرغه', (await value(p)) === '/' && !(await p.locator('main img[alt="صورة الشيك"]').count()));

  await fill(p, '4300007'); await send(p);
  await p.locator('[role=dialog] [role=alert]').waitFor();
  await p.reload();
  ok('زوهو رفض: يبقى ما كتبه ليصحّحه', (await value(p)) === '25000/4300007', await value(p));
  await field(p, 'رقم الشيك').fill('4300004'); await send(p);
  await p.locator('[role=dialog]').getByRole('button', { name: 'إغلاق', exact: true }).waitFor();
  await p.reload();
  ok('انقطع الرد: لا يعود النموذج مملوءاً', (await value(p)) === '/' && !(await p.locator('[data-draft]').count()), await value(p));
  // أُغلق التطبيق والطلب في الطريق: كأنه لم يصل جواب أبداً
  await fill(p, '4300011');
  await p.route('**/api/m/cheques/register', () => { /* معلّق */ });
  await send(p); await p.waitForTimeout(300);
  await p.unroute('**/api/m/cheques/register'); await p.reload();
  ok('أُغلق التطبيق في وسط الإرسال: لا يعود النموذج مملوءاً', (await value(p)) === '/', await value(p));

  ok('لا أسماء قبل أول تسجيل', !(await p.locator('main [aria-label="آخر الزبائن"]').count()));
  await fill(p, '4300021'); await send(p);
  const wa = async () => { const u = new URL(await p.locator('[data-recorded] a').getAttribute('href')); return [u.host + u.pathname, u.searchParams.get('text')]; };
  const [d, m, y] = [new Date().getDate(), new Date().getMonth() + 1, new Date().getFullYear()].map((x) => String(x).padStart(2, '0'));
  const got = await wa();
  ok('الوصل: رقم الزبون والنص المعتمد', got.join('|') === `wa.me/213550123456|السلام عليكم، استلمنا منكم اليوم ${d}/${m}/${y} شيكاً رقم 4300021 بمبلغ 25,000 دج. شكراً لكم. شركة إيلوناك.`, got);
  await p.getByRole('button', { name: 'سجّل شيكاً آخر لنفس الزبون' }).click();
  await p.waitForFunction(() => !document.querySelector('[role=dialog]') && document.querySelector('main [data-field="المبلغ"] input')?.value === '').catch(() => { /* يفشل السطر التالي */ });
  ok('شيك آخر لنفس الزبون: زبونه وموقعه وحدهما', (await value(p)) === '/' && !(await field(p, 'الزبون').count()) && await p.locator('main section').getByText('COMINOX').isVisible()
    && (await p.locator('.formbar').innerText()).includes('ينقص: المبلغ، رقم الشيك\n') && !(await p.locator('[data-draft]').count()), await p.locator('.formbar').innerText());
  await field(p, 'المبلغ').fill('31000'); await field(p, 'رقم الشيك').fill('4300022');
  const made = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => /^CREATE .*أمين/.test(l)).length;
  const n = await made();
  await send(p); await p.locator('[data-recorded]').waitFor();
  ok('ويُسجَّل مرة واحدة', (await made()) === n + 1);
  // زر الرجوع في الهاتف وهو على بطاقة النجاح: إلى صفحة الشيك، لا إلى نموذج سُجّل
  await p.goBack();
  await p.waitForURL(/cheques\/c\/\d+/);
  ok('سُجّل: يفتح صفحته', true);
  await jump(p, REG);
  ok('والنموذج بعده فارغ', (await value(p)) === '/' && !(await p.locator('[data-draft]').count()));
  await p.locator('main [aria-label="آخر الزبائن"] button').first().click();
  ok('وزبونه بلمسة واحدة', await p.locator('main section').getByText('COMINOX').isVisible() && !(await field(p, 'الزبون').count()));
  // مستخدم آخر على الهاتف نفسه
  await field(p, 'المبلغ').fill('999');
  await c.clearCookies(); await p.goto(B + '/login'); await signIn(p, 'admin1'); await jump(p, REG);
  ok('مستخدم آخر على الهاتف: لا يرى شيئاً مما كُتب', (await value(p)) === '/' && !(await p.locator('main [aria-label="آخر الزبائن"]').count()));
  await c.close();
}

// ——— النماذج السبعة: لمسة مزدوجة على زر البطاقة، وكتابة واحدة في زوهو، ثم نموذج فارغ ———
const wrote = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => /^(CREATE|FUND|EXPENSE|POST|VENDORPAY) .*ياسين/.test(l)).map((l) => l.split(' ')[0]);
async function forms() {
  const { c, p } = await open('yacine');
  const photo = new URL('./cheque-sample.jpg', import.meta.url).pathname;
  const type = (name, v) => field(p, name).fill(v);
  const party = async (name, q) => { await type(name, q); await p.locator(`main [data-field="${name}"] li button`).first().click(); };
  const pick = async (name) => { await p.locator(`[data-pick="${name}"]`).click(); await p.locator('[role=dialog] ul button, [role=dialog] [role=option], [role=dialog] button').filter({ hasNotText: 'إغلاق' }).first().click(); };
  const side = (name, n = 0) => p.locator(`main [data-field="${name}"] button`).nth(n).click();
  const shoot = async () => { await p.locator('main input[type=file]').last().setInputFiles(photo); await p.getByText('راجعها مع الصورة').waitFor(); };
  // العملية: عنوانها، وملؤها، وما يُكتب في زوهو بالضبط (التسليم بين موظفين لا يُكتب قبل التأكيد)، وهل بعدها وصل
  const all = {
    'وصلني شيك': ['#cheques/new', async () => { await fill(p, '4400001'); }, 'CREATE', true],
    'وصلني تحويل': ['#cheques/transfer', async () => { await shoot(); await type('المبلغ', '1200'); await field(p, 'المرجع').fill('REF-1'); await party('الزبون', 'COMINOX'); await side('إلى بنك'); await side('الموقع'); }, 'CREATE POST'],
    'شيك لمورد': ['#cheques/out/new', async () => { await type('المبلغ', '1300'); await type('رقم الشيك', '4400002'); await party('المورد', 'COMINOX'); await side('الموقع'); }, 'VENDORPAY'],
    'تحويل لمورد': ['#cheques/out/transfer', async () => { await shoot(); await type('المبلغ', '1400'); await party('المورد', 'COMINOX'); await side('من بنك'); await side('الموقع'); }, 'VENDORPAY'],
    'ضرائب أو كناس': ['#cheques/out/duty', async () => { await type('المبلغ', '1500'); await type('رقم الشيك', '4400003'); await pick('النوع'); await side('البنك'); }, 'EXPENSE'],
    'قبضت': ['#box/in', async () => { await party('الزبون', 'COMINOX'); await type('المبلغ', '1600'); await side('الموقع'); }, 'CREATE', true],
    'صرفت': ['#box/spend', async () => { await pick('النوع'); await type('المبلغ', '1700'); await type('الوصف', 'نقل السلعة'); }, 'EXPENSE'],
    'سلّمت نقداً': ['#box/give', async () => { await pick('المستلم'); await type('المبلغ', '1800'); }, ''],
  };
  for (const [name, [h, run, writes, receipt]] of Object.entries(all)) {
    let step = 'الملء';
    try {
      await go(p, h); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
      await run();
      const before = (await wrote()).length;
      step = 'المعاينة'; await p.locator('.formbar button').click();
      const b = p.locator('[role=dialog] button').filter({ hasNotText: 'رجوع للتعديل' }).last();
      await b.waitFor(); await b.dblclick();
      step = 'التسجيل'; if (receipt) { step = 'الوصل'; await p.locator('[data-recorded]').getByRole('button', { name: 'تم', exact: true }).click(); }
      await p.waitForFunction((x) => location.hash !== x, h); await settle(p);
      const made = (await wrote()).slice(before);
      step = 'النموذج بعده'; await go(p, h); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
      ok(`${name}: لمستان وتسجيل واحد، والنموذج بعده فارغ`, made.join(' ') === writes && (await field(p, 'المبلغ').inputValue()) === '' && !(await p.locator('[data-draft]').count()), made);
    } catch (e) { ok(`${name}: ${step}`, false, [e.message.split('\n')[0], await p.locator('.formbar').innerText().catch(() => ''), await p.locator('[role=dialog]').innerText().catch(() => '')]); await p.reload(); }
  }
  await c.close();
}

// ——— المصروف الشخصي: أول الأنواع عند أمين، بلا صورة، ولمستان وتحويل واحد. ولا يراه ياسين ———
async function personal() {
  const { c, p } = await open('amine');
  const kinds = async (q) => { await go(q, '#box/spend'); await q.waitForSelector('main [data-field="المبلغ"] input'); await settle(q); await q.locator('[data-pick="النوع"]').click(); return q.locator('[role=dialog]').getByText('مصروفي الشخصي'); };
  await (await kinds(p)).click();
  await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(p, 'المبلغ').fill('7500'); await field(p, 'الوصف').fill('مصروف البيت');
  ok('المصروف الشخصي: لا صورة ولو فوق 5,000', !(await p.locator('main [data-field="صورة الوصل"]').count()) && !(await p.locator('.formbar').innerText()).includes('ينقص'));
  const made = async () => (await (await fetch(Z + '/__log')).json()).filter((l) => /^(FUND|EXPENSE) .*مصروف البيت/.test(l)).map((l) => l.split(' ')[0]).join();
  await p.locator('.formbar button').click();
  const b = p.locator('[role=dialog]').getByRole('button', { name: 'سجّل المصروف', exact: true });
  await b.waitFor(); await b.dblclick();
  await p.waitForFunction(() => location.hash === '#box'); await settle(p);
  ok('لمستان: تحويل واحد، وسطره باسمه في الصندوق', (await made()) === 'FUND' && (await p.locator('main [data-entry=expense]').filter({ hasText: 'مصروفي الشخصي' }).count()) === 1, await made());
  // راتب سمير: المبلغ وحده، وما بقي له ظاهر قبل الدفع
  await kinds(p); await p.locator('[role=dialog]').getByText('راتب سمير').click();
  await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await p.locator('main').getByText(/^بقي له/).waitFor();
  await field(p, 'المبلغ').fill('20001');
  ok('راتب سمير: فوق ما بقي له يُذكر أنه ينتظر الموافقة', (await p.locator('main').innerText()).includes('ينتظر موافقة المدير'));
  await field(p, 'المبلغ').fill('8000');
  ok('لا وصف ولا صورة', !(await p.locator('main [data-field="صورة الوصل"], main [data-field="الوصف"]').count()) && !(await p.locator('.formbar').innerText()).includes('ينقص') && !(await p.locator('main').innerText()).includes('ينتظر موافقة'));
  await p.locator('.formbar button').click();
  const s = p.locator('[role=dialog]').getByRole('button', { name: 'سجّل الراتب', exact: true });
  await s.waitFor(); await s.dblclick();
  await p.waitForFunction(() => location.hash === '#box'); await settle(p);
  const paid = (await (await fetch(Z + '/__log')).json()).filter((l) => /^EXPENSE .*راتب سمير/.test(l)).length;
  // القائمة المحفوظة تظهر أولاً، ثم الجديدة
  const line = p.locator('main [data-entry=expense]').filter({ hasText: 'دفعت راتب سمير' });
  await line.first().waitFor().catch(() => {});
  ok('لمستان: مصروف واحد، وسطره باسمه', paid === 1 && (await line.count()) === 1, [paid, await p.locator('main').innerText()]);
  await c.close();
  const y = await open('yacine');
  ok('ولا يراه ياسين بين الأنواع', !(await (await kinds(y.p)).count()) && (await y.p.locator('[role=dialog]').getByText('Transport of Goods').count()) === 1);
  await y.c.close();
}

// ——— صندوق المدير: يُفتح من أول القسم، ونماذجه تعود إليه، ولا موافقة له فوق 20,000 ———
async function own() {
  const { c, p } = await open('admin1');
  // القائمة المحفوظة تظهر أولاً، ثم الجديدة
  const seen = (l) => l.first().waitFor().then(() => true, () => false);
  const photo = new URL('./cheque-sample.jpg', import.meta.url).pathname;
  const lines = async (re) => (await (await fetch(Z + '/__log')).json()).filter((l) => re.test(l)).length;
  await go(p, '#box'); await settle(p);
  await p.locator(`main a[data-box="${OWN}"]`).click();
  await p.waitForFunction(() => location.hash === '#box/mine'); await settle(p);
  ok('صندوقي: شاشة الموظف بعملياتها', (await p.locator('main h1').innerText()) === 'صندوقي' && (await p.locator('main [data-op]').evaluateAll((l) => l.map((x) => x.getAttribute('href')).join(' '))).startsWith('#box/in #box/spend #box/give/mine'));
  await p.locator('main [data-op=spend]').click(); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
  await p.locator('[data-pick="النوع"]').click(); await p.locator('[role=dialog]').getByText('Transport of Goods').click(); await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(p, 'المبلغ').fill('25000'); await field(p, 'الوصف').fill('نقل حاوية');
  ok('فوق 20,000: لا ذكر لموافقة، والصورة لازمة', !(await p.locator('main').innerText()).includes('موافقة') && (await p.locator('.formbar').innerText()).includes('صورة الوصل'));
  await p.locator('[data-receipt-file]').setInputFiles(photo); await p.locator('main img[alt="صورة الوصل"]').waitFor();
  await p.locator('.formbar button').click();
  let b = p.locator('[role=dialog]').getByRole('button', { name: 'سجّل المصروف', exact: true });
  await b.waitFor(); await b.dblclick();
  await p.waitForFunction(() => location.hash === '#box/mine'); await settle(p);
  ok('لمستان: مصروف واحد، ويعود إلى صندوقه', (await lines(/^EXPENSE .*نقل حاوية/)) === 1 && await seen(p.locator('main [data-entry=expense]')), await p.locator('main').innerText());
  await p.locator('main [data-op=give]').click(); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
  ok('سلّمت: من صندوقه وحده', !(await p.locator('[data-pick="من"]').count()) && (await p.locator('main').innerText()).includes('المتاح في صندوقك'));
  await p.locator('[data-pick="المستلم"]').click(); await p.locator('[role=dialog]').getByText('Cash Box – Zakaria').click(); await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(p, 'المبلغ').fill('3100'); await p.locator('.formbar button').click();
  b = p.locator('[role=dialog]').getByRole('button', { name: 'سلّم النقد', exact: true });
  await b.waitFor(); await b.click();
  await p.waitForFunction(() => location.hash === '#box/mine'); await settle(p);
  ok('إلى موظف: ينتظر تأكيده', await seen(p.locator('main').getByText('ينتظر تأكيد ياسين')), await p.locator('main').innerText());
  // الترتيب: المسجّل أخيراً هو الأول، مهما كان نوعه
  const order = async () => (await p.locator('main button[data-entry]').evaluateAll((l) => l.map((x) => x.innerText))).map((t) => t.match(/نقل حاوية|COFFER/)?.[0]).filter(Boolean);
  ok('المصروف بعد التسليم: يظهر فوقه', (await order()).join() === 'نقل حاوية,COFFER', await p.locator('main').innerText());
  await p.locator('main [data-op=take]').click(); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
  ok('أدخل من حساب: الصندوق معروف، والحساب وحده يُختار', (await p.locator('main [data-pick]').evaluateAll((l) => l.map((x) => x.getAttribute('data-pick')).join())) === 'من أي حساب');
  await p.locator('main [data-pick]').click(); await p.locator('[role=dialog]').getByText('Partner Advance – Omar').first().click(); await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(p, 'المبلغ').fill('1234'); await p.locator('.formbar button').click();
  b = p.locator('[role=dialog]').getByRole('button', { name: 'أدخل النقد', exact: true });
  await b.waitFor(); await b.dblclick();
  await p.waitForFunction(() => location.hash === '#box/mine'); await settle(p);
  ok('لمستان: تحويل واحد يدخل صندوقه، وهو أول القائمة', (await lines(new RegExp(`^FUND .*"to_account_id":"${OWN}","amount":1234,`))) === 1 && await seen(p.locator('main section').filter({ has: p.getByText('اليوم', { exact: true }) }).locator('button[data-entry]').first().filter({ hasText: /تحويل من[^]*1\D234/ })), await p.locator('main').innerText());
  // من صندوق آخر: يُفتح الصندوق، ثم يُختار المستلم وحده
  const SAFE = '7418406000000811491';
  await go(p, '#box'); await settle(p);
  ok('شاشة كل الصناديق: لا زر تسليم عام', !(await p.locator('main [data-op]').count()));
  await p.locator(`main a[data-box="${SAFE}"]`).click(); await p.waitForFunction((x) => location.hash === '#box/c/' + x, SAFE); await settle(p);
  await p.locator('main [data-op=give]').click(); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
  ok('سلّم من صندوق: اسمه فوق النموذج، والمستلم وحده يُختار', (await p.locator('main [data-which-box]').innerText()).includes('COFFER') && (await p.locator('main [data-pick]').evaluateAll((l) => l.map((x) => x.getAttribute('data-pick')).join())) === 'إلى أين');
  await p.locator('main [data-pick]').click(); await p.locator('[role=dialog]').getByText('Cash Box – Zakaria').click(); await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(p, 'المبلغ').fill('1235'); await p.locator('.formbar button').click();
  b = p.locator('[role=dialog]').getByRole('button', { name: 'سلّم النقد', exact: true });
  await b.waitFor(); await b.click();
  await p.waitForFunction((x) => location.hash === '#box/c/' + x, SAFE); await settle(p);
  ok('ويخرج منه، ويعود إليه', (await lines(new RegExp(`^FUND .*"from_account_id":"${SAFE}".*"amount":1235,`))) === 1);
  await go(p, '#box/give'); await p.waitForFunction(() => location.hash === '#box').then(() => ok('العنوان القديم يعود إلى الصناديق', true), () => ok('العنوان القديم يعود إلى الصناديق', false));
  await go(p, '#box/close'); await p.locator('main input').first().fill('1'); await p.locator('.formbar button').click();
  await p.locator('[data-result]').waitFor();
  ok('العدّ: «سلّمت» من صندوقه، ولا ذكر لمدير غيره', (await p.locator('[data-forgot]').evaluateAll((l) => l.map((x) => x.getAttribute('data-forgot')).join())).length > 0 && (await p.locator('a[href="#box/give/mine"]').count()) === 1 && !/إلى المدير|أخبر المدير|قرار المدير/.test(await p.locator('main').innerText()), await p.locator('main').innerText());
  // المطابقة اليومية: نقصه على حسابه الجاري، ثم فتحها للتصحيح، ثم زيادة يختار حسابها
  await boss(`/api/admin/users/${users.find((u) => u.username === 'admin1').id}/pay`, { current: '7418406000001453876', advance: '7418406000001380088' });
  const bal = async () => { const m = (await boss('/api/m/box/moves?account=mine&refresh=1')).d; return m.balance - m.handovers.filter((h) => h.dir === 'out' && h.state === 'waiting').reduce((t, h) => t + h.amount, 0); };
  const count = async (v) => { await go(p, '#box/mine'); await go(p, '#box/close'); await p.locator('main input').first().fill(String(v)); await p.locator('.formbar button').click(); await p.locator('[data-result]').waitFor(); };
  await count((await bal()) - 513);
  ok('نقص المدير: على حسابه الجاري باسمه', /Partner Current Account/.test(await p.locator('[data-way=personal]').innerText()));
  await p.locator('.formbar button').dblclick();
  await p.waitForFunction(() => location.hash === '#box/mine'); await p.locator('[data-strip=match]').waitFor(); await settle(p);
  ok('لمستان: تحويل واحد، ثم «مطابق»، وتُخفى العمليات', (await lines(/^FUND .*"amount":513/)) === 1 && !(await p.locator('main').innerText()).includes('513') && (await p.locator('[data-upto]').innerText()).includes('مطابق حتى اليوم'), await p.locator('main').innerText());
  await p.locator('[data-upto]').click(); await p.locator('[data-last]').waitFor();
  ok('آخر مطابقة: فيها مصروف الفرق', (await p.locator('main').innerText()).includes('من الفرق'));
  await p.locator('[data-open-last]').click(); await p.locator('[role=dialog]').getByRole('button', { name: 'افتحها', exact: true }).click();
  ok('فتحها: تعود العمليات ويُطلب العدّ', await seen(p.locator('[data-strip=recount]')) && await seen(p.locator('main [data-entry]')));
  await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await count((await bal()) + 317); await p.locator('.formbar button').click();
  await p.locator('[data-gap-screen]').waitFor();
  await p.locator('[data-pick]').click(); await p.locator('[role=dialog]').getByText('CPA').first().click(); await p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await p.locator('[data-settle]').click();
  await p.waitForFunction(() => location.hash === '#box/mine');
  ok('وزيادته: من الحساب الذي اختاره، ثم «مطابق»', await seen(p.locator('[data-strip=match]')) && (await lines(/^FUND .*"amount":317/)) === 1, await p.locator('main').innerText());
  await c.close();
}

// ——— العمليات على المحدد: الإيداع بالسحب، والتسليم لزميل، والتحصيل ———
// ما يبقى بين الشاشات هو ما يضيع بسهولة عند تعديلها: التحديد يبقى عند فتح شيك والرجوع منه، ويسقط عند مغادرة القسم
async function picks() {
  // «سلّمت» تعرض ما في عهدته، فيأخذ شيكاً أولاً
  const free = (await boss('/api/m/cheques')).d.agb_in_hand.items.find((x) => !x.lock && !x.custody?.holder && !x.id.endsWith('1'));
  await boss('/api/m/cheques/custody', { action: 'take', payment_id: free.id });
  const { c, p } = await open('admin1');
  const rows = p.locator('main li[data-selectable]');
  const bar = p.locator('.actionbar');
  const wrote = async (re) => (await (await fetch(Z + '/__log')).json()).filter((l) => re.test(l)).length;
  const list = async (h) => { await go(p, h); await rows.first().waitFor(); await settle(p); };
  const idOf = async () => (await rows.first().locator('a').last().getAttribute('href')).match(/\d{10,}/)[0];

  // التحديث بعد العملية بطيء عمداً: لا يعود ما أُودع إلى القائمة قبل وصوله
  await p.route('**/api/m/cheques?refresh=1', async (r) => { await new Promise((f) => setTimeout(f, 500)); await r.continue(); });
  await list('#cheques/deposit');
  // الشيك الذي ينجح إيداعه في الخادم الوهمي (آخر رقم في معرّفه 1)
  const good = await rows.filter({ has: p.locator('a[href$="1"]') }).first().locator('a').getAttribute('href');
  const row = rows.filter({ has: p.locator(`a[href="${good}"]`) });
  await row.click(); await bar.waitFor();
  await row.locator('a').click();
  await p.waitForURL(/cheques\/c\/\d+/); await settle(p);
  await p.goBack(); await rows.first().waitFor();
  ok('الإيداع: التحديد يبقى بعد فتح شيك والرجوع', (await row.getAttribute('aria-checked')) === 'true' && await bar.isVisible());
  await bar.locator('.slide button').focus(); await p.keyboard.press('Enter');
  // التحديث محبوس حتى يُفحص ما قبله
  const fresh = p.waitForResponse(/cheques\?refresh=1/, { timeout: 20_000 });
  let release; const held = new Promise((go) => { release = go; });
  await p.route(/cheques\?refresh=1/, async (r) => { await held; await r.continue(); });
  await p.locator('.done-screen').getByRole('button', { name: 'تم', exact: true }).click();
  await p.waitForFunction(() => location.hash === '#cheques');
  await go(p, '#cheques/deposit'); await rows.first().waitFor();
  const after = [await wrote(new RegExp(`^POST ${good.match(/\d{10,}/)[0]} `)), await row.count(), await bar.count()];
  ok('الإيداع: كتابة واحدة، ثم يغادر القائمة قبل وصول التحديث', after.join() === '1,0,0', after);
  release(); await fresh; await p.unroute(/cheques\?refresh=1/); await settle(p);
  ok('وبعد وصوله', !(await row.count()));

  await rows.first().click(); await bar.waitFor();
  await go(p, '#cheques'); await list('#cheques/deposit');
  ok('التحديد يسقط عند العودة إلى القسم', !(await bar.count()));

  await list('#cheques/give');
  await rows.first().click(); await bar.getByRole('button', { name: 'سلّمها لزميل' }).click();
  await p.locator('[role=dialog]').getByText('ياسين').first().click();
  await p.locator('[role=dialog] button').filter({ hasText: /^(تأكيد|سلّم)/ }).last().click();
  await p.waitForFunction(() => location.hash === '#cheques' && !document.querySelector('[role=dialog]')); 
  ok('التسليم لزميل: إلى شاشة القسم', true);

  await list('#cheques/bank');
  const count = await rows.count();
  const paid = await idOf();
  await rows.first().click(); await bar.getByRole('button', { name: 'حصّلت المحدد' }).click();
  await p.locator('[role=dialog]').getByRole('button', { name: /تأكيد التحصيل/ }).click();
  await p.waitForFunction((x) => !document.querySelector('[role=dialog]') && document.querySelectorAll('main li[data-selectable]').length === x, count - 1);
  ok('التحصيل: كتابة واحدة، ويغادر القائمة', (await wrote(new RegExp(`^PUT ${paid} `))) === 1);
  await c.close();
}

// ——— النسخة الجديدة بعد النشر، والشاشة التي حُذف ملفها، وزر إعادة المحاولة ———
async function renew() {
  const { c, p } = await open('admin1');
  // الخادم يعيد صفحة بملف جديد للقراءة وحدها، لا لفتح الصفحة
  await p.route(B + '/', async (r) => {
    if (r.request().resourceType() !== 'fetch') return r.continue();
    const res = await r.fetch();
    await r.fulfill({ response: res, body: (await res.text()).replace('/assets/app-', '/assets/app-new') });
  });
  const later = () => p.evaluate(() => { const now = Date.now; Date.now = () => now() + 11 * 60_000; window.old = true; });
  const back = () => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await go(p, REG); await p.waitForSelector('main [data-field="المبلغ"] input'); await settle(p);
  await field(p, 'المبلغ').fill('321');
  await later(); await back(); await p.waitForTimeout(900);
  ok('نسخة جديدة وهو في نموذج: لا تُحمَّل فوقه', await p.evaluate(() => window.old === true) && (await field(p, 'المبلغ').inputValue()) === '321');
  await go(p, '#cheques');
  ok('وتُحمَّل وحدها حين يعود إلى القسم', await p.waitForFunction(() => !window.old && document.querySelector('main h1'), null, { timeout: 5000 }).then(() => true, () => false));
  await settle(p);
  ok('ويبقى في القسم نفسه، ولا تدور', (await p.evaluate(() => location.hash)) === '#cheques' && await p.evaluate(() => { window.old = true; }).then(() => p.waitForTimeout(900)).then(() => p.evaluate(() => window.old)));
  // ملف الإدارة غير موجود: 404 مرة واحدة
  let lost = 0;
  await p.route('**/assets/admin-*.js', (r) => (lost++ ? r.continue() : r.fulfill({ status: 404, body: '' })));
  await go(p, '#admin/day').catch(() => { /* الصفحة أُعيد تحميلها */ });
  ok('شاشة حُذف ملفها بعد النشر: تُفتح وحدها', await p.waitForFunction(() => /نشاط اليوم/.test(document.querySelector('main h1')?.textContent || ''), null, { timeout: 8000 }).then(() => true, () => false) && lost === 2, lost);
  // أول قراءة تفشل: السبب وزر تحته
  let down = true;
  await p.route(/\/api\/(m\/coll|m\/cheques\/register\/options|admin\/audit)/, (r) => (down ? r.fulfill({ status: 502, json: { error: 'زوهو لم يرد.' } }) : r.continue()));
  for (const h of ['#coll', REG, '#admin/audit']) {
    down = true; await go(p, h);
    const again = p.getByRole('button', { name: 'أعد المحاولة' });
    const shown = await again.waitFor().then(() => true, () => false);
    down = false; if (shown) await again.click();
    ok(`${h}: فشل القراءة له زر يعيدها`, shown && await again.waitFor({ state: 'detached' }).then(() => true, () => false));
  }
  await c.close();
}

// ——— «الحسابات»: المدير يفتح حساباً جديداً لموظف، فيجده في نموذجه، وما أُغلق لا يعود من المسودة ———
async function accounts() {
  const { c, p } = await open('admin1');
  await jump(p, '#admin/accounts');
  await fetch(`${Z}/__chart/new/7418406000019000009/7418406000013572123/${encodeURIComponent('Printing Services')}`);
  await p.getByRole('button', { name: /^تحديث/ }).click();
  const box = p.locator('[data-new-accounts]');
  await box.getByText('Printing Services').click();
  await p.waitForFunction(() => location.hash === '#admin/accounts/7418406000019000009'); await settle(p);
  ok('حساب جديد: مطفأ للكل', (await p.locator('main [data-who] [aria-checked=true]').count()) === 0 && (await p.locator('main [data-who]').count()) >= 3);
  await p.getByRole('switch', { name: 'ياسين' }).click();
  await p.locator('[data-who] [aria-checked=true][aria-label="ياسين"]').waitFor();
  await p.locator('[data-hint]').click();
  await p.locator('[role=dialog] input').fill('طباعة الفواتير');
  await p.locator('[role=dialog]').getByRole('button', { name: 'احفظ' }).click();
  await p.locator('[role=dialog]').waitFor({ state: 'detached' });
  ok('المفتاح يُحفظ فور لمسه، والشرح لا يغيّره', (await p.locator('main [data-who] [aria-checked=true]').count()) === 1 && (await p.locator('[data-hint]').innerText()).includes('طباعة الفواتير'));
  await p.getByRole('button', { name: 'رجوع' }).click();
  await settle(p);
  ok('ويخرج من الجديدة', await p.locator('main [data-account="7418406000019000009"]').waitFor().then(() => box.count(), () => 1) === 0);
  const y = await open('yacine');
  const pick = async () => { await jump(y.p, '#box/spend'); await y.p.waitForSelector('main [data-field="المبلغ"] input'); await settle(y.p); };
  await pick();
  await y.p.locator('[data-pick="النوع"]').click();
  await y.p.locator('[role=dialog]').getByText('طباعة الفواتير').click();
  await y.p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(y.p, 'المبلغ').fill('900');
  ok('ويجده الموظف بشرحه', (await y.p.locator('main [data-field="النوع"]').innerText()).includes('Printing Services'));
  await boss('/api/admin/accounts/7418406000019000009', { access: 'closed' });
  await jump(y.p, '#box'); await pick();
  ok('وما أُغلق لا يعود من المسودة، والباقي يعود', (await field(y.p, 'المبلغ').inputValue()) === '900' && !(await y.p.locator('main [data-field="النوع"]').innerText()).includes('Printing'));
  await y.c.close(); await c.close();
}

// ——— «الصناديق»: صندوق جديد يُعطى لموظف ثانياً، فيختار بين صندوقيه، ثم يصير للتخزين ———
async function boxes() {
  const NEW = '7418406000019500001';
  // موظف وحده لهذا الفحص: ياسين يسجّل من صندوقه في فحوص تعمل الآن
  await boss('/api/admin/users', { username: 'karim', display_name: 'كريم', role: 'rep', rep_code: 'KARIM', password: PW, account: '7418406000002900904', branch: 'ALGER' });
  const { c, p } = await open('admin1');
  await jump(p, '#admin/boxes');
  await fetch(`${Z}/__box/${NEW}/531-09/${encodeURIComponent('Cash Box – Karim')}`);
  // التحديث اليدوي لا يطلب زوهو قبل 20 ثانية من آخر قراءة: تُمسح القراءة المحفوظة
  d1('execute', 'shikati', '--command', "DELETE FROM cache WHERE key = 'box_accounts'");
  await p.getByRole('button', { name: /^تحديث/ }).click();
  const box = p.locator('[data-new-boxes]');
  await box.getByText('Cash Box – Karim').click();
  await p.waitForFunction((x) => location.hash === '#admin/boxes/' + x, NEW); await settle(p);
  ok('صندوق جديد: مغلق، ولا يُسأل مع من هو', (await p.getByRole('radio', { name: 'مغلق' }).getAttribute('aria-checked')) === 'true' && !(await p.locator('[data-owner]').count()));
  await p.getByRole('radio', { name: 'للعمل' }).click();
  await p.locator('[data-owner]').filter({ hasText: 'كريم' }).click();
  await p.getByRole('button', { name: 'احفظ' }).click();
  ok('يُحفظ، ويخرج من الجديدة', await p.locator(`main [data-box="${NEW}"]`).filter({ hasText: 'مع كريم' }).waitFor().then(() => box.count(), () => 1) === 0);
  await boss('/api/m/box/handover', { request_id: crypto.randomUUID(), from: '7418406000000811491', to: NEW, amount: 5000 });
  const y = await open('karim');
  await jump(y.p, '#box');
  await y.p.locator('[data-my-boxes] [data-pick]').click();
  await y.p.locator('[role=dialog]').getByText('Cash Box – Karim').click();
  await y.p.waitForFunction(() => !document.querySelector('[role=dialog]')); await settle(y.p);
  await y.p.locator('main [data-op=spend]').click(); await y.p.waitForSelector('main [data-field="المبلغ"] input'); await settle(y.p);
  ok('من معه صندوقان: يختار، والنموذج يسمّي الصندوق', (await y.p.locator('[data-which-box]').innerText()) === 'Cash Box – Karim');
  await y.p.locator('[data-pick="النوع"]').click(); await y.p.locator('[role=dialog]').getByText('Transport of Goods').click(); await y.p.waitForFunction(() => !document.querySelector('[role=dialog]'));
  await field(y.p, 'المبلغ').fill('900'); await field(y.p, 'الوصف').fill('من الصندوق الثاني');
  await y.p.locator('.formbar button').click();
  const b = y.p.locator('[role=dialog]').getByRole('button', { name: 'سجّل المصروف', exact: true });
  await b.waitFor(); await b.dblclick();
  await y.p.waitForFunction(() => location.hash === '#box'); await settle(y.p);
  const paid = (await (await fetch(Z + '/__log')).json()).filter((l) => /^EXPENSE .*من الصندوق الثاني/.test(l));
  ok('والمصروف من الصندوق الذي اختاره وحده', paid.length === 1 && paid[0].includes(NEW), paid);
  await jump(p, '#admin/boxes/' + NEW);
  await p.getByRole('radio', { name: 'للتخزين' }).click();
  await p.getByRole('button', { name: 'احفظ' }).click();
  await p.locator(`main [data-box="${NEW}"]`).waitFor();
  await y.p.reload(); await settle(y.p);
  await y.p.locator('[data-my-boxes] [data-pick]').click();
  await y.p.locator('[role=dialog]').getByText('Cash Box – Karim').click();
  await y.p.waitForFunction(() => !document.querySelector('[role=dialog]') && !document.querySelector('main [data-op]')).catch(() => {});
  ok('وصندوق التخزين دون أزرار تسجيل', !(await y.p.locator('main [data-op]').count()) && (await y.p.locator('main').innerText()).includes('Cash Box – Karim'), await y.p.locator('main').innerText());
  await y.c.close(); await c.close();
}

// ——— «الأخرى»: حساب جديد في زوهو يُفتح بمفتاحه، فيجده المدير حين يحوّل، ويختفي حين يُغلق ———
async function others() {
  const { c, p } = await open('admin1');
  await jump(p, '#admin/accounts');
  await p.getByRole('radio', { name: /^الأخرى/ }).click();
  const list = p.locator('main [data-other]');
  await list.first().waitFor();
  ok('الأخرى: حساب الأب ليس فيها، ولا شيء يخرج عن العرض', !(await p.locator('main').innerText()).includes('Self Liabilities') && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await fetch(`${Z}/__chart/other/7418406000019600009/7418406000005389164/${encodeURIComponent('Salary Payable – Karim')}?code=421-05`);
  await p.getByRole('button', { name: /^تحديث/ }).click();
  const box = p.locator('[data-new-others]');
  await box.getByRole('switch', { name: 'Salary Payable – Karim' }).click();
  ok('الجديد يُفتح بمفتاحه، ويخرج من الجديدة', await box.waitFor({ state: 'detached' }).then(() => true, () => false) && await p.locator('[data-other="7418406000019600009"] [aria-checked=true]').waitFor().then(() => true, () => false));
  const found = async () => { await jump(p, '#box'); await jump(p, '#box/give/7418406000000811491'); await p.locator('[data-pick="إلى أين"]').click(); const n = await p.locator('[role=dialog]').getByText('Salary Payable – Karim').count(); await p.locator('[role=dialog]').getByRole('button', { name: 'إغلاق' }).click(); await p.locator('[role=dialog]').waitFor({ state: 'detached' }); return n; };
  ok('ويجده حين يحوّل النقد', await found() === 1);
  await boss('/api/admin/others/7418406000019600009', { open: false });
  ok('والمغلق يختفي', await found() === 0);
  await c.close();
}

// ——— صفحة الموظف: إذن يتغيّر منها، وموظف جديد «يعمل مثل» زميله ———
async function staff() {
  const { c, p } = await open('admin1');
  await jump(p, '#admin/users');
  await p.locator('.user-row').filter({ hasText: 'yacine' }).click();
  await p.waitForFunction(() => /ياسين/.test(document.querySelector('main h1')?.textContent || ''));
  await settle(p);
  const sheet = p.locator('[role=dialog]');
  ok('صفحة الموظف: صندوقه بمفتاح نعم', (await p.locator('[data-part=boxes] [data-flip="7418406000000260460"] [aria-checked=true]').count()) === 1);
  await p.locator('[data-part=accounts] button').filter({ hasText: 'المصاريف' }).click();
  await p.waitForFunction(() => /accounts$/.test(location.hash)); await settle(p);
  const fuel = p.locator('main [data-flip]').filter({ hasText: 'Office Supplies' }).first();
  const was = await fuel.getByRole('switch').getAttribute('aria-checked');
  const no = was === 'true' ? 'false' : 'true';
  await fuel.getByRole('switch').click();
  ok('وحساباته بمفاتيح تُحفظ فور لمسها', await fuel.locator(`[aria-checked=${no}]`).waitFor().then(() => true, () => false));
  await p.waitForTimeout(300); await fuel.getByRole('switch').click(); await fuel.locator(`[aria-checked=${was}]`).waitFor();
  await p.getByRole('button', { name: 'رجوع' }).click();
  await p.waitForFunction(() => /^#admin\/users\/\d+$/.test(location.hash)); await settle(p);
  await p.getByRole('button', { name: 'رجوع' }).click();
  await p.waitForFunction(() => location.hash === '#admin/users');
  await p.getByRole('button', { name: 'أضف موظفاً' }).click();
  await p.getByLabel('الاسم', { exact: true }).fill('سليم');
  await p.getByLabel('اسم الدخول').fill('salim');
  await p.locator('main input[type=password]').fill('KarimPass123');
  await p.getByLabel(/^رمز المندوب/).fill('SALIM');
  await p.getByLabel('يعمل مثل').selectOption({ label: 'أمين' });
  await p.waitForFunction(() => /للموردين/.test(document.querySelector('[data-summary]')?.textContent || '') && !document.querySelector('main button[type=submit]').disabled);
  const said = await p.locator('[data-summary]').innerText();
  ok('موظف جديد: الملخّص يقول ما سيراه قبل الحفظ، وما لا يأخذه من زميله', said.includes('دون صندوق') && said.includes('المصروف الشخصي') && said.includes('راتب سمير'));
  await p.getByRole('button', { name: 'أضف سليم' }).click();
  ok('وبعد إضافته تُفتح صفحته', await p.waitForFunction(() => /^#admin\/users\/\d+$/.test(location.hash) && /سليم/.test(document.querySelector('main h1')?.textContent || '')).then(() => true, () => false));
  await settle(p);
  // صندوق لا أحد معه يُعطى من صفحته، ويُسأل عن فرعه لأنه بلا فرع
  await p.locator('[data-add-box]').click();
  await sheet.getByText('Cash Box – Workshop').click(); await p.waitForTimeout(400);
  ok('صندوق للتخزين يُعطى دون سؤال عن الفرع', await p.locator('[data-part=boxes] [data-flip] [aria-checked=true]').waitFor().then(() => true, () => false));
  await p.locator('[data-part=boxes] [aria-checked=true]').click();
  await sheet.getByRole('button', { name: 'خذ الصندوق منه' }).click();
  ok('ويُؤخذ منه بعد تأكيد', await p.locator('[data-part=boxes] [aria-checked=true]').waitFor({ state: 'detached' }).then(() => true, () => false));
  await sheet.waitFor({ state: 'detached' }); await p.waitForTimeout(400);
  // المصروف الشخصي والراتب: كلاهما بمفتاح يفتح بطاقة
  await p.locator('[data-flip=personal] [role=switch]').click();
  await sheet.locator('select').first().selectOption({ label: 'Partner Current Account – Smail' });
  await sheet.getByRole('button', { name: 'احفظ' }).click();
  ok('المصروف الشخصي دون حساب تسبيقه لا يُحفظ', (await sheet.locator('[role=alert]').innerText()).includes('تسبيقه'));
  await sheet.locator('select').nth(1).selectOption({ label: 'Partner Advance – Smail (Masarif Smail)' });
  await sheet.getByRole('button', { name: 'احفظ' }).click();
  await sheet.waitFor({ state: 'detached' });
  ok('ويظهر حسابه في سطره', (await p.locator('[data-flip=personal]').innerText()).includes('Smail'));
  // البطاقة السابقة تُزال بعد حركتها
  await p.waitForTimeout(400);
  const wage = (on) => p.locator(`[data-flip=salary] [aria-checked=${on}]`);
  await wage(false).click(); await sheet.getByRole('button', { name: 'اسمح له بالدفع' }).click();
  ok('ودفع الراتب بعد تأكيد', await wage(true).waitFor().then(() => true, () => false));
  await sheet.waitFor({ state: 'detached' });
  await c.close();
}

const guarded = (name, run) => run.catch((e) => ok(`${name}: لم يكتمل`, false, e.message.split('\n').slice(0, 3).join(' ')));
// وحدها أولاً: توقيتها يختل إن شاركها غيرها المعالج
await guarded('الافتتاحية', intro());
await Promise.all([
  guarded('المدير', walk('admin1', ['#cheques', '#cheques/out', '#box', '#box/mine', '#box/in', '#box/spend', '#box/give/mine', '#box/take/mine', '#coll', '#s/admin', '#admin/accounts', '#admin/boxes', '#admin/users', '#s/me'])),
  guarded('الموظف', walk('amine', ['#cheques', '#cheques/new', '#cheques/deposit', '#cheques/give', '#cheques/out', '#box', '#box/in', '#box/spend', '#box/give', '#box/last', '#coll', '#s/me'])),
  guarded('المسودة', drafts()),
  guarded('النماذج', forms()),
  guarded('المحدد', picks()),
  guarded('النسخة', renew()),
  guarded('المصروف الشخصي', personal()),
  guarded('الموظفون', staff()),
  guarded('صندوق المدير', own()),
  guarded('الحسابات', accounts()),
  guarded('الصناديق', boxes()),
  guarded('الأخرى', others()),
]);
await browser.close();
end('نجح فحص الشاشات');
