// 剧云录的逐分钟热度按「日期」回捞，只回当天和指定日：今天不存，明天就再也拿不回今天这条线。
// 用法：node fetch_heat_day.mjs            收今天 + 昨天，合进 heat-day.json
//       node fetch_heat_day.mjs 2026-12-09 只收指定那天（补档用）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO_ID = '1if5dqx9ksd';
const TITLE = '云初令';
const PREMIERE = '2026-12-09';
const DST = path.join(HERE, 'heat-day.json');
const PROXY = u => 'https://proxy.jiuchu.top/proxy?url=' + encodeURIComponent(u);
const histUrl = d => 'https://juyunlu.top/heat?action=get_history&video_id=' + VIDEO_ID +
  '&platform=iqiyi&date=' + d + '&max_points=1440';
const KEEP_DAYS = 60;

const bj = (d = new Date()) => new Date(d.getTime() + 8 * 3600e3).toISOString();
const bjDay = (d = new Date()) => bj(d).slice(0, 10);
const argDay = process.argv[2];

async function pull(day) {
  const u = histUrl(day);
  let r;
  try {
    r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://juyunlu.top/' } });
  } catch (e) {
    r = await fetch(PROXY(u));            // 直连断了走 Worker，取的是同一份数据
  }
  if (!r.ok) throw new Error(day + ' HTTP ' + r.status);
  const j = JSON.parse(await r.text());
  if (!j.success) throw new Error(day + ' success=false');
  const pts = (j.records || [])
    .filter(x => (x.record_time || '').startsWith(day) && x.heat_value != null)
    .map(x => ({ t: x.record_time.slice(11, 16), v: Number(x.heat_value) }))
    .sort((a, b) => a.t < b.t ? -1 : 1);
  return { pts, raw: (j.records || []).length };
}

/* 上游偶尔回一格 0（当天没数时占位），整段留空就等于这条线不存在，单独报出来别混进「没抓到」。 */
function shape(pts) {
  if (pts.length < 2) return null;
  const mm = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  /* 间隔按整段跨度平均，不拿第一格当代表：开头那一格可能是 4 分钟，后面全是一分钟一条。 */
  const step = Math.round((mm(pts.at(-1).t) - mm(pts[0].t)) / (pts.length - 1) * 10) / 10;
  let bi = 1, bv = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i].v - pts[i - 1].v;
    if (d > bv) { bv = d; bi = i; }
  }
  const top = pts.reduce((a, x) => (x.v > a.v ? x : a), pts[0]);
  return { step, top, jump: { t: pts[bi].t, d: bv }, first: pts[0], last: pts.at(-1) };
}

const prev = fs.existsSync(DST) ? JSON.parse(fs.readFileSync(DST, 'utf8')) : null;
const days = Object.assign({}, prev && prev.days || {});
/* 开播日之前的那天上游必然回空（剧还没上），问它就是白搭一发请求，还会在档案里挂一条永远消不掉的 lastError。 */
const want = argDay ? [argDay] : [bjDay(), bjDay(new Date(Date.now() - 864e5))];
const target = want.filter(d => d >= PREMIERE);
const skipped = want.filter(d => d < PREMIERE);
const errors = [];
let touched = 0;
if (skipped.length) console.log(`跳过 ${skipped.join(' / ')}：早于开播日 ${PREMIERE}，那边本来就没有数`);

for (const d of target) {
  try {
    const { pts, raw } = await pull(d);
    if (!pts.length) { errors.push(d + ':0/空'); continue; }
    const before = (days[d] || []).length;
    if (before && pts.length < before * 0.5) {
      errors.push(`${d}:只回 ${pts.length} 点（档案里已有 ${before}）⇒ 保留旧的`);
      continue;
    }
    days[d] = pts;
    touched++;
    const s = shape(pts);
    console.log(`${d} ${pts.length} 点（回包 ${raw}）` + (s
      ? ` · 间隔约 ${s.step} 分 · ${s.first.t} ${s.first.v} → ${s.last.t} ${s.last.v}`
        + ` · 峰值 ${s.top.v}@${s.top.t} · 最大单格跳升 +${s.jump.d}@${s.jump.t}`
      : ' · 只有 1 个点'));
  } catch (e) {
    errors.push(d + ':' + String(e.message || e).slice(0, 40));
  }
}

const keys = Object.keys(days).sort();
if (!keys.length) { console.log('档案是空的：' + (errors.join(' / ') || '没抓到任何一天')); process.exit(1); }
while (keys.length > KEEP_DAYS) delete days[keys.shift()];
const out = {
  title: TITLE,
  at: bj().slice(0, 16).replace('T', ' '),
  captured_at: bj(),
  premiere: PREMIERE,
  runs: (prev && prev.runs || 0) + 1,
  days,
  lastError: errors.length ? errors.join(' | ').slice(0, 200) : null
};
fs.writeFileSync(DST, JSON.stringify(out));
console.log(`写 ${path.basename(DST)} · ${keys.length} 天 ${keys[0]}→${keys.at(-1)}` +
  ` · 共 ${keys.reduce((a, k) => a + out.days[k].length, 0)} 点 · 第 ${out.runs} 拍` +
  (errors.length ? ` · ⚠ ${errors.join(' / ')}` : ''));
if (!touched && !prev) { console.log('一天都没抓到'); process.exit(1); }
