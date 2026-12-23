#!/usr/bin/env node
/**
 * 构建 GitHub Pages 静态推广站点（零第三方依赖）
 *
 * 将 site/* 与 docs/assets/* 组装到输出目录，并生成 .nojekyll、robots.txt、sitemap.xml。
 *
 * 用法：
 *   node scripts/build-site.mjs
 *   node scripts/build-site.mjs --out .gh-pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const SITE_URL = (process.env.SITE_URL || 'https://aquarkgn.github.io/dsh-plugin-agy-acp').replace(/\/+$/, '');

function parseOutDir(argv) {
  let outDir = path.join(ROOT, '.gh-pages');
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) {
      outDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  return outDir;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(from, to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

function main() {
  const outDir = parseOutDir(process.argv.slice(2));
  const siteSrc = path.join(ROOT, 'site');
  const assetsSrc = path.join(ROOT, 'docs', 'assets');

  if (!fs.existsSync(siteSrc)) {
    throw new Error(`未找到站点源码目录: ${siteSrc}`);
  }
  if (!fs.existsSync(assetsSrc)) {
    throw new Error(`未找到截图资源目录: ${assetsSrc}`);
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  copyDir(siteSrc, outDir);
  copyDir(assetsSrc, path.join(outDir, 'assets'));

  const today = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '', 'utf8');
  fs.writeFileSync(
    path.join(outDir, 'robots.txt'),
    `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(outDir, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `  <url>\n` +
      `    <loc>${SITE_URL}/</loc>\n` +
      `    <lastmod>${today}</lastmod>\n` +
      `    <changefreq>weekly</changefreq>\n` +
      `    <priority>1.0</priority>\n` +
      `  </url>\n` +
      `</urlset>\n`,
    'utf8',
  );

  const builtFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else builtFiles.push(path.relative(outDir, full));
    }
  };
  walk(outDir);
  console.log(JSON.stringify({ out_dir: outDir, site_url: SITE_URL, files: builtFiles.sort() }, null, 2));
}

main();
