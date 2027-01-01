// بناء الواجهة: React وTailwind ومكونات Radix، كلها تُجمَّع في ملفات داخل الموقع
// فلا يُحمَّل أي ملف من خارجه (سياسة أمان المحتوى في web/public/_headers).
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// نسخة التجربة (vite build --mode trial): اسم وأيقونة آخران، فلا تختلط بنسخة العمل على الهاتف. والشريط في web/src/components/trial.tsx
const TRIAL_NAME = 'ميداني تجربة';
const trial = (): Plugin => ({
  name: 'midani-trial',
  transformIndexHtml: (html) => html
    .replace(/<title>ميداني/, `<title>${TRIAL_NAME}`)
    .replace(/(apple-mobile-web-app-title" content=")[^"]*/, `$1${TRIAL_NAME}`)
    .replace('content="#d73237"', 'content="#1a1a1a"')
    .replace('<html ', '<html data-trial '),
  closeBundle() {
    const f = r('./dist/manifest.webmanifest');
    const m = JSON.parse(readFileSync(f, 'utf8'));
    writeFileSync(f, JSON.stringify({ ...m, name: `${TRIAL_NAME} — إيلوناك`, short_name: TRIAL_NAME, background_color: '#1a1a1a', theme_color: '#1a1a1a' }, null, 2));
    cpSync(r('./web/trial/icons'), r('./dist/icons'), { recursive: true });
  },
});

// افتتاحية الشعار (web/intro.html) في صفحتي التطبيق والدخول
const intro = (): Plugin => ({
  name: 'midani-intro',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace('<!-- intro -->', () => readFileSync(r('./web/intro.html'), 'utf8').replace(/<!--[\s\S]*?-->\s*/g, '')) },
});

export default defineConfig(({ mode }) => ({
  root: r('./web'),
  plugins: [react(), tailwindcss(), intro(), ...(mode === 'trial' ? [trial()] : [])],
  resolve: {
    alias: [
      { find: '@', replacement: r('./web/src') },
      // يمنع وسم <style> الذي تضيفه نوافذ Radix لقفل التمرير (انظر web/src/shims/remove-scroll-bar.ts)
      { find: /^react-remove-scroll-bar$/, replacement: r('./web/src/shims/remove-scroll-bar.ts') },
    ],
  },
  build: {
    outDir: r('./dist'),
    emptyOutDir: true,
    // لا ملفات صغيرة مضمّنة كنص base64 داخل الشيفرة: كل ملف من الموقع نفسه
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        app: r('./web/app.html'),
        login: r('./web/login.html'),
        setup: r('./web/setup.html'),
        help: r('./web/help.html'),
      },
    },
  },
}));
