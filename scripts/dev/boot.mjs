// يشغّل التطبيق على الخادم الوهمي بقاعدة مؤقتة ومنفذين خاصين، ويوقفهما عند الخروج. لكل فحص منفذاه، فيعمل الفحصان معاً.
import { spawn, execFileSync } from 'node:child_process';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PW = 'TestPass123';

// عدّاد النتائج: سطر لكل ضمان، والخروج بخطأ إن فشل أحدها
export function counter() {
  let bad = 0, n = 0;
  return {
    ok: (name, cond, got) => { n++; if (!cond) { bad++; console.log('✗ ' + name, got === undefined ? '' : JSON.stringify(got).slice(0, 300)); } else console.log('✓ ' + name); },
    end: (what) => { console.log(bad ? `فشل ${bad} من ${n}` : `${what}: ${n}`); process.exit(bad ? 1 : 0); },
  };
}

export async function boot(APP, MOCK) {
  const B = `http://localhost:${APP}`, Z = `http://localhost:${MOCK}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midani-check-'));
  const cli = 'node_modules/wrangler/wrangler-dist/cli.js';
  const d1 = (...a) => execFileSync('node', [cli, 'd1', ...a, '--local', '--persist-to', dir], { stdio: 'pipe', env: { ...process.env, CI: '1' } }).toString();
  const kids = [];
  const stop = () => { for (const k of kids) { try { process.kill(-k.pid); } catch { /* توقف وحده */ } } fs.rmSync(dir, { recursive: true, force: true }); };
  process.on('exit', stop);
  process.on('SIGINT', () => process.exit(130));

  // ——— التشغيل ———
  d1('migrations', 'apply', 'shikati');
  const salt = randomBytes(16);
  d1('execute', 'shikati', '--command', `INSERT INTO users (username, display_name, role, pw_hash, pw_salt, pw_iter) VALUES ('admin1', 'المدير', 'admin', '${pbkdf2Sync(PW, salt, 100000, 32, 'sha256').toString('base64')}', '${salt.toString('base64')}', 100000)`);
  const vars = fs.readFileSync(new URL('./dev.vars.mock', import.meta.url), 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => l.replace(/"/g, '').replace('8788', String(MOCK)).replace('=', ':'));
  kids.push(spawn('node', [new URL('./mock-zoho.mjs', import.meta.url).pathname], { env: { ...process.env, MOCK_PORT: String(MOCK) }, stdio: 'ignore', detached: true }));
  kids.push(spawn('node', [cli, 'dev', 'scripts/dev/meter.ts', '--port', String(APP), '--inspector-port', String(APP + 2), '--test-scheduled', '--persist-to', dir, ...vars.flatMap((v) => ['--var', v])], { stdio: 'ignore', detached: true }));
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { up = await fetch(B + '/login').then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 500)); }
  if (!up) { console.log('✗ لم يعمل الخادم'); process.exit(1); }

  const raw = (p, o = {}) => fetch(B + p, { ...o, headers: { origin: B, 'content-type': 'application/json', ...o.headers } });
  const login = async (username) => {
    const r = await raw('/api/login', { method: 'POST', body: JSON.stringify({ username, password: PW }) });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    return async (p, body, more = {}) => { const q = await raw(p, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { cookie, ...more } }); return { s: q.status, d: await q.json().catch(() => null) }; };
  };
  const log = async (w) => (await (await fetch(Z + '/__log')).json()).filter((l) => l.startsWith(w)).length;
  // أكثر ما استعمله كل عنوان، وكل دقيقة من المهمة المجدولة، من استعلامات القاعدة في طلب واحد
  const d1Max = async () => (await fetch(B + '/__d1')).json();
  const cut = (how) => fetch(`${Z}/__cut/${how}`);

  // المدير، ومندوبان
  const boss = await login('admin1');
  for (const [username, display_name, rep_code] of [['amine', 'أمين', 'AMINE'], ['yacine', 'ياسين', 'YACINE']]) await boss('/api/admin/users', { username, display_name, role: 'rep', rep_code, password: PW });
  return { B, Z, d1, d1Max, raw, login, log, cut, boss };
}
