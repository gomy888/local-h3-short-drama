// voice-prompt.mjs 行为自检：向后兼容 + 新增能力（8 项）
// 用法：node scripts/voice-prompt.selftest.mjs
import { buildVoicePhrase, injectVoice, parseDialogue } from './voice-prompt.mjs';

let fail = 0;
const eq = (name, got, want) => {
  const ok = got === want;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `\n   got:  ${got}\n   want: ${want}`}`);
};

const P = 'x; (S1) the boy announces: <d>[Chinese] 已录屏。</d>';
const P2 = 'x; (S1) the father asks: <d>[Chinese] 那篇作文……</d>; (S1) the father asks: <d>[Chinese] 你妈给了多少稿费？</d>';
const profile = {
  names: { 王一鸣: 'the boy', 王大力: 'the father' },
  chars: { 王一鸣: { phrase: 'with a bright, high-pitched child voice', accent: null } },
};

// 1) 无档案 → 提示词一字不动
eq('无档案 → 原样', injectVoice(P, { profile: {}, shotVoice: {}, dlg: [['王一鸣', 'L1']] }), P);

// 2) 有档案无 shotVoice → 只写音色（向后兼容）
eq('只写音色',
  injectVoice(P, { profile, shotVoice: {}, dlg: [['王一鸣', 'L1']] }),
  'x; (S1) the boy with a bright, high-pitched child voice announces: <d>[Chinese] 已录屏。</d>');

// 3) 音色 + 语气 + 语速（向后兼容）
eq('音色+语气+语速',
  buildVoicePhrase(profile.chars.王一鸣, { tone: 'loud, triumphant', pace: 'fast' }),
  'with a bright, high-pitched child voice, in a loud, triumphant tone, at a quick and clipped pace');

// 4) toneOnly：只写语气/语速，不碰音色
eq('toneOnly 只写语气语速',
  injectVoice(P, { profile, shotVoice: { 王一鸣: { tone: 'loud, triumphant', pace: 'fast' } }, dlg: [['王一鸣', 'L1']], toneOnly: true }),
  'x; (S1) the boy in a loud, triumphant tone, at a quick and clipped pace announces: <d>[Chinese] 已录屏。</d>');

// 5) 无音色档案时也能只写语气
eq('无音色档案只写语气',
  buildVoicePhrase({}, { tone: 'hesitant, questioning', pace: 'slow' }),
  'in a hesitant, questioning tone, at a slow, careful pace');

// 6) 同镜逐句不同语气（cursor 回归：不能全叠到第一句）
eq('同镜逐句不同语气',
  injectVoice(P2, {
    profile,
    shotVoice: { 王大力: [{ tone: 'hesitant, questioning', pace: 'slow' }, { tone: 'curious, probing', pace: 'medium' }] },
    dlg: [['王大力', 'L1'], ['王大力', 'L2']],
    toneOnly: true,
  }),
  'x; (S1) the father in a hesitant, questioning tone, at a slow, careful pace asks: <d>[Chinese] 那篇作文……</d>; '
  + '(S1) the father in a curious, probing tone, at an even and conversational pace asks: <d>[Chinese] 你妈给了多少稿费？</d>');

// 7) 幂等：注入两次不叠加
const once = injectVoice(P, { profile, shotVoice: { 王一鸣: { tone: 'flat' } }, dlg: [['王一鸣', 'L1']], toneOnly: true });
eq('幂等', injectVoice(once, { profile, shotVoice: { 王一鸣: { tone: 'flat' } }, dlg: [['王一鸣', 'L1']], toneOnly: true }), once);

// 8) 台词本身不被改动
const dl = (s) => s.match(/<d>\[Chinese\][\s\S]*?<\/d>/g).join('|');
eq('台词零改动',
  dl(injectVoice(P2, { profile, shotVoice: { 王大力: { tone: 'x' } }, dlg: [['王大力', 'L1'], ['王大力', 'L2']], toneOnly: true })),
  dl(P2));

console.log(fail ? `\n✗ ${fail} 项未过` : '\n✓ 全部通过');
process.exit(fail ? 1 : 0);
