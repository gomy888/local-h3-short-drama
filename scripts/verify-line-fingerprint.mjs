// 台词逐字指纹锁：核对 shots 里的 <d>[Chinese] 台词与原始台词表是否逐字一致。
//
// 为什么需要：builder 校验的是「不重不漏」，但**不校验逐字**——
// 提示词里手滑把「一根，一碗的意思」写成「一根，一碗意思」，builder 照样放行。
// 只靠「全库 <d> 总数不变」也抓不到替换（数量一样，内容变了）。
//
// 用法：
//   node verify-line-fingerprint.mjs <shots.json> <lines.json>
//   node verify-line-fingerprint.mjs <shots.json> <lines.json> --quiet
//
// shots.json : build-wjm / build-shots 产出的分镜数组，每项含 prompt 字段
// lines.json : { "lines": ["台词1", "台词2", ...] }  ← 从**原始剧本**抽出来的台词表
//
// 退出码：0 = 逐字一致；1 = 有差异。
import fs from 'node:fs';

const shotsFile = process.argv[2];
const linesFile = process.argv[3];
const quiet = process.argv.includes('--quiet');

if (!shotsFile || !linesFile) {
  console.error('用法：node verify-line-fingerprint.mjs <shots.json> <lines.json> [--quiet]');
  process.exit(2);
}

const shots = JSON.parse(fs.readFileSync(shotsFile, 'utf8'));
const src = JSON.parse(fs.readFileSync(linesFile, 'utf8'));
const srcLines = src.lines ?? src.LINES ?? [];
if (!Array.isArray(srcLines) || !srcLines.length) {
  console.error('✗ lines.json 里没有 lines 数组');
  process.exit(2);
}

// 从 prompt 里抽出所有 <d>[Chinese] ...</d>
const dRe = /<d>\[Chinese\]\s*([\s\S]*?)\s*<\/d>/g;
const got = [];
for (const s of shots) {
  const p = s.prompt ?? '';
  let m;
  while ((m = dRe.exec(p)) !== null) got.push({ seg: s.segment ?? '?', line: m[1].trim() });
}

const norm = (x) => x.replace(/\s+/g, '').replace(/[""]/g, '"');
const gotSet = new Map();
for (const g of got) {
  const k = norm(g.line);
  if (!gotSet.has(k)) gotSet.set(k, []);
  gotSet.get(k).push(g.seg);
}
const srcSet = new Map();
for (const l of srcLines) {
  const k = norm(l);
  srcSet.set(k, (srcSet.get(k) ?? 0) + 1);
}

const missing = [];
const extra = [];
const countMismatch = [];
for (const [k, n] of srcSet) {
  const g = gotSet.get(k)?.length ?? 0;
  if (g === 0) missing.push(k);
  else if (g !== n) countMismatch.push(`${k}（原文 ${n} 次 / 分镜 ${g} 次）`);
}
for (const [k, segs] of gotSet) {
  if (!srcSet.has(k)) extra.push(`${k}（出现在 ${segs.join(' ')}）`);
}

const dup = [...gotSet.entries()].filter(([, segs]) => segs.length > 1)
  .map(([k, segs]) => `${k} ×${segs.length}（${segs.join(' ')}）`);

const ok = !missing.length && !extra.length && !countMismatch.length;

if (!quiet || !ok) {
  console.log(`台词指纹核对：原文 ${srcLines.length} 条 / 分镜 <d> ${got.length} 条`);
  if (missing.length) { console.log(`\n✗ 原文有、分镜没有（${missing.length}）：`); missing.forEach((m) => console.log('  ' + m)); }
  if (extra.length) { console.log(`\n✗ 分镜有、原文没有（${extra.length}）：`); extra.forEach((m) => console.log('  ' + m)); }
  if (countMismatch.length) { console.log(`\n✗ 出现次数不符（${countMismatch.length}）：`); countMismatch.forEach((m) => console.log('  ' + m)); }
  if (dup.length) { console.log(`\n⚠ 分镜内重复台词（${dup.length}）：`); dup.forEach((m) => console.log('  ' + m)); }
  console.log(ok ? '\n✓ 逐字一致' : '\n✗ 台词与原文不一致');
}
process.exit(ok ? 0 : 1);
