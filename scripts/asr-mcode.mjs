// ASR 后端：MCode connector（listen_audio）。
// 用法：node asr-mcode.mjs <音频路径>
// 输出：connector 返回的原始 JSON（判据读 transcription 字段）。
//
// 作为 subtitle-anchor.mjs 的 --asr-cmd 模板使用：
//   --asr-cmd "node <skill>/scripts/asr-mcode.mjs %s"
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const file = process.argv[2];
if (!file) {
  console.error('用法：node asr-mcode.mjs <音频路径>');
  process.exit(2);
}
if (!fs.existsSync(file)) {
  console.error('音频不存在：' + file);
  process.exit(3);
}

const up = JSON.parse(execSync(`mcode-tools upload_temp_url "${file}"`, { encoding: 'utf8', maxBuffer: 1 << 26 }));
const af = path.join(os.tmpdir(), `_asr-mcode-${process.pid}-${Date.now()}.json`);
fs.writeFileSync(af, JSON.stringify({ audio_info: { url: up.temp_url || up.url } }), 'utf8');
try {
  const raw = execSync(`mcode-tools connector call connector__matrix__listen_audio --args-file "${af}"`, {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  });
  process.stdout.write(raw);
} finally {
  try { fs.unlinkSync(af); } catch { /* noop */ }
}
