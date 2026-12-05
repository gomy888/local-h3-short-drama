#!/usr/bin/env node
// 无台词镜「发声线索」扫描 —— 把 references/prompt-spec.md「无台词镜」那条硬规则变成可执行的判据。
//
// 查什么：
//   H3 在没有 <d>[Chinese] 台词的镜上，会把提示词里的人声类声音
//   （breathing / panting / sigh / hum / muttering / laughter / coughing / 电视人声）
//   渲染成**无语义呓语**（实测 4 镜里 3 镜），而不是模型给的喘息或笑声。
//   后期 fix-nodialogue 把呓语压掉后，这一镜只剩 −40～−60dBFS 的房间声；
//   而画面上嘴还在动 → 观众听到「嘴动没声音」。
//   所以：**无台词镜不给模型任何「要出声」的线索**，动作段也不能让嘴张开。
//
// 用法：
//   node nodlg-voice-scan.mjs <shots.json> [--json]
//   node nodlg-voice-scan.mjs --selftest        # 阳性对照：已知坏样例必须全部报警
//
// 退出码：0 = 无违规，1 = 有违规或自检失败。
//
// 判定口径（务必与被验证对象一致）：
//   - 「无台词镜」= 提示词的动作段里没有 <d>...</d>。有台词的镜不查
//     （有台词时嘴动是正常的，Ambience 里带点环境人声也无妨）。
//   - 词表命中不等于缺陷的全部：机器声（冰箱压缩机 humming）、
//     风的拟声（a whisper of wind）不是人声，先排除掉再匹配。
//
// 参见 references/incidents.md 2.16、references/prompt-spec.md「无台词镜」。

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// ---- 非人声的固定说法，先挖空再匹配（否则会把风的拟声当成人声）----
const NON_VOCAL_PHRASES = [
  /\b(?:whisper|whispers|murmur|murmurs|hiss|hisses|rustle|rustles)\s+of\s+(?:the\s+|a\s+)?wind\b/gi,
  /\bwhispering\s+wind\b/gi,
  /\b(?:compressor|fridge|refrigerator|freezer|motor|engine|vent|fan|transformer|boiler|air\s+conditioner|fluorescent\s+light)\b[^,;.]{0,24}?\bhumm?(?:ing|s|med)?\b/gi,
  /\bhum\s+of\s+the\s+(?:compressor|refrigerator|fridge|motor|engine|vent|transformer)\b/gi,
];

// ---- 环境音里的人声类线索（命中 = 给模型「要出声」的机会）----
const AMBIENCE_CUES = [
  [/\bheavy\s+breathing\b/i, '去掉 heavy breathing（换成动作描写：chests heaving / mouths pressed shut）'],
  [/\bbreathing\b/i, '去掉 breathing'],
  [/\b(?:heavy\s+)?collective\s+panting\b/i, '去掉 panting（换成 chests heaving and their mouths pressed shut）'],
  [/\bpanting\b/i, '去掉 panting'],
  [/\b(?:a\s+)?deliberate\s+sigh\b/i, '去掉 sigh（换成非人声底噪）'],
  [/\bsigh(?:ing|s)?\b/i, '去掉 sigh'],
  [/\bdisbelief\s+hum\b/i, '去掉 hum（人声哼声会变呓语）'],
  [/\bconfident\s+hum\b/i, '去掉 hum'],
  [/\b(?:a\s+)?(?:low\s+|soft\s+)?humming\b/i, '去掉 humming'],
  [/\bmuttered\s+swearing\b/i, '去掉 muttered swearing'],
  [/\bmutter(?:ing|s|ed)?\b/i, '去掉 muttering'],
  [/\bmumbl(?:e|es|ing|ed)\b/i, '去掉 mumbling'],
  [/\bsuppressed\s+laughter\b/i, '去掉 laughter（人声 → 呓语）'],
  [/\blaugh(?:ter|ting|s)?\b/i, '去掉 laughter'],
  [/\bgiggl(?:e|es|ing)\b/i, '去掉 giggling'],
  [/\bchuckl(?:e|es|ing)\b/i, '去掉 chuckling'],
  [/\bsomeone\s+coughing\b/i, '去掉 coughing'],
  [/\bcough(?:ing|s)?\b/i, '去掉 coughing'],
  [/\bgasp(?:ing|s)?\b/i, '去掉 gasping'],
  [/\bsob(?:bing|s)?\b/i, '去掉 sobbing'],
  [/\btelevision\s+(?:muttering|murmuring|chattering|playing|talking|on)\b/i, '电视改成不出声（a television glowing silently in the corner）'],
  [/\b(?:muttering|murmuring|chattering)\s+on\b/i, '电视改成不出声（a television glowing silently in the corner）'],
  [/\b(?:a\s+)?(?:low|quiet|soft)\s+voice\b/i, '去掉 voice'],
  [/\barguments?\s+(?:about|over|over)\b/i, '去掉 arguments'],
];

// ---- 动作段里的「张嘴 / 说话」线索 ----
const ACT_CUES = [
  [/\b(?:mouths?|mouths)\s+(?:half\s+|wide\s+|wide[-\s])?open\b/i, '嘴张开 → 改成 lips pressed shut / jaw clenched shut'],
  [/\bopen[-\s]mouthed\b/i, '嘴张开 → 改成 lips pressed shut'],
  [/\bmouth\s+agape\b/i, '嘴张开 → 改成 lips pressed shut'],
  [/\bjaw\s+open\b/i, '嘴张开 → 改成 jaw clenched shut'],
  [/\blips\s+parted\b/i, '嘴张开 → 改成 lips pressed shut'],
  [/\b(?:lips|mouth)\s+(?:still\s+)?moving\b/i, '嘴动 → 改成 lips pressed shut'],
  [/\bkeeps\s+talking\b/i, '说话动作 → 改成 wordless / silently'],
  [/\btalking\b/i, '说话动作 → 改成 wordless / silently'],
  [/\btalks\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bspeaking\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bspeaks\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bshouting\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bshouts\b/i, '说话动作 → 改成 wordless / silently'],
  [/\byelling\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bscreaming\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bwhispering\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bmuttering\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bmumbling\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bexclaims?\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bcalls?\s+out\b/i, '说话动作 → 改成 wordless / silently'],
  [/\barguing\b/i, '说话动作 → 改成 wordless / silently'],
  [/\breads?\s+(?:the\s+screen\s+)?out\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bin\s+a\s+(?:fake\s+\w+\s+|flat\s+\w+\s+|deep\s+\w+\s+)?voice\b/i, '说话动作 → 改成 wordless / silently'],
  [/\bon\s+the\s+phone\b/i, '打电话（会说话）→ 改成 listens silently into the phone'],
  [/\bphone\s+call\b/i, '打电话（会说话）→ 改成 listens silently into the phone'],
  [/\bsinging\b/i, '说话动作 → 改成 wordless / silently'],
];

// ---- 情绪词 → 张嘴脸型（2026-12-05 新增，4.47）----
// H3 看到 beam / grin / laugh / wide-eyed / shock 这类词，会直接给角色渲染一张**大张的嘴**
// （经典「震惊脸」「大笑脸」）。在无台词镜上，呓语被后期压掉后画面只剩嘴在动 → 「嘴动没声音」。
// 实测：E02-04 的 "a proud beam on his face" → 爸爸起立后连续 6 秒嘴大张；
//      E03-07 的 "with wide eyes and their mouths pressed shut in shock" → 男孩直接渲染成张口「哇」脸。
// 否定式说法（nobody is laughing）要先挖空，否则误报。
const NEGATED_EMOTION = [
  /\bnobody\s+is\s+(?:laughing|shouting|smiling|grinning|speaking|talking|cheering)\b/gi,
  /\bno\s+(?:one\s+)?(?:laughing|shouting|smiling|grinning|speaking|talking|cheering)\b/gi,
  /\bnot\s+(?:laughing|shouting|smiling|grinning|speaking|talking|cheering)\b/gi,
  /\bwithout\s+(?:laughing|shouting|smiling|grinning|speaking|talking|cheering)\b/gi,
  /\bevery\s+mouth\s+in\s+this\s+frame\s+is\s+closed\b/gi,
];

const EMOTION_CUES = [
  [/\bbeam(?:s|ing|ed)?\b/i, '情绪词 beam → H3 渲成大张嘴 → 改成「嘴唇抿成一条线」的静态状态'],
  [/\bgrin(?:s|ning|ned)?\b/i, '情绪词 grin → H3 渲成大张嘴 → 改成 lips pressed together'],
  [/\blaugh(?:s|ing|ed|ter)?\b/i, '情绪词 laugh → H3 渲成大张嘴 → 改成「只是嘴角微微上扬、嘴唇闭着」'],
  [/\b(?:big|broad|huge|wide|proud|excited|radiant|genuine|happy|knowing|expectant|delighted|beaming|sheepish|smug|sly|mischievous|triumphant|cheerful|joyful|proudly)\s+\w*\s*smile\b/i, '情绪词 smile → H3 可能渲成大张嘴 → 改成「嘴角微微上扬、嘴唇闭着」'],
  [/\bwider\s+smile\b/i, '情绪词 smile → H3 可能渲成大张嘴 → 改成「嘴角微微上扬、嘴唇闭着」'],
  [/\bwide[-\s]eyed\b/i, '情绪词 wide-eyed → 经典「震惊脸」→ 改成 raised eyebrows / eyes wide but lips pressed shut'],
  [/\b(?:shock(?:ed)?|astonish(?:ed)?|amaz(?:ed|ement)|stunned|stupefied|horrified)\b/i, '情绪词 shock/astonished → 经典「震惊张大口」→ 改成只写眉眼与闭嘴唇'],
  [/\b(?:gasp(?:s|ed|ing)?|wail(?:s|ing|ed)?|scream(?:s|ing|ed)?|shout(?:s|ing|ed)?|yell(?:s|ing|ed)?|cheer(?:s|ing|ed)?|chuckl(?:e|es|ing)|giggl(?:e|es|ing)|delight(?:ed)?|thrill(?:ed)?)\b/i, '情绪词 → H3 渲成大张嘴 → 改成 lips pressed shut 的静态状态'],
  // 2026-12-05 E04-03 实测补漏：「眼睛变大」与「不信」同样会带出张口惊讶脸
  [/\beyes\s+(?:go(?:ing)?|get(?:ting)?)\s+wide\b/i, '情绪词「眼睛瞪大」→ H3 渲成张口惊讶脸 → 改成只写眉眼与闭嘴唇'],
  [/\b(?:big|broad|wide|round)\s+eyes\b/i, '情绪词「big eyes」→ H3 渲成张口惊讶脸 → 改成只写眉眼与闭嘴唇'],
  [/\bin\s+(?:disbelief|disappointment|amazement|astonishment|surprise|confusion)\b/i, '情绪词 in disbelief 等 → H3 渲成张口惊讶脸 → 改成只写眉眼与闭嘴唇'],
  [/\beyes\s+full\s+of\b/i, '情绪词「眼里满是…」→ H3 渲成张口惊讶脸 → 改成只写眉眼与闭嘴唇'],
];

function blankNonVocal(text) {
  let t = text;
  for (const re of NON_VOCAL_PHRASES) t = t.replace(re, (m) => ' '.repeat(m.length));
  return t;
}

function blankNegatedEmotion(text) {
  let t = text;
  for (const re of NEGATED_EMOTION) t = t.replace(re, (m) => ' '.repeat(m.length));
  return t;
}

function parseShot(shot) {
  const p = shot.prompt ?? '';
  const lines = p.split('\n');
  const ambLine = lines.find(l => l.startsWith('Ambience:')) ?? '';
  const ambience = ambLine.replace(/^Ambience:\s*/, '');
  const ambIdx = lines.indexOf(ambLine);
  const actLine = ambIdx >= 0 ? (lines[ambIdx + 1] ?? '') : '';
  const hasDialogue = /<d>[\s\S]*?<\/d>/.test(actLine);
  const act = actLine.replace(/<d>[\s\S]*?<\/d>/g, '').replace(/,\s*\(S\d\)[^;]*$/, '');
  const focus = (lines.find(l => l.startsWith('Focus:')) ?? '').replace(/^Focus:\s*/, '');
  const eyeline = (lines.find(l => l.startsWith('Eyeline:')) ?? '').replace(/^Eyeline:\s*/, '');
  return { ambience, act, hasDialogue, actLine, focus, eyeline };
}

export function scanShots(shots) {
  const findings = [];
  for (const s of shots) {
    const { ambience, act, hasDialogue, focus, eyeline } = parseShot(s);
    if (hasDialogue) continue; // 有台词的镜不在本判据范围
    const seg = s.segment ?? s.id ?? '(未知)';
    const a = blankNonVocal(ambience);
    const b = blankNonVocal(blankNegatedEmotion(act));
    for (const [re, fix] of AMBIENCE_CUES) {
      const m = re.exec(a);
      if (m) findings.push({ shot: seg, where: 'Ambience', cue: m[0].trim(), fix });
    }
    for (const [re, fix] of ACT_CUES) {
      const m = re.exec(b);
      if (m) findings.push({ shot: seg, where: 'act', cue: m[0].trim(), fix });
    }
    // 情绪词：act / Focus / Eyeline 三处都要查（Focus 里写 "the proud standing man" 同样会带出笑脸）
    for (const [label, text] of [['act', b], ['Focus', focus], ['Eyeline', eyeline]]) {
      const t = blankNegatedEmotion(text);
      for (const [re, fix] of EMOTION_CUES) {
        const m = re.exec(t);
        if (m) findings.push({ shot: seg, where: label, cue: m[0].trim(), fix });
      }
    }
  }
  return { findings, shots: shots.length };
}

// ---------- 自检（阳性对照：已知坏样例必须全部报警） ----------
function selftest() {
  const mk = (segment, amb, act, d = false) => ({
    segment,
    prompt: [
      'Reference binding: ...',
      'Style: ...',
      `Ambience: ${amb}`,
      d ? `${act}, (S1) the father whispers: <d>[Chinese] 测试台词。</d>.` : act,
      'Layout: ...',
      'Cast: exactly one person in this frame: ...',
      'Camera: Medium shot, eye level, 50mm lens, shallow depth of field.',
    ].join('\n'),
  });

  const BAD = [
    ['E01-08 旧版', mk('E01-08', 'birdsong, morning air, heavy breathing', 'a man runs with his arms flailing and his mouth open')],
    ['E03-06 旧版', mk('E03-06', 'a light switch click', 'the grandmother keeps talking into the phone')],
    ['E03-07 旧版', mk('E03-07', 'a cascade of notification chimes', 'their three faces in a row with identical astonished open-mouthed expressions')],
    ['E05-07 旧版', mk('E05-07', 'heavy collective panting, the television still playing', 'both of them catching their breath with their mouths open')],
    ['E06-07 旧版', mk('E06-07', 'an awkward swallow, the television murmuring on', 'he stands with his mouth half open and his hands spread in a helpless shrug')],
    ['E07-02 旧版', mk('E07-02', 'a ticking silence, fabric rustling, a deliberate sigh', 'the grandmother tipping her head back with a hand on her hip')],
    ['E08-02 旧版', mk('E08-02', 'a decisive roll of sleeves, a confident hum', 'a man surveying the pile of cabinet panels')],
    ['E08-05 旧版', mk('E08-05', 'a metal squeak, a hammer tap, muttered swearing, a screw pinging away', 'the man is soaked in sweat, his face red with strain')],
    ['E02-07 旧版', mk('E02-07', 'a wave of suppressed laughter, someone coughing', 'a row of seated parents press their lips together and shake')],
    ['E04-06 旧版', mk('E04-06', 'a slow disbelief hum, a quiet living room', 'she lifts one eyebrow, her expression flat and unimpressed')],
    ['E02-04 情绪词', mk('E02-04', 'a chair scraping back, a ripple of turning heads', 'he springs to his feet with a proud beam on his face, one hand raised')],
    ['E03-07 情绪词', mk('E03-07', 'a cascade of notification chimes', 'the three of them look at the phone with wide eyes and their mouths pressed shut in shock')],
    ['E05-03 情绪词', mk('E05-03', 'a pillow thump', 'the boy grins back at his father')],
    ['E04-03 旧版（big eyes）', mk('E04-03', 'a rustle of turning pages, then a scatter of banknotes on the floor', 'a thick stack of red banknotes bursts out and fans all over the floor around him, his big eyes going wide')],
    ['E04-03 旧版（in disbelief）', mk('E04-03', 'a rustle of turning pages', 'the boy looks down at the money on the floor in disbelief')],
  ];
  const GOOD = [
    ['E01-08 新版', mk('E01-08', 'birdsong, morning air, four pairs of feet on a rubber track', 'a man runs on the track with his arms flailing and his jaw clenched shut in a stubborn grimace')],
    ['E06-07 新版', mk('E06-07', 'a quiet living room, a faint electrical buzz from the television', 'he stands with his lips pressed shut and his hands spread in a helpless shrug')],
    ['冰箱压缩机（非人声）', mk('E09-01', 'a fridge door creaking open, a fridge compressor humming', 'the kitchen is empty and still')],
    ['风的拟声（非人声）', mk('E09-02', 'a whisper of wind, leaves rustling', 'a curtain billows inward')],
    ['有台词的镜（不查）', mk('E01-01', 'the hush of a sleeping flat, a wall clock ticking', 'a man creeps along the kitchen wall, glancing over his shoulder', true)],
    ['否定式说法（不误报）', mk('E02-07', 'the scrape of chairs, a rustle of coats', 'every mouth in this frame is closed, nobody is laughing and nobody is shouting')],
    ['闭嘴状态描述（不误报）', mk('E04-09', 'a slow ticking silence', 'his jaw clamped shut and his lips pressed into a tight line, looking straight ahead')],
  ];

  let ok = true;
  for (const [name, shot] of BAD) {
    const r = scanShots([shot]);
    const hit = r.findings.length > 0;
    console.log(`${hit ? '✓' : '✗'} 坏样例必须报警：${name} → ${r.findings.map(f => `${f.where}[${f.cue}]`).join(' ') || '（没报警！）'}`);
    if (!hit) ok = false;
  }
  for (const [name, shot] of GOOD) {
    const r = scanShots([shot]);
    const hit = r.findings.length > 0;
    console.log(`${hit ? '✗' : '✓'} 好样例不得误报：${name}${hit ? ` → 误报 ${r.findings.map(f => `${f.where}[${f.cue}]`).join(' ')}` : ''}`);
    if (hit) ok = false;
  }
  console.log(ok ? '\n自检全绿' : '\n自检失败：判据作废');
  return ok;
}

// ---------- CLI ----------
function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) { process.exit(selftest() ? 0 : 1); }
  const file = args.find(a => !a.startsWith('--'));
  if (!file) {
    console.error('用法: node nodlg-voice-scan.mjs <shots.json> [--json]\n      node nodlg-voice-scan.mjs --selftest');
    process.exit(2);
  }
  const shots = JSON.parse(fs.readFileSync(file, 'utf8'));
  const r = scanShots(shots);
  if (args.includes('--json')) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    const noDlg = shots.filter(s => !parseShot(s).hasDialogue).length;
    console.log('=== 无台词镜发声线索扫描 ===');
    console.log(`共 ${r.shots} 镜，其中无台词镜 ${noDlg} 镜`);
    if (!r.findings.length) console.log('\n✓ 无违规：无台词镜没有给出任何「要出声」的线索');
    else {
      console.log(`\n--- FAIL ${r.findings.length} ---`);
      for (const f of r.findings) console.log(`  [FAIL] ${f.shot} ${f.where}「${f.cue}」→ ${f.fix}`);
      console.log('\n处置：从提示词源头改（episodes/*.mjs 的 amb/act 两行），改完重建 shots 并重提该镜。');
    }
  }
  process.exit(r.findings.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
