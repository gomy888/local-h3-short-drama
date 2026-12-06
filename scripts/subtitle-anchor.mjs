#!/usr/bin/env node
// 字幕锚点独立判据 v2 + 锚点表生成
//
// 为什么需要它（这是本项目踩过最贵的一个坑）：
//   常规做法是「字幕起点落在 VAD 语音段上就算对」。但 VAD 只看能量/谐波，
//   门声、脚步、撞击、窃笑同样是「有声音的突发」——字幕锚到这些音效上时，
//   起点照样落在 VAD 段内 → 判据判 PASS。
//   更糟的是：字幕生成器用的也是同一套 VAD，
//   于是**构造器与判据共用同一个错误信号源 = 结构性假通过**。
//   实测《我们家超吵》ep01：8 条字幕里 4 条错位，最严重的一条早 9.2 秒。
//
// v2 的判定链（三层证据，逐层降级，任何一层都独立于字幕生成器的 VAD）：
//   ① 内容证据（强）：把字幕窗口里**真正的语音突发**切出来转写，
//      与台词做**拼音音节级** LCS 相似度 ≥ 0.55 → 通过。
//      为什么用拼音：ASR 会把同音字听成别的字——实测 E01-06「已录屏。」
//      被听成「一路平」「一路平安」，字符级相似度 0 → 正确的字幕被误判成错位。
//      拼音级比较后 yi-lu-ping vs yi-lu-ping = 1.0。
//   ② 定位证据（强）：**不看当前字幕**，从音频把这句台词的实测落点找出来
//      （整镜 ASR 确认「这句在本镜」→ 逐突发 ASR 定位 → 相邻命中合并），
//      然后看字幕起点是否落在落点起点附近（±0.45s）且盖住整句。
//      这条专门抓「字幕整体偏早/偏晚」——构造器与判据共用信号源时抓不到的那种。
//   ③ 开口落点（弱）：ASR 根本判读不了时用（实测「儿砸！」「不——」这类
//      2 字喊声 ASR 会返回英文或 [No speech]），
//      字幕起点 ±0.4s 内有稳定语音突发 → 判 **WARN（弱证据，需人工确认）**，
//      没有 → FAIL。
//
// 为什么锚点一律从音频实测：
//   判据如果拿当前字幕当输入，就会读自己上一次的输出 → 反馈回路
//   （实测 E02-08：第二句被上一轮锚点挤到第一句后面 0.8 秒，判据却判它 PASS）。
//
// 写盘安全（v2 修的坑）：
//   旧版会把多句的镜写成**重叠的窗口表**（实测 E01-09 被写成 4 个窗口，
//   句 1 的窗口被并进句 2）→ 锚点表被污染。v2 规则：
//     · 一句一窗口组，按句单调不重叠；定位不到任何一句就不写这一镜；
//     · 人工锚点（method 含 manual）不覆盖，除非 --force；
//     · 写盘前打印 diff。
//
// v2.1 加固（2026-12-06，ep02 E02-09 实测踩出来的两个真缺陷）：
//   ④ 内容证据命中后**必须**再过定位：逐突发精确定位（mode=burst）存在时，
//      字幕起点必须落在实测落点起点 ±START_TOL 内，否则判 FAIL。
//      （旧版内容证据直接短路定位证据 → 「字幕早于真实开口 1.17s」漏网。）
//   ⑥ 拿「逐突发落点」当这句的开头之前先验可信度：落点起点必须 ≤ 内容切片首个稳定突发 +0.45s，
//      否则判定落点漏了句首（第一段常单独成突发，音节太少匹配不上）→ 不拿它当开口，避免误杀。
//   ⑤ 锚点条目记下被测量的成片文件名；镜重渲后文件名变了 → 锚点过期 → 按本版实测刷新。
//      人工锚点只保护「它被测量的那一版」；写锚点不再要求「本镜没有 FAIL」
//      （旧规则让重渲后的旧锚点永远修不了 → 字幕永远错位的死循环）。
//
// 用法：
//   node subtitle-anchor.mjs --shots <shots.json> --shots-dir <成片根目录> \
//        --subtitles <字幕根目录> --ep 1 2 3 [--asr-cmd "<模板>"] [--asr-cache <文件>] \
//        [--write] [--force] [--selftest] [--anchors <锚点表>]
//   --asr-cmd 模板里的 %s 换成音频路径，命令输出转写文本（JSON 或纯文本）。
//   例：--asr-cmd "node <skill>/scripts/asr-mcode.mjs %s"
//   --selftest：用内置的已知缺陷样本验证判据还能不能抓出来（不依赖外部音频）。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOFT_VAD = path.join(HERE, 'soft-vad.py');
const PINYIN = path.join(HERE, 'pinyin.py');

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
const ASR_CACHE = arg('asr-cache');
const WRITE = flag('write');
const FORCE = flag('force');
const SELFTEST = flag('selftest');
const ANCHORS = arg('anchors', path.join(path.dirname(SHOTS || '.'), 'subtitle-anchors.json'));
const PY = arg('python', process.env.PYTHON || 'python');

// ---- 判据阈值（改动请同步 references/verification.md）----
const SIM_CONTENT = 0.55;   // 内容证据：台词被窗口说出来的比例（cover）
const SIM_PREC = 0.45;      // 内容证据：窗口内容对台词的专一度（prec）
const SIM_LOCATE = 0.45;   // 定位证据：整镜/突发命中阈值（cover）
const SIM_ASSIGN = 0.45;   // 按句分配落点时的命中阈值（cover）
const ONSET_TOL = 0.40;    // 开口落点容差（秒）
const START_TOL = 0.45;    // 字幕起点 vs 实测落点起点容差（秒）
const END_TOL = 0.20;      // 字幕结尾 vs 实测落点结尾容差（秒）
const BURST_MIN_DUR = 0.18;
const BURST_MIN_STAB = 0.30;
const PAD = 0.25;          // 突发切窗的前后余量（秒）

// ---------- 文本工具 ----------
const norm = (s) => String(s || '').replace(/[\s，。！？、；：""''（）—…,.!?"'()\-~·]/g, '');
const CJK = /[\u4e00-\u9fff]/;
function lcsLen(a, b) {
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[m][n];
}
const hasCJK = (s) => CJK.test(String(s || ''));

// ---------- 拼音映射（懒加载，批量问 python）----------
const PINYIN_MAP = new Map();
let PINYIN_OK = null;
let PINYIN_ERR = '';
function loadPinyin(chars) {
  const want = [...new Set(chars)].filter((c) => CJK.test(c) && !PINYIN_MAP.has(c));
  if (!want.length) return;
  if (PINYIN_OK === false) return;
  try {
    const r = spawnSync(PY, [PINYIN], {
      input: JSON.stringify({ chars: want }),
      encoding: 'utf8',
      maxBuffer: 1 << 26,
    });
    const j = JSON.parse(r.stdout || '{}');
    if (j.ok) {
      PINYIN_OK = true;
      for (const [k, v] of Object.entries(j.map || {})) PINYIN_MAP.set(k, v);
    } else {
      PINYIN_OK = false;
      PINYIN_ERR = j.error || 'unknown';
      console.warn(`⚠ 拼音不可用（${PINYIN_ERR}）→ 退回字符级相似度，同音字会被误判。pip install pypinyin`);
    }
  } catch (e) {
    PINYIN_OK = false;
    PINYIN_ERR = e.message;
    console.warn(`⚠ 拼音不可用（${PINYIN_ERR}）→ 退回字符级相似度。`);
  }
}
function syllables(text) {
  const s = norm(text);
  loadPinyin([...s]);
  const out = [];
  for (const ch of s) out.push(CJK.test(ch) ? (PINYIN_MAP.get(ch) || ch) : ch);
  return out;
}
// 拼音音节级相似度，拆成三个数：
//   cover = LCS / 台词音节数 → 窗口里有没有把**这句话**说出来（覆盖率）
//   prec  = LCS / ASR 音节数 → 窗口里说的是**不是就是这句话**（专一度）
//   sim   = LCS / max(两边)   → 合并口径（展示用）
// 为什么不能只看 sim：「窗口里只有半句」和「窗口里是整句 + 另外一句」会被混为一谈。
//   实测 E03-05：ASR 读出「奶奶，我脑袋也摔不烂。心算没？…」——整句在里面，后面多跟了一句。
//   sim = 12/22 = 0.545，差一点没过阈值 → 被降级成弱证据；
//   cover = 12/12 = 1.0、prec = 12/22 = 0.55 → 应当判命中。
function simPy(line, asr) {
  const a = syllables(line).filter((x) => CJK.test(x) || /[a-z0-9]/i.test(x));
  const b = syllables(asr).filter((x) => CJK.test(x) || /[a-z0-9]/i.test(x));
  if (!a.length || !b.length) return { cover: 0, prec: 0, sim: 0 };
  const L = lcsLen(a, b);
  return {
    cover: +(L / a.length).toFixed(3),
    prec: +(L / b.length).toFixed(3),
    sim: +(L / Math.max(a.length, b.length)).toFixed(3),
  };
}

// ---------- ffmpeg / 音频 ----------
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

// ---------- 镜时长：必须探测成片文件，不能假设每镜 10s ----------
// 2026-12-06 实测 ep04：E04-04 后期剪掉开头 12 帧后长 9.5s，
// 而镜起点用 shotIdx*10 算 → 后面所有镜的时间基准偏 0.5s
// → 报「字幕起点偏 -0.5s」「字幕里没有这一句」两类假错（真实字幕都在）。
// 只要有任何一镜不是 10s（片头修剪、后期剪帧、重渲时长差），这套假设就会失效。
const durCache = new Map();
function shotDur(file) {
  if (durCache.has(file)) return durCache.get(file);
  let d = 10;
  const parse = (txt) => {
    const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(String(txt ?? ''));
    return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;
  };
  try {
    const r = execFileSync(FF, ['-i', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 24 });
    d = parse(r) ?? d;
  } catch (e) {
    d = parse(e.stderr) ?? d;   // ffmpeg -i 没有输出文件时退出码非 0，Duration 在 stderr 里
  }
  durCache.set(file, d);
  return d;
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

// ---------- ASR（带缓存）----------
const CACHE = ASR_CACHE ? (fs.existsSync(ASR_CACHE) ? JSON.parse(fs.readFileSync(ASR_CACHE, 'utf8')) : {}) : null;
let cacheDirty = false;
function saveCache() {
  if (!CACHE || !cacheDirty) return;
  try { fs.writeFileSync(ASR_CACHE, JSON.stringify(CACHE, null, 1), 'utf8'); } catch { /* noop */ }
  cacheDirty = false;
}
function asrText(file) {
  if (!ASR_CMD) return '';
  try {
    const cmd = String(ASR_CMD).replace('%s', file);
    const out = execSync(cmd, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const j = JSON.parse(out);
      return String(j.transcription ?? j.results?.[0]?.description ?? j.text ?? '').trim();
    } catch { return out.trim(); }
  } catch { return ''; }
}
function asrOf(file, key) {
  if (CACHE && CACHE[key] !== undefined && CACHE[key] !== '') return CACHE[key];
  const t = asrText(file);
  if (t && CACHE) { CACHE[key] = t; cacheDirty = true; }
  return t;
}

function parseSrt(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const out = [];
  for (const b of txt.split(/\n\n+/)) {
    const m = b.match(/(\d+):(\d+):([\d.]+)\s*-->\s*(\d+):(\d+):([\d.]+)\s*\n([\s\S]*)/);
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

// 一句话可能被拆成**几段突发**（中间有停顿），只认「覆盖了整句」的那一段会把
// 落点起点判到句子中段去（实测 E04-05「那是……给你买礼物的基金！」：
// 前半段「那是」只有 2 个音节，覆盖率 0.15 达不到阈值 → 落点只落在后半段 7.27—9.67，
// 正确的字幕 3.59—9.79 反而被判「起点偏 -3.65 秒」）。
// 所以还要认一种突发：**它读的是这句话的开头**（音节级最长公共前缀）。
function pfxPy(line, asr) {
  const a = syllables(line).filter((x) => CJK.test(x) || /[a-z0-9]/i.test(x));
  const b = syllables(asr).filter((x) => CJK.test(x) || /[a-z0-9]/i.test(x));
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return { pfx: k, aLen: a.length, bLen: b.length };
}

// 从逐突发 ASR 里定位这句台词的真实落点（只认「整句命中」或「句子开头」的突发）
function locateFromBursts(line, burstAsr) {
  const hits = [];
  for (const b of burstAsr) {
    const v = simPy(line, b.asr);
    const p = pfxPy(line, b.asr);
    const startsLine = p.pfx >= 2 && p.pfx >= 0.5 * p.bLen;
    if (v.cover >= SIM_ASSIGN || startsLine)
      hits.push({ s: b.s, e: b.e, v: Math.max(v.cover, p.pfx / Math.max(1, p.aLen)), mode: 'burst' });
  }
  if (!hits.length) return null;
  const win = [];
  for (const h of hits.sort((a, b) => a.s - b.s)) {
    if (win.length && h.s - win[win.length - 1][1] <= 0.6) win[win.length - 1][1] = Math.max(win[win.length - 1][1], h.e);
    else win.push([h.s, h.e]);
  }
  return { win, mode: 'burst' };
}

// ================= 判定核心（纯函数，自检直接调它） =================
// entry:  {start, end}  镜内局部时间
// line:   台词
// content:{sim, asr}    字幕窗口里「真正的语音」的转写与相似度
// located:{ok, win, mode, asr, sim}  从音频实测出来的这句的落点
// onset:  起点 ±ONSET_TOL 内最近的稳定语音突发（没有则 null）
function decideEntry(entry, line, content, located, onset) {
  // ① 内容证据：窗口里既要把这句话说出来（cover），又要说的就是这句话（prec）
  if (content && content.cover >= SIM_CONTENT && content.prec >= SIM_PREC) {
    // ★ 内容命中 ≠ 位置对。实测 E02-09（2026-12-06）：
    //   字幕 4.67—8.69，真实开口 5.84（硬VAD 5.856、嘴型 f140 起）→ 字幕早了 1.17s；
    //   但窗口里含住大半句台词 → cover=0.625 / prec=1 → 内容证据命中 →
    //   **定位证据被短路掉** → 缺陷漏网（是另一条判据 verify-subsync 抓到的）。
    //   所以内容命中之后必须再过一遍定位：字幕起点要落在实测落点起点附近。
    //   只有「逐突发精确定位」（mode=burst）才强制；
    //   滑窗粗定位（slide）和定位不到（ok=false）时不强制，避免误杀。
    //
    // ★ v2.2：**不能无条件拿落点当这句的开头**。
    //   逐突发 ASR 的落点会漏掉句首 —— 一句话的第一段常单独成一个突发
    //   （「我……」「嗯」「妈！」），音节太少匹配不上阈值 → 落点跳到后面那段，
    //   于是「字幕起点 vs 落点起点」看起来偏早好几秒，其实字幕起点是对的。
    //   实测 7 例里 6 例是这种误杀（E01-05 / E01-07 / E02-02 / E03-02 / E04-02 / E04-08）。
    //   可信度判据：落点起点 ≤「内容切片首个稳定突发」+ START_TOL。
    //   内容切片是按字幕窗口切出来的，它里的突发就是这句被 ASR 听到的那几段；
    //   若落点比它还晚 0.45s 以上，说明落点漏了句首 → 不可信 → 不拿它当开口，只留内容证据。
    const L0 = (located && located.ok && located.mode === 'burst' && located.win.length)
      ? located.win[0][0] : null;
    const trust = L0 !== null && Number.isFinite(content.burstStart) && L0 <= content.burstStart + START_TOL;
    if (trust && !(entry.start >= L0 - START_TOL && entry.start <= L0 + START_TOL)) {
      const L1 = located.win[located.win.length - 1][1];
      return {
        verdict: 'FAIL',
        reason: `内容命中但字幕起点偏 ${(entry.start - L0).toFixed(2)}s`
          + `（字幕 ${entry.start.toFixed(2)}—${entry.end.toFixed(2)}，实测落点 ${L0.toFixed(2)}—${L1.toFixed(2)}）`,
      };
    }
    return { verdict: 'PASS', reason: `内容核验命中（覆盖 ${content.cover} / 专一度 ${content.prec}）` };
  }
  // ② 定位证据
  if (located && located.ok && located.win.length) {
    const L0 = located.win[0][0];
    const L1 = located.win[located.win.length - 1][1];
    const slack = located.mode === 'slide' ? 1.2 : START_TOL;
    const startOk = entry.start >= L0 - slack && entry.start <= L0 + START_TOL;
    const endOk = entry.end >= L1 - END_TOL;
    if (startOk && endOk)
      return { verdict: 'PASS', reason: `起点对齐实测落点 ${L0.toFixed(2)}—${L1.toFixed(2)}` };
    if (located.mode === 'slide')
      return { verdict: 'WARN', reason: `落点只能粗定位到 ${L0.toFixed(2)}—${L1.toFixed(2)}（${entry.start.toFixed(2)}—${entry.end.toFixed(2)}），需人工确认` };
    return {
      verdict: 'FAIL',
      reason: `字幕 ${entry.start.toFixed(2)}—${entry.end.toFixed(2)} 未对齐实测落点 ${L0.toFixed(2)}—${L1.toFixed(2)}`
        + (startOk ? '' : `（起点偏 ${(entry.start - L0).toFixed(2)}s）`)
        + (endOk ? '' : `（结尾早 ${(entry.end - L1).toFixed(2)}s）`),
    };
  }
  // ③ 起点落在稳定语音突发上 → 这条字幕确实压在一句人声上。
  //    ASR 判读不了（短喊声）或读到的是**邻句渗进来的字**时，
  //    只能给弱证据，不能判 FAIL —— 短句的显示窗会蹭到下一句开头几十毫秒，
  //    而 ASR 只要有 1 秒上下文就会把邻句读出来（实测 E01-09「儿砸！」的窗口
  //    蹭到「泡面没白吃啊」的 0.03 秒，ASR 就读成了「泡面没白吃啊」）。
  if (onset)
    return { verdict: 'WARN', reason: `ASR 不可判读（短句/喊声，或窗口里是邻句渗入的字），仅有开口落点弱证据（突发 ${onset.s.toFixed(2)}—${onset.e.toFixed(2)} F0稳定 ${(onset.stab * 100).toFixed(0)}%）` };
  // ④ 起点附近根本没有语音突发 → 字幕压在一段非语音上
  if (content && hasCJK(content.asr))
    return { verdict: 'FAIL', reason: `窗口里是别的中文：「${content.asr}」（本句「${line}」覆盖 ${content.cover} / 专一度 ${content.prec}），且字幕起点不在任何语音突发上` };
  return { verdict: 'FAIL', reason: 'ASR 不可判读，且字幕起点附近没有稳定语音突发' };
}

// ================= 自检：已知缺陷样本 =================
// 每条 = 已知缺陷/正常形态 + 期望判定。判据抓不出已知缺陷 → 判据作废。
const SELFTEST_CASES = [
  {
    name: '已知缺陷·字幕早 9.2 秒（E01-04 实测：真句在 9.07s，旧字幕锚在 0.0s）',
    expect: 'FAIL',
    run: () => decideEntry(
      { start: 0.0, end: 2.2 }, '好吃吗？',
      { sim: 0, asr: '' },
      { ok: true, win: [[9.07, 9.7]], mode: 'burst' },
      { s: 0.01, e: 1.23, stab: 0.59 },
    ),
  },
  {
    name: '同音误识·正确的字幕被判通过（E01-06「已录屏。」被 ASR 听成「一路平安」）',
    expect: 'PASS',
    run: () => decideEntry(
      { start: 4.07, end: 5.66 }, '已录屏。',
      { ...simPy('已录屏。', '一路平安'), asr: '一路平安' },
      { ok: true, win: [[4.12, 5.03]], mode: 'burst' },
      { s: 4.12, e: 5.03, stab: 0.79 },
    ),
  },
  {
    name: '短喊声·ASR 判读不了但落点正确（E01-09「儿砸！」）',
    expect: 'WARN',
    run: () => decideEntry(
      { start: 5.05, end: 5.65 }, '儿砸！',
      { sim: 0, asr: 'Help me!' },
      { ok: false, win: [], mode: 'burst' },
      { s: 5.10, e: 5.31, stab: 1.0 },
    ),
  },
  {
    name: '已知缺陷·字幕整体偏早且被环境音锚住（E01-09 旧锚 0.01—0.94 / 0.94—7.94）',
    expect: 'FAIL',
    run: () => decideEntry(
      { start: 0.943, end: 7.943 }, '泡面没白吃啊，这叫负重训练！',
      { sim: 0.5, asr: '泡面没白吃啊' },
      { ok: true, win: [[5.62, 9.88]], mode: 'burst' },
      { s: 5.62, e: 7.45, stab: 0.8 },
    ),
  },
  {
    name: '已知缺陷·字幕起点不在任何语音突发上（窗口里读出别的中文）',
    expect: 'FAIL',
    run: () => decideEntry(
      { start: 3.0, end: 5.0 }, '好吃吗？',
      { sim: 0, asr: '我回来了' },
      { ok: false, win: [], mode: 'burst' },
      null,
    ),
  },
  {
    name: '短喊声·显示窗蹭到下一句开头，ASR 读成了邻句（E01-09「儿砸！」）',
    expect: 'WARN',
    run: () => decideEntry(
      { start: 5.05, end: 5.65 }, '儿砸！',
      { sim: 0, asr: '泡面没白吃啊' },     // 邻句渗进来的字
      { ok: false, win: [], mode: 'burst' },
      { s: 5.10, e: 5.31, stab: 1.0 },     // 但起点确实压在喊声上
    ),
  },
  {
    name: '正常·字幕落在实测落点上（E01-04 修正后）',
    expect: 'PASS',
    run: () => decideEntry(
      { start: 9.02, end: 9.82 }, '好吃吗？',
      { ...simPy('好吃吗？', '好吃吗'), asr: '好吃吗' },
      { ok: true, win: [[9.07, 9.7]], mode: 'burst' },
      { s: 9.07, e: 9.7, stab: 0.74 },
    ),
  },
  {
    name: '正常·第二句落在自己的实测落点上（E01-09 修正后）',
    expect: 'PASS',
    run: () => decideEntry(
      { start: 5.65, end: 10.0 }, '泡面没白吃啊，这叫负重训练！',
      { ...simPy('泡面没白吃啊，这叫负重训练！', '泡面没白吃啊，这叫负重训练！'), asr: '泡面没白吃啊，这叫负重训练！' },
      { ok: true, win: [[5.62, 9.88]], mode: 'burst' },
      { s: 5.62, e: 9.88, stab: 0.8 },
    ),
  },
  {
    // ★ 这条就是 2026-12-06 ep02 真实踩出来的漏网（缺陷 1）
    name: '已知缺陷·字幕整体早 1.17s 但内容证据命中（E02-09 实测：真句 5.84—9.66，字幕 4.67—8.69）',
    expect: 'FAIL',
    run: () => decideEntry(
      { start: 4.67, end: 8.69 }, '妈妈说，真实，才值钱。',
      { cover: 0.625, prec: 1, asr: '妈妈说真实才', burstStart: 5.84 },
      { ok: true, win: [[5.84, 9.66]], mode: 'burst' },
      { s: 5.84, e: 6.68, stab: 1.0 },
    ),
  },
  {
    name: '正常·内容命中且起点对齐实测落点（E02-09 校正后：字幕 5.79—9.78，真句 5.84—9.66）',
    expect: 'PASS',
    run: () => decideEntry(
      { start: 5.79, end: 9.78 }, '妈妈说，真实，才值钱。',
      { cover: 1, prec: 1, asr: '妈妈说真实才值钱', burstStart: 5.84 },
      { ok: true, win: [[5.84, 9.66]], mode: 'burst' },
      { s: 5.84, e: 6.68, stab: 1.0 },
    ),
  },
  {
    // ★ v2.2 阴性样本：逐突发落点漏了句首 → 不得误判为「起点偏早」
    //   实测 E01-05：字幕 3.81 起是对的，真句 3.85 起；但逐突发 ASR 只匹配上 4.89 那一段
    name: '正常·逐突发落点漏了句首（第一段单独成突发）→ 不得误杀（E01-05 实测）',
    expect: 'PASS',
    run: () => decideEntry(
      { start: 3.81, end: 9.99 }, '我……我在帮泡面做质量检测！',
      { cover: 1, prec: 1, asr: '我，我在帮泡面做质量检测！', burstStart: 3.85 },
      { ok: true, win: [[4.89, 8.42]], mode: 'burst' },
      { s: 3.85, e: 4.17, stab: 1.0 },
    ),
  },
];

function runSelftest() {
  console.log('=== 字幕锚点判据自检（已知缺陷样本）===');
  let bad = 0;
  // 相似度函数自检：NaN 会让所有条目变成「窗口里是别的中文」，必须当场发现
  // 探针格式：[台词, ASR文本, 最小 cover, 最小 prec]
  const SIM_PROBES = [
    ['已录屏。', '一路平安', 0.55, 0.45],           // 同音：拼音级必须命中
    ['减肥第七天，就吃一根面……', '减肥第七天 就吃一根面', 0.55, 0.45],  // 全同：必须命中
    ['好吃吗？', '好吃吗', 0.55, 0.45],
    ['奶奶，我脑袋也摔不烂……', '奶奶，我脑袋也摔不烂。心算没？你汉字、声母都背得', 0.55, 0.45], // 整句在、后面多跟一句（E03-05 实测）
    ['儿砸！', 'Help me!', 0, 0],                // 短喊声：ASR 判读不了，必须是 0 而不是 NaN
  ];
  for (const [line, asr, minCover, minPrec] of SIM_PROBES) {
    const v = simPy(line, asr);
    const ok = Number.isFinite(v.cover) && Number.isFinite(v.prec) && v.cover >= minCover && v.prec >= minPrec;
    if (!ok) bad++;
    console.log(`  ${ok ? '✓' : '✗'} 相似度「${line}」↔「${asr}」= 覆盖${v.cover}/专一${v.prec}（期望 ≥${minCover}/≥${minPrec} 且非 NaN）`);
  }
  // 定位函数自检：一句话被拆成两段突发（中间有停顿）时，落点必须包含开头那一段，
  // 否则「正确的字幕」会被判成「起点偏了几秒」（实测 E04-05）。
  {
    const loc = locateFromBursts('那是……给你买礼物的基金！', [
      { s: 0.02, e: 0.28, asr: '' },
      { s: 3.64, e: 4.37, asr: '那是' },
      { s: 7.27, e: 9.67, asr: '给你买礼物的基金' },
    ]);
    const ok = !!loc && loc.win.length === 2
      && Math.abs(loc.win[0][0] - 3.64) < 0.01 && Math.abs(loc.win[1][0] - 7.27) < 0.01;
    if (!ok) bad++;
    console.log(`  ${ok ? '✓' : '✗'} 定位·一句话分两段突发时落点要含开头那段（期望 [[3.64,4.37],[7.27,9.67]]，实得 ${JSON.stringify(loc && loc.win)}）`);
  }
  for (const c of SELFTEST_CASES) {
    let r;
    try { r = c.run(); } catch (e) { r = { verdict: 'ERROR', reason: e.message }; }
    const ok = r.verdict === c.expect;
    if (!ok) bad++;
    console.log(`  ${ok ? '✓' : '✗'} [期望 ${c.expect} / 实得 ${r.verdict}] ${c.name}`);
    if (!ok) console.log(`      ${r.reason || ''}`);
  }
  console.log(`\n${bad ? '✗ 自检未通过：' + bad + ' 条' : '✓ 自检通过：判据仍能抓出已知缺陷'}`);
  if (PINYIN_OK === false) console.log('  ⚠ 拼音不可用 → 同音用例可能误判（pip install pypinyin）');
  return bad === 0;
}

// ================= 主流程 =================
function run() {
  if (!SHOTS || !SHOTS_DIR || !SUB_DIR || !EPS.length) {
    console.error('用法：node subtitle-anchor.mjs --shots <shots.json> --shots-dir <成片根> --subtitles <字幕根> --ep 1 2 3 [--asr-cmd "<模板>"] [--write]');
    process.exit(2);
  }
  const all = JSON.parse(fs.readFileSync(SHOTS, 'utf8'));
  const table = fs.existsSync(ANCHORS) ? JSON.parse(fs.readFileSync(ANCHORS, 'utf8')) : {};
  const tmp = path.join(path.dirname(ANCHORS), '.subtitle-anchor-tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const T = (n) => path.join(tmp, n);

  let failTotal = 0, warnTotal = 0, passTotal = 0;
  const fixes = [];

  for (const ep of EPS) {
    const key = String(ep).padStart(2, '0');
    const epDir = path.join(SHOTS_DIR, `第${key}集`);
    const srtFile = path.join(SUB_DIR, `第${key}集.srt`);
    if (!fs.existsSync(srtFile)) { console.log(`⚠ 第${key}集没有字幕文件：${srtFile}`); continue; }
    const srt = parseSrt(srtFile);
    const segs = all.filter((s) => s.segment.startsWith(`E${key}-`));
    console.log(`\n=== 第${key}集 ===`);

    // 镜起点表：按成片文件**实际时长**累加（不能假设每镜 10s）
    const segDur = [];
    const segStart = [];
    {
      let acc = 0;
      for (const s of segs) {
        segStart.push(acc);
        const fs2 = fs.existsSync(epDir)
          ? fs.readdirSync(epDir).filter((f) => f.startsWith(s.segment + '_') && f.endsWith('.mp4')).sort()
          : [];
        const d = fs2.length ? shotDur(path.join(epDir, fs2[0])) : 10;
        segDur.push(d);
        acc += d;
      }
    }

    for (const s of segs) {
      const lines = [...s.prompt.matchAll(/<d>\[Chinese\]\s*([\s\S]*?)<\/d>/g)].map((m) => m[1].trim());
      if (!lines.length) continue;
      const entries = lines.flatMap((l) => splitLong(l));
      const files = fs.readdirSync(epDir).filter((f) => f.startsWith(s.segment + '_') && f.endsWith('.mp4')).sort();
      if (!files.length) { console.log(`  ${s.segment} ✗ 成片里没有这一镜`); continue; }
      const file = path.join(epDir, files[0]);
      const shotIdx = segs.findIndex((x) => x.segment === s.segment);
      const shotStart = segStart[shotIdx] ?? shotIdx * 10;
      const shotLen = segDur[shotIdx] || 10;
      const mine = srt.filter((e) => e.start >= shotStart - 0.01 && e.start < shotStart + shotLen);

      // 软 VAD → 稳定语音突发
      const bursts = softVad(file).filter((b) => b.dur >= BURST_MIN_DUR && b.stab >= BURST_MIN_STAB);

      // 逐突发 ASR（与句无关，只切一次）
      const burstAsr = bursts.map((b) => {
        const st = Math.max(0, b.s - PAD), en = Math.min(shotLen, b.e + PAD);
        const t = asrOf(cut(file, st, en, T(`${s.segment}-b${st.toFixed(2)}-${en.toFixed(2)}.mp3`)),
          `${path.basename(file)}|b${st.toFixed(2)}-${en.toFixed(2)}`);
        return { ...b, asr: t };
      });

      // 整镜 ASR
      const fullAsr = asrOf(cut(file, 0, shotLen, T(`${s.segment}-full.mp3`)), `${path.basename(file)}|full`);

      // 按句单调分配实测落点
      const located = entries.map(() => ({ ok: false, win: [], mode: 'burst' }));
      {
        let gi = 0;
        for (let j = 0; j < entries.length; j++) {
          const line = entries[j];
          const fullSim = simPy(line, fullAsr);
          if (fullSim.cover < SIM_LOCATE) { located[j] = { ok: false, win: [], mode: 'burst', reason: `整镜 ASR 未命中本句（cover=${fullSim.cover}）` }; continue; }
          const burstHit = locateFromBursts(line, burstAsr.slice(gi));
          const hits = burstHit ? burstHit.win.map(([s, e]) => ({ s, e, v: 1, mode: 'burst' })) : [];
          if (!hits.length) {
            // 2s 滑窗兜底（粗定位）
            let best = null;
            for (let t = 0; t + 2.0 <= shotLen + 0.001; t += 0.5) {
              const a = asrOf(cut(file, t, t + 2.0, T(`${s.segment}-sw${t}.toFixed(1)}.mp3`)), `${path.basename(file)}|sw${t.toFixed(1)}`);
              const v = simPy(line, a);
              if (!best || v.cover > best.v) best = { v: v.cover, a, t };
            }
            if (best && best.v >= SIM_ASSIGN) {
              const st = Math.max(0, best.t), en = Math.min(shotLen, best.t + 2.0);
              hits.push({ s: st, e: en, v: best.v, mode: 'slide' });
            }
          }
          if (!hits.length) { located[j] = { ok: false, win: [], mode: 'burst', reason: '整镜命中但逐突发/滑窗定位不到' }; continue; }
          // 相邻命中合并
          const win = [];
          for (const h of hits.sort((a, b) => a.s - b.s)) {
            if (win.length && h.s - win[win.length - 1][1] <= 0.6) win[win.length - 1][1] = Math.max(win[win.length - 1][1], h.e);
            else win.push([h.s, h.e]);
          }
          located[j] = { ok: true, win, mode: hits[0].mode, sim: fullSim, asr: fullAsr };
          gi = Math.max(gi, burstAsr.findIndex((b) => b.s >= win[0][0] - 0.01) + 1);
        }
      }

      // 逐条判定
      const perSeg = [];
      for (let j = 0; j < entries.length; j++) {
        const line = entries[j];
        const cur = mine[j];
        if (!cur) {
          console.log(`  ✗ ${s.segment} 句${j + 1} 字幕里没有这一句 「${line}」`);
          perSeg.push({ j, verdict: 'FAIL', reason: '字幕里没有这一句' });
          continue;
        }
        const cs = cur.start - shotStart;
        const ce = cur.end - shotStart;
        // 内容证据：只切「窗口里真正的语音突发」，不切整段（整段会把环境音带进来）
        // 并且**只收大部分落在窗口里的突发**：短句的显示窗常常蹭到下一句开头几十毫秒，
        // 蹭进去就会被 ASR 读成下一句（实测 E01-09 蹭了 0.03 秒 → 读成「泡面没白吃啊」）。
        const overlapBursts = bursts.filter((b) => Math.min(b.e, ce) - Math.max(b.s, cs) > 0.05);
        const strong = overlapBursts.filter((b) => {
          const ov = Math.min(b.e, ce) - Math.max(b.s, cs);
          return ov >= 0.15 && (ov >= 0.35 * b.dur || b.s >= cs);
        });
        const inside = strong.length ? strong : overlapBursts;
        const cutSt = inside.length ? Math.max(0, Math.min(...inside.map((b) => b.s)) - 0.15) : cs;
        const cutEn = inside.length ? Math.min(10, Math.max(...inside.map((b) => b.e)) + 0.15) : ce;
        const cAsr = asrOf(cut(file, cutSt, cutEn, T(`${s.segment}-e${j}.mp3`)), `${path.basename(file)}|e${j}-${cutSt.toFixed(2)}-${cutEn.toFixed(2)}`);
        // burstStart = 内容切片里第一个稳定突发（= 这句被 ASR 听到的那几段里的最早一段）。
        // 判定时用它验「逐突发落点是否可信」（落点比它晚太多 = 落点漏了句首）。
        const content = { ...simPy(line, cAsr), asr: cAsr, burstStart: inside.length ? inside[0].s : cs };
        const onset = bursts.find((b) => Math.abs(b.s - cs) <= ONSET_TOL) || null;
        const r = decideEntry({ start: cs, end: ce }, line, content, located[j], onset);
        perSeg.push({ j, ...r, cs, ce, content, located: located[j] });
        const tag = r.verdict === 'PASS' ? '✓' : r.verdict === 'WARN' ? '!' : '✗';
        console.log(`  ${tag} ${s.segment} 句${j + 1} ${cs.toFixed(2)}—${ce.toFixed(2)} 覆盖${content.cover}/专一${content.prec} 「${line}」 → ${r.verdict}：${r.reason}`);
        if (r.verdict !== 'PASS') console.log(`      内容切片 ASR: ${cAsr || '(空)'}`);
      }

      // 汇总 + 是否写锚点
      const bad = perSeg.filter((p) => p.verdict === 'FAIL');
      const warn = perSeg.filter((p) => p.verdict === 'WARN');
      passTotal += perSeg.filter((p) => p.verdict === 'PASS').length;
      warnTotal += warn.length;
      failTotal += bad.length;

      // 锚点过期检测：镜重渲后成片文件名变了 → 旧锚点量的是上一版的语音位置 → 必须刷新。
      // 实测 E02-09：v4 重渲后语音整体后移 1.12s，旧锚 4.72—8.57 原封不动被沿用，
      // 于是字幕早 1.17s 交付出去了。锚点条目现在记下它是量在哪个文件上的。
      const curFile = path.basename(file);
      const prevFile = table[s.segment]?.file;
      const stale = !!(prevFile && prevFile !== curFile);
      if (stale) console.log(`      ⓘ ${s.segment} 锚点已过期（${prevFile} → ${curFile}）→ 按本版实测刷新`);
      if (bad.length || warn.length || stale) {
        const allLocated = perSeg.every((p) => p.located?.ok);
        // 单调性检查只在「每句都定位到了」时才有意义：
        // 有句子定位不到时它的 win 是空数组，取末元素会崩。
        const monotonic = allLocated && perSeg.every((p, i) =>
          i === 0 || p.located.win[0][0] >= perSeg[i - 1].located.win[perSeg[i - 1].located.win.length - 1][1] - 0.6);
        // 人工锚点只保护「它被测量的那一版」：版本变了就不再保护，
        // 否则人工修正过一次就再也刷不动了。
        const manual = !stale && String(table[s.segment]?.method || '').includes('manual');
        // ★ 写锚点不再要求「本镜没有 FAIL」：
        //   旧规则让 FAIL 镜永远保留旧锚点 → 重渲后旧锚点失效 → 字幕永远错位（死循环）。
        //   实测落点来自音频、与当前字幕无关 → 可以直接拿来修。
        if (allLocated && monotonic) {
          const ws = [];
          for (const p of perSeg) for (const w of p.located.win) {
            if (ws.length && w[0] - ws[ws.length - 1][1] <= 0.6) ws[ws.length - 1][1] = Math.max(ws[ws.length - 1][1], w[1]);
            else ws.push([+w[0].toFixed(2), +w[1].toFixed(2)]);
          }
          if (manual && !FORCE) {
            console.log(`      ⓘ ${s.segment} 有人工锚点，跳过自动写入（--force 可覆盖）`);
          } else if (WRITE) {
            table[s.segment] = {
              windows: ws,
              start: ws[0][0],
              end: ws[ws.length - 1][1],
              method: 'asr-soft-vad',
              file: curFile,
              note: 'ASR 验证过的真实语音窗口（逐句实测，拼音级相似度）',
            };
            fixes.push({ seg: s.segment, ws });
            console.log(`  ⇢ ${s.segment} 写入锚点 ${JSON.stringify(ws)}`);
          }
        } else if (bad.length || stale) {
          console.log(`      ⓘ ${s.segment} 有 ${bad.length} 条 FAIL / ${warn.length} 条 WARN，且未能逐句定位（无法自动刷新锚点）→ 维持原锚点，需人工复核`);
        }
      }
    }
    console.log(`  小结：${passTotal} 通过 / ${warnTotal} 弱证据 / ${failTotal} 错位`);
  }

  if (WRITE) {
    if (fixes.length) {
      console.log(`\n锚点表变更（${fixes.length} 镜）：`);
      for (const f of fixes) console.log(`  ${f.seg}: ${JSON.stringify(f.ws)}`);
    }
    fs.writeFileSync(ANCHORS, JSON.stringify(table, null, 1), 'utf8');
    console.log(`\n${WRITE ? '已写入' : '试跑（未写入）'} → ${ANCHORS}`);
  } else {
    console.log(`\n试跑（未写入） → ${ANCHORS}`);
  }
  saveCache();
  console.log(`\n总计：${passTotal} 通过 / ${warnTotal} 弱证据(需人工确认) / ${failTotal} 错位`);
  return failTotal === 0;
}

if (SELFTEST) {
  const ok = runSelftest();
  process.exit(ok ? 0 : 1);
}
process.exit(run() ? 0 : 1);
