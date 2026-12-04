#!/usr/bin/env node
// 对白声线一致性判据。
//
// 查什么：
//   1) 声线档案覆盖 —— 每个说话角色在档案里都有条目吗
//   2) 音色/音高跨镜漂移 —— 同一角色各镜的声线短语是否还是档案里那句
//   3) 同镜内同一角色多个 (S#) —— 一次生成里出现两个说话人 ID → 可能出两条嗓子
//   4) 说话人 ID 跨镜漂移 —— 默认只 WARN（逐镜独立渲染时不影响模型）；
//      加 --strict-ids 才判 FAIL（单次多镜生成的场景才致命）
//   5) 语调/语速/动词自相矛盾
//   6) 逐镜写法与档案不符（tone / pace）
//   7) 台词红线 —— <d> 之外有中文、<d> 之内没有中文
//
// 用法：
//   node voice-check.mjs <shots.json> --profile <voice-profile.json> [--strict-ids] [--json]
//   node voice-check.mjs --selftest        # 阳性对照：坏样例必须报警
//
// 退出码：0 = 无 FAIL（有 WARN 也算通过），1 = 有 FAIL 或自检失败。
//
// 设计约束（见 references/voice-tone.md）：
//   - 音色/音高属于角色，跨镜必须一致；语调/语速属于场景，逐镜可变，不得因此报警。
//   - 没设声线档案的老片不报漂移，只报「未覆盖」，避免把新功能当成缺陷。
//   - 判据静默失效 = 假通过：入口判断必须用 pathToFileURL（中文路径会百分号编码）。

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseDialogue } from './voice-prompt.mjs';

const VERBS = new Set([
  'whisper', 'whispers', 'murmur', 'murmurs', 'mutter', 'mutters', 'mumble', 'mumbles',
  'say', 'says', 'ask', 'asks', 'answer', 'answers', 'call', 'calls', 'add', 'adds',
  'announce', 'announces', 'declare', 'declares', 'order', 'orders', 'shout', 'shouts',
  'yell', 'yells', 'scream', 'screams', 'reply', 'replies', 'continue', 'continues',
  'explain', 'explains', 'complain', 'complains', 'protest', 'protests', 'suggest',
  'suggests', 'note', 'notes', 'read', 'reads', 'sing', 'sings', 'laugh', 'laughs',
  'snap', 'snaps', 'drawl', 'drawls', 'exclaim', 'exclaims', 'blurt', 'blurts',
  'repeat', 'repeats', 'insist', 'insists', 'demand', 'demands', 'wonder', 'wonders',
  'hesitate', 'hesitates', 'stammer', 'stammers', 'babble', 'babbles', 'groan', 'groans',
]);
const PREPS = new Set(['out', 'at', 'in', 'to', 'for', 'with', 'through']);

const PACE_SLOW = ['slow', 'unhurried', 'careful', 'deliberate', 'halting', 'steady', 'uneven'];
const PACE_FAST = ['fast', 'quick', 'rapid', 'brisk', 'clipped', 'frantic', 'rushed'];
const TONE_SOFT = ['gentle', 'soft', 'tender', 'hushed', 'calm', 'warm', 'sincere', 'subdued', 'quiet', 'light'];
const TONE_HARD = ['heated', 'angry', 'sharp', 'fierce', 'stern', 'harsh', 'cutting', 'furious', 'irritated'];
const VERB_SOFT = ['whispers', 'whisper', 'murmurs', 'murmur', 'mutters', 'mutter', 'mumbles'];
const VERB_LOUD = ['shouts', 'shout', 'yells', 'yell', 'screams', 'scream', 'bellows', 'roars'];

/**
 * 「只写了语气/语速、没写音色」的声线短语长什么样：
 *   in a loud, triumphant tone, at a quick and clipped pace
 * 判据要认得出这一档（2026-12-05 起 voice-prompt.mjs 支持 toneOnly），
 * 否则合法用法会被误判成音色漂移。
 */
const TONE_ONLY_RE = /^\s*,?\s*((in|at) a .*\b(tone|pace)\b)(, (in|at) a .*\b(tone|pace)\b)*$/;
const NOT_TIMBRE_RE = /\b(voice|accent|pitch)\b/;

function has(words, text) {
  const t = String(text || '').toLowerCase();
  return words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(t));
}

function lastWord(s) {
  const m = String(s || '').match(/([A-Za-z]+)\s*$/);
  return m ? m[1] : null;
}

/** 剥掉句末的交付动词（含 calls out / shouts at 这类两词动词）。 */
function stripVerb(h) {
  let rest = String(h || '').trim();
  let w = lastWord(rest);
  if (w && PREPS.has(w.toLowerCase())) {
    rest = rest.slice(0, rest.length - w.length).trim();
    w = lastWord(rest);
  }
  let verb = '';
  if (w && VERBS.has(w.toLowerCase())) {
    verb = w;
    rest = rest.slice(0, rest.length - w.length).trim();
  }
  return { rest, verb };
}

/** 从台词头部认出说话人（按已知短名匹配），并切出声线短语。 */
function resolveHead(head, nameIndex) {
  const h = String(head || '').trim().replace(/[:：\s]+$/, '');
  if (!h) return { char: null, name: '', voice: '', verb: '' };
  const { rest, verb } = stripVerb(h);
  let char = null;
  let name = '';
  let best = -1;
  for (const [c, n] of nameIndex) {
    const at = rest.indexOf(n);
    if (at >= 0 && n.length > best) { best = n.length; char = c; name = n; }
  }
  const voice = name ? rest.replace(name, ' ').trim() : rest;
  // 剥不掉的残余若只剩一个词，那一定是交付动词（wails / speaks / blusters…），
  // 不是声线短语 → 不该报声线漂移。动词表不可能穷举，用词数兜底。
  if (voice && !/\s/.test(voice)) {
    return { char, name, voice: '', verb: voice };
  }
  return { char, name, voice, verb };
}

function normalizeProfile(j) {
  const names = (j && j.names) || {};
  const chars = (j && j.chars) || {};
  const nameIndex = Object.entries(names).sort((a, b) => String(b[1]).length - String(a[1]).length);
  return { raw: j, names, chars, nameIndex, shots: (j && j.shots) || {} };
}

function loadProfile(path) {
  if (!path) return null;
  return normalizeProfile(JSON.parse(fs.readFileSync(path, 'utf8')));
}

function loadShots(path) {
  const j = JSON.parse(fs.readFileSync(path, 'utf8'));
  if (Array.isArray(j)) return j;
  return Object.keys(j).sort((a, b) => Number(a) - Number(b)).map((k) => j[k]);
}

export function check(shots, profile, opts = {}) {
  const strictIds = !!opts.strictIds;
  const findings = [];
  const perCharId = new Map();   // char -> Map(shotId -> 首次出现的 (S#))
  const seenChars = new Set();
  const unresolved = new Set();

  for (const s of shots) {
    const id = s.segment || `shot#${s.idx ?? '?'}`;
    const prompt = s.prompt || '';
    const dialogs = parseDialogue(prompt);
    const shotIds = new Map();   // char -> Set((S#))，用于「同镜内同角色多 ID」检测

    // 台词红线：<d> 之外不得有中文
    const outside = prompt.replace(/<d>\[Chinese\][\s\S]*?<\/d>/g, '');
    if (/[\u4e00-\u9fff]/.test(outside)) {
      findings.push({ level: 'FAIL', code: 'CN_OUTSIDE_D', shot: id, msg: '<d> 之外出现中文（台词零改动红线）' });
    }

    dialogs.forEach((d, i) => {
      if (!d.text || !/[\u4e00-\u9fff]/.test(d.text)) {
        findings.push({ level: 'FAIL', code: 'CN_MISSING_IN_D', shot: id, msg: `<d> 第${i + 1}条没有中文台词` });
      }
      if (!d.head) {
        findings.push({ level: 'FAIL', code: 'NO_DELIVERY', shot: id, msg: `<d> 第${i + 1}条缺少交付短语（说话人身份不明）` });
        return;
      }
      const r = resolveHead(d.head, profile ? profile.nameIndex : []);
      if (!r.char) {
        unresolved.add(r.name || r.voice || '(未知)');
        return;
      }
      seenChars.add(r.char);
      if (d.id != null) {
        if (!shotIds.has(r.char)) shotIds.set(r.char, new Set());
        shotIds.get(r.char).add(d.id);
      }
      if (!profile) return;

      const p = profile.chars[r.char];
      if (!p || !p.phrase) {
        findings.push({ level: 'WARN', code: 'NO_PROFILE', shot: id, char: r.char, msg: `角色「${r.char}」没有声线档案` });
        return;
      }
      const phrase = String(p.phrase).replace(/\.$/, '');

      // 2) 音色漂移：声线短语必须以档案里的固定短语开头
      //
      // 2026-12-05 新增「只写语气/语速」档位后的修正：
      // 提示词里可能只写了 `in a X tone, at a Y pace`（音色交给角色参考图锁），
      // 这**不是**音色漂移 —— 漂移只该比「音色那部分」。
      // 判据不能把合法用法判成 FAIL，否则这条判据就没人敢用了。
      const toneOnly = !NOT_TIMBRE_RE.test(r.voice) && TONE_ONLY_RE.test(r.voice) && !r.voice.startsWith(phrase);
      if (!r.voice) {
        findings.push({
          level: 'WARN', code: 'NO_VOICE', shot: id, char: r.char,
          msg: '这一镜没写声线短语（同角色其它镜写了 → 跨镜会漂）',
        });
      } else if (toneOnly) {
        findings.push({
          level: 'INFO', code: 'TONE_ONLY', shot: id, char: r.char,
          msg: `只写了语气/语速、没有写音色「${phrase}」→ 音色由参考图锁，跨镜不会漂`,
        });
      } else if (!r.voice.startsWith(phrase)) {
        findings.push({
          level: 'FAIL', code: 'VOICE_DRIFT', shot: id, char: r.char,
          msg: `声线漂移：档案「${p.phrase}」→ 实际「${r.voice}」`,
        });
      }

      // 3) 同镜内同一角色多个 (S#)
      for (const [char, ids] of shotIds) {
        if (ids.size > 1) {
          findings.push({
            level: 'FAIL', code: 'SAME_SHOT_DUP_ID', shot: id, char,
            msg: `同一镜内同一角色拿到多个说话人 ID（${[...ids].sort((a, b) => a - b).map((i) => 'S' + i).join('/')}）→ 一次生成里出现两个说话人，可能出两条嗓子`,
          });
        }
      }

      // 4) 说话人 ID 跨镜漂移
      if (d.id != null) {
        if (!perCharId.has(r.char)) perCharId.set(r.char, new Map());
        const m = perCharId.get(r.char);
        const prev = m.get(id);
        if (prev === undefined) {
          const others = [...m.entries()].filter(([k]) => k !== id).map(([, v]) => v);
          if (others.length && !others.includes(d.id)) {
            findings.push({
              level: strictIds ? 'FAIL' : 'WARN', code: 'SPEAKER_ID_DRIFT', shot: id, char: r.char,
              msg: `说话人 ID 跨镜漂移：同一角色在别的镜是 (S${others[0]})，这里是 (S${d.id})`
                + (strictIds ? '' : '（逐镜独立渲染 → 不影响模型；单次多镜生成时才致命）'),
            });
          }
          m.set(id, d.id);
        }
      }

      // 5) 语调 / 语速 / 动词 互相矛盾
      const tail = `${r.voice} ${r.verb}`;
      if (has(PACE_SLOW, tail) && has(PACE_FAST, tail)) {
        findings.push({ level: 'FAIL', code: 'TONE_PACE_CONFLICT', shot: id, char: r.char, msg: `语速自相矛盾：「${tail}」` });
      }
      if (has(TONE_SOFT, tail) && has(TONE_HARD, tail)) {
        findings.push({ level: 'FAIL', code: 'TONE_CONFLICT', shot: id, char: r.char, msg: `语调自相矛盾：「${tail}」` });
      }
      if (has(VERB_SOFT, r.verb) && has(VERB_LOUD, r.verb)) {
        findings.push({ level: 'FAIL', code: 'VERB_CONFLICT', shot: id, char: r.char, msg: `动词矛盾：「${r.verb}」` });
      }

      // 6) 逐镜写法与档案不符
      const want = (profile.shots[id] || {})[r.char];
      if (want) {
        if (want.tone && !String(r.voice).includes(want.tone)) {
          findings.push({ level: 'WARN', code: 'TONE_MISMATCH', shot: id, char: r.char, msg: `档案要求 tone「${want.tone}」，实际没有` });
        }
        if (want.pace) {
          const paceMap = { slow: 'slow, careful', medium: 'even and conversational', fast: 'quick and clipped' };
          if (!String(r.voice).includes(paceMap[want.pace])) {
            findings.push({ level: 'WARN', code: 'PACE_MISMATCH', shot: id, char: r.char, msg: `档案要求 pace「${want.pace}」，实际没有` });
          }
        }
      }
    });
  }

  const levels = { FAIL: 0, WARN: 0, INFO: 0 };
  for (const f of findings) levels[f.level] = (levels[f.level] || 0) + 1;
  return {
    shots: shots.length,
    chars: [...seenChars],
    unresolvedSpeakers: [...unresolved],
    levels,
    findings,
    ok: levels.FAIL === 0,
  };
}

// ---------- 阳性对照自检 ----------
function selftest() {
  const profile = normalizeProfile({
    names: { 王大力: 'the father in the green checkered shirt' },
    chars: { 王大力: { phrase: 'with a low, slightly husky adult male voice', timbre: ['husky'], pitch: 'low' } },
    shots: { 'E01-01': { 王大力: { tone: 'guilty, hushed', pace: 'slow' } } },
  });
  const N = 'the father in the green checkered shirt';
  const P = 'with a low, slightly husky adult male voice';
  const mk = (seg, id, voice, tone, pace, verb, text) => ({
    segment: seg, idx: 1,
    prompt: `Ambience: room tone\nact; ${id} ${N}${voice ? ' ' + voice : ''}${tone ? ', in a ' + tone + ' tone' : ''}${pace ? ', at a ' + pace + ' pace' : ''} ${verb}: <d>[Chinese] ${text}</d>`,
  });
  // 一镜两句、同一个人、两个说话人 ID
  const mk2 = (seg, a, b) => ({
    segment: seg, idx: 1,
    prompt: `Ambience: room tone\nact; ${a.id} ${N} ${a.verb}: <d>[Chinese] ${a.text}</d>; `
      + `${b.id} ${N} ${b.verb}: <d>[Chinese] ${b.text}</d>`,
  });
  const shots = [
    mk('E01-01', '(S1)', P, 'guilty, hushed', 'slow, careful', 'whispers', '台词甲'),
    // 坏样例 1：音色被换成少年高音 → 必须报 VOICE_DRIFT
    mk('E01-02', '(S1)', 'with a bright, high-pitched young voice', 'sharp, heated', 'quick, clipped', 'shouts', '台词乙'),
    // 坏样例 2：同一角色在别的镜是 (S2) → 必须报 SPEAKER_ID_DRIFT
    mk('E01-03', '(S2)', P, 'guilty, hushed', 'slow, careful', 'whispers', '台词丙'),
    // 坏样例 3：一句里语调与语速互相打架 → 必须报冲突
    mk('E01-04', '(S1)', P, 'gentle, calm that turns sharp and heated', 'slow, careful that becomes quick and clipped', 'says', '台词丁'),
    // 坏样例 4：同一镜里同一个人两句却用了 (S1)/(S2) → 必须报 SAME_SHOT_DUP_ID
    mk2('E01-05',
      { id: '(S1)', verb: 'asks', text: '台词戊' },
      { id: '(S2)', verb: 'adds', text: '台词己' }),
    // 坏样例 5：两词动词（calls out）不得被误判成声线漂移
    mk('E01-06', '(S1)', P, 'sharp, heated', 'quick, clipped', 'calls out', '台词庚'),
    // 好样例 2：只写语气/语速（toneOnly 档）→ 不得报 VOICE_DRIFT
    mk('E01-07', '(S1)', '', 'loud, triumphant', 'quick, clipped', 'announces', '台词辛'),
  ];

  const r = check(shots, profile);
  const all = new Set(r.findings.map((f) => f.code));
  const failCodes = new Set(r.findings.filter((f) => f.level === 'FAIL').map((f) => f.code));
  const want = ['VOICE_DRIFT', 'SPEAKER_ID_DRIFT', 'TONE_PACE_CONFLICT', 'SAME_SHOT_DUP_ID'];
  const missing = want.filter((c) => !all.has(c));
  const mustFail = ['VOICE_DRIFT', 'TONE_PACE_CONFLICT', 'SAME_SHOT_DUP_ID'];
  const notFailing = mustFail.filter((c) => !failCodes.has(c));

  console.log('=== voice-check 阳性对照自检 ===');
  for (const f of r.findings) console.log(`  [${f.level}] ${f.code} @${f.shot}${f.char ? ' ' + f.char : ''} ${f.msg}`);

  // E01-06 只有两词动词，不该报 VOICE_DRIFT
  const falseDrift = r.findings.some((f) => f.code === 'VOICE_DRIFT' && f.shot === 'E01-06');
  // E01-07 只写语气/语速（toneOnly），同样不该报 VOICE_DRIFT
  const toneOnlyDrift = r.findings.some((f) => f.code === 'VOICE_DRIFT' && f.shot === 'E01-07');
  const toneOnlyInfo = r.findings.some((f) => f.code === 'TONE_ONLY' && f.shot === 'E01-07');
  console.log(missing.length === 0 ? '  ✓ 四类缺陷全部被抓到' : `  ✗ 没抓到：${missing.join(', ')}`);
  console.log(notFailing.length === 0 ? '  ✓ 关键缺陷判为 FAIL' : `  ✗ 没判 FAIL：${notFailing.join(', ')}`);
  console.log(!falseDrift ? '  ✓ 两词动词（calls out）未误报漂移' : '  ✗ 两词动词被误报成声线漂移');
  console.log(!toneOnlyDrift && toneOnlyInfo ? '  ✓ 只写语气/语速（toneOnly）未误报音色漂移' : '  ✗ toneOnly 被误判成音色漂移');

  // 反向对照：好样例必须零 FAIL
  const rg = check([shots[0]], profile);
  console.log(rg.ok ? '  ✓ 正常样例零 FAIL（无误报）' : `  ✗ 正常样例误报：${JSON.stringify(rg.findings.filter((f) => f.level === 'FAIL'))}`);

  // 跨镜 ID：默认 WARN，--strict-ids 下才 FAIL
  const strict = check(shots, profile, { strictIds: true });
  const strictFail = strict.findings.some((f) => f.code === 'SPEAKER_ID_DRIFT' && f.level === 'FAIL');
  console.log(strictFail ? '  ✓ --strict-ids 下跨镜 ID 漂移判 FAIL' : '  ✗ --strict-ids 没生效');

  const okAll = missing.length === 0 && notFailing.length === 0 && !falseDrift && !toneOnlyDrift && toneOnlyInfo && rg.ok && strictFail;
  console.log(okAll ? 'SELF-TEST PASS' : 'SELF-TEST FAIL');
  process.exit(okAll ? 0 : 1);
}

// ---------- CLI ----------
function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) { selftest(); return; }
  const shotPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
  const pi = args.indexOf('--profile');
  const profilePath = pi >= 0 ? args[pi + 1] : null;
  const asJson = args.includes('--json');
  const strictIds = args.includes('--strict-ids');
  if (!shotPath) {
    console.error('用法: node voice-check.mjs <shots.json> --profile <voice-profile.json> [--strict-ids] [--json]\n      node voice-check.mjs --selftest');
    process.exit(2);
  }
  const shots = loadShots(shotPath);
  const profile = loadProfile(profilePath);
  const r = check(shots, profile, { strictIds });
  if (asJson) { console.log(JSON.stringify(r, null, 2)); }
  else {
    console.log('=== 对白声线一致性判据 ===');
    console.log(`镜头 ${r.shots} 个 / 说话角色 ${r.chars.length} 个：${r.chars.join(', ') || '（无）'}`);
    if (r.unresolvedSpeakers.length) console.log(`认不出短名：${r.unresolvedSpeakers.join(' | ')}（档案里没有对应角色）`);
    const fail = r.findings.filter((f) => f.level === 'FAIL');
    const warn = r.findings.filter((f) => f.level === 'WARN');
    const info = r.findings.filter((f) => f.level === 'INFO');
    console.log(`--- FAIL ${fail.length} ---`);
    for (const f of fail) console.log(`  [FAIL] ${f.code} @${f.shot}${f.char ? ' ' + f.char : ''} ${f.msg}`);
    const byCode = {};
    for (const f of warn) byCode[f.code] = (byCode[f.code] ?? 0) + 1;
    console.log(`--- WARN ${warn.length} ---`);
    for (const [c, n] of Object.entries(byCode)) console.log(`  ${c} × ${n}`);
    if (info.length) {
      console.log(`--- INFO ${info.length} ---`);
      const iCode = {};
      for (const f of info) iCode[f.code] = (iCode[f.code] ?? 0) + 1;
      for (const [c, n] of Object.entries(iCode)) console.log(`  ${c} × ${n}`);
    }
    console.log(`FAIL ${r.levels.FAIL} / WARN ${r.levels.WARN} → ${r.ok ? 'PASS' : 'FAIL'}`);
    if (!profile) console.log('（未提供 --profile：只查台词红线与矛盾，不查跨镜音色漂移）');
  }
  process.exit(r.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
