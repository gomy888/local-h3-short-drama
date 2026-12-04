// 核对本机 ComfyUI 上 H3 节点的**真实**输入字段，别照抄别处的图结构。
//
// 为什么需要：H3 节点群是自定义节点，字段会随版本变。
// 照抄旧项目里的节点图，很容易带着过时的必填项或写错动态输入名提交，
// 而 ComfyUI 对「缺失必填」只在日志里报一行 validation error，不容易对上号。
//
// 用法：node h3-node-check.mjs [API=http://127.0.0.1:8188]
import process from 'node:process';

const API = process.argv[2] ?? 'http://127.0.0.1:8188';
const CLASSES = [
  'MiniMaxH3AudioConditioningT8',
  'MiniMaxH3DualClockSamplerT8',
  'MiniMaxH3AVDecodeT8',
  'MiniMaxH3OutputTrimT8',
  'MiniMaxH3SafeAVSaveT8Advanced',
  'MiniMaxH3LoRACompatibilityLoaderT8Advanced',
];

for (const c of CLASSES) {
  let info;
  try {
    const r = await fetch(`${API}/object_info/${c}`);
    if (!r.ok) { console.log(`\n${c}\n  ✗ HTTP ${r.status} —— 该节点不存在（自定义节点没装？）`); continue; }
    info = (await r.json())[c];
  } catch (e) {
    console.log(`\n${c}\n  ✗ 连不上 ${API}：${e.message}`);
    continue;
  }
  if (!info) { console.log(`\n${c}\n  ✗ 节点未注册`); continue; }

  const req = Object.keys(info.input?.required ?? {});
  const opt = Object.keys(info.input?.optional ?? {});
  console.log(`\n${c}`);
  console.log(`  必填: ${req.join(', ') || '（无）'}`);
  console.log(`  可选: ${opt.join(', ') || '（无）'}`);

  // 动态输入（COMFY_AUTOGROW_V3）：optional.<name> = ["COMFY_AUTOGROW_V3", {template:{prefix,max}}]
  for (const [k, v] of Object.entries(info.input?.optional ?? {})) {
    if (!Array.isArray(v) || v[0] !== 'COMFY_AUTOGROW_V3') continue;
    const t = v[1]?.template ?? {};
    const prefix = t.prefix ?? '?';
    const max = t.max ?? '?';
    console.log(`  动态输入: ${k}.${prefix}0..${max} → 最多 ${Number(max) + 1} 张，`
      + `提交时写成 "${k}.${prefix}0" / "${k}.${prefix}1" …`);
  }
}
