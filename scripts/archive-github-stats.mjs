#!/usr/bin/env node
/**
 * GitHub 仓库统计每日归档脚本（零第三方依赖）
 *
 * 参考 OhMySkills 统计归档架构，适配 dsh-plugin-agy-acp 发布产物：
 * 1. 仓库基础指标：Star、Fork、Watcher、Open Issues
 * 2. Releases 下载统计：区分插件安装包（dsh-plugin-agy-acp-*.tar.gz/.tgz/.zip）与元数据文件
 * 3. 仓库 Traffic 数据（需配置具备 Administration: Read / repo 权限的 STATS_TOKEN）：
 *    合并保存每日 Views / Clones，突破 GitHub 原生 14 天滚动过期限制
 *
 * 用法：
 *   ARCHIVE_DIR=.stats-archive node scripts/archive-github-stats.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.GITHUB_REPOSITORY || 'aquarkgn/dsh-plugin-agy-acp';
const ARCHIVE_DIR = path.resolve(process.env.ARCHIVE_DIR || '.stats-archive');
const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || '').trim();
const STATS_TOKEN = (process.env.STATS_TOKEN || '').trim();
const SNAPSHOT_DATE = process.env.SNAPSHOT_DATE || new Date().toISOString().slice(0, 10);
const GENERATED_AT = new Date().toISOString();

const METADATA_ASSET_RE = /^(SHA256SUMS\.txt|release-manifest\.json|latest.*\.json)$|\.sig$/i;

function buildHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'dsh-plugin-agy-acp-stats-archiver/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJson(url, token) {
  const res = await fetch(url, { headers: buildHeaders(token) });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, headers: res.headers, data, raw: text };
}

async function fetchAllReleases(repo, token) {
  const releases = [];
  for (let page = 1; page <= 20; page += 1) {
    const url = `https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`;
    const res = await fetchJson(url, token);
    if (!res.ok) {
      throw new Error(`获取 Releases 失败 (${res.status}): ${res.raw.slice(0, 200)}`);
    }
    if (!Array.isArray(res.data) || res.data.length === 0) break;
    releases.push(...res.data);
    if (res.data.length < 100) break;
  }
  return releases;
}

function classifyAsset(name) {
  if (METADATA_ASSET_RE.test(name)) {
    return { kind: 'metadata', product: 'metadata' };
  }
  const lower = String(name || '').toLowerCase();
  if (lower.startsWith('dsh-plugin-agy-acp-') && /\.(tar\.gz|tgz|zip)$/.test(lower)) {
    return { kind: 'installer', product: 'dsh-plugin' };
  }
  if (/\.(tar\.gz|tgz|zip)$/.test(lower)) {
    return { kind: 'installer', product: 'other' };
  }
  return { kind: 'metadata', product: 'metadata' };
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}

function mergeDailySeries(existingMap, incomingRows) {
  const merged = { ...existingMap };
  for (const row of incomingRows || []) {
    const day = String(row.timestamp || '').slice(0, 10);
    if (!day) continue;
    merged[day] = {
      count: Number(row.count || 0),
      uniques: Number(row.uniques || 0),
    };
  }
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
}

async function fetchTrafficSnapshot(repo, token, archiveDir) {
  const trafficToken = STATS_TOKEN || token;
  if (!trafficToken) {
    return { available: false, reason: 'missing_token' };
  }

  const [viewsRes, clonesRes, referrersRes, pathsRes] = await Promise.all([
    fetchJson(`https://api.github.com/repos/${repo}/traffic/views`, trafficToken),
    fetchJson(`https://api.github.com/repos/${repo}/traffic/clones`, trafficToken),
    fetchJson(`https://api.github.com/repos/${repo}/traffic/popular/referrers`, trafficToken),
    fetchJson(`https://api.github.com/repos/${repo}/traffic/popular/paths`, trafficToken),
  ]);

  if (viewsRes.status === 401 || viewsRes.status === 403 || clonesRes.status === 401 || clonesRes.status === 403) {
    return {
      available: false,
      reason: 'requires_stats_token_pat',
      status: viewsRes.status,
    };
  }

  if (!viewsRes.ok || !clonesRes.ok) {
    return {
      available: false,
      reason: `http_error_${viewsRes.status}_${clonesRes.status}`,
    };
  }

  const dailyFile = path.join(archiveDir, 'traffic-daily.json');
  const prevDaily = readJsonSafe(dailyFile, { views: {}, clones: {} });
  const mergedDaily = {
    updated_at: GENERATED_AT,
    views: mergeDailySeries(prevDaily.views, viewsRes.data?.views),
    clones: mergeDailySeries(prevDaily.clones, clonesRes.data?.clones),
  };
  writeJson(dailyFile, mergedDaily);

  return {
    available: true,
    views_14d: Number(viewsRes.data?.count || 0),
    uniques_14d: Number(viewsRes.data?.uniques || 0),
    clones_14d: Number(clonesRes.data?.count || 0),
    clone_uniques_14d: Number(clonesRes.data?.uniques || 0),
    top_referrers: Array.isArray(referrersRes.data) ? referrersRes.data.slice(0, 10) : [],
    top_paths: Array.isArray(pathsRes.data) ? pathsRes.data.slice(0, 10) : [],
  };
}

function summarizeReleases(releases) {
  let installerDownloads = 0;
  let metadataDownloads = 0;
  const byProduct = { 'dsh-plugin': 0, other: 0 };
  const releaseItems = [];

  for (const rel of releases) {
    let relInstallers = 0;
    let relMetadata = 0;
    const assets = [];

    for (const asset of rel.assets || []) {
      const count = Number(asset.download_count || 0);
      const cls = classifyAsset(asset.name);
      if (cls.kind === 'installer') {
        installerDownloads += count;
        relInstallers += count;
        byProduct[cls.product] = (byProduct[cls.product] || 0) + count;
      } else {
        metadataDownloads += count;
        relMetadata += count;
      }
      assets.push({
        name: asset.name,
        kind: cls.kind,
        product: cls.product,
        download_count: count,
      });
    }

    releaseItems.push({
      tag: rel.tag_name,
      published_at: rel.published_at,
      prerelease: Boolean(rel.prerelease),
      installer_downloads: relInstallers,
      metadata_downloads: relMetadata,
      assets,
    });
  }

  return {
    release_count: releaseItems.length,
    installer_downloads: installerDownloads,
    metadata_downloads: metadataDownloads,
    by_product: byProduct,
    releases: releaseItems,
  };
}

function buildMarkdownReport(snapshot, history) {
  const { repo_metrics: m, downloads: d, delta, traffic } = snapshot;
  const fmtDelta = (n) => (n >= 0 ? `+${n}` : String(n));
  const lines = [
    `# ${REPO} 统计归档 (${snapshot.date})`,
    '',
    `最后更新时间：\`${snapshot.generated_at}\``,
    '',
    '## 核心指标总览',
    '',
    '| 指标 | 当前累计 | 较上次快照增量 |',
    '| :--- | ---: | ---: |',
    `| Stars | ${m.stars} | ${fmtDelta(delta.stars)} |`,
    `| Forks | ${m.forks} | ${fmtDelta(delta.forks)} |`,
    `| 插件安装包下载总计 | ${d.installer_downloads} | ${fmtDelta(delta.installer_downloads)} |`,
    `| DSH 插件压缩包下载 | ${d.by_product['dsh-plugin']} | - |`,
    `| 校验/清单元数据下载（不计入安装） | ${d.metadata_downloads} | - |`,
    `| Release 发布数量 | ${d.release_count} | - |`,
    '',
    '## 版本下载明细（最近 10 个版本）',
    '',
    '| Tag | 发布时间 | 安装包下载 | 元数据下载 |',
    '| :--- | :--- | ---: | ---: |',
  ];

  if (d.releases.length === 0) {
    lines.push('| 暂无 Release | - | 0 | 0 |');
  } else {
    for (const rel of d.releases.slice(0, 10)) {
      lines.push(`| \`${rel.tag}\` | ${String(rel.published_at || '').slice(0, 10)} | ${rel.installer_downloads} | ${rel.metadata_downloads} |`);
    }
  }

  lines.push('');
  lines.push('## 14 天仓库流量（Traffic API）');
  lines.push('');
  if (traffic.available) {
    lines.push('| 指标 | 最近 14 天合计 | 去重人数 |');
    lines.push('| :--- | ---: | ---: |');
    lines.push(`| 仓库访问（Views） | ${traffic.views_14d} | ${traffic.uniques_14d} |`);
    lines.push(`| 仓库克隆（Clones） | ${traffic.clones_14d} | ${traffic.clone_uniques_14d} |`);
    if (traffic.top_referrers.length > 0) {
      lines.push('');
      lines.push('**主要外部来源（Referrers）**');
      lines.push('');
      lines.push('| 来源域名 | 访问次数 | 去重人数 |');
      lines.push('| :--- | ---: | ---: |');
      for (const ref of traffic.top_referrers) {
        lines.push(`| \`${ref.referrer}\` | ${ref.count} | ${ref.uniques} |`);
      }
    }
    if (traffic.top_paths && traffic.top_paths.length > 0) {
      lines.push('');
      lines.push('**热门访问路径（Popular Paths）**');
      lines.push('');
      lines.push('| 路径 | 访问次数 | 去重人数 |');
      lines.push('| :--- | ---: | ---: |');
      for (const p of traffic.top_paths) {
        lines.push(`| \`${p.path}\` | ${p.count} | ${p.uniques} |`);
      }
    }
  } else {
    lines.push(`当前未采集 Traffic 数据（原因：\`${traffic.reason}\`）。如需永久保留 14 天浏览与来源趋势，请在仓库 Secrets 中添加具备 \`Administration: Read\`（或 \`repo\`）权限的 \`STATS_TOKEN\`。`);
  }

  if (history.length > 0) {
    lines.push('');
    lines.push('## 最近归档趋势（最新 14 条）');
    lines.push('');
    lines.push('| 日期 | Stars | 日增 Stars | 累计安装下载 | 日增安装下载 |');
    lines.push('| :--- | ---: | ---: | ---: | ---: |');
    for (const row of history.slice(-14).reverse()) {
      lines.push(`| ${row.date} | ${row.stars} | ${row.delta_stars} | ${row.installer_downloads} | ${row.delta_installer_downloads} |`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function findPreviousEntry(history, currentDate) {
  const past = history.filter((item) => item.date < currentDate);
  if (past.length > 0) return past[past.length - 1];
  const same = history.find((item) => item.date === currentDate);
  return same || null;
}

function writeHistoryCsv(filePath, history) {
  const header = 'date,stars,delta_stars,forks,installer_downloads,delta_installer_downloads,views_14d,uniques_14d,clones_14d,clone_uniques_14d';
  const rows = history.map((r) => [
    r.date,
    r.stars,
    r.delta_stars,
    r.forks,
    r.installer_downloads,
    r.delta_installer_downloads,
    r.views_14d ?? '',
    r.uniques_14d ?? '',
    r.clones_14d ?? '',
    r.clone_uniques_14d ?? '',
  ].join(','));
  fs.writeFileSync(filePath, `${[header, ...rows].join('\n')}\n`, 'utf8');
}

async function main() {
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });

  const [repoRes, releases, traffic] = await Promise.all([
    fetchJson(`https://api.github.com/repos/${REPO}`, GITHUB_TOKEN),
    fetchAllReleases(REPO, GITHUB_TOKEN),
    fetchTrafficSnapshot(REPO, GITHUB_TOKEN, ARCHIVE_DIR),
  ]);

  if (!repoRes.ok || !repoRes.data) {
    throw new Error(`获取仓库信息失败 (${repoRes.status}): ${repoRes.raw.slice(0, 200)}`);
  }

  const repoData = repoRes.data;
  const downloads = summarizeReleases(releases);
  const historyPath = path.join(ARCHIVE_DIR, 'history.json');
  const prevHistory = readJsonSafe(historyPath, []);
  const prevEntry = findPreviousEntry(prevHistory, SNAPSHOT_DATE);

  const stars = Number(repoData.stargazers_count || 0);
  const forks = Number(repoData.forks_count || 0);
  const delta = {
    stars: prevEntry ? stars - Number(prevEntry.stars || 0) : 0,
    forks: prevEntry ? forks - Number(prevEntry.forks || 0) : 0,
    installer_downloads: prevEntry ? downloads.installer_downloads - Number(prevEntry.installer_downloads || 0) : 0,
  };

  const snapshot = {
    schema_version: 1,
    repo: REPO,
    date: SNAPSHOT_DATE,
    generated_at: GENERATED_AT,
    repo_metrics: {
      stars,
      forks,
      watchers: Number(repoData.subscribers_count || 0),
      open_issues: Number(repoData.open_issues_count || 0),
    },
    delta,
    downloads,
    traffic,
  };

  const historyItem = {
    date: SNAPSHOT_DATE,
    stars,
    delta_stars: delta.stars,
    forks,
    installer_downloads: downloads.installer_downloads,
    delta_installer_downloads: delta.installer_downloads,
    views_14d: traffic.available ? traffic.views_14d : null,
    uniques_14d: traffic.available ? traffic.uniques_14d : null,
    clones_14d: traffic.available ? traffic.clones_14d : null,
    clone_uniques_14d: traffic.available ? traffic.clone_uniques_14d : null,
  };

  const nextHistory = [
    ...prevHistory.filter((item) => item.date !== SNAPSHOT_DATE),
    historyItem,
  ].sort((a, b) => a.date.localeCompare(b.date));

  writeJson(path.join(ARCHIVE_DIR, 'snapshots', `${SNAPSHOT_DATE}.json`), snapshot);
  writeJson(path.join(ARCHIVE_DIR, 'latest.json'), snapshot);
  writeJson(historyPath, nextHistory);
  writeHistoryCsv(path.join(ARCHIVE_DIR, 'history.csv'), nextHistory);

  const reportMd = buildMarkdownReport(snapshot, nextHistory);
  fs.writeFileSync(path.join(ARCHIVE_DIR, 'README.md'), reportMd, 'utf8');

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${reportMd}\n`, 'utf8');
  }

  console.log(JSON.stringify({
    date: SNAPSHOT_DATE,
    repo: REPO,
    stars,
    forks,
    installer_downloads: downloads.installer_downloads,
    metadata_downloads: downloads.metadata_downloads,
    release_count: downloads.release_count,
    traffic_available: traffic.available,
    traffic_reason: traffic.reason || null,
    archive_dir: ARCHIVE_DIR,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
