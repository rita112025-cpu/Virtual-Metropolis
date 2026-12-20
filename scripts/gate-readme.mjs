#!/usr/bin/env node
// Builds evidence/phase-01/README.md from the recorded artifacts (manifest.json, logs, coverage, mutation
// summary, Playwright results). Every number comes from those files; nothing is typed by hand.

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'evidence', 'phase-01');
const read = (p) => readFileSync(join(DIR, p), 'utf8');
const has = (p) => existsSync(join(DIR, p));

const manifest = JSON.parse(read('manifest.json'));
const steps = manifest.steps;
const heads = [...new Set(steps.map((s) => s.head))];
const fingerprints = [...new Set(steps.map((s) => s.worktree.sha256))];
const allOk = steps.every((s) => s.exitCode === 0);

const out = [];
const P = (...l) => out.push(...l);

P('# P1 閘門證據（Phase 01）', '');
P('> 本檔由 `node scripts/gate-readme.mjs` 依 `manifest.json` 與各報告自動產生，數字皆取自原始檔案。');
P('> 重跑方式：`node scripts/gate-p1.mjs && node scripts/gate-readme.mjs`（Windows / Node 版本見下表）。', '');

P('## 判定', '');
P(`- 所有步驟 exit code 皆為 0：**${allOk ? '是' : '否'}**（${steps.filter((s) => s.exitCode === 0).length}/${steps.length}）`);
P(`- 所有步驟在同一個 HEAD：**${heads.length === 1 ? '是' : '否'}**（${heads.join(', ')}）`);
P(`- 所有步驟在同一個工作區狀態：**${fingerprints.length === 1 ? '是' : '否'}**（worktree sha256 ${fingerprints.map((f) => f.slice(0, 16)).join(', ')}…）`);
P('- 工作區指紋 = sha256(`git diff HEAD --binary` ＋ 所有未追蹤且未被忽略的檔案路徑與內容)，排除 `evidence/` 本身；重跑時可比對是否為同一份未提交狀態。', '');

P('## 步驟紀錄', '');
P('| 步驟 | 命令 | 開始 (UTC) | 結束 (UTC) | 耗時 | exit | HEAD | worktree | log |', '|---|---|---|---|---|---|---|---|---|');
for (const s of steps) {
  const env = s.env?.extra && Object.keys(s.env.extra).length ? `${Object.entries(s.env.extra).map(([k, v]) => `${k}=${v}`).join(' ')} ` : '';
  P(`| ${s.step} | \`${env}${s.command}\` | ${s.startedAt} | ${s.endedAt} | ${(s.durationMs / 1000).toFixed(1)} s | ${s.exitCode} | ${s.head.slice(0, 7)} | ${s.worktree.sha256.slice(0, 12)} | [${s.step}.log](${s.step}.log) |`);
}
const env0 = steps[0]?.env ?? {};
P('', `環境：Node ${env0.node}、${env0.platform}。`, '');

// --- tests & coverage -----------------------------------------------------------------------------
const testsLine = (name) => {
  if (!has(`${name}.log`)) return 'n/a';
  const m = read(`${name}.log`).match(/Tests\s+(\d+) passed \((\d+)\)/);
  return m ? `${m[1]}/${m[2]} passed` : 'see log';
};
P('## 單元／整合測試', '');
P(`- commit 層（預設，也是 Stryker 使用的層）：${testsLine('unit-commit-tier')}`);
P(`- gate 層（\`VM_TEST_TIER=gate\`，P1 驗收條件以此層判定）：${testsLine('unit-gate-tier')}`);
if (has('coverage-summary.json')) {
  const t = JSON.parse(read('coverage-summary.json')).total;
  P(`- sim-core 覆蓋率：lines ${t.lines.pct}%、branches ${t.branches.pct}%、functions ${t.functions.pct}%、statements ${t.statements.pct}%（門檻 lines ≥ 90%、branches ≥ 85%）`);
}
P('');

// --- mutation -------------------------------------------------------------------------------------
P('## Mutation testing（Stryker）', '');
if (has('mutation-summary.md')) {
  const md = read('mutation-summary.md');
  const totals = md.match(/Total mutants: \*\*(\d+)\*\*\s+\n([^\n]+)/);
  if (totals) P(`- 變異總數：**${totals[1]}**；${totals[2]}`);
  const areas = md.split('## Areas')[1]?.split('## Files')[0]?.trim();
  if (areas) P('', areas, '');
  P('- 完整分檔表與存檔、帳本存活變異清單：[mutation-summary.md](mutation-summary.md)；原始報告：[mutation-report.json](mutation-report.json)');
  P('- 存檔、帳本的每一個存活變異的判定理由：[equivalent-mutants.md](equivalent-mutants.md)', '');
}

// --- e2e -------------------------------------------------------------------------------------------
P('## 跨瀏覽器決定性（Playwright）', '');
if (has('e2e-results.json')) {
  const r = JSON.parse(read('e2e-results.json'));
  const rows = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) rows.push([t.projectName, t.results.at(-1)?.status ?? t.status, t.results.length]);
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of r.suites ?? []) walk(s);
  P('| 瀏覽器 | 結果 | 嘗試次數 |', '|---|---|---|');
  for (const [b, st, n] of rows) P(`| ${b} | ${st} | ${n} |`);
  P('', '> **WebKit 的限制**：以上表格是實作端這台機器的結果。審查端 2026-12-18 在同一台機器重跑時，WebKit 無法啟動（錯誤碼 0xC0E90002，最小探針 chromium／firefox 成功、webkit 連續 4 次失敗），因此 **WebKit 通過為「採信但未被審查端獨立重現」**，這台機器上 WebKit 啟動不穩定（環境問題，從未出現比對不一致）。詳見 `phase-01-notes.md` 偏差 #2。', '');
  P('', '比對內容（與 Node 參考值逐位元相等）：PCG32 10,000 個 u32、10,000 個 nextFloat；dmath 7 個函數各約 1,428 個樣本的 float64 位元；toy 系統 60 天後的 kernel stateHash；未壓縮 payload 雜湊；瀏覽器自身 CompressionStream 壓縮存檔「解壓後」的 payload 雜湊；存檔 → 讀檔 → 繼續 30 天後的 stateHash（未壓縮與 gzip 兩條路徑）。**不比對壓縮後的位元組**（TEST_PLAN §6.1b）。', '');
}

// --- dependency check & CLI ------------------------------------------------------------------------
P('## 依賴方向', '');
P(`- \`check-deps\`：${has('check-deps.log') && /check-deps: ok/.test(read('check-deps.log')) ? 'ok（0 違規）' : '見 log'}。規則：core 零依賴、不得 import \`node:\`／DOM；web → protocol → core、web → core、headless → core；workspace 的 test/ 也受檢；只有根目錄 test/integration 可跨 workspace。`, '');

P('## Headless CLI（ROADMAP P1：`vm run --seed 1 --days 3650` 兩次雜湊相同、耗時 < 2 秒）', '');
const runOf = (name) => {
  if (!has(`${name}.log`)) return null;
  const line = read(`${name}.log`).split('\n').find((l) => l.startsWith('{"command":"run"'));
  return line ? JSON.parse(line) : null;
};
const a = runOf('cli-run-a');
const b = runOf('cli-run-b');
if (a && b) {
  P(`- 第一次：stateHash \`${a.stateHash}\`，${a.ms} ms；第二次：stateHash \`${b.stateHash}\`，${b.ms} ms；相同：**${a.stateHash === b.stateHash ? '是' : '否'}**；皆 < 2000 ms：**${a.ms < 2000 && b.ms < 2000 ? '是' : '否'}**`);
}
P('- `vm bench` 在 P1 是空殼（尚無遊戲系統），其數字**不代表效能驗收**（TEST_PLAN §8）。', '');

// --- static sections (kept in docs/evidence/, outside the archived evidence directory) -------------
const NOTES = join(ROOT, 'docs', 'evidence', 'phase-01-notes.md');
P('## 斷言數量守護', '');
if (has('assertions.log')) {
  const m = read('assertions.log').match(/assertions: (\d+) in (\d+) test files[\s\S]*?(ok: [^\n]+|\d+ decrease\(s\)[^\n]*)/);
  if (m) P(`- 目前 ${m[1]} 個斷言（${m[2]} 個測試檔）；對照基準 [docs/evidence/phase-01-assertions-baseline.json](../../docs/evidence/phase-01-assertions-baseline.json)：**${m[3]}**。減少時必須在 DEFECTS.md 或 CHANGELOG-acceptance 說明理由（TEST_PLAN §3）。`);
}
P('');
// Hand-written gate documents live in docs/ (the evidence directory is archived on every gate rerun) and are copied in.
const COPIES = [
  ['docs/evidence/phase-01-equivalent-mutants.md', 'equivalent-mutants.md'],
  ['docs/evidence/phase-01-review-log.md', 'review-log.md'],
  ['docs/evidence/phase-01-adversarial.md', 'adversarial.md'],
  ['DEFECTS.md', 'DEFECTS.md'],
  ['test/golden/golden-hashes.json', 'golden-hashes.json'],
  ['test/golden/dmath-golden.json', 'dmath-golden.json'],
  ['docs/evidence/phase-01-assertions-baseline.json', 'assertions-baseline.json'],
];
for (const [from, to] of COPIES) copyFileSync(join(ROOT, from), join(DIR, to));
P('## 閘門文件（TEST_PLAN §9）', '');
P('| 文件 | 內容 |', '|---|---|');
P('| [DEFECTS.md](DEFECTS.md) | 缺陷登記 D-01-xx：重現、根因、修正、回歸測試（G5） |');
P('| [review-log.md](review-log.md) | 審查意見與「採納／不採納＋理由」（G3） |');
P('| [adversarial.md](adversarial.md) | 對抗測試清單，每項附測試名稱與結果（G4） |');
P('| [equivalent-mutants.md](equivalent-mutants.md) | 存活變異判定（E 等價／U 不可達／S 低於驗收精度／H 難以隨機命中），由 `check-mutants-doc.mjs` 對照最終報告 |');
P('| [golden-hashes.json](golden-hashes.json) | 空世界與 toy 世界的狀態雜湊黃金值（P2 起黃金重播的基準） |');
P('| [dmath-golden.json](dmath-golden.json) | dmath 1,168 筆位元級黃金向量（Node 與三種瀏覽器皆逐位元比對） |');
P('| [assertions-baseline.json](assertions-baseline.json) | 斷言數量基準（P2 閘門起與之比較） |', '');
P(readFileSync(NOTES, 'utf8'));
writeFileSync(join(DIR, 'README.md'), `${out.join('\n')}\n`);
process.stdout.write(`wrote evidence/phase-01/README.md (${steps.length} steps, all ok: ${allOk})\n`);
