(() => {
  const REPO = 'aquarkgn/dsh-plugin-agy-acp';
  const STATS_URL = `https://raw.githubusercontent.com/${REPO}/stats-archive/latest.json`;
  const REPO_API = `https://api.github.com/repos/${REPO}`;
  const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;

  // 1. Copy install command
  const copyBtn = document.getElementById('copy-install-btn');
  const installCmdEl = document.getElementById('install-cmd');
  if (copyBtn && installCmdEl) {
    copyBtn.addEventListener('click', async () => {
      const cmd = installCmdEl.textContent.trim();
      try {
        await navigator.clipboard.writeText(cmd);
        copyBtn.textContent = '已复制';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(installCmdEl);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        copyBtn.textContent = '已选中';
      }
      window.setTimeout(() => {
        copyBtn.textContent = '复制';
      }, 1800);
    });
  }

  // 2. Interactive 3-step screenshot switcher
  const tabs = Array.from(document.querySelectorAll('.step-tab'));
  const stageImg = document.getElementById('stage-img');
  const stageTrigger = document.getElementById('stage-lightbox-trigger');
  const stageTitle = document.getElementById('stage-title');
  const stageDesc = document.getElementById('stage-desc');

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      for (const other of tabs) {
        other.classList.remove('active');
        other.setAttribute('aria-selected', 'false');
      }
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');
      const img = tab.dataset.img || '';
      const title = tab.dataset.title || '';
      const desc = tab.dataset.desc || '';
      if (stageImg) {
        stageImg.src = img;
        stageImg.alt = title;
      }
      if (stageTrigger) {
        stageTrigger.dataset.lightboxSrc = img;
        stageTrigger.dataset.lightboxAlt = title;
      }
      if (stageTitle) stageTitle.textContent = title;
      if (stageDesc) stageDesc.textContent = desc;
    });
  }

  // 3. Lightbox preview
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxClose = document.getElementById('lightbox-close');

  function openLightbox(src, alt) {
    if (!lightbox || !lightboxImg || !src) return;
    lightboxImg.src = src;
    lightboxImg.alt = alt || '';
    lightbox.hidden = false;
    lightbox.setAttribute('aria-hidden', 'false');
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.hidden = true;
    lightbox.setAttribute('aria-hidden', 'true');
    if (lightboxImg) lightboxImg.src = '';
  }

  for (const trigger of document.querySelectorAll('[data-lightbox-src]')) {
    trigger.addEventListener('click', () => {
      openLightbox(trigger.dataset.lightboxSrc, trigger.dataset.lightboxAlt);
    });
  }

  if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
  if (lightbox) {
    lightbox.addEventListener('click', (event) => {
      if (event.target === lightbox) closeLightbox();
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeLightbox();
  });

  // 4. Live stats (stats-archive/latest.json first, fallback to GitHub public API)
  const navVersion = document.getElementById('nav-version');
  const statVersion = document.getElementById('stat-version');
  const statPublished = document.getElementById('stat-published');
  const statDownloads = document.getElementById('stat-downloads');
  const statStars = document.getElementById('stat-stars');
  const statForks = document.getElementById('stat-forks');
  const statTraffic = document.getElementById('stat-traffic');
  const statSource = document.getElementById('stat-source');

  function setText(el, value) {
    if (el) el.textContent = value;
  }

  async function fetchJsonSafe(url) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function loadStats() {
    const archive = await fetchJsonSafe(STATS_URL);
    if (archive && archive.repo_metrics && archive.downloads) {
      const latestRel = Array.isArray(archive.downloads.releases) ? archive.downloads.releases[0] : null;
      if (latestRel && latestRel.tag) {
        setText(navVersion, latestRel.tag);
        setText(statVersion, latestRel.tag);
        setText(statPublished, `发布日期：${String(latestRel.published_at || '').slice(0, 10) || '-'}`);
      } else {
        setText(statVersion, '待发版');
        setText(statPublished, '尚未发布正式 Release');
      }
      setText(statDownloads, String(archive.downloads.installer_downloads ?? 0));
      setText(statStars, String(archive.repo_metrics.stars ?? 0));
      setText(statForks, `Forks: ${archive.repo_metrics.forks ?? 0}`);
      if (archive.traffic && archive.traffic.available) {
        setText(statTraffic, `${archive.traffic.views_14d ?? 0} / ${archive.traffic.clones_14d ?? 0}`);
      } else {
        setText(statTraffic, '待配置');
      }
      setText(statSource, `归档快照：${archive.date || '-'}`);
      return;
    }

    // Fallback to GitHub Public API before stats-archive is pushed
    const [repoData, latestRel] = await Promise.all([
      fetchJsonSafe(REPO_API),
      fetchJsonSafe(LATEST_RELEASE_API),
    ]);
    if (repoData) {
      setText(statStars, String(repoData.stargazers_count ?? 0));
      setText(statForks, `Forks: ${repoData.forks_count ?? 0}`);
    }
    if (latestRel && latestRel.tag_name) {
      setText(navVersion, latestRel.tag_name);
      setText(statVersion, latestRel.tag_name);
      setText(statPublished, `发布日期：${String(latestRel.published_at || '').slice(0, 10) || '-'}`);
      const dl = (latestRel.assets || [])
        .filter((a) => /\.(tar\.gz|tgz|zip)$/i.test(a.name || ''))
        .reduce((acc, a) => acc + Number(a.download_count || 0), 0);
      setText(statDownloads, String(dl));
    } else {
      setText(statVersion, 'v0.2.0');
      setText(statPublished, '当前尚未发布 Release');
    }
    setText(statTraffic, 'GitHub 统计');
    setText(statSource, '降级来源：GitHub Public API');
  }

  loadStats();
})();
