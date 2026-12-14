// Shared by the loopback research workspace and the Quiz-hosted dashboard.
// No run contents or credentials are persisted by the browser.
export function mountExperiments(root, { t, request, overview, href, research, cloud = false, filterLink = '' }) {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
  const timestamp = ms => ms ? new Date(ms).toLocaleString(t('zh-CN', 'en-AU'),
    { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const fmt = n => Number.isFinite(n) ? String(+n.toPrecision(6)) : '—';
  const money = n => '¥' + n.toFixed(2);
  const messages = {
    invalid_viewer: t('只读令牌无效或已撤销。', 'Read-only token invalid or revoked.'),
    mirror_unavailable: t('暂时无法连接云端，请稍后重试。', 'Cloud unavailable. Try again later.'),
    device_limit: t('已达 32 台设备上限，请先撤销旧令牌。', '32 active tokens. Revoke an old token first.'),
    experiment_quota: t('实验存储已满，请清理旧记录。', 'Experiment storage is full. Remove old records.'),
    invalid_experiment: t('请核对输入的数据。', 'Check your input.')
  };
  const explain = err => Object.hasOwn(messages, err.message) ? messages[err.message] : err.message;
  const duration = seconds => {
    const s = Math.max(0, Math.round(seconds)), m = Math.floor(s / 60);
    if (m < 1) return s + t(' 秒', 's');
    return [m >= 60 && Math.floor(m / 60) + t(' 小时', 'h'), m % 60 && m % 60 + t(' 分钟', 'm')].filter(Boolean).join(' ');
  };
  const key = run => JSON.stringify([run.device, run.id]);
  const option = (id, label, selected) =>
    `<option value="${esc(id)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
  const choices = (items, value) => items.map(([id, title]) => option(id, title, id === value)).join('');
  const button = (action, label, cls = 'btn btn--sm', args = '') =>
    `<button type="button" data-ex="${action}" class="${cls}" ${args}>${label}</button>`;
  const states = {
    running: t('运行中', 'Running'), completed: t('已完成', 'Completed'), failed: t('失败', 'Failed'),
    cancelled: t('已取消', 'Cancelled'), ended: t('已结束 · 结果未知', 'Ended · outcome unknown'),
    offline: t('失联', 'Disconnected')
  };
  const kinds = { ssh: 'SSH', cloud: t('云 GPU', 'Cloud GPU'), local: t('本机', 'Local'),
    viewer: t('只读令牌', 'Read-only token') };
  const selected = new Set();
  let data, devices, runs, now, page = 'runs', expanded = '', metric = '';
  let project = '', device = '', status = '', linked = filterLink, refs = [], refsError = '';
  let disposed = false, epoch = 0, notifying = false, previous = new Set();
  const idleSince = new Map();
  root.innerHTML = `<div class="ex-shell">
    <div class="ex-error" role="alert"></div>
    <div class="ex-body"><p class="ex-meta">${t('正在读取实验…', 'Loading experiments…')}</p></div>
    <dialog aria-labelledby="ex-heading"></dialog></div>`;
  const shell = root.firstElementChild, body = shell.querySelector('.ex-body');
  const error = shell.querySelector('.ex-error'), modal = shell.querySelector('dialog');
  const online = d => !!d?.lastSeen && !d.revoked && now - d.lastSeen <= 90000;
  // A separate device heartbeat must not keep a crashed training process "running".
  const state = r => r.status === 'running' && (!online(devices.get(r.device)) ||
    now - r.updated > 90000) ? 'offline' : r.status;
  const eta = r => state(r) === 'running' && Number.isFinite(r.eta)
    ? r.updated + r.eta * 1000 : 0;
  const elapsed = r => duration(((state(r) === 'running' ? now : r.updated) - r.started) / 1000);
  const badge = (label, mode) => `<span class="pill pill--${mode}">${label}</span>`;
  const stateBadge = r => badge(states[state(r)], ['failed', 'offline'].includes(state(r)) ? 'bad' :
    state(r) === 'running' ? 'ok' : 'mid');

  function progress(r) {
    const known = Number.isFinite(r.step) && Number.isFinite(r.total) && r.total > 0;
    const pct = known ? Math.max(0, Math.min(100, r.step / r.total * 100)) : null;
    const value = known ? `${r.step} / ${r.total}` : Number.isFinite(r.step)
      ? `Step ${r.step}` : t('未上报进度', 'No progress data');
    const end = eta(r);
    return `<span class="ex-progress">
      <span class="ex-between"><span>${value}</span>${known ? '<b>' + fmt(pct) + '%</b>' : ''}</span>
      ${known ? `<progress max="100" value="${pct}" aria-label="${esc(r.name)}"></progress>` : ''}
      ${end > now ? `<span>${t('剩余 ', 'Left ')}${duration((end - now) / 1000)}</span>` : ''}</span>`;
  }

  function summary() {
    const active = runs.filter(r => state(r) === 'running').length;
    const issues = runs.filter(r => state(r) === 'offline' || state(r) === 'failed' ||
      (state(r) === 'running' && r.alerts?.length)).length;
    const rows = runs.slice(0, 3).map(r => `<a class="ex-line" href="${esc(href)}">
      <span><strong>${esc(r.name)}</strong><small>${esc(devices.get(r.device)?.name)} · ${elapsed(r)}</small></span>
      ${progress(r)}${stateBadge(r)}</a>`).join('');
    return `<section class="panel"><header class="panel__head">
      <h3 class="panel__title">${t('实验监控', 'Experiments')}</h3>
      <span class="ex-meta">${states.running} ${active} · ${t('需关注', 'Needs attention')} ${issues}</span>
      <a class="linkbtn" href="${esc(href)}">${t('查看全部', 'View all')} →</a></header>
      ${data.mirror === 'error' ? `<p class="ex-warn">${t('云端同步失败', 'Cloud sync failed')}</p>` : ''}
      ${rows || `<a href="${esc(href)}" class="ex-meta">${data.devices.length ?
        t('暂无实验，查看启动命令 →', 'No runs yet. View startup commands →') :
        t('连接第一台设备，开始记录实验 →', 'Connect your first device to track experiments →')}</a>`}
    </section>`;
  }

  function toolbar() {
    const warnings = data.devices.filter(d => deviceAlerts(d).length).length;
    const pages = [['runs', t('实验', 'Runs') + ' ' + runs.length],
      ['devices', t('设备', 'Devices') + (warnings ? ' · ' + warnings + ' !' : '')],
      ['compare', t('对比', 'Compare') + (selected.size ? ' ' + selected.size : '')]];
    return `<div class="ex-between"><div class="segmented">${pages.map(([id, name]) =>
      button(id, name, '', `aria-pressed="${page === id}"`)).join('')}</div>
      <div class="row"><span class="ex-meta">${t('每 20 秒更新', 'Updates every 20s')}</span>
      ${button('refresh', t('刷新', 'Refresh'))}
      ${'Notification' in window ? button('notify', notifying ? t('停止提醒', 'Mute') : t('本页通知', 'Notify me'),
        'btn btn--sm', `aria-pressed="${notifying}"`) : ''}
      ${button('create', t('＋ 添加设备', '＋ Add device'), 'btn btn--solid')}</div></div>`;
  }

  function setupGuide() {
    return `<div class="ex-stack"><p>${t('在实验机的 Python 环境中安装 Agent，登录时粘贴设备令牌。', 'Install the agent in the Python environment on your training machine. Paste the device token at login.')}</p>
      <p><a class="ex-ref" href="https://github.com/Hatsuyuki017/Omni/releases/tag/v1.1.0" target="_blank" rel="noopener noreferrer">${t('下载 Agent 和 Mac 小组件', 'Download the agent and Mac widget')} ↗</a></p>
      <pre>python3 -m pip install "https://github.com/Hatsuyuki017/Omni/releases/download/v1.1.0/omni_agent-0.1.0-py3-none-any.whl#sha256=2f289a8f81676e84855d3e02d7365266629087f648d9827826c67d433443310d"
omni login --url ${esc(location.origin)}
omni run --project Demo --name Baseline -- python train.py</pre>
      <p>${t('已有进程可用 omni ps 查找，再用 omni attach PID 跟踪。只有进程信息时，无法推算百分比。', 'Find existing processes with omni ps and track one with omni attach PID. Process data alone cannot measure progress.')}</p>
      <p>${t('在训练循环中记录进度和指标', 'Record steps and metrics in the training loop')}</p>
      <pre>import omni
for epoch in omni.track(range(100)):
    loss = train()
    omni.log(loss=loss)</pre>
      <p>${t('建议在实例上持续运行 omni monitor，定期上报设备状态并补传离线数据。', 'Keep omni monitor running on the instance for device heartbeats and offline retries.')}</p>
      ${!cloud ? `<p>${t('本机地址仅供这台电脑使用。远程机器请在云端绑定，再用只读令牌同步到此处。', 'Loopback addresses work on this computer only. Bind remote machines in the cloud, then sync them here with a read-only token.')}</p>` : ''}
    </div>`;
  }

  function runList() {
    if (!runs.length && !data.devices.length) return `<section class="panel ex-stack">
      <h3 class="panel__title">${t('开始记录第一个实验', 'Track your first experiment')}</h3>
      <p>${t('添加设备获得令牌，再用 Agent 启动训练或接入已有进程。', 'Add a device to get a token, then launch or attach to training with the agent.')}</p>
      ${!cloud ? mirror() : ''}${setupGuide()}</section>`;
    const matching = runs.filter(r => (!project || r.project === project) && (!device || r.device === device) &&
      (!linked || r.links?.includes(linked)));
    const visible = matching.filter(r => !status || state(r) === status);
    const filters = [['', t('全部', 'All')], ...Object.entries(states)].map(([id, label]) => {
      const count = matching.filter(r => !id || state(r) === id).length;
      if (!count && id && id !== status) return '';
      return button('filter', label + ' ' + count, '', `data-value="${id}" aria-pressed="${status === id}"`);
    }).join('');
    return `<section class="panel"><div class="panel__head">
      <div class="segmented">${filters}</div>
      <div class="row"><select data-filter="project" aria-label="${t('项目', 'Project')}">
        ${option('', t('所有项目', 'All projects'))}
        ${[...new Set(runs.map(r => r.project).filter(Boolean))].sort().map(p => option(p, p, p === project)).join('')}</select>
        <select data-filter="device" aria-label="${t('设备', 'Device')}">
          ${option('', t('所有设备', 'All devices'))}
          ${data.devices.filter(d => d.kind !== 'viewer').map(d => option(d.id, d.name, device === d.id)).join('')}</select>
      </div></div>
      ${linked ? `<p class="banner">${esc(refs.find(item => item.id === linked)?.title || linked)}
        ${button('clear-link', t('取消关联筛选', 'Clear link filter'))}</p>` : ''}
      ${visible.map(runRow).join('') || `<p class="ex-meta">${t('暂无符合条件的实验。', 'No matching experiments.')}</p>`}
      <div class="ex-between ex-footer"><span class="ex-meta">${t('勾选实验以对比指标', 'Select runs to compare metrics')}</span>
        ${selected.size ? button('compare', t('对比选中项', 'Compare selection') + ' (' + selected.size + ')') : ''}</div>
    </section>${!runs.length ? `<section class="panel">${setupGuide()}</section>` : ''}`;
  }

  function runRow(r) {
    const id = esc(key(r)), open = key(r) === expanded;
    return `<article class="ex-run" data-key="${id}">
      <div class="ex-summary"><input type="checkbox" data-ex-pick ${selected.has(key(r)) ? 'checked' : ''}
        aria-label="${t('对比', 'Compare')} ${esc(r.name)}">
      <button type="button" class="ex-line" data-ex="open" aria-expanded="${open}">
        <span><strong>${esc(r.name)}</strong><small>${esc([r.project, devices.get(r.device)?.name, elapsed(r)].filter(Boolean).join(' · '))}</small>
        ${!open && Object.keys(r.metrics || {}).length ? `<small>${Object.entries(r.metrics).slice(0, 3)
          .map(([k, v]) => esc(k) + ' ' + fmt(v)).join(' · ')}</small>` : ''}
        ${!open && r.alerts?.length ? `<small class="ex-warn">${esc(r.alerts[0])}</small>` : ''}</span>
        ${progress(r)}<span>${stateBadge(r)} <span aria-hidden="true">${open ? '−' : '+'}</span></span>
      </button></div>
      ${open ? detail(r) : ''}</article>`;
  }

  let fullRun;
  function detail(r) {
    const loaded = fullRun && key(fullRun) === key(r);
    const metrics = Object.entries(r.metrics || {});
    const end = eta(r);
    const facts = [[t('开始', 'Started'), timestamp(r.started)], [t('最近上报', 'Reported'), timestamp(r.updated)],
      ...(end > now ? [[t('预计结束', 'Expected finish'), timestamp(end)]] : []),
      ...(r.exitCode != null ? [[t('退出码', 'Exit code'), r.exitCode]] : []), ['Git', r.git || '—']];
    const links = refs.filter(item => r.links?.includes(item.id) && item.href?.startsWith('#'));
    return `<div class="ex-detail ex-stack">
      <div class="ex-facts">${facts.map(([k, v]) => `<span>${k}<b>${esc(v)}</b></span>`).join('')}</div>
      ${(r.alerts || []).map(a => `<p class="ex-warn">${esc(a)}</p>`).join('')}
      ${metrics.length ? `<div class="ex-facts">${metrics.map(([k, v]) =>
        `<span>${esc(k)}<b>${fmt(v)}</b></span>`).join('')}</div>` : ''}
      ${loaded ? `${chart(fullRun.history || [])}
        ${fullRun.command ? `<pre>${esc(fullRun.command)}</pre>` : ''}
        <div><h4>${t('最近日志', 'Recent output')}</h4>
        <pre class="ex-log" tabindex="0">${esc(fullRun.log || t('暂无输出', 'No output yet'))}</pre></div>`
        : `<span class="ex-meta">${t('正在获取日志和曲线…', 'Loading output and charts…')}</span>`}
      ${links.map(item => `<a class="ex-ref" href="${esc(item.href)}">${esc(item.title)} →</a>`).join('')}
      <div class="ex-between"><span>${research ? button('link', t('关联科研资料', 'Link research items')) : ''}</span>
        ${!r.remote ? button('remove', t('删除记录', 'Delete record'), 'btn btn--sm btn--danger') : ''}</div></div>`;
  }

  function chart(history) {
    const names = [...new Set(history.flatMap(p => Object.keys(p.metrics || {})))];
    if (!names.length) return '';
    if (!names.includes(metric)) metric = names[0];
    const points = history.filter(p => Number.isFinite(p.metrics?.[metric]) && Number.isFinite(p.step));
    if (!points.length) return '';
    const xs = points.map(p => p.step), ys = points.map(p => p.metrics[metric]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), low = Math.min(...ys), high = Math.max(...ys);
    const coords = points.map((p, i) => {
      const x = x0 === x1 ? 345 : 80 + 530 * (p.step - x0) / (x1 - x0);
      const y = high === low ? 80 : 143 - 126 * ((ys[i] - low) / (high - low));
      return [x, y];
    });
    return `<div><div class="ex-between"><h4>${t('指标曲线', 'Metric history')}</h4>
      <select data-filter="metric" aria-label="${t('指标', 'Metric')}">
        ${names.map(n => option(n, n, n === metric)).join('')}</select></div>
      <svg class="ex-plot" viewBox="0 0 620 174" role="img" aria-label="${esc(metric)} · ${fmt(low)} – ${fmt(high)}">
        <path d="M80 17H610M80 80H610M80 143H610" fill="none" stroke="var(--rule)"/>
        <text x="0" y="21">${fmt(high)}</text><text x="0" y="147">${fmt(low)}</text>
        <text x="80" y="168">Step ${fmt(x0)}</text>
        <text x="610" y="168" text-anchor="end">${fmt(x1)}</text>
        <polyline points="${coords.join(' ')}" fill="none" stroke="var(--accent)" stroke-width="2"/>
        ${coords.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="3" fill="var(--accent)">
          <title>Step ${fmt(xs[i])} · ${fmt(ys[i])}</title></circle>`).join('')}
      </svg></div>`;
  }

  function costs(d) {
    const active = !!d.billingStart && d.billingStart <= now && (!d.billingEnd || d.billingEnd > now);
    const until = Math.min(d.billingEnd || now, now);
    const cost = d.billingStart ? d.rate * Math.max(0, until - d.billingStart) / 3600000 : 0;
    const jobs = runs.filter(r => r.device === d.id && state(r) === 'running');
    // Concurrent jobs share a single clock on the instance. A missing ETA prevents
    // us from presenting an incomplete end-of-training estimate as the total.
    const end = jobs.length && jobs.every(r => eta(r) > now) ? Math.max(...jobs.map(eta)) : 0;
    const projected = active && end ? cost + d.rate * (Math.min(end, d.billingEnd || end) - now) / 3600000 : null;
    return { active, cost, projected };
  }

  function deviceAlerts(d) {
    const { active, cost, projected } = costs(d), warnings = [];
    if (d.budget && cost >= d.budget) warnings.push(t('费用已达预算', 'Budget reached'));
    else if (d.budget && projected > d.budget) warnings.push(t('预计超出预算', 'Likely over budget'));
    if (d.expires && d.expires - now < 3600000 && (!d.billingEnd || d.billingEnd > now))
      warnings.push(d.expires <= now ? t('已到期', 'Expired') : t('一小时内到期', 'Expires within an hour'));
    if (active && online(d) && !runs.some(r => r.device === d.id && state(r) === 'running'))
      warnings.push(t('计费中，未检测到运行中的实验', 'Billing continues with no tracked run active'));
    if (online(d) && d.gpu?.length && d.gpu.every(g => Number.isFinite(g.util) && g.util < 5)) {
      if (!idleSince.has(d.id)) idleSince.set(d.id, now);
      if (now - idleSince.get(d.id) >= 600000) warnings.push(t('GPU 已空闲 10 分钟', 'GPU idle for 10 min'));
    } else idleSince.delete(d.id);
    return warnings;
  }

  function notifications() {
    const events = new Map();
    for (const r of runs) {
      if (state(r) !== 'running') events.set(key(r) + state(r), [r.name, states[state(r)]]);
      for (const alert of r.alerts || []) events.set(key(r) + ':' + alert, [r.name, alert]);
    }
    for (const d of data.devices) {
      if (d.revoked || d.kind === 'viewer') continue;
      const warnings = deviceAlerts(d);
      if (d.lastSeen && !online(d)) warnings.push(t('设备失联', 'Device disconnected'));
      for (const msg of warnings) events.set(d.id + ':' + msg, [d.name, msg]);
    }
    if (notifying) {
      for (const [id, [name, message]] of events) {
        if (previous.has(id)) continue;
        try { new Notification('Omni · ' + name, { body: message, tag: id }); }
        catch { notifying = false; error.textContent = t('无法显示通知', 'Notifications unavailable'); break; }
      }
    }
    previous = new Set(events.keys());
  }

  function mirror() {
    const state = data.mirror === 'connected' ? t('已连接', 'Connected') :
      data.mirror === 'error' ? t('同步失败', 'Sync failed') : t('未连接', 'Not connected');
    return `<div class="ex-between"><div><strong>${t('云端实验', 'Cloud experiments')}</strong>
      <small>${state}${data.mirrorUpdated ? ' · ' + timestamp(data.mirrorUpdated) : ''}</small></div>
      <div class="row">${data.mirror ? button('disconnect', t('断开', 'Disconnect')) : ''}
      ${button('mirror', data.mirror ? t('更新只读令牌', 'Replace read-only token') : t('连接云端', 'Connect cloud'))}</div></div>`;
  }

  function deviceList() {
    const total = data.devices.reduce((sum, d) => sum + costs(d).cost, 0);
    return `${!cloud ? `<section class="panel">${mirror()}</section>` : ''}
      <section class="panel"><div class="panel__head">
        <h3 class="panel__title">${t('设备与算力', 'Devices & compute')}</h3>
        <span class="ex-meta">${t('按实例估算合计', 'Estimated across instances')} · ${money(total)}</span></div>
        ${data.devices.map(deviceRow).join('') || `<p class="ex-meta">${t('暂无设备', 'No devices yet')}</p>`}
      </section><section class="panel">${setupGuide()}</section>`;
  }

  function deviceRow(d) {
    const { cost, active, projected } = costs(d);
    const viewer = d.kind === 'viewer';
    const conn = d.revoked ? t('已撤销', 'Revoked') : viewer ? t('已启用', 'Enabled') :
      online(d) ? t('在线', 'Online') : d.lastSeen ? t('离线', 'Offline') : t('等待首次上报', 'Waiting for data');
    const usage = [['CPU', d.cpu], [t('内存', 'RAM'), d.ram]].filter(([,v]) => Number.isFinite(v));
    return `<article class="ex-device ex-stack" data-device="${esc(d.id)}">
      <div class="ex-between"><div><strong>${esc(d.name)}</strong> ${badge(conn, online(d) ? 'ok' : 'mid')}
        <small>${kinds[d.kind]}${d.remote ? ' · ' + t('云端只读', 'Cloud mirror') : ''}
        ${d.lastSeen ? ' · ' + timestamp(d.lastSeen) : ''}</small></div>
      <div class="row">${!d.remote && !viewer ? button('billing', t('计费设置', 'Billing')) : ''}
        ${!d.remote && !d.revoked ? button('revoke', t('撤销令牌', 'Revoke'), 'btn btn--danger btn--sm') : ''}</div></div>
      ${usage.length ? `<span class="ex-meta">${usage.map(([k, v]) => k + ' ' + fmt(v) + '%').join(' · ')}</span>` : ''}
      ${(d.gpu || []).map(g => `<div class="ex-between"><strong>${esc(g.name)}</strong><span class="ex-meta">
        ${Number.isFinite(g.util) ? fmt(g.util) + '% · ' : ''}${fmt(g.used)} / ${fmt(g.total)} MiB</span></div>`).join('')}
      ${d.billingStart ? `<div class="ex-facts">
        <span>${active ? t('计费中', 'Billing') : t('费用', 'Cost')}<b>${money(cost)}</b></span>
        <span>${t('每小时', 'Per hour')}<b>¥${fmt(d.rate)}</b></span>
        ${projected !== null ? `<span>${t('预计合计', 'Projected')}<b>${money(projected)}</b></span>` : ''}
        ${d.budget ? `<span>${t('预算', 'Budget')}<b>${money(d.budget)}</b></span>` : ''}
        <span>${t('开始', 'Start')}<b>${timestamp(d.billingStart)}</b></span>
        ${d.billingEnd ? `<span>${t('结束', 'Stop')}<b>${timestamp(d.billingEnd)}</b></span>` : ''}
        </div>` : ''}
      ${d.expires ? `<small>${t('到期', 'Expires')} · ${timestamp(d.expires)}</small>` : ''}
      ${deviceAlerts(d).map(a => `<p class="ex-warn">${a}</p>`).join('')}</article>`;
  }

  function comparisonRows() {
    const chosen = runs.filter(r => selected.has(key(r)));
    const names = [...new Set(chosen.flatMap(r => Object.keys(r.metrics || {})))].sort();
    return [
      [t('实验', 'Run'), t('项目', 'Project'), t('设备', 'Device'), t('状态', 'State'), t('时长', 'Duration'), ...names],
      ...chosen.map(r => [r.name, r.project, devices.get(r.device)?.name || '', states[state(r)], elapsed(r),
        ...names.map(k => fmt(r.metrics?.[k]))])
    ];
  }

  function compare() {
    const [header, ...rows] = comparisonRows();
    if (!rows.length) return `<section class="panel ex-stack"><p>
      ${t('请先在实验列表中勾选要对比的实验。', 'Select experiments from the run list first.')}</p>
      <div>${button('runs', t('选择实验', 'Select runs'))}</div></section>`;
    return `<section class="panel"><div class="panel__head">
      <h3 class="panel__title">${t('最新上报指标', 'Latest reported metrics')}</h3>
      <div class="row">${button('clear', t('清空选择', 'Clear selection'))}
      ${button('latex', t('导出 LaTeX', 'Export LaTeX'), 'btn btn--solid')}</div></div>
      <div class="ex-table" tabindex="0"><table><thead><tr>
        ${header.map(n => `<th scope="col">${esc(n)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([name, ...cells]) => `<tr><th scope="row">${esc(name)}</th>
          ${cells.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div></section>`;
  }

  function downloadTex() {
    const substitutions = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };
    const protect = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ')
      .replace(/[\\{}$&#%_~^]/g, c => substitutions[c] || '\\' + c);
    const [header, ...rows] = comparisonRows();
    const line = row => row.map(protect).join(' & ') + ' \\\\';
    const text = ['% UTF-8', '\\begin{tabular}{llll' + 'r'.repeat(header.length - 4) + '}',
      '\\hline', line(header), '\\hline', ...rows.map(line), '\\hline', '\\end{tabular}', ''].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = 'omni-experiments.tex';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Dialog contents are independent of the polling view so refreshes preserve drafts.
  function dialog(title, html, ok, submit) {
    modal.innerHTML = `<form class="ex-stack"><h3 id="ex-heading">${title}</h3>${html}
      <div class="ex-warn" role="alert"></div>
      <div class="row">${button('dismiss', ok ? t('取消', 'Cancel') : t('关闭', 'Close'), 'btn')}
      ${ok ? `<button class="btn btn--solid" type="submit">${ok}</button>` : ''}</div></form>`;
    const form = modal.querySelector('form');
    if (submit) form.onsubmit = async event => {
      event.preventDefault();
      if (form.hasAttribute('aria-busy')) return;
      form.setAttribute('aria-busy', 'true');
      form.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const result = await request(submit(new FormData(form)));
        if (disposed) return;
        if (result?.token) {
          page = 'devices';
          dialog(t('保存令牌', 'Save your token'), `
            <p>${t('令牌只显示一次。请妥善保管，勿粘贴到命令行参数或训练日志。', 'Shown once. Keep this token private and out of command arguments and training logs.')}</p>
            <code class="ex-token">${esc(result.token)}</code><div>${button('copy', t('复制令牌', 'Copy token'))}</div>
            ${new FormData(form).get('kind') === 'viewer'
              ? t('在本机 Omni 的设备页选择「连接云端」，粘贴此令牌。', 'In local Omni, choose Connect cloud on the Devices tab and paste this token.')
              : setupGuide()}`);
        } else modal.close();
        await refresh();
      } catch (err) {
        form.querySelector('[role=alert]').textContent = explain(err);
      } finally {
        form.removeAttribute('aria-busy');
        form.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }

  function createDevice() {
    const options = Object.entries(kinds).filter(([k]) => cloud || k !== 'viewer');
    dialog(t('添加设备', 'Add device'), `
      <label>${t('设备名称', 'Name')}<input type="text" name="name" maxlength="80" required autofocus></label>
      <label>${t('环境', 'Environment')}<select name="kind">${choices(options, cloud ? 'ssh' : 'local')}</select></label>
      <p>${cloud ? t('每台机器使用独立令牌。如需将云端实验同步到本机 Omni，请选择只读令牌。', 'Use one token per machine. Choose a read-only token to sync cloud experiments into local Omni.')
        : t('本机服务只接受这台电脑的上报。远程机器请使用云端 Omni。', 'This service accepts local reports only. Use cloud Omni on remote machines.')}</p>`,
    t('生成令牌', 'Generate token'), values => ({
      action: 'create', name: values.get('name').trim(), kind: values.get('kind')
    }));
  }

  function billing(d) {
    const field = (key, label, value, type) => `<label>${label}
      <input name="${key}" type="${type}" value="${value}" ${type === 'number'
        ? 'min="0" max="1000000000" step="any"' : 'step="1"'}></label>`;
    const local = ms => ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 19) : '';
    dialog(t('计费设置', 'Billing') + ' · ' + esc(d.name), `
      <p>${t('按实例估算费用，时间使用本机时区。留空结束时间将持续计费，设备失联或撤销令牌也会继续估算。', 'Estimated per instance in local time. With no end time the estimate keeps growing, even offline or after revocation.')}</p>
      ${field('rate', t('每小时费用（元）', 'CNY per hour'), d.rate || '', 'number')}
      ${field('budget', t('预算（元）', 'Budget in CNY'), d.budget || '', 'number')}
      ${field('billingStart', t('计费开始', 'Billing start'), local(d.billingStart || now), 'datetime-local')}
      ${field('billingEnd', t('计费结束', 'Billing end'), local(d.billingEnd), 'datetime-local')}
      ${field('expires', t('实例到期', 'Instance expiry'), local(d.expires), 'datetime-local')}`,
    t('保存', 'Save'), values => {
      const date = name => values.get(name) ? Date.parse(values.get(name)) : 0;
      const billingStart = date('billingStart'), billingEnd = date('billingEnd'), rate = +values.get('rate');
      if ((billingEnd && billingEnd < billingStart) || (!billingStart && (billingEnd || rate)))
        throw new Error(t('请核对开始和结束时间', 'Check start and end times'));
      return { action: 'billing', device: d.id, rate, budget: +values.get('budget'),
        billingStart, billingEnd, expires: date('expires') };
    });
  }

  function linkResearch(r) {
    const labels = { paper: t('文献', 'Paper'), project: t('项目', 'Project'), note: t('笔记', 'Note'),
      doc: t('文档', 'Document'), notebook: 'Notebook', ink: t('手写', 'Ink') };
    const items = refs.map(ref => `<label><input type="checkbox" name="links" value="${esc(ref.id)}"
      ${r.links?.includes(ref.id) ? 'checked' : ''}> ${esc(labels[ref.kind] || ref.kind)} · ${esc(ref.title)}</label>`).join('');
    dialog(t('关联科研资料', 'Link research items'),
      `<div class="ex-refs">${items || esc(refsError || t('尚无科研资料', 'No research items available'))}</div>`,
      items ? t('保存', 'Save') : '', values => {
        const links = values.getAll('links');
        if (links.length > 32) throw new Error(t('最多关联 32 项', 'Select up to 32 items'));
        return { action: 'link', device: r.device, id: r.id, links };
      });
  }

  function render() {
    if (disposed || !data) return;
    const log = body.querySelector('.ex-log');
    const position = log && log.scrollTop + log.clientHeight < log.scrollHeight - 3 ? log.scrollTop : null;
    const focused = body.contains(document.activeElement) ? document.activeElement : null;
    const controls = 'button, select, input, [tabindex]';
    const index = focused ? [...body.querySelectorAll(controls)].indexOf(focused) : -1;
    const tableX = body.querySelector('.ex-table')?.scrollLeft;
    body.innerHTML = overview ? summary() :
      `${toolbar()}${data.mirror === 'error' ? `<p class="ex-warn">${t('云端同步失败，请检查只读令牌或网络。', 'Cloud sync failed. Check your read-only token and network.')}</p>` : ''}
       ${page === 'devices' ? deviceList() : page === 'compare' ? compare() : runList()}`;
    const nextLog = body.querySelector('.ex-log');
    if (nextLog) nextLog.scrollTop = position ?? nextLog.scrollHeight;
    const table = body.querySelector('.ex-table');
    if (table) table.scrollLeft = tableX || 0;
    const target = body.querySelectorAll(controls)[index];
    if (target && target.dataset.ex === focused?.dataset.ex && target.tagName === focused?.tagName)
      target.focus({ preventScroll: true });
  }

  async function loadDetail(r, stamp) {
    const result = await request({ action: 'detail', device: r.device, id: r.id });
    if (!disposed && stamp === epoch && key(r) === expanded) {
      fullRun = result.run;
      render();
    }
  }

  async function refresh() {
    const stamp = ++epoch;
    try {
      const result = await request();
      if (disposed || stamp !== epoch) return;
      now = Date.now();
      data = result;
      devices = new Map(data.devices.map(d => [d.id, d]));
      if (device && !devices.has(device)) device = '';
      if (project && !data.runs.some(r => r.project === project)) project = '';
      const priority = r => r.status === 'running' ? 0 : 1;
      runs = data.runs.slice().sort((a, b) => priority(a) - priority(b) || b.updated - a.updated);
      const ids = new Set(runs.map(key));
      for (const id of selected) if (!ids.has(id)) selected.delete(id);
      if (!ids.has(expanded)) { expanded = ''; fullRun = null; }
      error.textContent = '';
      if (!overview) notifications();
      render();
      if (expanded && page === 'runs') await loadDetail(runs.find(r => key(r) === expanded), stamp);
    } catch (err) {
      if (!disposed && stamp === epoch) {
        error.textContent = t('实验数据更新失败 · ', 'Experiment refresh failed · ') + explain(err);
        if (!data) body.innerHTML = button('refresh', t('重试', 'Retry'));
        else { now = Date.now(); render(); }
      }
    }
  }

  function change(event) {
    const field = event.target;
    if (field.hasAttribute('data-ex-pick')) {
      const id = field.closest('[data-key]').dataset.key;
      if (field.checked) selected.add(id); else selected.delete(id);
    } else if (field.dataset.filter === 'metric') metric = field.value;
    else if (field.dataset.filter === 'project') project = field.value;
    else if (field.dataset.filter === 'device') device = field.value;
    else return;
    render();
  }

  async function click(event) {
    const b = event.target.closest('[data-ex]');
    if (!b || b.disabled) return;
    const action = b.dataset.ex, deviceId = b.closest('[data-device]')?.dataset.device;
    const id = b.closest('[data-key]')?.dataset.key;
    const r = id && runs.find(item => key(item) === id);
    try {
      switch (action) {
        case 'refresh': return refresh();
        case 'runs': case 'devices': case 'compare': page = action; break;
        case 'create': return createDevice();
        case 'dismiss': return modal.close();
        case 'billing': return billing(devices.get(deviceId));
        case 'copy':
          try { await navigator.clipboard.writeText(modal.querySelector('.ex-token').textContent); b.textContent = t('已复制', 'Copied'); }
          catch { b.textContent = t('请手动复制', 'Please copy manually'); }
          return;
        case 'filter': status = b.dataset.value; break;
        case 'clear-link': linked = ''; break;
        case 'clear': selected.clear(); page = 'runs'; break;
        case 'latex': return downloadTex();
        case 'notify':
          if (notifying) notifying = false;
          else {
            notifying = await Notification.requestPermission() === 'granted';
            if (!notifying && !disposed) error.textContent = t('未获得通知权限', 'Notifications unavailable');
          }
          break;
        case 'open':
          expanded = expanded === id ? '' : id;
          metric = ''; fullRun = null;
          render();
          if (expanded) await loadDetail(r, epoch);
          return;
        case 'link': return linkResearch(r);
        case 'revoke':
          return dialog(t('撤销令牌', 'Revoke token'), `<p>${esc(devices.get(deviceId).name)} ·
            ${t('此令牌将立即失效，历史数据保留。', 'This token will stop working immediately. Historical data is retained.')}</p>`,
          t('确认撤销', 'Revoke'), () => ({ action, device: deviceId }));
        case 'remove':
          return dialog(t('删除记录', 'Delete record'), `<p>${esc(r.name)} ·
            ${t('将永久删除此记录和日志。训练进程不会停止。', 'This permanently removes the record and logs. Training will continue.')}</p>`,
          t('确认删除', 'Delete'), () => ({ action: 'delete', device: r.device, id: r.id }));
        case 'mirror':
          return dialog(t('连接云端', 'Connect cloud'), `
            <p>${t('登录云端 Omni，在实验页添加设备，选择只读令牌。同步后，本机账户可查看云端实验内容和日志。', 'Sign in to cloud Omni and add a device with a read-only token. This local account will see your experiments and logs.')}</p>
            <a class="ex-ref" href="https://omnii.dev/omni/#experiments" target="_blank" rel="noopener noreferrer">omnii.dev ↗</a>
            <label>${t('只读令牌', 'Read-only token')}<input type="password" name="token" required autocomplete="off"></label>`,
          t('连接', 'Connect'), v => ({ action, token: v.get('token').trim() }));
        case 'disconnect':
          return dialog(t('断开云端同步', 'Disconnect cloud sync'),
            `<p>${t('此操作不会撤销云端令牌。', 'The cloud token will remain active.')}</p>`,
            t('断开', 'Disconnect'), () => ({ action: 'mirror', token: '' }));
      }
      render();
    } catch (err) {
      if (!disposed) error.textContent = explain(err);
    }
  }

  modal.addEventListener('cancel', event => {
    if (modal.querySelector('[aria-busy]')) event.preventDefault();
  });
  modal.addEventListener('close', () => { if (!modal.open) modal.replaceChildren(); });
  shell.addEventListener('click', click);
  shell.addEventListener('change', change);
  if (!overview && research) {
    Promise.resolve().then(research).then(list => {
      if (!disposed) { refs = list; render(); }
    }).catch(err => { refsError = err.message; });
  }
  let poll;
  async function tick() {
    await refresh();
    if (!disposed) poll = setTimeout(tick, 20000);
  }
  tick();
  return () => {
    disposed = true;
    clearTimeout(poll);
    if (modal.open) modal.close();
    shell.remove();
  };
}
