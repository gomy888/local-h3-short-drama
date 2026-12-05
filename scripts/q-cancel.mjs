// 撤掉 ComfyUI 队列里的任务（按 prompt_id / number / 镜号都行），撤完必须回查是否真离队。
//
// ★ 为什么必须用 prompt_id：
//   本机 ComfyUI 0.34.0 的 POST /queue {"delete":[N]} 里，
//   server.py 写的是 `delete_func = lambda a: a[1] == id_to_delete`
//   —— 匹配的是 **a[1]（prompt_id）**，不是队列号。
//   传队列号会「HTTP 200 + 空 body」但**一条都没删**，静默失效。
//
// ★ running 的任务也能撤：
//   POST /api/jobs/{prompt_id}/cancel 对 pending 走 dequeue、对 running 走 interrupt，
//   是本机这版 ComfyUI 才有的接口。旧笔记里「running 的删不掉」已过时——
//   撤掉它能省下一整镜（10—11 分钟）的 GPU，并且避免陈旧提示词的出片按 mtime 盖掉好版本。
//
// 用法：
//   node q-cancel.mjs --dry E04-09 E04-01        先看会撤哪些（不真撤）
//   node q-cancel.mjs E04-09 288bf63d-7ddf-...   撤掉（镜号或 prompt_id 都认）
import process from 'node:process';

const API = process.argv.includes('--api')
  ? process.argv[process.argv.indexOf('--api') + 1]
  : 'http://127.0.0.1:8188';
const dry = process.argv.includes('--dry');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--') && a !== process.argv[process.argv.indexOf('--api') + 1]);

if (!args.length) {
  console.error('用法: node q-cancel.mjs [--dry] <镜号|prompt_id> ...');
  process.exit(1);
}

const q = await (await fetch(`${API}/queue`)).json();
const all = [
  ...(q.queue_running ?? []).map((t) => ({ t, state: 'RUN' })),
  ...(q.queue_pending ?? []).map((t) => ({ t, state: 'PEN' })),
];

const hits = [];
for (const key of args) {
  const found = all.filter(({ t }) => {
    if (t[1] === key) return true;                       // prompt_id
    if (String(t[0]) === key) return true;                // 队列号
    const seg = String(t[2]?.['12']?.inputs?.filename_prefix ?? '').split('/').pop();
    return seg === key;                                    // 镜号，如 E04-09
  });
  if (!found.length) { console.log(`· ${key}：队列里没有（已渲完 / 已离队）`); continue; }
  for (const f of found) hits.push({ key, ...f });
}

// 同一条任务可能被多个 key 命中，按 prompt_id 去重
const uniq = new Map(hits.map((h) => [h.t[1], h]));

if (dry) {
  console.log('--- 将撤掉 ---');
  for (const { key, t, state } of uniq.values()) {
    const seg = String(t[2]?.['12']?.inputs?.filename_prefix ?? '').split('/').pop();
    console.log(`  ${state}  number=${t[0]}  seg=${seg}  pid=${t[1]}  (匹配 "${key}")`);
  }
  console.log(`共 ${uniq.size} 条（--dry，未撤）`);
  process.exit(0);
}

for (const { t, state } of uniq.values()) {
  const r = await fetch(`${API}/api/jobs/${t[1]}/cancel`, { method: 'POST' });
  console.log(`cancel ${state} number=${t[0]} pid=${t[1]} -> HTTP ${r.status} ${await r.text()}`);
}

await new Promise((r) => setTimeout(r, 1500));
const q1 = await (await fetch(`${API}/queue`)).json();
const pend = (q1.queue_pending ?? []).map((t) => t[1]);
const run = (q1.queue_running ?? []).map((t) => t[1]);
console.log('--- 回查 ---');
for (const { t, state } of uniq.values()) {
  const st = pend.includes(t[1]) ? '仍在 pending ❌' : run.includes(t[1]) ? '仍在 running ❌' : '已离队 ✅';
  console.log(`  ${state} number=${t[0]} pid=${t[1]}: ${st}`);
}
console.log(`pending 剩余 ${pend.length}，running ${run.length}`);
