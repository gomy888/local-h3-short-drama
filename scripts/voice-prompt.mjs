// 对白声线注入：纯函数，无副作用，无依赖。
//
// 设计原则（见 references/voice-tone.md）：
//   - 音色/音高锁在角色档案（不可变）；语调/语速按场景逐镜选（可变）。
//   - 档案里没有这个角色 → 返回 null → 提示词一字不动（向后兼容）。
//
// 用法：
//   import { buildVoicePhrase, injectVoice, parseDialogue } from './voice-prompt.mjs';
//   const phrase = buildVoicePhrase(profile.chars['王大力'], shotVoice?.['王大力']);
//   const newPrompt = injectVoice(prompt, { profile, shotVoice, dlg });

/** 语速档位 → 提示词里用的英文写法。档位是单一口径，判据也用它。 */
export const PACE_TEXT = {
  slow: 'slow, careful',
  medium: 'even and conversational',
  fast: 'quick and clipped',
};

/** 语速档位 → 实际速率区间（字/秒，含停顿与气口；第 01 集实测校准）。 */
export const PACE_BANDS = {
  slow: [1.5, 3.0],
  medium: [3.0, 5.5],
  fast: [5.5, 8.0],
};

export const PACE_ORDER = ['slow', 'medium', 'fast'];

/** 冠词随首字母走：a even → an even，a honest → an honest。 */
function article(s) {
  return /^[aeiou]/i.test(String(s || '').trim()) ? 'an' : 'a';
}

/**
 * 拼一条声线短语。
 * @param {{phrase?:string, accent?:string|null}|undefined} profile 角色档案
 * @param {{tone?:string, pace?:'slow'|'medium'|'fast'}|undefined} override 逐镜覆盖（只许 tone / pace）
 * @returns {string|null} null 表示没有可写内容，调用方必须保持提示词原样
 */
export function buildVoicePhrase(profile, override) {
  if (!profile || !profile.phrase || !String(profile.phrase).trim()) return null;
  const parts = [String(profile.phrase).trim().replace(/\.$/, '')];
  if (profile.accent) parts.push(`with ${article(profile.accent)} ${profile.accent} accent`);
  if (override && override.tone) parts.push(`in ${article(override.tone)} ${override.tone} tone`);
  if (override && override.pace) {
    const t = PACE_TEXT[override.pace];
    if (t) parts.push(`at ${article(t)} ${t} pace`);
  }
  return parts.join(', ');
}

/**
 * 把声线短语插到每条台词的说话人名字后面。
 *
 * 提示词里的形态是：  <交付短语>, (S1) <说话人名> <动词>: <d>[Chinese] ...</d>
 * 插入后变成：        <交付短语>, (S1) <说话人名> <声线短语> <动词>: <d>[Chinese] ...</d>
 *
 * 官方要求「识别短语、说话人 ID、动作、delivery 都在 <d> 外」，
 * 所以声线短语紧跟说话人名是最稳的位置（base-en.txt §4.4）。
 *
 * @param {string} prompt
 * @param {{profile?:object, shotVoice?:object, dlg?:Array<[string,string]>, names?:object}} opts
 *   profile   {names:{char:shortName}, chars:{char:{phrase,timbre,pitch}}}
 *   shotVoice {char:{tone,pace}}
 *   dlg       [[charName, lineKey], ...] 该镜的台词顺序（决定 (S1)/(S2)）
 *   names     可选覆盖 profile.names
 * @returns {string} 新提示词；无任何可写内容时返回与入参完全相同的字符串
 */
export function injectVoice(prompt, opts = {}) {
  const { profile = {}, shotVoice = {}, dlg = [] } = opts;
  const names = opts.names || profile.names || {};
  const chars = profile.chars || profile;
  if (!Array.isArray(dlg) || !dlg.length) return prompt;

  // 用提示词里实际的 (S<n>) 编号，不假设「镜内第 n 条 = (Sn)」
  const found = parseDialogue(prompt);
  if (!found.length) return prompt;

  let out = prompt;
  found.forEach((d, i) => {
    const entry = dlg[i];
    if (!entry) return;
    const sp = Array.isArray(entry) ? entry[0] : entry;
    const short = names[sp];
    if (!short) return;
    const v = buildVoicePhrase(chars[sp], shotVoice[sp]);
    if (!v) return;
    const idNum = d.id != null ? d.id : i + 1;
    const needle = `(S${idNum}) ${short}`;
    const at = out.indexOf(needle);
    if (at < 0) return;              // 找不到就当没这回事，绝不乱插
    const insertAt = at + needle.length;
    if (out.slice(insertAt, insertAt + 1 + v.length) === ` ${v}`) return; // 已经注入过
    out = out.slice(0, insertAt) + ` ${v}` + out.slice(insertAt);
  });
  return out;
}

/**
 * 从提示词里解析出所有台词及其说话人头部。
 * 不依赖具体写法，只要 <d>[Chinese] ... </d> 前面能找到 (S<n>)。
 * @param {string} prompt
 * @returns {Array<{id:number|null, head:string, text:string}>}
 */
export function parseDialogue(prompt) {
  const out = [];
  const re = /<d>\[Chinese\]\s*([\s\S]*?)<\/d>/g;
  let m;
  let cursor = 0;
  while ((m = re.exec(prompt))) {
    // 只在「上一条台词之后」到本条之间的片段里找 (S<n>)，
    // 否则会把上一条的 (S1) 当成本条的说话人
    const before = prompt.slice(cursor, m.index);
    const idm = before.match(/\(S(\d+)\)\s*([\s\S]*)$/);
    out.push({
      id: idm ? Number(idm[1]) : null,
      head: idm ? idm[2].trim() : '',
      text: m[1].trim(),
    });
    cursor = re.lastIndex;
  }
  return out;
}

/**
 * 把说话人头部拆成 {name, voice, verb}。
 * 拆法：头部最后一个单词是动词，声线短语在中间（可能含逗号）。
 * @param {string} head
 * @returns {{name:string, voice:string, verb:string}}
 */
export function splitHead(head) {
  const h = String(head || '').trim();
  const vm = h.match(/([A-Za-z]+(?:s|es|ed|ing)?)\s*$/);
  const verb = vm ? vm[1] : '';
  const rest = vm ? h.slice(0, h.length - verb.length).trim() : h;
  // 声线短语以 ", " 分段；最后一段若含 tone/pace/voice 关键词就归为 voice
  const segs = rest.split(/,\s*/);
  let voice = '';
  const nameSegs = [];
  for (const s of segs) {
    if (!s) continue;
    if (/\b(voice|tone|pace|speaking rate|accent|pitch)\b/i.test(s)) voice = s;
    else nameSegs.push(s);
  }
  return { name: nameSegs.join(', ').trim(), voice: voice.trim(), verb };
}

export default { PACE_TEXT, PACE_BANDS, PACE_ORDER, buildVoicePhrase, injectVoice, parseDialogue, splitHead };
