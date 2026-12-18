const invoke = window.__TAURI__.core.invoke;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let cfg = { root: "", username: "chuxians0", theme: "dark", sidebar_font_size: 14, links: {}, has_token: false, version: "0.1.1" };
let remoteRepos = [];
let localRepos = [];
let items = []; // {name, cn, remote|null, local|null, status}
let sel = "";
let view = "main"; // main | settings
let changes = [];
let checked = new Set();
let diffFile = "";
let diffText = "";
let logLines = [];
let gitOk = true;
let fetchNote = "";
let busy = false;

const PALETTE = ["#14b8a6", "#e8734a", "#b392f0", "#e2b93d", "#4da3ff", "#89d185", "#f48771", "#d98a2b"];
function colorOf(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
const folderSvg = (c) => `<svg width="15" height="15" viewBox="0 0 24 24" fill="${c}" style="flex:none"><path d="M3 5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
const ico = (p) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  files: ico('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>'),
  branch: ico('<circle cx="6" cy="5" r="2.4"/><circle cx="6" cy="19" r="2.4"/><circle cx="18" cy="7" r="2.4"/><path d="M6 7.4v9.2M18 9.4c0 5-7 3.6-10 6"/>'),
  search: ico('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>'),
  gear: ico('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>'),
};

const WIN_BTNS = `
    <div class="winbtns">
      <button id="btnMin" title="最小化" aria-label="最小化"><svg viewBox="0 0 12 12"><path d="M2 6h8"/></svg></button>
      <button id="btnMax" title="最大化" aria-label="最大化"><svg viewBox="0 0 12 12"><rect id="maxRect" x="2.5" y="2.5" width="7" height="7" rx="1"/><path id="restorePath" class="hidden" d="M4 4V2.5h5.5V8H8M2.5 4H8v5.5H2.5z"/></svg></button>
      <button id="btnClose" title="关闭" aria-label="关闭"><svg viewBox="0 0 12 12"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg></button>
    </div>`;
function titlebarHtml(centerHtml, showTheme) {
  return `<div class="titlebar" id="titlebar">
    <img class="titleicon" src="icon.png" alt="">
    <div class="menu"><span data-act="settings">文件</span><span data-act="palette-cmd">查看</span><span data-act="palette-repo">转到</span><span data-act="settings">帮助</span></div>
    ${centerHtml}
    ${showTheme ? `<button class="iconbtn" data-act="theme" title="切换亮暗主题">${cfg.theme === "dark" ? "亮色" : "暗色"}</button>` : ""}
    ${WIN_BTNS}
  </div>`;
}
let resizeHooked = false;
async function syncMaxIcon() {
  try {
    const win = window.__TAURI__.window.getCurrentWindow();
    const maxed = await win.isMaximized();
    const r = $("#maxRect"), rp = $("#restorePath"), b = $("#btnMax");
    if (r) r.classList.toggle("hidden", maxed);
    if (rp) rp.classList.toggle("hidden", !maxed);
    if (b) b.title = maxed ? "还原" : "最大化";
  } catch (e) { /* 图标同步失败不影响使用 */ }
}
function bindTitlebar() {
  const bar = $("#titlebar");
  if (!bar || !window.__TAURI__.window) return;
  const win = window.__TAURI__.window.getCurrentWindow();
  const min = $("#btnMin"), max = $("#btnMax"), close = $("#btnClose");
  if (min) min.onclick = () => win.minimize();
  if (max) max.onclick = () => win.toggleMaximize();
  if (close) close.onclick = () => win.close();
  if (!resizeHooked && win.onResized) { resizeHooked = true; win.onResized(syncMaxIcon); }
  syncMaxIcon();
  bar.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target.closest(".winbtns,.menu,button,.cmd")) return;
    if (e.detail === 2) { win.toggleMaximize(); return; }
    win.startDragging();
  });
}
function applySidebarFont() {
  const px = [12, 14, 16].includes(+cfg.sidebar_font_size) ? +cfg.sidebar_font_size : 14;
  cfg.sidebar_font_size = px;
  document.documentElement.style.setProperty("--side-font", px + "px");
}

function log(text) {
  for (const line of String(text).split("\n")) logLines.push(line);
  if (logLines.length > 300) logLines = logLines.slice(-300);
  const t = $("#term");
  if (t) { t.textContent = logLines.join("\n"); t.scrollTop = t.scrollHeight; }
}

function repoNameFromRemote(url) {
  if (!url) return "";
  const clean = url.replace(/\.git$/, "").replace(/\/$/, "");
  const part = clean.split(/[/:]/).pop() || "";
  return part.toLowerCase();
}

function mergeItems() {
  items = [];
  const usedLocal = new Set();
  for (const r of remoteRepos) {
    let local = null;
    const linkedPath = cfg.links[r.name];
    if (linkedPath) local = localRepos.find((l) => l.path === linkedPath) || null;
    if (!local) local = localRepos.find((l) => repoNameFromRemote(l.remote) === r.name.toLowerCase()) || null;
    if (!local) local = localRepos.find((l) => l.name.toLowerCase() === r.name.toLowerCase()) || null;
    if (local) usedLocal.add(local.path);
    items.push({ name: r.name, remote: r, local, status: statusOf(local) });
  }
  for (const l of localRepos) {
    if (usedLocal.has(l.path)) continue;
    items.push({ name: l.name, remote: null, local: l, status: statusOf(l) });
  }
  if (!items.find((i) => i.name === sel)) sel = (items.find((i) => i.status === "dirty") || items[0] || {}).name || "";
}
function statusOf(local) {
  if (!local) return "unlinked";
  if (local.changes > 0) return "dirty";
  if (local.ahead > 0) return "ahead";
  return "clean";
}
const STATUS_LABEL = { dirty: "待提交", ahead: "待推送", clean: "已同步", unlinked: "本地未关联" };

async function saveCfg() {
  await invoke("save_config", { config: { root: cfg.root, username: cfg.username, theme: cfg.theme, sidebar_font_size: cfg.sidebar_font_size, links: cfg.links } });
}

async function refresh() {
  if (busy) return;
  busy = true; render();
  try {
    log("$ 刷新：读取 GitHub 仓库并扫描本地…");
    const [fetchOut, locals] = await Promise.all([
      invoke("fetch_repos", { username: cfg.username }),
      cfg.root ? invoke("scan_local", { root: cfg.root }) : Promise.resolve([]),
    ]);
    remoteRepos = fetchOut.repos;
    fetchNote = fetchOut.note;
    localRepos = locals;
    mergeItems();
    log(`✓ GitHub ${remoteRepos.length} 个仓库，本地扫描到 ${localRepos.length} 个 Git 仓库`);
    if (fetchNote) log(fetchNote);
    await loadChanges();
  } catch (e) {
    log("✗ 刷新失败：" + e);
  } finally {
    busy = false; render();
  }
}

async function loadChanges() {
  changes = []; checked = new Set(); diffFile = ""; diffText = "";
  const item = items.find((i) => i.name === sel);
  if (item && item.local && item.local.changes > 0) {
    try {
      changes = await invoke("repo_changes", { path: item.local.path });
      checked = new Set(changes.map((c) => c.path));
    } catch (e) { log("✗ 读取更改失败：" + e); }
  }
}

async function selectRepo(name) {
  sel = name; view = "main";
  await loadChanges();
  render();
}

function render() {
  document.body.classList.toggle("light", cfg.theme === "light");
  applySidebarFont();
  const app = $("#app");
  if (!cfg.root) { app.innerHTML = welcomeHtml(); bindWelcome(); return; }
  const dirty = items.filter((i) => i.status === "dirty");
  const ahead = items.filter((i) => i.status === "ahead");
  const clean = items.filter((i) => i.status === "clean");
  const unlinked = items.filter((i) => i.status === "unlinked");
  const item = items.find((i) => i.name === sel);
  const row = (i) => {
    const st = i.status === "dirty" ? `<span class="st M mono">${i.local.changes}</span>`
      : i.status === "ahead" ? `<span class="st mono" style="color:var(--teal2)">↑${i.local.ahead}</span>`
      : i.status === "clean" ? `<span class="st" style="color:var(--green)">✓</span>`
      : `<span class="st dim">未关联</span>`;
    return `<div class="repo ${sel === i.name && view === "main" ? "sel" : ""}" data-repo="${esc(i.name)}">${folderSvg(colorOf(i.name))}<span class="nm mono">${esc(i.name)}</span>${st}</div>`;
  };
  const section = (title, list, extra = "") => list.length ? `<div class="sec">▾ ${title}${extra}<span class="n">${list.length}</span></div>` + list.map(row).join("") : "";
  const cloneAllBtn = unlinked.some((i) => i.remote) ? `<button class="cloneall" data-act="clone-all" ${busy ? "disabled" : ""}>克隆全部</button>` : "";
  app.innerHTML = `
  ${titlebarHtml(`<div class="cmd mono" data-act="palette-repo">${esc(cfg.username)} — 混屿项目提交台&nbsp;&nbsp;Ctrl+P</div>`, true)}
  <div class="body">
    <div class="act">
      <button data-act="main" title="资源管理器">${ICONS.files}</button>
      <button class="on" data-act="main" title="源代码管理">${ICONS.branch}${dirty.length + ahead.length ? `<span class="badge">${dirty.length + ahead.length}</span>` : ""}</button>
      <button data-act="palette-repo" title="搜索仓库 (Ctrl+P)">${ICONS.search}</button>
      <div style="flex:1"></div>
      <button data-act="settings" title="设置" class="${view === "settings" ? "on" : ""}">${ICONS.gear}</button>
    </div>
    <div class="side">
      <h4>源代码管理<span class="tools"><button class="iconbtn" data-act="refresh" title="刷新">↻</button></span></h4>
      <div class="rootline mono" title="${esc(cfg.root)}">${esc(cfg.root)}</div>
      <div class="repos">
        ${items.length ? section("待提交", dirty) + section("已提交未推送", ahead) + section("已同步", clean) + section("本地未关联", unlinked, cloneAllBtn)
          : `<div class="empty">${busy ? "正在读取…" : "还没有数据，点右上角 ↻ 刷新"}</div>`}
      </div>
    </div>
    <div class="editor">
      <div class="tabs">
        <div class="tab mono ${view === "main" ? "on" : ""}" data-act="main">${item ? esc(item.name) + " — 提交" : "提交台"}</div>
        <div class="tab ${view === "settings" ? "on" : ""}" data-act="settings">设置</div>
      </div>
      ${view === "settings" ? settingsHtml() : mainHtml(item)}
      <div class="panel"><div class="ph"><span>问题</span><b>输出</b><span>终端</span></div><div class="term mono" id="term">${esc(logLines.join("\n"))}</div></div>
    </div>
  </div>
  <div class="status mono">
    <span>⑂ ${item && item.local ? esc(item.local.branch || "—") : "main"}</span>
    <span>待提交 ${dirty.length} · 待推送 ${ahead.length}</span>
    <span>${gitOk ? "Git 已就绪" : "未检测到 Git"}</span>
    <span style="flex:1"></span><span>UTF-8</span><span>MiSans / JetBrains Mono</span>
    <button data-act="theme">${cfg.theme === "dark" ? "Dark" : "Light"}</button>
  </div>`;
  bindMain();
  const t = $("#term"); if (t) t.scrollTop = t.scrollHeight;
}

function mainHtml(item) {
  if (!item) return `<div class="content"><div class="empty">暂无仓库。检查网络和 GitHub 用户名后点刷新。</div></div>`;
  const r = item.remote, l = item.local;
  const pushed = r && r.pushed_at ? r.pushed_at.replace("T", " ").slice(0, 16) : "—";
  let body = "";
  if (!gitOk) {
    body += `<div class="banner">没有检测到 Git，提交功能用不了。请先安装 Git for Windows：<a data-act="open-git">git-scm.com/download/win</a>，装好后重启本工具。</div>`;
  }
  if (fetchNote && (fetchNote.includes("未填令牌") || fetchNote.includes("没看到私有仓库"))) {
    body += `<div class="banner">${esc(fetchNote)}<a data-act="settings">去设置填令牌</a></div>`;
  }
  if (item.status === "dirty") {
    body += `
    <textarea class="msgbox" id="msg" rows="2" placeholder="提交说明（Ctrl+Enter 提交并推送），如：修复终端光标、更新构建流程"></textarea>
    <button class="btn" data-act="commit-push" ${busy ? "disabled" : ""}>提交并推送</button>
    <button class="btn ghost" data-act="commit-only" ${busy ? "disabled" : ""}>仅提交</button>
    <div class="sec" style="padding:16px 0 6px">更改<span class="n">${changes.length}</span></div>
    ${changes.map((c) => {
      const slash = c.path.lastIndexOf("/");
      const dir = slash >= 0 ? c.path.slice(0, slash + 1) : "";
      const base = slash >= 0 ? c.path.slice(slash + 1) : c.path;
      return `<label class="chg mono ${diffFile === c.path ? "on" : ""}" data-file="${esc(c.path)}">
        <input type="checkbox" data-check="${esc(c.path)}" ${checked.has(c.path) ? "checked" : ""}>
        <span class="path"><span class="dim">${esc(dir)}</span>${esc(base)}</span>
        <span class="letter ${c.letter}">${c.letter}</span></label>`;
    }).join("")}
    ${diffFile ? diffHtml() : `<p class="sub" style="margin-top:12px">点一个文件看差异预览。</p>`}`;
  } else if (item.status === "ahead") {
    body += `<p class="sub" style="margin-top:14px">本地有 ${l.ahead} 个提交还没推送到 GitHub${l.behind ? `，远程还领先 ${l.behind} 个（建议先在终端 pull 处理）` : ""}。</p>
    <button class="btn" data-act="push-only" ${busy ? "disabled" : ""}>推送到 GitHub</button>`;
  } else if (item.status === "clean") {
    body += `<p class="sub" style="margin-top:14px">工作区干净，本地与 GitHub 一致，没有待提交或待推送的内容。</p>
    ${r ? `<button class="btn ghost" data-act="open-repo">在 GitHub 打开</button>` : ""}`;
  } else {
    body += `<p class="sub" style="margin-top:14px">本地还没有这个项目的副本。克隆一份到项目总文件夹，或关联你电脑上已有的文件夹，之后这里会显示未提交的更改。</p>
    ${r ? `<button class="btn" data-act="clone" ${busy ? "disabled" : ""}>克隆到本地</button>
    <button class="btn ghost" data-act="link">关联已有文件夹</button>
    <button class="btn ghost" data-act="open-repo">在 GitHub 打开</button>` : ""}`;
  }
  return `
  <div class="crumb mono">${esc(cfg.username)} › <b>${esc(item.name)}</b> › ${l ? esc(l.branch || "main") : esc(r ? r.default_branch : "main")} › ${STATUS_LABEL[item.status]}${item.status === "dirty" ? " " + l.changes + " 项" : ""}</div>
  <div class="content">
    <h2>${esc(item.name)}</h2>
    <div class="sub">${esc(r ? r.description : "本地仓库（GitHub 列表里没有，或私有仓未显示）")}</div>
    <div class="kv">
      <div>状态<b>${STATUS_LABEL[item.status]}</b></div>
      <div>可见性<b>${r ? (r.private ? "私有" : "公开") : "—"}</b></div>
      <div>主语言<b class="mono">${esc(r ? r.language : "—")}</b></div>
      <div>最近推送<b class="mono">${pushed}</b></div>
      <div>本地路径<b class="mono" style="font-size:12px">${l ? esc(l.path) : "未关联"}</b></div>
    </div>
    ${body}
  </div>`;
}

function diffHtml() {
  const lines = diffText.split("\n");
  let no = 0;
  const html = lines.map((line) => {
    let cls = "", num = "";
    if (line.startsWith("@@")) { cls = "hunk"; const m = line.match(/\+(\d+)/); if (m) no = parseInt(m[1], 10); }
    else if (line.startsWith("+") && !line.startsWith("+++")) { cls = "add"; num = no++; }
    else if (line.startsWith("-") && !line.startsWith("---")) { cls = "del"; }
    else if (!line.startsWith("diff ") && !line.startsWith("index ") && !line.startsWith("---") && !line.startsWith("+++") && !line.startsWith("new file")) { num = no++; }
    return `<div class="dl mono ${cls}"><span class="no">${num}</span><span>${esc(line) || " "}</span></div>`;
  }).join("");
  return `<div class="diff"><div class="dh mono">${esc(diffFile)} <span class="dim">差异预览</span></div><div class="diffbody">${html}</div></div>`;
}

function settingsHtml() {
  return `
  <div class="crumb">设置 › <b>项目提交台</b></div>
  <div class="content" style="max-width:640px">
    <h2>设置</h2>
    <div class="field"><label>项目总文件夹（扫描它下面两层内的 Git 仓库）</label>
      <input type="text" id="set-root" class="mono" value="${esc(cfg.root)}">
      <button class="btn ghost" data-act="pick-root">选择文件夹…</button></div>
    <div class="field"><label>GitHub 用户名</label>
      <input type="text" id="set-user" class="mono" value="${esc(cfg.username)}"></div>
    <div class="field"><label>GitHub 令牌（可选，填了才能看到私有仓库；只存 Windows 凭据管理器，不明文落盘）</label>
      <input type="password" id="set-token" placeholder="${cfg.has_token ? "已保存令牌，留空不修改" : "粘贴 Personal Access Token（repo 权限）"}">
      <button class="btn ghost" data-act="save-token">保存令牌</button>
      ${cfg.has_token ? `<button class="btn ghost" data-act="clear-token">清除令牌</button>` : ""}
      <p class="sub">没填令牌时只显示公开仓库；如果本机装了 gh 并已登录，会自动复用它的登录态。<br>
      <b>Fine-grained 令牌生成要点</b>：Repository access 选 All repositories，并点 Add permissions 加 Metadata（Read-only）和 Contents（Read-only）两项。只选 All repositories、不加权限，看不到私有仓。</p></div>
    <div class="field"><label>侧边栏字号</label>
      <select id="set-font">
        <option value="12" ${+cfg.sidebar_font_size === 12 ? "selected" : ""}>小（12px）</option>
        <option value="14" ${+cfg.sidebar_font_size === 14 ? "selected" : ""}>中（14px，默认）</option>
        <option value="16" ${+cfg.sidebar_font_size === 16 ? "selected" : ""}>大（16px）</option>
      </select>
      <p class="sub">选完立即生效并记住。</p></div>
    <div class="field"><label>主题</label>
      <button class="btn ghost" data-act="theme">当前：${cfg.theme === "dark" ? "暗色 Dark" : "亮色 Light"}，点此切换</button></div>
    <button class="btn" data-act="save-settings">保存设置并刷新</button>
    <div class="sec" style="padding:26px 0 6px">关于</div>
    <p class="sub">混屿项目提交台 v${esc(cfg.version)}<br>
    © 2026 混屿工作室 · chuxians<br>
    仓库：<a data-act="open-home" style="color:var(--teal2);cursor:pointer">github.com/chuxians0/Hunyu-GitDeck</a><br>
    完全免费开源。收费卖本工具的一律是骗子，请只从官方仓库下载。</p>
  </div>`;
}

function welcomeHtml() {
  return `
  ${titlebarHtml(`<div class="cmd mono">混屿项目提交台</div>`, false)}
  <div class="content"><div class="welcome">
    <img src="icon.png" width="72" height="72" alt="">
    <h1>混屿项目提交台</h1>
    <p>把你 GitHub 上的项目和电脑上的项目文件夹对上：一眼看清哪些还没提交，勾选文件、写说明，一键提交并推送。</p>
    <p>第一次使用，先选一个放项目的总文件夹（比如 <span class="mono">D:\\Projects</span>）。工具会扫描它下面两层内的 Git 仓库，记住这个位置，以后打开直接进入。</p>
    <button class="btn" id="welcome-pick">选择项目总文件夹…</button>
    <p class="sub" style="margin-top:18px">© 2026 混屿工作室 · chuxians · 完全免费开源，收费卖本工具的一律是骗子。</p>
  </div></div>
  <div class="status mono"><span>首次启动</span><span style="flex:1"></span><span>MiSans / JetBrains Mono</span></div>`;
}
function bindWelcome() {
  bindTitlebar();
  document.querySelectorAll("[data-act]").forEach((el) => el.onclick = () => handleAct(el.dataset.act));
  $("#welcome-pick").onclick = async () => {
    const dir = await pickFolder();
    if (!dir) return;
    cfg.root = dir;
    await saveCfg();
    render();
    await refresh();
  };
}

async function pickFolder() {
  try {
    const dir = await window.__TAURI__.dialog.open({ directory: true, multiple: false, title: "选择项目总文件夹" });
    return dir || "";
  } catch (e) { log("✗ 打开文件夹选择失败：" + e); return ""; }
}

function confirmModal(title, bodyHtml, okText) {
  return new Promise((resolve) => {
    const mask = $("#modal"), box = $("#modal-box");
    box.innerHTML = `<h3>${esc(title)}</h3>${bodyHtml}
      <button class="btn" id="modal-ok">${esc(okText)}</button>
      <button class="btn ghost" id="modal-cancel">取消</button>`;
    mask.hidden = false;
    const done = (v) => { mask.hidden = true; resolve(v); };
    $("#modal-ok").onclick = () => done(true);
    $("#modal-cancel").onclick = () => done(false);
    mask.onclick = (e) => { if (e.target === mask) done(false); };
  });
}

async function doCommit(push) {
  const item = items.find((i) => i.name === sel);
  const msg = ($("#msg") || {}).value?.trim() || "";
  const files = [...checked];
  if (!msg) { log("先写一句提交说明，再提交。"); $("#msg")?.focus(); return; }
  if (!files.length) { log("没有勾选要提交的文件。"); return; }
  if (push) {
    const ok = await confirmModal("确认提交并推送",
      `<p class="sub">仓库 <span class="mono">${esc(item.name)}</span>，提交说明：${esc(msg)}</p>
       <div class="files mono">${files.map(esc).join("<br>")}</div>
       <p class="sub">将执行 git add + commit + push（不强制推送）。</p>`, "确认推送");
    if (!ok) { log("已取消推送。"); return; }
  }
  busy = true; render();
  try {
    log(`$ git commit${push ? " + push" : ""}（${item.name}，${files.length} 个文件）…`);
    const out = await invoke("commit_repo", { path: item.local.path, files, message: msg, push });
    log(out);
  } catch (e) { log("✗ " + e); }
  busy = false;
  await refresh();
}

function bindMain() {
  bindTitlebar();
  const fontSel = $("#set-font");
  if (fontSel) fontSel.onchange = async () => {
    cfg.sidebar_font_size = +fontSel.value;
    applySidebarFont();
    await saveCfg();
    log("侧边栏字号已设为 " + cfg.sidebar_font_size + "px");
  };
  document.querySelectorAll("[data-repo]").forEach((el) => el.onclick = () => selectRepo(el.dataset.repo));
  document.querySelectorAll("[data-check]").forEach((el) => {
    el.onclick = (e) => e.stopPropagation();
    el.onchange = () => { el.checked ? checked.add(el.dataset.check) : checked.delete(el.dataset.check); };
  });
  document.querySelectorAll("[data-file]").forEach((el) => el.onclick = async () => {
    const item = items.find((i) => i.name === sel);
    diffFile = el.dataset.file;
    try { diffText = await invoke("file_diff", { path: item.local.path, file: diffFile }); }
    catch (e) { diffText = "读取差异失败：" + e; }
    const msg = ($("#msg") || {}).value;
    render();
    if (msg && $("#msg")) $("#msg").value = msg;
  });
  const msgBox = $("#msg");
  if (msgBox) msgBox.onkeydown = (e) => { if (e.ctrlKey && e.key === "Enter") doCommit(true); };
  document.querySelectorAll("[data-act]").forEach((el) => el.onclick = () => handleAct(el.dataset.act));
}

async function cloneAll() {
  const list = items.filter((i) => i.status === "unlinked" && i.remote);
  if (!list.length) { log("没有可克隆的未关联仓库。"); return; }
  const body = `<p class="sub">勾选要克隆到 <span class="mono">${esc(cfg.root)}</span> 的仓库，老项目可以取消勾选。已存在的会自动跳过。</p>
    <div class="files">${list.map((i) => `<label class="chg mono"><input type="checkbox" data-clone="${esc(i.name)}" checked>${folderSvg(colorOf(i.name))}<span class="path">${esc(i.name)}</span><span class="letter dim" style="font-weight:400">${i.remote.private ? "私有" : "公开"}</span></label>`).join("")}</div>`;
  const ok = await confirmModal("克隆全部未关联仓库", body, "开始克隆");
  if (!ok) { log("已取消批量克隆。"); return; }
  const picked = new Set([...document.querySelectorAll("[data-clone]:checked")].map((el) => el.dataset.clone));
  const targets = list.filter((i) => picked.has(i.name));
  if (!targets.length) { log("没有勾选要克隆的仓库。"); return; }
  busy = true; render();
  let okN = 0, skipN = 0, failN = 0;
  for (let idx = 0; idx < targets.length; idx++) {
    const i = targets[idx];
    log(`[${idx + 1}/${targets.length}] 克隆 ${i.name} …`);
    try {
      const out = await invoke("clone_repo", { cloneUrl: i.remote.clone_url, root: cfg.root, name: i.name });
      log(out);
      if (out.includes("跳过克隆")) skipN++; else okN++;
    } catch (e) {
      failN++;
      log(`✗ ${i.name} 克隆失败：${e}`);
    }
  }
  busy = false;
  await refresh();
  log(`批量克隆完成：成功 ${okN} 个，跳过 ${skipN} 个，失败 ${failN} 个。`);
  render();
}

async function handleAct(act) {
  const item = items.find((i) => i.name === sel);
  if (act === "main") { view = "main"; render(); }
  else if (act === "settings") { view = "settings"; render(); }
  else if (act === "refresh") await refresh();
  else if (act === "theme") { cfg.theme = cfg.theme === "dark" ? "light" : "dark"; await saveCfg(); render(); }
  else if (act === "palette-repo") openPalette("repo");
  else if (act === "palette-cmd") openPalette("cmd");
  else if (act === "commit-push") await doCommit(true);
  else if (act === "commit-only") await doCommit(false);
  else if (act === "push-only") {
    const ok = await confirmModal("确认推送", `<p class="sub">把 <span class="mono">${esc(item.name)}</span> 本地 ${item.local.ahead} 个提交推送到 GitHub（不强制推送）。</p>`, "确认推送");
    if (!ok) return;
    busy = true; render();
    try { log(await invoke("push_repo", { path: item.local.path })); } catch (e) { log("✗ " + e); }
    busy = false; await refresh();
  }
  else if (act === "clone-all") await cloneAll();
  else if (act === "clone") {
    busy = true; render();
    try {
      log(`$ git clone ${item.remote.clone_url} …`);
      log(await invoke("clone_repo", { cloneUrl: item.remote.clone_url, root: cfg.root, name: item.name }));
    } catch (e) { log("✗ 克隆失败：" + e); }
    busy = false; await refresh();
  }
  else if (act === "link") {
    const dir = await pickFolder();
    if (!dir) return;
    try {
      const info = await invoke("link_check", { path: dir });
      cfg.links[item.name] = info.path;
      await saveCfg();
      log(`✓ 已关联 ${item.name} → ${info.path}`);
      await refresh();
    } catch (e) { log("✗ 关联失败：" + e); render(); }
  }
  else if (act === "open-repo" && item?.remote) window.__TAURI__.opener.openUrl(item.remote.html_url);
  else if (act === "open-git") window.__TAURI__.opener.openUrl("https://git-scm.com/download/win");
  else if (act === "open-home") window.__TAURI__.opener.openUrl("https://github.com/chuxians0/Hunyu-GitDeck");
  else if (act === "pick-root") {
    const dir = await pickFolder();
    if (dir && $("#set-root")) $("#set-root").value = dir;
  }
  else if (act === "save-settings") {
    if ($("#set-font")) { cfg.sidebar_font_size = +$("#set-font").value; applySidebarFont(); }
    cfg.root = $("#set-root").value.trim();
    cfg.username = $("#set-user").value.trim() || "chuxians0";
    await saveCfg();
    view = "main";
    await refresh();
  }
  else if (act === "save-token") {
    const t = $("#set-token").value.trim();
    if (!t) { log("令牌输入为空，未保存。"); render(); return; }
    try {
      await invoke("set_token", { token: t });
      cfg.has_token = true;
      log("✓ 令牌已存入 Windows 凭据管理器。");
      view = "main"; await refresh();
    } catch (e) { log("✗ 保存令牌失败：" + e); render(); }
  }
  else if (act === "clear-token") {
    try { await invoke("clear_token"); cfg.has_token = false; log("✓ 已清除保存的令牌。"); }
    catch (e) { log("✗ 清除令牌失败：" + e); }
    render();
  }
}

// ---------- 命令面板 / 快速打开 ----------
let paletteMode = "repo";
function openPalette(mode) {
  paletteMode = mode;
  const mask = $("#palette"), input = $("#palette-input");
  mask.hidden = false;
  input.value = "";
  input.placeholder = mode === "repo" ? "输入仓库名快速打开…" : "输入命令…";
  renderPalette("");
  input.focus();
}
function closePalette() { $("#palette").hidden = true; }
function paletteEntries(q) {
  if (paletteMode === "repo") {
    return items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase()))
      .map((i) => ({ label: i.name, hint: STATUS_LABEL[i.status], run: () => selectRepo(i.name) }));
  }
  const cmds = [
    { label: "刷新仓库状态", hint: "Ctrl+R", run: () => refresh() },
    { label: "切换亮暗主题", hint: "", run: () => handleAct("theme") },
    { label: "打开设置", hint: "", run: () => handleAct("settings") },
    { label: "克隆当前仓库到本地", hint: "", run: () => handleAct("clone") },
    { label: "克隆全部未关联仓库", hint: "", run: () => handleAct("clone-all") },
    { label: "关联已有文件夹", hint: "", run: () => handleAct("link") },
    { label: "在 GitHub 打开当前仓库", hint: "", run: () => handleAct("open-repo") },
  ];
  return cmds.filter((c) => c.label.includes(q));
}
function renderPalette(q) {
  const list = $("#palette-list");
  const entries = paletteEntries(q);
  list.innerHTML = entries.length
    ? entries.map((e, idx) => `<div class="pitem ${idx === 0 ? "on" : ""}" data-idx="${idx}">${folderSvg(colorOf(e.label))}<span class="mono">${esc(e.label)}</span><span class="hint">${esc(e.hint)}</span></div>`).join("")
    : `<div class="empty">没有匹配项</div>`;
  list.querySelectorAll(".pitem").forEach((el) => el.onclick = () => { closePalette(); entries[+el.dataset.idx].run(); });
  list._entries = entries;
}
$("#palette-input").addEventListener("input", (e) => renderPalette(e.target.value));
$("#palette-input").addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePalette();
  if (e.key === "Enter") {
    const entries = $("#palette-list")._entries || [];
    if (entries[0]) { closePalette(); entries[0].run(); }
  }
});
$("#palette").addEventListener("click", (e) => { if (e.target.id === "palette") closePalette(); });

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); openPalette("cmd"); }
  else if (mod && e.key.toLowerCase() === "p") { e.preventDefault(); openPalette("repo"); }
  else if (mod && e.key.toLowerCase() === "r") { e.preventDefault(); refresh(); }
  else if (e.key === "Escape") { closePalette(); $("#modal").hidden = true; }
});

(async function init() {
  try {
    cfg = await invoke("get_config");
  } catch (e) { logLines.push("读取配置失败：" + e); }
  document.body.classList.toggle("light", cfg.theme === "light");
  applySidebarFont();
  try {
    const v = await invoke("check_git");
    gitOk = true;
    logLines.push("✓ " + v);
  } catch (e) {
    gitOk = false;
    logLines.push("✗ 未检测到 Git：" + e);
  }
  render();
  if (cfg.root) await refresh();
})();
