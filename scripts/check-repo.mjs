#!/usr/bin/env node
// Pantheon 仓库自动检查 · 零依赖 · node scripts/check-repo.mjs
// 守：双语配对、JSON 合法、包清单字段、更新日志格式、相对链接；
// 对占位符只提醒不阻断。规矩见 CONTRIBUTING.md 与 docs/glossary.md。

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const errors = [];
const warnings = [];
const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

// ---------- 收集文件 ----------
/** @returns {string[]} 相对路径（/ 分隔） */
function walk(dir, base = dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      if (entry.name.startsWith('.') && entry.name !== '.github') continue;
      walk(path.join(dir, entry.name), base, acc);
    } else {
      acc.push(path.relative(base, path.join(dir, entry.name)).replaceAll('\\', '/'));
    }
  }
  return acc;
}

const allFiles = walk(repoRoot);
const mdFiles = allFiles.filter((f) => f.endsWith('.md'));

// ---------- 1. 双语配对 ----------
// 一般规矩：给人读的文档 X.md（中文，权威）+ X.en.md（英文），并排放。
// 例外一：LICENSE 是第三方标准文本的英文原文，不配对。
// 例外二：首页默认英文（用户拍板）：README.md 是英文，README.zh.md 是中文（权威）。
// 例外三：.github 下的模板（合并请求模板）中英并列在一份文件里。
const FRONT_PAGE_PAIR = ['README.zh.md', 'README.md']; // [中文权威, 英文]
const PAIR_EXCEPTIONS = new Set(['LICENSE', '.github/PULL_REQUEST_TEMPLATE.md', ...FRONT_PAGE_PAIR]);

/** @type {[string, string][]} [中文文件, 英文文件] */
const pairs = [FRONT_PAGE_PAIR];

for (const f of mdFiles) {
  if (PAIR_EXCEPTIONS.has(f)) continue;
  if (f.endsWith('.en.md')) {
    const zh = f.replace(/\.en\.md$/, '.md');
    if (!fs.existsSync(path.join(repoRoot, zh))) fail(`双语配对：英文文件 ${f} 没有中文配对 ${zh}`);
  } else {
    const en = f.replace(/\.md$/, '.en.md');
    if (fs.existsSync(path.join(repoRoot, en))) pairs.push([f, en]);
    else fail(`双语配对：中文文件 ${f} 没有英文配对 ${en}`);
  }
}

// 配对的结构对齐：标题数、代码块围栏数、表格行数一致
function structuralProfile(text) {
  const lines = text.split('\n');
  let fences = 0;
  for (const line of lines) if (/^\s*```/.test(line)) fences += 1;
  return {
    headings: lines.filter((l) => /^#{1,6}\s/.test(l)).length,
    fences,
    tableRows: lines.filter((l) => /^\s*\|.*\|\s*$/.test(l)).length,
  };
}

const KEY_NAMES = { headings: '标题数', fences: '代码块数', tableRows: '表格行数' };

for (const [zh, en] of pairs) {
  const zhText = fs.readFileSync(path.join(repoRoot, zh), 'utf8');
  const enText = fs.readFileSync(path.join(repoRoot, en), 'utf8');
  const zhP = structuralProfile(zhText);
  const enP = structuralProfile(enText);
  for (const key of Object.keys(KEY_NAMES)) {
    if (zhP[key] !== enP[key]) {
      fail(`双语配对：${zh} 与 ${en} 的${KEY_NAMES[key]}不一致（${zhP[key]} ≠ ${enP[key]}）`);
    }
  }
  // 语言切换栏：两份互相指
  if (!zhText.includes(path.basename(en))) warn(`双语配对：${zh} 里没有指向 ${path.basename(en)} 的链接（语言切换栏）`);
  if (!enText.includes(path.basename(zh))) warn(`双语配对：${en} 里没有指向 ${path.basename(zh)} 的链接（语言切换栏）`);
  // 中英对应链接：英文文件里指到 .md 的相对链接，应能落到 .en.md 或中文原文件
  const body = enText.split(/^\s*```/m).filter((_, i) => i % 2 === 0).join('\n');
  for (const m of body.matchAll(/\]\(([^)#\s]+\.md)(#[^)]*)?\)/g)) {
    const link = m[1];
    if (/^(https?:|\/\/|mailto:)/.test(link)) continue;
    const enLink = link.endsWith('.en.md') || link === path.basename(en) ? link : link.replace(/\.md$/, '.en.md');
    const ok = [enLink, link].some((c) => fs.existsSync(path.resolve(path.dirname(path.join(repoRoot, en)), c)));
    if (!ok) fail(`双语配对：${en} 里的链接 ${link} 没有对应的英文版本（${enLink}）`);
  }
}

// ---------- 2. JSON 合法 ----------
for (const f of allFiles.filter((f) => f.endsWith('.json'))) {
  try {
    JSON.parse(fs.readFileSync(path.join(repoRoot, f), 'utf8'));
  } catch (e) {
    fail(`JSON 合法性：${f} 解析失败（${e.message}）`);
  }
}

// ---------- 3. 包清单字段 ----------
// 包有三步：骨架（现在）→ 成包（声明了 dsh.bundle.patch）→ 发布（去掉 private）。
// 依据：DeepSeek Harness 官方定义——组合包是声明了 dsh.bundle.patch 的包；
//       没有 engines.dsh 时安装会退回检查 @deepseek-ai/* peer 依赖范围。
const packageJsons = allFiles.filter((f) => f.endsWith('package.json'));
for (const f of packageJsons) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, f), 'utf8'));
  } catch {
    continue; // 上一节已报
  }
  if (f === 'package.json') {
    if (pkg.private !== true) fail(`包清单：${f} 是工作区根，必须 private: true`);
    continue;
  }
  for (const key of ['name', 'version', 'description', 'type', 'license', 'repository']) {
    if (pkg[key] === undefined) fail(`包清单：${f} 缺 ${key}`);
  }
  if (pkg.version && !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(pkg.version)) {
    fail(`包清单：${f} 的 version 不是精确的语义化版本（${pkg.version}）`);
  }
  const hasBundle = pkg.dsh?.bundle?.patch !== undefined;
  if (hasBundle) {
    const patchPath = path.join(path.dirname(path.join(repoRoot, f)), pkg.dsh.bundle.patch);
    if (!fs.existsSync(patchPath)) fail(`包清单：${f} 声明了 dsh.bundle.patch 但文件不存在（${pkg.dsh.bundle.patch}）`);
    if (pkg.engines?.dsh === undefined) {
      fail(`包清单：${f} 声明了 bundle，必须有 engines.dsh（DSH 安装时检查支持的版本范围）`);
    }
    for (const key of ['exports', 'files']) {
      if (pkg[key] === undefined) fail(`包清单：${f} 声明了 bundle，必须有 ${key}`);
    }
    if (Array.isArray(pkg.files)) {
      for (const rel of pkg.files) {
        const target = path.join(path.dirname(path.join(repoRoot, f)), rel);
        const hit = fs.existsSync(target) || fs.existsSync(target.replace(/\/\*$/, ''));
        if (!hit) fail(`包清单：${f} 的 files 列了不存在的东西：${rel}`);
      }
    }
  }
  if (pkg.private !== true && !hasBundle) {
    fail(`包清单：${f} 去掉了 private，却没有 dsh.bundle.patch——发布一个不可激活的包会误导用户`);
  }
  if (pkg.private !== true) {
    const name = String(pkg.name ?? '');
    if (!name) fail(`包清单：${f} 缺 name`);
    else if (name.startsWith('@') && pkg.publishConfig?.access !== 'public') {
      fail(`包清单：${f} 是 scoped 包，发布需要 publishConfig.access: "public"`);
    }
  }
  // DSH 硬规矩：peer 里的 @deepseek-ai/* 绝不进 dependencies
  const deps = Object.keys(pkg.dependencies ?? {});
  const bad = deps.filter((d) => d.startsWith('@deepseek-ai/'));
  if (bad.length) fail(`包清单：${f} 把 @deepseek-ai/* 放进了 dependencies（必须在 peerDependencies）：${bad.join(', ')}`);
}

// ---------- 4. 更新日志格式 ----------
const CHANGELOG_SECTIONS_ZH = ['新增', '变更', '弃用', '移除', '修复', '安全'];
const CHANGELOG_SECTIONS_EN = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'];

/** @returns {string[] | undefined} 版本序列 */
function checkChangelog(file, sections, lang) {
  if (!fs.existsSync(path.join(repoRoot, file))) {
    fail(`更新日志：缺 ${file}`);
    return undefined;
  }
  const text = fs.readFileSync(path.join(repoRoot, file), 'utf8');
  const lines = text.split('\n');
  const versions = [];
  for (const line of lines) {
    const m = line.match(/^##\s+\[([^\]]+)\](?:\s+-\s+(.*))?$/);
    if (!m) continue;
    const [, ver, date] = m;
    versions.push(ver);
    if (ver === 'Unreleased') continue;
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(ver)) {
      fail(`更新日志：${file} 的版本号不是语义化版本：[${ver}]`);
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      fail(`更新日志：${file} 里已发布的版本 [${ver}] 缺日期（YYYY-MM-DD）`);
    }
  }
  if (!versions.includes('Unreleased')) fail(`更新日志：${file} 没有 [Unreleased] 一节`);
  // 小节名检查（### X，不在版本标题行里的那种）
  for (const line of lines) {
    const m = line.match(/^###\s+(.+)$/);
    if (!m) continue;
    const head = m[1].trim();
    if (!sections.includes(head)) fail(`更新日志：${file} 的小节名不在允许的名单里：${head}（${lang}）`);
  }
  if (!/^\[Unreleased\]:\s+\S+/m.test(text)) fail(`更新日志：${file} 缺 [Unreleased] 的链接定义`);
  return versions;
}

const zhVersions = checkChangelog('CHANGELOG.md', CHANGELOG_SECTIONS_ZH, '中文');
const enVersions = checkChangelog('CHANGELOG.en.md', CHANGELOG_SECTIONS_EN, '英文');
if (zhVersions && enVersions && zhVersions.join('|') !== enVersions.join('|')) {
  fail('更新日志：中英两份的版本序列不一致');
}

// ---------- 5. 相对链接 ----------
for (const f of mdFiles) {
  const text = fs.readFileSync(path.join(repoRoot, f), 'utf8');
  const body = text.split(/^\s*```/m).filter((_, i) => i % 2 === 0).join('\n');
  for (const m of body.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const link = m[1];
    if (/^(https?:|\/\/|mailto:|#)/.test(link)) continue;
    const [target, hash] = link.split('#');
    if (!target) continue; // 纯锚点
    const resolved = path.resolve(path.dirname(path.join(repoRoot, f)), decodeURIComponent(target));
    if (!resolved.startsWith(repoRoot)) continue; // 指到仓库外的比较链接，如 ../../compare
    if (!fs.existsSync(resolved)) {
      fail(`链接：${f} 指向不存在的文件 ${link}`);
    } else if (hash) {
      warn(`链接：${f} → ${link}（锚点未校验）`);
    }
  }
}

// ---------- 6. 占位符（只提醒） ----------
const PLACEHOLDER_PATTERNS = [
  /<!--\s*placeholder:[^>]*?>/gi,
  /\[INSERT CONTACT METHOD\]/g,
];
for (const f of allFiles) {
  if (!/\.(md|json|ya?ml|mjs|js|ts)$/.test(f)) continue;
  const text = fs.readFileSync(path.join(repoRoot, f), 'utf8');
  for (const re of PLACEHOLDER_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const shown = m[0].length > 60 ? `${m[0].slice(0, 57)}…` : m[0];
      warn(`占位符：${f} 里有一处未替换的占位（${shown.replaceAll('\n', ' ')}）`);
    }
  }
}

// ---------- 汇总 ----------
if (warnings.length) {
  console.log(`\n提醒（不阻断，${warnings.length} 处）：`);
  for (const w of warnings) console.log(`  ⚠ ${w}`);
}
if (errors.length) {
  console.error(`\n检查未通过（${errors.length} 处）：`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
console.log('检查通过：双语配对、JSON、包清单、更新日志、相对链接。');
if (warnings.length) console.log(`（另有 ${warnings.length} 处提醒，见上。）`);
