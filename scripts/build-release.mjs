#!/usr/bin/env node
/**
 * 构建 GitHub Release 发布产物（零第三方依赖）
 *
 * 输出到 dist-release/：
 *   - dsh-plugin-agy-acp-v<version>.tar.gz  （根目录为 dsh-plugin-agy-acp/）
 *   - SHA256SUMS.txt
 *   - release-manifest.json
 *
 * 用法：
 *   node scripts/build-release.mjs
 *   node scripts/build-release.mjs --tag v0.2.0
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

function parseArgs(argv) {
  let tag = '';
  let outDir = path.join(ROOT, 'dist-release');
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tag' && argv[i + 1]) {
      tag = argv[i + 1].trim();
      i += 1;
    } else if (arg === '--out' && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return { tag, outDir };
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function copyReleaseFiles(stageDir) {
  const fixedFiles = ['package.json', 'cordis.patch.yml', 'README.md', 'LICENSE'];
  for (const rel of fixedFiles) {
    const src = path.join(ROOT, rel);
    if (!fs.existsSync(src)) {
      throw new Error(`缺少必需发布文件: ${rel}`);
    }
    const dst = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }

  const libSrc = path.join(ROOT, 'lib');
  const libDst = path.join(stageDir, 'lib');
  fs.mkdirSync(libDst, { recursive: true });
  for (const name of fs.readdirSync(libSrc).sort()) {
    if (name.endsWith('.js')) {
      fs.copyFileSync(path.join(libSrc, name), path.join(libDst, name));
    }
  }
}

function main() {
  const { tag: inputTag, outDir } = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) {
    throw new Error('package.json 缺少 version 字段');
  }

  const expectedTag = `v${version}`;
  if (inputTag && inputTag !== expectedTag) {
    throw new Error(`Release tag (${inputTag}) 与 package.json 版本 (${expectedTag}) 不一致`);
  }

  const releaseTag = inputTag || expectedTag;
  const archiveName = `dsh-plugin-agy-acp-${releaseTag}.tar.gz`;

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const tmpRoot = fs.mkdtempSync(path.join(outDir, '.stage-'));
  const pkgRootName = 'dsh-plugin-agy-acp';
  const stageDir = path.join(tmpRoot, pkgRootName);

  try {
    fs.mkdirSync(stageDir, { recursive: true });
    copyReleaseFiles(stageDir);

    const archivePath = path.join(outDir, archiveName);
    execFileSync('tar', ['-czf', archivePath, '-C', tmpRoot, pkgRootName], { stdio: 'inherit' });

    const hash = sha256File(archivePath);
    const stat = fs.statSync(archivePath);

    const sumsPath = path.join(outDir, 'SHA256SUMS.txt');
    fs.writeFileSync(sumsPath, `${hash}  ${archiveName}\n`, 'utf8');

    const manifest = {
      schema_version: 1,
      name: pkg.name,
      version,
      tag: releaseTag,
      archive: archiveName,
      sha256: hash,
      size: stat.size,
      built_at: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(outDir, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main();
