#!/usr/bin/env node
// 渲前静态扫描：多人同框的「复制类缺陷」风险（嘴动没声音之外的第二类隐形缺陷）
//
// 为什么需要它：
//   H3 在多人物同框时有两个已实测的复制触发器，而 Layout / Cast 两条**通用约束全写齐了也挡不住**：
//     ① 三人以上 + 相同表情 + 脸占满画面 → 复制出第 N+1 个人（我们家超吵 ep03 E03-07，连渲两版都复制）
//     ② 带白围裙/红围巾/绿格子衬衫这类高辨识度单品 + 另一个人 → 画面边缘多出一个「无头围裙躯干」
//        （我们家超吵 ep04 E04-09，连渲两版都在右缘多出半个躯干）
//   这两类缺陷**所有数值判据都抓不到**（文字扫描 0 命中、白底 0 帧、Cast 行写着 exactly N people 照样复制），
//   只能靠目视；而目视要等到渲染之后才发现 → 一轮 11 分钟的 GPU 白烧。
//   所以必须在**提交之前**用静态扫描拦一道。
//
// 用法：node prescan-duplicate.mjs <shots.json> [--all]
//   --all  连已渲的镜一起报（默认只报未渲的，避免对已交付集指手画脚）
//   --selftest  内置样例自检
//
// 输出：每个命中镜给出规则编号、命中的原句、以及可以直接粘进 act 段的加固句。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const UNIQUE_PIN = /appears only once|appear only once|appears exactly once|no second |no duplicated face|each appears exactly once|only one copy|only other person|only person in the frame|nobody else|no extra head|exactly one (?:white apron|red scarf|green-and-white checkered shirt|apron|scarf|black wig)/i;
const ICON_ITEM = /white apron|red scarf|green-and-white checkered shirt|green-and-white checkered|black wig|school uniform|blue-and-white uniform|bright red (?:zip-up )?track jacket|ring light/i;
const FACE_FOCUS = /locked on (?:the |a )[^.]*?\b(face|faces|eyes|expression|expressions)\b/i;
const SAME_EXPR = /identical (?:astonished |wide-eyed |frozen )?(?:expressions?|faces?)|all of them (?:frozen|with identical)/i;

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

function castCount(cast) {
  const m = (cast ?? '').match(/exactly (\w+) (?:person|people)/);
  if (m) return { one: 1, two: 2, three: 3 }[m[1]] ?? 4;
  if (/one named person/.test(cast ?? '')) return 1;
  if (/two named people/.test(cast ?? '')) return 2;
  if (/three named people/.test(cast ?? '')) return 3;
  return 0;
}

// 画面里出现的高辨识度单品 → 建议写法
const ICON_RULES = [
  { re: /white apron/i, item: 'white apron', clause: 'there is exactly one white apron in this frame and it is worn by the woman herself', pin: /exactly one white apron/i },
  { re: /red scarf/i, item: 'red scarf', clause: 'there is exactly one red scarf in this frame and it is worn by the boy himself', pin: /exactly one red scarf/i },
  { re: /green-and-white checkered/i, item: 'green-and-white checkered shirt', clause: 'there is exactly one green-and-white checkered shirt in this frame and it is worn by the man himself', pin: /exactly one green-and-white checkered shirt/i },
  { re: /black wig/i, item: 'black wig', clause: 'there is exactly one black wig in this frame and it is worn by the man himself', pin: /exactly one black wig/i },
];
function missingIcons(act) {
  return ICON_RULES.filter(r => r.re.test(act) && !r.pin.test(act));
}

export function scanShot(shot) {
  const f = parseFields(shot.prompt ?? '');
  const act = f.act ?? '';
  const n = castCount(f.cast);
  const notes = [];
  // 多人同框才成立：单人镜的「复制」是另一种缺陷（画面外人物型），不在本扫描范围
  if (n >= 2) {
    if (!UNIQUE_PIN.test(act)) {
      notes.push({
        code: 'H', level: '高',
        hit: act.slice(0, 120),
        why: '多人同框，但 act 段没有钉唯一性（通用 Cast 行挡不住）',
        fix: '；在 act 段末尾加：the only people in this frame are <逐个点名服装的人>，each of them appears only once, there is no second <X>, no second <Y> and no duplicated face',
      });
    }
    if (FACE_FOCUS.test(f.focus ?? '')) {
      notes.push({
        code: 'K', level: '高',
        hit: f.focus,
        why: '多人同框但 Focus 锁在人脸 → 复制放大器（E03-07 实测）',
        fix: '把 Focus 改锁在道具/物体上（如 locked on the phone screen / the money on the table），不要锁「几张脸」',
      });
    }
    const icon = missingIcons(act);
    if (icon.length) {
      notes.push({
        code: 'L', level: '高',
        hit: icon.map(i => i.item).join(' / '),
        why: '画面里有高辨识度单品且没钉「只有一件」，模型会把它当「可复制的色块」贴到画面边缘 → 无头躯干（E04-09 实测）',
        fix: `；在 act 段末尾加：${icon.map(i => i.clause).join('; ')}；the edges of the frame are plain empty wall with no part of any person at either edge`,
      });
    }
    if (n >= 3 && SAME_EXPR.test(act)) {
      notes.push({
        code: 'M', level: '高',
        hit: (act.match(SAME_EXPR) ?? [''])[0],
        why: '三人以上 + 相同表情 → 复制诱因（E03-07 实测）',
        fix: '拆开：每人单独描述姿态与表情（不要 identical / all of them frozen）；站位钉成 left / middle / right 并留空',
      });
    }
    const isWide = /(wide|full shot|long shot|establishing)/i.test(f.framing ?? '') || /(wide shot|long shot)/i.test(f.camera ?? '');
    if (isWide && !UNIQUE_PIN.test(act)) {
      notes.push({ code: 'H2', level: '高', hit: `${f.framing ?? ''} ${f.camera ?? ''}`, why: '宽景 + 多人 + 无唯一性 → 左右镜像复制风险（E05-03/E05-06 实测）', fix: '同上：钉左右站位 + 唯一性' });
    }
  }
  return { seg: shot.segment ?? shot.id, cast: n, notes };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    const mk = (seg, act, focus, cast) => ({ segment: seg, prompt: [`Style: x`, `Ambience: y`, act, `Layout: z`, `Cast: ${cast}`, `Camera: Medium shot, eye level, 50mm lens.`, `Framing: medium.`, `Focus: ${focus}`, `Eyeline: w`].join('\n') });
    const cases = [
      ['坏·多人无唯一性+Focus锁脸+高辨识度单品', mk('T1', 'a man in a green-and-white checkered shirt and a woman in a white apron stand together', 'locked on the man face.', 'exactly two people in this frame'), 3],
      ['坏·已钉唯一性但Focus锁脸+单品没钉', mk('T2', 'a man in a green-and-white checkered shirt and a boy in a red scarf stand apart, each of them appears only once', 'locked on the three astonished faces.', 'exactly two people in this frame'), 2],
      ['好·已加固', mk('T3', 'a man in a green-and-white checkered shirt and a woman in a white apron stand apart; the woman and the man are the only two people in this frame, each of them appears only once, there is no second man and no duplicated face; there is exactly one white apron in this frame and it is worn by the woman herself; there is exactly one green-and-white checkered shirt in this frame and it is worn by the man himself', 'locked on the phone screen', 'exactly two people in this frame'), 0],
      ['好·单人镜不报', mk('T4', 'a man in a green-and-white checkered shirt stands alone', 'locked on the man face.', 'exactly one person in this frame'), 0],
      ['坏·三人相同表情', mk('T5', 'a man in a green-and-white checkered shirt stands on the left, a boy in a red scarf stands in the middle, a grandmother in a red track jacket stands on the right, all of them frozen in place with identical expressions; the three of them are the only three people in this frame, each of them appears only once, there is no second man and no duplicated face; there is exactly one green-and-white checkered shirt in this frame and it is worn by the man himself; there is exactly one red scarf in this frame and it is worn by the boy himself', 'locked on the phone screen', 'exactly three people in this frame'), 1],
    ];
    let bad = 0;
    for (const [name, shot, want] of cases) {
      const r = scanShot(shot);
      const got = r.notes.length;
      const ok = got === want;
      if (!ok) bad++;
      console.log(`${ok ? '✓' : '✗'} ${name}  命中 ${got}（期望 ${want}）${r.notes.length ? ' → ' + r.notes.map(n => n.code).join(',') : ''}`);
    }
    console.log(bad ? `\n✗ ${bad} 条不符` : '\n自检全绿');
    process.exit(bad ? 1 : 0);
  }

  const file = args.find(a => !a.startsWith('--'));
  if (!file) { console.error('用法：node prescan-duplicate.mjs <shots.json> [--all]'); process.exit(2); }
  const all = args.includes('--all');
  const shots = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = shots.map(scanShot).filter(r => r.notes.length);
  console.log(`扫描 ${shots.length} 镜，命中 ${rows.length} 镜：\n`);
  for (const r of rows) {
    console.log(`${r.seg}  [Cast人数=${r.cast}]`);
    for (const n of r.notes) {
      console.log(`   [${n.code}] ${n.level}｜${n.why}`);
      console.log(`        命中：${n.hit}`);
      console.log(`        改法：${n.fix}`);
    }
    console.log('');
  }
  console.log(all ? '（含已渲镜；已交付集请先与主对话确认再动）' : '（只报未渲镜由 --all 决定；本扫描不判断是否已渲，需自行对照缺镜清单）');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
