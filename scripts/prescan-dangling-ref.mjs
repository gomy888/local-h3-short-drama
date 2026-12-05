#!/usr/bin/env node
// 渲前静态扫描：悬空集合指代（多人同框「凭空多出一个人」的根因）
//
// 根因（2026-12-05 实测定位，E04-09 v8）：
//   动作段用**集合代词**给人物做空间定位：
//     "a boy ... stands on the left of the pair" / "a woman ... stands on the right of the pair"
//   "the pair" 是一个**参照物**，但画面里此时还没有"这一对" —— 模型必须先凭空造出一对，
//   才能满足方位关系。结果：refs=[王一鸣,李芸] 的双人镜渲出**三个人**
//   （男孩 + 一位黑发米色无围裙的女人 + 一位白围裙女人）。
//   那位多出来的女人正好对应动作段里**没有提到围裙**的文本描述
//   （"a 39-year-old Chinese woman ... wearing beige cotton home-wear"），
//   即模型按文本描述另造了一个实体，再照参考图又造了一个李芸。
//
//   对照组（全 81 镜扫描）：
//     · "the pair" 只在 E04-09 一镜出现 → 孤例，且恰好是失败的那一镜
//     · "both of them" / "the two of them" 用于**数量确认句**时是安全的
//       （E04-05 双人镜已验收通过：both of them are visible together in one frame ... never leave it）
//     · E04-09 v8 的 Camera 行也是 "the two of them standing side by side in the living room"
//       —— 场景内指代，同样危险
//
// 关键区分（扫描器规则）：
//   集合指代出现在**元陈述**（关于"他们"的约束句）→ 安全
//     标志词：visible / one frame / never / exactly / only / appear / no second / not
//   集合指代出现在**场景内指代**（定位 / 动作 / 状态描述）→ 危险
//     标志：方位介词 + 集合词（[D] 高危）、集合词作动作主语（[D2] 中危）
//
// 修法：把集合指代换成**具名互指**（the boy ↔ the woman / the man），
//   不要用 the pair / the couple / them / both of them 做定位。
//   「每个人只定位一次」红线仍然有效：互指不是二次定位。
//
// 用法：node prescan-dangling-ref.mjs <shots.json> [--all] [--selftest]
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// 集合指代词组
const GROUP = '(?:the pair|the couple|the two of them|both of them|the two)';
// 复数代词指代
const PLURAL = '(?:them|them both)';

// [D] 高危：方位 / 空间参照
const RE_D = new RegExp(
  '\\b(?:left|right)\\s+of\\s+' + GROUP + '|' +
  '\\b(?:beside|between|next\\s+to|near|behind|in\\s+front\\s+of|across\\s+from|alongside|beneath|under|around)\\s+' + GROUP,
  'gi');

// [D2] 中危：集合指代作动作 / 状态主语
const RE_D2 = new RegExp('\\b' + GROUP + '\\b\\s+(?:stand|sit|face|look|stare|watch|hold|are|is|remain|appear|share|lean|walk|sleep|wait|turn|step|move|lie|stay|smile|laugh|keep|put|set)\\w*', 'gi');

// [D3] 中危：复数代词作空间参照
const RE_D3 = new RegExp('\\b(?:in\\s+front\\s+of|next\\s+to|beside|between|near|behind|around|across\\s+from|towards|toward)\\s+' + PLURAL + '\\b', 'gi');

// [N] 高危：数量矛盾 —— 集合指代自带数字，但和 Cast 人数对不上
// （E05-06 实测：两人镜的动作段里写着 "all four of them lunging after the machine" → 模型按 4 个人渲）
const RE_N = /\b(?:all|the|those)\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:of them|of these|of the people)\b/gi;
const NUMWORD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

// 元陈述标志词（命中则视为安全：这是"约束他们"的句子，不是"用他们定位"）
const META = /\b(visible|in one frame|one frame|never|exactly|only|appear|no second|no third|no extra|nobody|not\b|never leave|from the very first moment|in one continuous|are the only)\b/i;

function parseFields(prompt) {
  const f = {};
  for (const l of prompt.split('\n')) {
    if (!l) continue;
    if (l.startsWith('Ambience:')) f.ambience = l;
    else if (l.startsWith('Camera:')) f.camera = l;
    else if (l.startsWith('Framing:')) f.framing = l;
    else if (l.startsWith('Focus:')) f.focus = l;
    else if (l.startsWith('Eyeline:')) f.eyeline = l;
    else if (l.startsWith('Cast:')) f.cast = l;
    else if (/^(Reference binding|Style:|Layout:)/.test(l)) continue;
    else if (!f.act) f.act = l;
  }
  return f;
}

function descriptionPart(act) {
  const m = act.match(/\(\s*S\d+\s*\)/);
  return m ? act.slice(0, m.index) : act;
}

function castCount(cast) {
  if (!cast) return 1;
  const m = cast.match(/exactly\s+(one|two|three|four|five)\s+people?/i);
  if (m) return { one: 1, two: 2, three: 3, four: 4, five: 5 }[m[1].toLowerCase()] ?? 1;
  return 1;
}

// 按分句切，检查该分句是否元陈述
function clauseOf(text, idx) {
  const seps = /[;.]/g;
  let start = 0, m;
  while ((m = seps.exec(text))) {
    if (m.index >= idx) break;
    start = m.index + 1;
  }
  let end = text.length;
  const rest = text.slice(idx);
  const m2 = rest.match(/[;.]/);
  if (m2) end = idx + m2.index;
  return text.slice(start, end);
}

export function scanShot(shot) {
  const f = parseFields(shot.prompt ?? '');
  const notes = [];
  const n = castCount(f.cast);
  if (n < 2) return { seg: shot.segment ?? shot.id, notes };

  const fields = [
    ['动作段', descriptionPart(f.act ?? '')],
    ['Camera 行', f.camera ?? ''],
    ['Focus 行', f.focus ?? ''],
    ['Eyeline 行', f.eyeline ?? ''],
  ];

  const hits = new Map(); // code -> {level, why, fix, samples:Set}
  const add = (code, level, why, fix, where, sample) => {
    if (!hits.has(code)) hits.set(code, { level, why, fix, where: new Set(), samples: new Set() });
    const h = hits.get(code);
    h.where.add(where);
    if (h.samples.size < 3) h.samples.add(sample.replace(/\s+/g, ' ').trim().slice(0, 150));
  };

  // [N] 数量矛盾（与 Cast 人数不一致的集合指代）
  for (const [where, text] of fields) {
    if (!text) continue;
    RE_N.lastIndex = 0;
    let m;
    while ((m = RE_N.exec(text))) {
      const num = NUMWORD[m[1].toLowerCase()] ?? Number(m[1]);
      if (num === n) continue;
      add('N', '高',
        `集合指代自带数字「${m[1]}」，但这一镜的 Cast 是 ${n} 人 → 文本自相矛盾，模型会按错的数量渲人（E05-06 实测：两人镜写 "all four of them"）`,
        `把数字改成 ${n}（或删掉数字改用具名：the man and the boy）。这一句与前面的 "are the only two people in this frame" 直接打架，必须一致。`,
        where, m[0]);
    }
  }

  for (const [where, text] of fields) {
    if (!text) continue;
    for (const re of [[RE_D, 'D'], [RE_D2, 'D2'], [RE_D3, 'D3']]) {
      const [rx, code] = re;
      rx.lastIndex = 0;
      let m;
      while ((m = rx.exec(text))) {
        const clause = clauseOf(text, m.index);
        if (META.test(clause)) continue; // 元陈述约束句 → 安全
        const sample = clause || m[0];
        if (code === 'D') {
          add('D', '高',
            '集合指代被当作**空间参照物**（方位介词 + 集合词）。模型必须先凭空造出"这一对/这两人"才能满足方位关系 → 画面里多出一组人（E04-09 v8 实测：双人镜渲成三个人）',
            '把集合指代换成具名互指：the pair → the woman / the boy；them → the boy and the woman。同时补一句"the boy and the woman are the only two people in this frame"。',
            where, sample);
        } else if (code === 'D2') {
          add('D2', '中',
            '集合指代作动作/状态主语（"the two of them standing side by side"）。同 2.21 的机制：模型自己数人、自己造人',
            '改成具名互指或直接重复身份：the two of them standing side by side → the boy and the woman standing side by side',
            where, sample);
        } else {
          add('D3', '中',
            '复数代词（them）作空间参照。模型要把 them 解析成具体的人 → 解析不稳时最易多造一个',
            '换成具名互指：in front of them → in front of the coffee table；next to them → next to the boy',
            where, sample);
        }
      }
    }
  }

  for (const [code, h] of hits) {
    notes.push({
      code, level: h.level, hit: [...h.samples].map(s => '「' + s + '」').join('  '),
      where: [...h.where].join(' | '), why: h.why, fix: h.fix,
    });
  }
  notes.sort((a, b) => a.code.localeCompare(b.code));
  return { seg: shot.segment ?? shot.id, notes };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    const mk = (seg, act, cam = 'Camera: Medium shot, eye level, 50mm lens, deep focus.', cast) => ({
      segment: seg,
      prompt: ['Style: x', 'Ambience: y', act, 'Layout: z', `Cast: ${cast}`, cam, 'Framing: medium.', 'Focus: locked on the face', 'Eyeline: w'].join('\n'),
    });
    const C2 = 'exactly two people in this frame: {A}. Each of them has one head and one body, each of them appears once, and nobody else is in the frame.';
    const cases = [
      ['坏·方位参照用 the pair（E04-09 v8 实测）',
        mk('T1', 'a 10-year-old Chinese schoolboy in a blue-and-white uniform with a bright red scarf stands on the left of the pair with both arms hanging straight down at his sides; a 39-year-old Chinese woman with a chin-length straight black bob stands on the right of the pair with her arms folded across her chest',
          'Camera: Medium wide shot, eye level, 35mm lens, deep focus, the two of them standing side by side in the living room.',
          C2.replace('{A}', 'the schoolboy with the red scarf, the mother in the beige home-wear and white apron')), 2],
      ['好·具名互指 + 唯一性约束',
        mk('T2', 'a 10-year-old Chinese schoolboy in a blue-and-white uniform with a bright red scarf stands at the left side of the frame, immediately beside the woman; a 39-year-old Chinese woman with a chin-length straight black bob stands at the right side of the frame, immediately beside the boy; the boy and the woman are the only two people in this frame and they stand shoulder to shoulder',
          'Camera: Medium wide shot, eye level, 35mm lens, deep focus, the boy and the woman standing side by side in the living room.',
          C2.replace('{A}', 'the schoolboy with the red scarf, the mother in the beige home-wear and white apron')), 0],
      ['好·数量确认句（both of them ... in one frame）= 元陈述，安全',
        mk('T3', 'a 42-year-old Chinese man in a green-and-white checkered shirt stands on the left side of the frame holding a small fan of red banknotes in his hand; a 39-year-old Chinese woman in beige home-wear with a white apron stands on the right side of the frame; both of them are visible together in one frame from the very first moment and never leave it',
          'Camera: Medium two shot, eye level, 65mm lens.',
          C2.replace('{A}', 'the father in the green-and-white checkered shirt, the mother in the beige home-wear and white apron')), 0],
      ['坏·复数代词 them 作空间参照',
        mk('T4', 'a 42-year-old Chinese man in a green-and-white checkered shirt stands on the left side of the frame; a 39-year-old Chinese woman in beige home-wear with a white apron stands on the right side of the frame; they both look down at the banknotes in front of them',
          'Camera: Medium shot, eye level, 50mm lens.',
          C2.replace('{A}', 'the father in the green-and-white checkered shirt, the mother in the beige home-wear and white apron')), 1],
      ['好·单人镜不报',
        mk('T5', 'a 42-year-old Chinese man in a green-and-white checkered shirt stands alone in the middle of the family living room',
          'Camera: Medium shot, eye level, 50mm lens.',
          'exactly one person in this frame: the father in the green-and-white checkered shirt. Each of them has one head and one body, each of them appears once, and nobody else is in the frame.'), 0],
      ['好·场景名 the family living room 不是集合指代',
        mk('T6', 'a 42-year-old Chinese man in a green-and-white checkered shirt walks into the family living room',
          'Camera: Medium shot, eye level, 50mm lens.',
          'exactly one person in this frame: the father in the green-and-white checkered shirt. Each of them has one head and one body, each of them appears once, and nobody else is in the frame.'), 0],
      ['坏·数量矛盾（两人镜写 all four of them）',
        mk('T7', 'a 42-year-old Chinese man in a green-and-white checkered shirt sprints after it on the left side of the frame, and a single 10-year-old schoolboy in a blue-and-white uniform runs after it on the right side of the frame; the man and the boy are the only two people in this frame; all four of them lunging after the machine in unison',
          'Camera: Wide shot, low angle, 24mm lens, deep focus.',
          C2.replace('{A}', 'the father in the green-and-white checkered shirt, the schoolboy with the red scarf')), 1],
      ['好·数量一致（两人镜写 the two of them）',
        mk('T8', 'a 42-year-old Chinese man in a green-and-white checkered shirt stands on the left side of the frame and a 39-year-old Chinese woman in beige home-wear with a white apron stands on the right side of the frame; the two of them stand side by side',
          'Camera: Medium shot, eye level, 50mm lens.',
          C2.replace('{A}', 'the father in the green-and-white checkered shirt, the mother in the beige home-wear and white apron')), 1],
    ];
    let bad = 0;
    for (const [name, shot, want] of cases) {
      const r = scanShot(shot);
      const codes = r.notes.map(n => n.code).sort();
      const ok = r.notes.length === want;
      if (!ok) bad++;
      console.log(`${ok ? '✓' : '✗'} ${name}  命中 ${r.notes.length}（期望 ${want}）${codes.length ? ' → ' + codes.join(',') : ''}`);
      if (!ok) for (const n of r.notes) console.log(`      [${n.code}] ${n.hit}`);
    }
    console.log(bad ? `\n✗ ${bad} 条不符` : '\n自检全绿');
    process.exit(bad ? 1 : 0);
  }

  const file = args.find(a => !a.startsWith('--'));
  if (!file) { console.error('用法：node prescan-dangling-ref.mjs <shots.json> [--all]'); process.exit(2); }
  const all = args.includes('--all');
  const shots = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = shots.map(scanShot).filter(r => r.notes.length);
  console.log(`扫描 ${shots.length} 镜，命中 ${rows.length} 镜：\n`);
  for (const r of rows) {
    console.log(`${r.seg}`);
    for (const n of r.notes) {
      console.log(`   [${n.code}] ${n.level}｜${n.why}`);
      console.log(`        位置：${n.where}`);
      console.log(`        命中：${n.hit}`);
      console.log(`        改法：${n.fix}`);
    }
    console.log('');
  }
  console.log(all ? '（含已渲镜；已交付集请先与主对话确认再动）' : '（本扫描不判断是否已渲，需自行对照缺镜清单）');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
