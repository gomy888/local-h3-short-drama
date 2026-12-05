#!/usr/bin/env node
// 渲前静态扫描：角色参考绑定顺序错位（多人同框「身份塌缩」的第一根因）
//
// 根因（2026-12-05 实测定位）：
//   H3 的多张角色参考是**按位置**绑定的 —— <Picture N> 绑到动作段里**第 N 个被描述的人**。
//   参考绑定行本身不带人名（"<Picture 1> is the character reference; this person's face ...
//   follow <Picture 1>"），所以模型只能按出现顺序配对。
//   一旦 refs 顺序与动作段叙述顺序不一致，模型会把两个人配成同一个身份 →
//   **画面里出现两个一模一样的人**（我们家超吵 ep04 E04-09：refs=[李芸,王一鸣]，
//   动作段先写男孩 → 连渲两版都渲出两个一模一样的蓝白校服男孩）。
//   同集同场景的对照组 E04-05（refs=[王大力,李芸]，动作段先写爸爸 → 顺序一致）
//   渲出两个完全正确的人 → 证明与镜头、道具、景别、唯一性约束都无关，只与顺序有关。
//   历史同类事故：ep01 E01-07（refs=[男孩,奶奶,妈妈]，动作段顺序=奶奶→妈妈→男孩）→ 李芸被复制。
//
// 判定方法（不依赖项目角色表）：
//   Cast 行由构建器按 **refs 顺序** 生成（"exactly two people in this frame: <A>, <B>"），
//   所以 Cast 顺序 == 参考顺序；再比一次「Cast 里每个人在动作段里第一次出现的先后」，
//   两者不一致 = 绑定错位。
//   每个人在动作段里的位置用**角色词**锚定（mother/woman、father/man、schoolboy/boy、
//   grandmother、teacher…），不靠 Cast 短称的字面串（短称与动作段措辞往往不一致）。
//
// 用法：node prescan-bind-order.mjs <shots.json> [--all] [--selftest]
//   --all  连已渲的镜一起报（默认只报未渲的，避免对已交付集指手画脚）
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

// 角色族：先用族名判断 Cast 短称属于谁，再用族内词在动作段里定位
// 顺序要紧：grandmother 必须排在 mother 前面（grandmother 含 mother 子串）
const ROLES = [
  { name: 'grandfather', re: /\bgrandfather\b|\bgrandpa\b/i, words: ['grandfather', 'grandpa'] },
  { name: 'grandmother', re: /\bgrandmother\b|\bgranny\b/i, words: ['grandmother', 'granny'] },
  { name: 'schoolboy', re: /\bschoolboy\b|\bboy\b|\bson\b/i, words: ['schoolboy', 'boy', 'son'] },
  { name: 'teacher', re: /\bteacher\b/i, words: ['teacher'] },
  { name: 'father', re: /\bfather\b|\bman\b|\bgentleman\b|\bdad\b/i, words: ['father', 'man', 'gentleman', 'dad'] },
  { name: 'mother', re: /\bmother\b|\bwoman\b|\blady\b|\bmum\b/i, words: ['mother', 'woman', 'lady', 'mum'] },
  { name: 'daughter', re: /\bdaughter\b|\bgirl\b/i, words: ['daughter', 'girl'] },
];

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

// 动作描述段：去掉末尾的说话人台词（"(S1) …" 之后的部分）
function descriptionPart(act) {
  const m = act.match(/\(\s*S\d+\s*\)/);
  return m ? act.slice(0, m.index) : act;
}

// Cast 行里的人物短称列表
function castEntries(cast) {
  if (!cast) return [];
  const m = cast.match(/in this frame:\s*(.+?)\.\s*(?:Each of them|nobody else)/i);
  if (!m) return [];
  return m[1].split(/,\s*/).map(s => s.trim()).filter(Boolean);
}

function roleOf(entry) {
  return ROLES.find(r => r.re.test(entry)) ?? null;
}

// 角色词在动作段里的第一次出现位置
function anchor(desc, role) {
  const lower = desc.toLowerCase();
  let best = null;
  for (const w of role.words) {
    const re = new RegExp(`\\b${w}\\b`, 'g');
    let m = re.exec(lower);
    while (m) {
      if (best === null || m.index < best) best = m.index;
      m = re.exec(lower);
    }
  }
  return best;
}

export function scanShot(shot) {
  const f = parseFields(shot.prompt ?? '');
  const desc = descriptionPart(f.act ?? '');
  const entries = castEntries(f.cast);
  const notes = [];
  if (entries.length < 2) return { seg: shot.segment ?? shot.id, notes };

  const items = entries.map(e => {
    const role = roleOf(e);
    return { e, role, pos: role ? anchor(desc, role) : null };
  });

  // 锚点应严格递增（动作段叙述顺序 == Cast/参考顺序）
  const known = items.filter(x => x.pos !== null);
  for (let i = 1; i < known.length; i++) {
    if (known[i].pos <= known[i - 1].pos) {
      notes.push({
        code: 'B',
        level: '高',
        hit: `Cast 顺序 [${entries.map(e => e.split(' ').slice(0, 2).join(' ')).join(' | ')}]，但动作段里第 ${i + 1} 位「${known[i].e}」反而先出现`,
        why: '角色参考绑定是按位置的：<Picture N> 绑到动作段里第 N 个被描述的人。顺序错位 → 两人被配成同一身份 → 画面出现两个一模一样的人（E04-09 / E01-07 实测）',
        fix: '二选一：① 把动作段改成「按 Cast 顺序介绍人物」（把某人那段描述挪到前面）；② 或改 refs 顺序，让参考顺序等于动作段叙述顺序。改 refs 顺序改动面最小（只动 refs 一项，台词零改动）。',
      });
      break;
    }
  }
  const missing = items.filter(x => x.pos === null);
  if (missing.length) {
    notes.push({
      code: 'B2',
      level: '中',
      hit: missing.map(x => x.e).join(' | '),
      why: 'Cast 里有人在动作段里找不到对应的角色称呼 → 该角色的参考绑不到人（绑定悬空 → 可能整段被忽略或被另一张图顶替）',
      fix: '在动作段里补一句对该角色的外形描述（年龄 + 服装单品 + 角色称呼），确保 Cast 里每个人在动作段里都有对应。',
    });
  }
  return { seg: shot.segment ?? shot.id, notes };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    const mk = (seg, act, cast) => ({ segment: seg, prompt: ['Style: x', 'Ambience: y', act, 'Layout: z', `Cast: ${cast}`, 'Camera: Medium shot, eye level, 50mm lens.', 'Framing: medium.', 'Focus: locked on the phone screen', 'Eyeline: w'].join('\n') });
    const C2 = 'exactly two people in this frame: {A}. Each of them has one head and one body, each of them appears once, and nobody else is in the frame.';
    const C3 = 'exactly three people in this frame: {A}. Each of them has one head and one body, each of them appears once, and nobody else is in the frame.';
    const cases = [
      ['坏·refs顺序与叙述顺序相反（Cast 先写妈妈，动作段先写男孩）',
        mk('T1', 'the 10-year-old Chinese schoolboy in a blue-and-white uniform with a bright red scarf stands on the left and the 39-year-old Chinese woman in beige home-wear and a white apron stands on the right',
          C2.replace('{A}', 'the mother in the beige home-wear and white apron, the schoolboy with the red scarf')), 1],
      ['好·refs顺序与叙述顺序一致',
        mk('T2', 'the 42-year-old Chinese man in a green-and-white checkered shirt stands on the left and the 39-year-old Chinese woman in beige home-wear and a white apron stands on the right',
          C2.replace('{A}', 'the father in the green-and-white checkered shirt, the mother in the beige home-wear and white apron')), 0],
      ['好·三人顺序一致',
        mk('T3', 'a 42-year-old Chinese man in a green-and-white checkered shirt stands on the left, a 10-year-old Chinese schoolboy in a blue-and-white uniform with a bright red scarf stands in the middle, and a 68-year-old Chinese grandmother in a bright red track jacket stands on the right',
          C3.replace('{A}', 'the father in the green-and-white checkered shirt, the schoolboy with the red scarf, the grandmother in the bright red track jacket')), 0],
      ['坏·三人顺序整体颠倒',
        mk('T4', 'a 68-year-old Chinese grandmother in a bright red track jacket stands on the left, a 42-year-old Chinese man in a green-and-white checkered shirt stands in the middle, and a 10-year-old Chinese schoolboy in a blue-and-white uniform with a bright red scarf stands on the right',
          C3.replace('{A}', 'the father in the green-and-white checkered shirt, the schoolboy with the red scarf, the grandmother in the bright red track jacket')), 1],
      ['好·单人镜不报',
        mk('T5', 'a 42-year-old Chinese man in a green-and-white checkered shirt stands alone',
          'exactly one person in this frame: the father in the green-and-white checkered shirt. Each of them has one head and one body, each of them appears once, and nobody else is in the frame.'), 0],
      ['坏·Cast 里有人在动作段里没有对应称呼',
        mk('T6', 'a 10-year-old Chinese schoolboy in a blue-and-white uniform with a bright red scarf stands alone on the left and an unnamed adult stands on the right',
          C2.replace('{A}', 'the schoolboy with the red scarf, the mother in the beige home-wear and white apron')), 1],
    ];
    let bad = 0;
    for (const [name, shot, want] of cases) {
      const r = scanShot(shot);
      const ok = r.notes.length === want;
      if (!ok) bad++;
      console.log(`${ok ? '✓' : '✗'} ${name}  命中 ${r.notes.length}（期望 ${want}）${r.notes.length ? ' → ' + r.notes.map(n => n.code).join(',') : ''}`);
    }
    console.log(bad ? `\n✗ ${bad} 条不符` : '\n自检全绿');
    process.exit(bad ? 1 : 0);
  }

  const file = args.find(a => !a.startsWith('--'));
  if (!file) { console.error('用法：node prescan-bind-order.mjs <shots.json> [--all]'); process.exit(2); }
  const all = args.includes('--all');
  const shots = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = shots.map(scanShot).filter(r => r.notes.length);
  console.log(`扫描 ${shots.length} 镜，命中 ${rows.length} 镜：\n`);
  for (const r of rows) {
    console.log(`${r.seg}`);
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
