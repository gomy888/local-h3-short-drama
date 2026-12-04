// 字幕锚点独立判据 + 锚点表生成
//
// 为什么需要它（这是本项目踩过最贵的一个坑）：
//   常规做法是「字幕起点落在 VAD 语音段上就算对」。但 VAD 只看能量/谐波，
//   门声、脚步、撞击、窃笑同样是「有声音的突发」——字幕锚到这些音效上时，
//   起点照样落在 VAD 段内 → 判据判 PASS。
//   更糟的是：字幕生成器用的也是同一套 VAD，
//   于是**构造器与判据共用同一个错误信号源 = 结构性假通过**。
//   实测《我们家超吵》ep01：8 条字幕里 4 条错位，最严重的一条早 9.2 秒。
//
// 本判据的两条独立证据：
//   ① ASR：把字幕窗口切出来转写，与台词做字符级 LCS 相似度 ≥ 0.5 → 通过
//   ② 开口落点：字幕起点 ±1.0s 内必须有**稳定语音突发**
//      用 soft-vad.py：F0 稳定性 ≥ 0.30 的才算「说话」，
//      这一条专门把门声/脚步/撞击筛掉（它们 F0 抖得厉害）
//   判定顺序：①通过 → 过；②ASR 说不出话（[No speech]/空）→ 无法判读，退到开口落点；
//            ③ASR 读出别的东西 → 窗口指的台词不对 → 错位。
//   （不能只看②：环境音里稳定的人声也会满足开口落点）
//
// 锚点怎么来（关键：**一律从音频实测**，不看当前字幕）：
//   判据如果拿当前字幕当输入，就会读自己上一次的输出 → 反馈回路
//   （实测 E02-08：第二句被上一轮锚点挤到第一句后面 0.8 秒，判据却判它 PASS）。
//   所以：本镜只要有一句错位，就把**每一句**的真实落点都实测一遍，
//   写成按句多窗口的锚点表；有一句定位不到就不写锚点，维持原行为。
//
// ASR 后端可插拔：--asr-cmd "<命令模板>"，模板里的 %s 换成音频路径，
//   命令输出转写文本。用法示例（项目侧的 connector 调用）：
//   --asr-cmd "mcode-tools connector call connector__matrix__listen_audio --args-file %s"
//
// 用法：
//   node subtitle-anchor.mjs --shots <shots.json> --shots-dir <成片根目录> \
//        --subtitles <字幕根目录> --ep 1 2 3 [--asr-cmd "<模板>"] [--write] [--anchors <锚点表>]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOFT_VAD = path.join(HERE, 'soft-vad.py');

function arg(name, def = null) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const flag = (name) => process.argv.includes('--' + name);

const SHOTS = arg('shots');
const SHOTS_DIR = arg('shots-dir');
const SUB_DIR = arg('subtitles');
const EPS = String(arg('ep', '')).split(/[,\s]+/).filter(Boolean).map(Number);
const ASR_CMD = arg('asr-cmd');
const WRITE = flag('write');
const ANCHORS = arg('anchors', path.join(path.dirname(SHOTS || '.'), 'subtitle-anchors.json'));
const PY = process.env.PYTHON || 'python';

if (!SHOTS || !SHOTS_DIR || !SUB_DIR || !EPS.length) {
  console.error('用法：node subtitle-anchor.mjs --shots <shots.json> --shots-dir <成片根> --subtitles <字幕根> --ep 1 2 3 [--asr-cmd "<模板>"] [--write]');
  process.exit(2);
}

const norm = (s) => String(s || '').replace(/[\s，。！？、；：""''（）—…,.!?"'()\-~·]/g, '');
function lcs(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[m][n];
}
const sim = (a, b) => (a.length ? +(lcs(a, b) / Math.max(a.length, 1)).toFixed(3) : 0);
// ASR 出来是中文 → 是人声；出来是英文/空 → 多半不是人声（中文剧场景）
const hasCJK = (s) => /[\u4e00-\u9fff]/.test(String(s || ''));

const FF = (() => {
  const site = 'F:/ComfyUI-Intel/ComfyUI-intel-aki-v1.1/python_embeded/Lib/site-packages/imageio_ffmpeg/binaries';
  if (fs.existsSync(site)) for (const f of fs.readdirSync(site)) if (/^ffmpeg.*\.exe$/i.test(f)) return path.join(site, f);
  return 'ffmpeg';
})();

function cut(file, st, en, out) {
  execFileSync(FF, ['-v', 'error', '-y', '-ss', Math.max(0, st).toFixed(3), '-t', Math.max(0.2, en - st).toFixed(3),
    '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', out]);
  return out;
}

function softVad(file) {
  const r = spawnSync(PY, [SOFT_VAD, file], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const out = [];
  for (const line of (r.stdout || '').split('\n')) {
    const m = line.match(/^\s*([\d.]+)—([\d.]+)\s+时长\s*([\d.]+)s\s+(-?[\d.]+)dBFS\s+F0\s*([\d.]+)Hz\s+稳定\s*([\d.]+)%/);
    if (m) out.push({ s: +m[1], e: +m[2], dur: +m[3], rms: +m[4], f0: +m[5], stab: +m[6] / 100 });
  }
  return out;
}

function asr(file) {
  if (!ASR_CMD) return '';
  try {
    const cmd = String(ASR_CMD).replace('%s', file);
    const out = execSync(cmd, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const j = JSON.parse(out);
      return (j.transcription ?? j.results?.[0]?.description ?? j.text ?? '').trim();
    } catch { return out.trim(); }
  } catch { return ''; }
}

function parseSrt(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const out = [];
  for (const b of txt.split(/\n\n+/)) {
    const m = b.match(/(\d+):(\d+):(\d+\.\d+)\s*-->\s*(\d+):(\d+):(\d+\.\d+)\s*\n([\s\S]*)/);
    if (!m) continue;
    const t = (h, mi, s) => +h * 3600 + +mi * 60 + +s;
    out.push({ start: t(m[1], m[2], m[3]), end: t(m[4], m[5], m[6]), text: m[7].trim() });
  }
  return out;
}

// 与常用字幕生成器同源的切分（长句按句中标点断条），保证两边切法一致
function splitLong(text, maxChars = 15) {
  if (text.length <= maxChars) return [text];
  const clauses = [];
  let cur = '';
  for (const ch of text) {
    cur += ch;
    if (/[，,、；;：:]/.test(ch)) { clauses.push(cur); cur = ''; }
  }
  if (cur) clauses.push(cur);
  if (clauses.length <= 1) return [text];
  const out = [];
  let buf = '';
  for (const c of clauses) {
    if (buf && (buf + c).length > maxChars) { out.push(buf); buf = c; }
    else buf += c;
  }
  if (buf) out.push(buf);
  return out;
}

const all = JSON.parse(fs.readFileSync(SHOTS, 'utf8'));
const table = fs.existsSync(ANCHORS) ? JSON.parse(fs.readFileSync(ANCHORS, 'utf8')) : {};
const tmp = path.join(path.dirname(ANCHORS), '.subtitle-anchor-tmp');
fs.mkdirSync(tmp, { recursive: true });

let failTotal = 0;
for (const ep of EPS) {
  const key = String(ep).padStart(2, '0');
  const epDir = path.join(SHOTS_DIR, `第${key}集`);
  const srtFile = path.join(SUB_DIR, `第${key}集.srt`);
  if (!fs.existsSync(srtFile)) { console.log(`⚠ 第${key}集没有字幕文件：${srtFile}`); continue; }
  const srt = parseSrt(srtFile);
  const segs = all.filter((s) => s.segment.startsWith(`E${key}-`));
  console.log(`\n=== 第${key}集 ===`);
  for (const s of segs) {
    const lines = [...s.prompt.matchAll(/<d>\[Chinese\]\s*([\s\S]*?)<\/d>/g)].map((m) => m[1].trim());
    if (!lines.length) continue;
    const entries = lines.flatMap((l) => splitLong(l));
    const files = fs.readdirSync(epDir).filter((f) => f.startsWith(s.segment + '_') && f.endsWith('.mp4')).sort();
    if (!files.length) { console.log(`  ${s.segment} ✗ 成片里没有这一镜`); continue; }
    const file = path.join(epDir, files[0]);
    const shotIdx = segs.findIndex((x) => x.segment === s.segment);
    const shotStart = shotIdx * 10;
    const mine = srt.filter((e) => e.start >= shotStart - 0.01 && e.start < shotStart + 10);

    const speech = softVad(file).filter((b) => b.dur >= 0.18 && b.stab >= 0.30);
    const groups = [];
    for (const b of speech) {
      if (groups.length && b.s - groups[groups.length - 1].e <= 1.5) groups[groups.length - 1].e = b.e;
      else groups.push({ s: b.s, e: b.e });
    }

    // 搜这句台词的真实落点：话语组 → 逐段 ASR 细化
    const searchWindow = (i, text) => {
      let best = null;
      for (const g of groups) {
        for (const pad of [0.3, 0.9]) {
          const st = Math.max(0, g.s - pad), en = Math.min(10, g.e + pad);
          const a = asr(cut(file, st, en, path.join(tmp, `${s.segment}-${i}-g${st.toFixed(2)}-${en.toFixed(2)}.mp3`)));
          const v = sim(norm(text), norm(a));
          if (!best || v > best.v) best = { v, a, g };
          if (v >= 0.6) break;
        }
        if (best && best.v >= 0.6) break;
      }
      if (best && best.v >= 0.45) {
        // 话语组可能把「门声/窃笑 + 台词」并在一起（实测 E01-06 0.17—5.54 里真正的台词只有 4.12—5.03）
        // → 逐段 ASR，只留下确实含这句台词的段；再把紧挨着命中段的短段（<1.2s）收进来
        //   （短片段 ASR 常整段失真：实测 E01-02 0.5 秒的「一根，」被听成「Ecken」）。
        const g = best.g;
        const inGroup = speech.filter((b) => b.s >= g.s - 0.01 && b.e <= g.e + 0.01);
        const keep = [];
        for (const b of inGroup) {
          const st = Math.max(0, b.s - 0.3), en = Math.min(10, b.e + 0.3);
          const a = asr(cut(file, st, en, path.join(tmp, `${s.segment}-${i}-seg${b.s}.mp3`)));
          const v = sim(norm(text), norm(a));
          // ① 相似度够 → 就是这句；② ASR 出来是中文 → 是人声（哪怕听错字）
          //    ASR 出来是英文/空 → 多半不是人声（实测 E03-03 撞击被听成「Pond's」）
          const ok = v >= 0.45 || (hasCJK(a) && b.dur >= 0.3);
          if (ok) keep.push([+b.s.toFixed(2), +b.e.toFixed(2)]);
        }
        const merged = [];
        for (const [a, b] of (keep.length ? keep : [[+g.s.toFixed(2), +g.e.toFixed(2)]]).sort((x, y) => x[0] - y[0])) {
          if (merged.length && a - merged[merged.length - 1][1] <= 0.6) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], b);
          else merged.push([a, b]);
        }
        for (const b of inGroup) {
          const seg = [+b.s.toFixed(2), +b.e.toFixed(2)];
          if (b.dur >= 1.2) continue;   // 长段靠 ASR 判定，不靠相邻性兜底
          if (merged.some(([a, e]) => b.e >= a - 0.6 && b.s <= e + 0.6)) {
            if (!merged.some(([a, e]) => a <= seg[0] && seg[1] <= e)) merged.push(seg);
          }
        }
        return { win: merged.sort((x, y) => x[0] - y[0]), sim: best.v, asr: best.a };
      }
      // 兜底：整镜 ASR 确认台词在不在，再做 2s 滑窗搜索
      const fullAsr = asr(cut(file, 0, 10, path.join(tmp, `${s.segment}-${i}-full.mp3`)));
      if (sim(norm(text), norm(fullAsr)) >= 0.45) {
        let hit = null;
        for (let t = 0; t + 2.0 <= 10.001; t += 1.0) {
          const a = asr(cut(file, t, t + 2.0, path.join(tmp, `${s.segment}-${i}-sw${t}.mp3`)));
          const v = sim(norm(text), norm(a));
          if (!hit || v > hit.v) hit = { v, a, t };
        }
        if (hit && hit.v >= 0.45) return { win: [[+hit.t.toFixed(2), +Math.min(10, hit.t + 2).toFixed(2)]], sim: hit.v, asr: hit.a };
      }
      return null;
    };

    const failedEntries = [];
    for (let i = 0; i < entries.length; i++) {
      const text = entries[i];
      const cur = mine[i];
      if (!cur) { console.log(`  ${s.segment} 句${i + 1} – 字幕里没有这一句`); continue; }
      const cs = cur.start - shotStart, ce = cur.end - shotStart;
      const curAsr = asr(cut(file, cs, ce, path.join(tmp, `${s.segment}-${i}-cur.mp3`)));
      const sc = sim(norm(text), norm(curAsr));
      const onsetOk = speech.some((b) => Math.abs(b.s - cs) <= 1.0);
      const blank = !curAsr || /no speech|没有说话|无语音/i.test(curAsr);
      const pass = sc >= 0.5 || (blank && onsetOk);
      if (pass) {
        console.log(`  ✓ ${s.segment} 句${i + 1} ${cs.toFixed(2)}—${ce.toFixed(2)} sim=${sc} 「${text}」`);
        continue;
      }
      failTotal++;
      failedEntries.push(i);
      console.log(`  ✗ ${s.segment} 句${i + 1} ${cs.toFixed(2)}—${ce.toFixed(2)} sim=${sc} 「${text}」`);
      console.log(`      字幕窗 ASR: ${curAsr}`);
    }
    // 本镜只要有一句错位就写锚点；锚点里的每个窗口都**从音频实测**（不看当前字幕），
    // 否则判据会读自己上一次的输出 → 反馈回路（实测 E02-08 第二句被挤到第一句后面 0.8 秒）。
    if (failedEntries.length) {
      const win = [];
      const missing = [];
      for (let i = 0; i < entries.length; i++) {
        const found = searchWindow(i, entries[i]);
        if (found) { win.push(...found.win); console.log(`      ⇢ ${s.segment} 句${i + 1} 实测落点 ${found.win.map(([a, b]) => `${a}—${b}`).join(' / ')}（sim=${found.sim} 「${found.asr}」）`); }
        else missing.push(i + 1);
      }
      if (missing.length) {
        console.log(`      ✗ ${s.segment} 有 ${missing.length} 句定位不到 → 本镜不写锚点，维持原锚点（需人工复核）`);
      } else {
        const ws = win.sort((a, b) => a[0] - b[0]);
        table[s.segment] = { windows: ws, start: ws[0][0], end: ws[ws.length - 1][1], method: 'asr-soft-vad', note: 'ASR 验证过的真实语音窗口（逐句实测）' };
        console.log(`  ⇢ ${s.segment} 写入锚点 ${JSON.stringify(ws)}`);
      }
    }
  }
}
if (WRITE) fs.writeFileSync(ANCHORS, JSON.stringify(table, null, 1), 'utf8');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n错位 ${failTotal} 条 ｜ ${WRITE ? '已写入' : '试跑（未写入）'} → ${ANCHORS}`);
process.exit(failTotal ? 1 : 0);
