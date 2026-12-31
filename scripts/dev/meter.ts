// التطبيق نفسه ومعه عدّاد لاستعلامات القاعدة، للفحص وحده (boot.mjs). لا يُنشر: wrangler.toml يشير إلى src/index.ts.
// كلاود فلير يوقف الطلب الذي يتجاوز حده من الاستعلامات (50 في الخطة المجانية)، فيحفظ الفحص العدد دون ذلك.
// كل جملة في ‎batch‎ تُعدّ وحدها، لأن الأسلم أن تُحسب كذلك.
import app from '../../src/index';
import type { Env } from '../../src/env';

const max: Record<string, number> = {};

function metered(env: Env): { env: Env; done: (name: string) => void } {
  let n = 0;
  const DB = new Proxy(env.DB, {
    get(db, p) {
      if (p === 'batch') return (list: D1PreparedStatement[]) => { n += list.length; return db.batch(list); };
      if (p === 'prepare') return (sql: string) => count(db.prepare(sql));
      const v = Reflect.get(db, p, db);
      return typeof v === 'function' ? v.bind(db) : v;
    },
  });
  // الجملة تبقى كما هي حتى يقبلها ‎batch‎، ويُلفّ تنفيذها وحده
  const count = (st: D1PreparedStatement): D1PreparedStatement => {
    const bind = st.bind.bind(st);
    st.bind = (...a) => count(bind(...a));
    for (const k of ['all', 'run', 'first', 'raw'] as const) {
      const f = (st[k] as (...a: unknown[]) => unknown).bind(st);
      (st as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => { n++; return f(...a); };
    }
    return st;
  };
  return { env: { ...env, DB }, done: (name) => { max[name] = Math.max(max[name] || 0, n); } };
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname === '/__d1') return Response.json(max);
    const m = metered(env);
    try { return await app.fetch(req, m.env); } finally { m.done(pathname.replace(/\d{4,}/g, 'N')); }
  },
  async scheduled(event, env, ctx) {
    const m = metered(env);
    const work: Promise<unknown>[] = [];
    await app.scheduled(event, m.env, { ...ctx, waitUntil: (p: Promise<unknown>) => { work.push(p); } } as ExecutionContext);
    await Promise.all(work);
    m.done('cron:' + new Date(event.scheduledTime).getUTCMinutes());
  },
} satisfies ExportedHandler<Env>;
