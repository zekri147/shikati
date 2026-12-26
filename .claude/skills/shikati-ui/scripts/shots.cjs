// لقطات شاشات «شيكاتي» على مقاس الهاتف 390×844، في الوضعين الداكن والفاتح.
//
// يحتاج الخادم الوهمي وخادم التطوير يعملان (انظر «الاختبار قبل كل دفع» في CLAUDE.md)،
// ومستخدماً محلياً: zekri برمز TestPass123 (أو SHOTS_USER و SHOTS_PASS).
//
// الاستعمال:
//   node .claude/skills/shikati-ui/scripts/shots.cjs <مجلد-اللقطات> [اسم-شاشة ...]
// بلا أسماء تُلتقط كل الشاشات. الأسماء من المصفوفة SCREENS أدناه.
// العنوان الافتراضي http://localhost:8787 ويُغيَّر بـ SHOTS_BASE.

const { chromium } = require('playwright');
const fs = require('node:fs');

const BASE = process.env.SHOTS_BASE || 'http://localhost:8787';
const USER = process.env.SHOTS_USER || 'zekri';
const PASS = process.env.SHOTS_PASS || 'TestPass123';
const OUT = process.argv[2];
const ONLY = process.argv.slice(3);
if (!OUT) { console.error('حدد مجلد اللقطات'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

// معرّفات الشيكات من الخادم الوهمي scripts/dev/mock-zoho.mjs
const SCREENS = [
  // الرئيسية ثم الأقسام (26/12/2026): الخريطة في web/src/lib/places.ts
  { name: 'home', path: '/#home' },
  { name: 'place-cheques', path: '/#s/cheques' },
  { name: 'place-transfers', path: '/#s/transfers' },
  { name: 'place-customers', path: '/#s/customers' },
  { name: 'place-vendors', path: '/#s/vendors' },
  { name: 'place-admin', path: '/#s/admin' },
  { name: 'place-me', path: '/#s/me' },
  { name: 'custody', path: '/#cheques/custody' },
  { name: 'custody-selected', path: '/#cheques/custody', act: async (p) => { await pick(p, 0); }, full: false },
  { name: 'deposit', path: '/#cheques' },
  // التحديد بلمس اسم العميل (يمين البطاقة): لمس وسطها قد يقع على زر السهم إلى التفاصيل
  { name: 'deposit-selected', path: '/#cheques', act: async (p) => { await pick(p, 0); await pick(p, 1); }, full: false },
  // تاريخ الإيداع في لوحة سفلية من شريط السحب. السحب نفسه يكتب في زوهو الوهمي، فلا يُلتقط هنا
  { name: 'deposit-date', path: '/#cheques', act: async (p) => {
    await pick(p, 0);
    await p.locator('.actionbar button').first().click();
  }, full: false },
  { name: 'all', path: '/#cheques/all' },
  { name: 'all-sheet', path: '/#cheques/all', act: async (p) => { await p.locator('.status-btn').click(); }, full: false },
  { name: 'all-hand', path: '/#cheques/all', act: async (p) => {
    await p.locator('.status-btn').click();
    await p.locator('.sheet-opt', { hasText: 'في الحوزة' }).click();
  }, full: false },
  // الشيك المظهّر باسم المورد على بطاقته، والشيكات الصادرة لموردين (7/12/2026)
  { name: 'all-endorsed', path: '/#cheques/all', act: async (p) => {
    await p.locator('.status-btn').click();
    await p.locator('.sheet-opt', { hasText: 'مظهّر' }).click();
  }, full: false },
  { name: 'transfers', path: '/#cheques/transfers' },
  { name: 'out', path: '/#cheques/out' },
  { name: 'out-transfer', path: '/#cheques/out/c/7418400000990037' },
  { name: 'out-sheet', path: '/#cheques/out', act: async (p) => { await p.locator('.kind-btn').click(); }, full: false },
  // صفحة شيك الشركة الصادر، ونموذج تعديله، وبطاقة حذفه (23/12/2026)
  { name: 'out-detail', path: '/#cheques/out/c/7418400000990031' },
  { name: 'out-edit', path: '/#cheques/out/c/7418400000990031', act: async (p) => {
    await p.getByRole('button', { name: 'المزيد: تعديل أو حذف' }).click();
    await p.getByRole('menuitem', { name: 'تعديل الشيك' }).click();
  } },
  { name: 'out-delete', path: '/#cheques/out/c/7418400000990031', act: async (p) => {
    await p.getByRole('button', { name: 'المزيد: تعديل أو حذف' }).click();
    await p.getByRole('menuitem', { name: /حذف الشيك/ }).click();
  }, full: false },
  { name: 'alerts', path: '/#cheques/alerts' },
  { name: 'register', path: '/#cheques/new' },
  // التحويل البنكي وشيك المورد بشكل التسجيل نفسه (3/12/2026)
  { name: 'register-transfer', path: '/#cheques/transfer' },
  { name: 'register-out', path: '/#cheques/out/new' },
  { name: 'register-out-transfer', path: '/#cheques/out/transfer' },
  { name: 'detail', path: '/#cheques/c/7418400000000001' },
  { name: 'detail-endorsed', path: '/#cheques/c/7418400000000029' },
  // الديون: المدير يرى الكل (للمندوب: SHOTS_USER=amine أو zakaria)
  { name: 'coll', path: '/#coll', act: async (p) => { try { localStorage.removeItem('shikati-coll-rep'); } catch {} await p.evaluate(() => { try { localStorage.removeItem('shikati-coll-rep'); } catch {} }); } },
  { name: 'coll-old', path: '/#coll', act: async (p) => {
    await p.locator('.cat-btn').click();
    await p.locator('.sheet-opt', { hasText: 'أكثر من 90' }).click();
  } },
  { name: 'coll-cat-sheet', path: '/#coll', act: async (p) => { await p.locator('.cat-btn').click(); }, full: false },
  { name: 'coll-customer', path: '/#coll/c/7418400000200001', full: false },
  { name: 'coll-customer-new', path: '/#coll/c/7418400000200006', full: false },
  // إقرار الدين (حلّ محل المراجعة الأسبوعية يوم 8/11/2026): للمندوب يفتح التطبيق عليه حتى ينهيه (SHOTS_USER=amine)،
  // والمدير صاحب رمز المندوب يصل إليه من قسم «العملاء»
  { name: 'ack', path: '/#coll/ack', full: false },
  { name: 'admin-users', path: '/#admin/users' },
  { name: 'admin-user-sheet', path: '/#admin/users', act: async (p) => { await p.locator('.user-row').first().click(); }, full: false },
  { name: 'admin-verify', path: '/#admin/verify' },
  { name: 'admin-reconcile', path: '/#admin/reconcile' },
  { name: 'admin-ack', path: '/#admin/ack' },
  { name: 'admin-notify', path: '/#admin/notify' },
  { name: 'admin-audit', path: '/#admin/audit' },
  { name: 'help', path: '/help' },
];

// لمس اسم العميل في البطاقة رقم i في شاشة الإيداع
async function pick(p, i) {
  const card = p.locator('[data-selectable]').nth(i);
  const box = await card.boundingBox();
  await card.click({ position: { x: box.width - 80, y: 20 } });
}

(async () => {
  const browser = await chromium.launch();
  // الوضعان معاً، كل واحد في سياقه
  await Promise.all(['dark', 'light'].map(async (theme) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    // بطاقة الترحيب تظهر مرة واحدة عند أول دخول، فتُعلَّم كأنها شوهدت حتى لا تغطي الشاشات
    await ctx.addInitScript((t) => { try { localStorage.setItem('shikati-theme', t); localStorage.setItem('shikati-welcome-seen', '1'); localStorage.setItem('shikati-passkey-asked', '1'); localStorage.setItem('shikati-notify-asked', '1'); } catch {} }, theme);
    const p = await ctx.newPage();
    await p.goto(BASE + '/login');
    if (!ONLY.length || ONLY.includes('login')) await p.screenshot({ path: `${OUT}/login-${theme}.png` });
    await p.fill('#username', USER);
    await p.fill('#password', PASS);
    await p.click('#login-btn');
    await p.waitForURL(BASE + '/');
    for (const s of SCREENS) {
      if (ONLY.length && !ONLY.includes(s.name)) continue;
      await p.goto('about:blank'); // تحميل جديد، حتى لا تبقى نافذة مفتوحة من اللقطة السابقة
      await p.goto(BASE + s.path);
      await p.waitForLoadState('networkidle');
      await p.waitForTimeout(600);
      if (s.act) { await s.act(p); await p.waitForTimeout(600); }
      const file = `${OUT}/${s.name}-${theme}.png`;
      await p.screenshot({ path: file, fullPage: s.full !== false });
      // فحص سريع لنص غريب ظاهر
      const bad = await p.evaluate(() => (document.body.innerText.match(/\b(null|undefined|NaN)\b/g) || []).length);
      console.log(file + (bad ? `  ← تنبيه: ${bad} نص غريب (null أو undefined أو NaN)` : ''));
    }
    await ctx.close();
  }));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
