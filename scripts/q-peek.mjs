// 按 number 排序查看 ComfyUI 队列，确认任务实际执行顺序与插队是否生效。
//
// 为什么需要：ComfyUI 的 /queue 返回的是 heap 数组，**不按 number 排序**，
// 直接看数组顺序会误判插队位置。另外 running 数组的元素是 [number, prompt_id, prompt, ...]，
// 取条目必须 .map(p => p[0])，直接 [0] 会拿到整个数组。
//
// 用法：node q-peek.mjs [显示条数=8] [API=http://127.0.0.1:8188]
import process from 'node:process';

const API = process.argv[3] ?? 'http://127.0.0.1:8188';
const N = Number(process.argv[2] ?? 8);

const q = await (await fetch(`${API}/queue`)).json();
const running = (q.queue_running ?? []).map((x) => ['RUN', x]);
const pending = (q.queue_pending ?? []).map((x) => ['PEN', x]);
const all = [...running, ...pending].sort((a, b) => a[1][0] - b[1][0]);

console.log(`running: ${running.length}  pending: ${pending.length}  (共 ${all.length})`);
for (const [state, it] of all.slice(0, N)) {
  const s = JSON.stringify(it[2]);
  const seg = s.match(/filename_prefix[^"]*"([^"]+)/);
  console.log(`  ${state}  number=${it[0]}  ${seg ? seg[1] : '?'}`);
}
if (all.length > N) console.log(`  … 另有 ${all.length - N} 条`);
