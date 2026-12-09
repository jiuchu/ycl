// 《云初令》云包场：累计座位 / 可领余座 / 分区 / 贡献榜，外加自己攒的日序列。
//
// 上游是剧风向的剧集接口（匿名、回包带 ACAO:*），它是自动去爱奇艺云包场活动页取数的，
// 那一块自带 sourceUrl 与 capturedAt，所以界面能如实写「取自爱奇艺云包场活动页 · 更新于几时」。
// 单价 unitPrice 是回包直接给的（30），估算金额 estimatedAmount === unitPrice × totalSeats
// 已经逐字对过（30×400878=12026340），所以卡片上那句「按 ¥30/座折算」不是我们替他算的口径。
//
// 用法：node fetch_cloud_party.mjs
//   环境变量：CP_ID(剧风向剧集 id) CP_OUT(默认脚本旁边的 cloud-party.json)
//
// 为什么 series 只留 3 天、days 永久留：series 是 30 分钟一个点，全留一年就是一万七千行；
// 而跨周跨月的增长看的是按天那一条，取当天最后一个 series 点即可，两者不重复。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = 'https://heat.971014.xyz';
const DRAMA = process.env.CP_ID || 'd_9556bc614246455d';
const OUT = process.env.CP_OUT || path.join(HERE, 'cloud-party.json');
const SERIES_KEEP_DAYS = 3;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const bjISO = d => new Date(new Date(d).getTime() + 8 * 3600000).toISOString();
const bjDay = d => bjISO(d).slice(0, 10);
const num = v => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));

async function main() {
  const r = await fetch(`${BASE}/api/dramas/${DRAMA}?window=24h`,
    { headers: { 'user-agent': UA, referer: BASE + '/' } });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { throw new Error(`HTTP ${r.status} 回的不是 JSON`); }
  if (r.status !== 200) throw new Error(`HTTP ${r.status} ${String(text).slice(0, 80)}`);
  const cp = (j.cloudParty || [])[0];
  if (!cp) throw new Error('回包没有 cloudParty 那一块（这部剧还没开云包场活动，或上游还没发现）');
  if (cp.lastError) throw new Error(`上游自己报：${String(cp.lastError).slice(0, 120)}`);

  const now = {
    totalSeats: num(cp.totalSeats), availableSeats: num(cp.availableSeats),
    bookerCount: num(cp.bookerCount), addonSeats: num(cp.addonSeats),
    estimatedAmount: num(cp.estimatedAmount), unitPrice: num(cp.unitPrice),
    delta1h: num(cp.delta1h), delta24h: num(cp.delta24h),
    isPartial: cp.isPartial === true,
    conditionSummary: String(cp.conditionSummary || ''),
    capturedAt: cp.capturedAt || null
  };
  const areas = (cp.areas || []).map(a => ({
    name: String(a.name || ''), seats: num(a.seats), available: num(a.available),
    bookers: num(a.bookers), addonSeats: num(a.addonSeats)
  })).filter(a => a.name);
  const topBookers = (cp.topBookers || []).map(b => ({
    name: String(b.name || ''), area: String(b.area || ''), seats: num(b.seats),
    addonSeats: num(b.addonSeats), available: num(b.available)
  })).filter(b => b.name).slice(0, 12);
  const todaySessions = (cp.todaySessions || []).map(s => ({
    key: String(s.sessionKey || ''), area: String(s.area || ''),
    booker: String(s.bookerName || ''), start: String(s.startTime || ''),
    status: String(s.status || ''), reward: String(s.rewardName || '')
  })).slice(0, 24);
  const pts = (cp.series || []).filter(p => p && p.t).map(p => ({
    t: p.t, seats: num(p.seats), available: num(p.available),
    bookers: num(p.bookers), amount: num(p.amount)
  }));

  let old = { days: [], series: [] };
  if (fs.existsSync(OUT)) {
    try { old = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { console.log('旧档案读不动，按新建处理'); }
  }

  // series：按时刻去重，只留最近 SERIES_KEEP_DAYS 天
  const byT = new Map((old.series || []).map(p => [p.t, p]));
  pts.forEach(p => byT.set(p.t, p));
  const floor = new Date(Date.now() - SERIES_KEEP_DAYS * 86400000).toISOString();
  const series = [...byT.values()].filter(p => p.t >= floor).sort((a, b) => a.t.localeCompare(b.t));

  // days：每个北京日取当天最后一个点，永久保留
  const lastOfDay = new Map();
  (old.days || []).forEach(d => { if (d && d.d) lastOfDay.set(d.d, d); });
  series.forEach(p => {
    const d = bjDay(p.t);
    const prev = lastOfDay.get(d);
    if (!prev || prev.t < p.t) {
      lastOfDay.set(d, { d, t: p.t, seats: p.seats, available: p.available,
                         bookers: p.bookers, amount: p.amount });
    }
  });
  const days = [...lastOfDay.values()].sort((a, b) => a.d.localeCompare(b.d));

  const doc = {
    rc: 0,
    at: bjISO(new Date()).slice(0, 16).replace('T', ' '),   // 推送脚本按 at 判新鲜度
    drama: DRAMA,
    title: j.title || cp.title || '云初令',
    platform: cp.platform || 'iqiyi',
    sourceUrl: cp.sourceUrl || '',
    activityCode: cp.activityCode || '',
    note: String(cp.note || ''),
    now, areas, topBookers, todaySessions, series, days,
    seriesKeepDays: SERIES_KEEP_DAYS
  };
  fs.writeFileSync(OUT, JSON.stringify(doc, null, 1));
  console.log(`云包场 ${doc.at} 总座位 ${now.totalSeats} 可领 ${now.availableSeats} `
    + `场次 ${now.bookerCount} 分区 ${areas.length} 曲线点 ${series.length} 已攒 ${days.length} 天`);
  return doc;
}

main().catch(e => {
  console.error('云包场采集失败：' + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
