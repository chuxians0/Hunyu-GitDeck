use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::Manager;

const KEYRING_SERVICE: &str = "HunyuGitDeck";
const KEYRING_USER: &str = "github-token";

#[derive(Serialize, Deserialize, Clone, Default)]
struct Config {
    root: String,
    username: String,
    theme: String,
    #[serde(default = "default_sidebar_font_size")]
    sidebar_font_size: u32,
    #[serde(default)]
    links: HashMap<String, String>,
}

#[derive(Serialize)]
struct ConfigOut {
    root: String,
    username: String,
    theme: String,
    sidebar_font_size: u32,
    links: HashMap<String, String>,
    has_token: bool,
    version: String,
}

fn default_sidebar_font_size() -> u32 {
    14
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

fn load_config(app: &tauri::AppHandle) -> Config {
    let mut cfg = Config {
        root: String::new(),
        username: "chuxians0".to_string(),
        theme: "dark".to_string(),
        sidebar_font_size: default_sidebar_font_size(),
        links: HashMap::new(),
    };
    if let Ok(p) = config_path(app) {
        if let Ok(text) = fs::read_to_string(&p) {
            if let Ok(saved) = serde_json::from_str::<Config>(&text) {
                cfg = saved;
                if cfg.username.is_empty() {
                    cfg.username = "chuxians0".to_string();
                }
                if cfg.theme.is_empty() {
                    cfg.theme = "dark".to_string();
                }
                if !(12..=18).contains(&cfg.sidebar_font_size) {
                    cfg.sidebar_font_size = default_sidebar_font_size();
                }
            }
        }
    }
    cfg
}

fn stored_token() -> Option<String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()?;
    entry.get_password().ok().filter(|t| !t.is_empty())
}

/// 令牌来源：先 Windows 凭据管理器，其次本机 gh CLI 登录态。绝不回传前端。
fn any_token() -> Option<(String, &'static str)> {
    if let Some(t) = stored_token() {
        return Some((t, "keyring"));
    }
    if let Ok(out) = run_cmd("gh", &["auth", "token"], None) {
        let t = out.trim().to_string();
        if !t.is_empty() {
            return Some((t, "gh"));
        }
    }
    None
}

#[tauri::command]
fn get_config(app: tauri::AppHandle) -> ConfigOut {
    let cfg = load_config(&app);
    ConfigOut {
        root: cfg.root,
        username: cfg.username,
        theme: cfg.theme,
        sidebar_font_size: cfg.sidebar_font_size,
        links: cfg.links,
        has_token: stored_token().is_some(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
fn save_config(app: tauri::AppHandle, config: Config) -> Result<(), String> {
    let p = config_path(&app)?;
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&p, text).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_token(token: String) -> Result<(), String> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err("令牌为空".to_string());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    entry.set_password(&token).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_token() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn run_cmd(program: &str, args: &[&str], cwd: Option<&Path>) -> Result<String, String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW，避免闪黑框
    }
    let out = cmd
        .output()
        .map_err(|e| format!("无法运行 {}：{}", program, e))?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if out.status.success() {
        Ok(stdout)
    } else {
        Err(format!("{}{}", stdout, stderr).trim().to_string())
    }
}

fn git(path: &Path, args: &[&str]) -> Result<String, String> {
    let mut full: Vec<&str> = vec!["-C", path.to_str().unwrap_or("")];
    full.extend_from_slice(args);
    run_cmd("git", &full, None)
}

#[tauri::command]
fn check_git() -> Result<String, String> {
    run_cmd("git", &["--version"], None).map(|s| s.trim().to_string())
}

#[derive(Serialize)]
struct RemoteRepo {
    name: String,
    full_name: String,
    private: bool,
    language: String,
    description: String,
    pushed_at: String,
    default_branch: String,
    clone_url: String,
    html_url: String,
}

#[derive(Serialize)]
struct FetchOut {
    repos: Vec<RemoteRepo>,
    authenticated: bool,
    token_source: String,
    note: String,
}

#[tauri::command]
fn fetch_repos(username: String) -> Result<FetchOut, String> {
    let username = username.trim().to_string();
    if username.is_empty() {
        return Err("GitHub 用户名为空".to_string());
    }
    let token = any_token();
    let url = if token.is_some() {
        "https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner".to_string()
    } else {
        format!(
            "https://api.github.com/users/{}/repos?per_page=100&sort=updated",
            username
        )
    };
    let mut req = ureq::get(&url)
        .set("Accept", "application/vnd.github+json")
        .set("User-Agent", "Hunyu-GitDeck");
    if let Some((t, _)) = &token {
        req = req.set("Authorization", &format!("Bearer {}", t));
    }
    let resp = req.call().map_err(|e| match e {
        ureq::Error::Status(code, r) => {
            let body = r.into_string().unwrap_or_default();
            format!("GitHub API 返回 {}：{}", code, body.chars().take(300).collect::<String>())
        }
        other => format!("网络请求失败：{}", other),
    })?;
    let value: serde_json::Value = resp.into_json().map_err(|e| e.to_string())?;
    let arr = value.as_array().cloned().unwrap_or_default();
    let repos: Vec<RemoteRepo> = arr
        .iter()
        .map(|v| RemoteRepo {
            name: v["name"].as_str().unwrap_or("").to_string(),
            full_name: v["full_name"].as_str().unwrap_or("").to_string(),
            private: v["private"].as_bool().unwrap_or(false),
            language: v["language"].as_str().unwrap_or("—").to_string(),
            description: v["description"].as_str().unwrap_or("").to_string(),
            pushed_at: v["pushed_at"].as_str().unwrap_or("").to_string(),
            default_branch: v["default_branch"].as_str().unwrap_or("main").to_string(),
            clone_url: v["clone_url"].as_str().unwrap_or("").to_string(),
            html_url: v["html_url"].as_str().unwrap_or("").to_string(),
        })
        .collect();
    let private_count = repos.iter().filter(|r| r.private).count();
    let (authenticated, token_source, note) = match &token {
        Some((_, src)) => (
            true,
            src.to_string(),
            if private_count > 0 {
                if *src == "gh" {
                    format!("已复用本机 gh CLI 登录态，私有仓库可见（{} 个）。", private_count)
                } else {
                    format!("已使用凭据管理器中的令牌，私有仓库可见（{} 个）。", private_count)
                }
            } else {
                "令牌已生效但没看到私有仓库：生成 Fine-grained 令牌须选 All repositories，并点 Add permissions 加 Metadata（Read-only）和 Contents（Read-only）两项，只选 All repositories 不加权限看不到私有仓。请按此重新生成令牌后粘贴。".to_string()
            },
        ),
        None => (
            false,
            String::new(),
            "未填令牌，只显示公开仓库。填令牌可显示私有仓库（设置页）。".to_string(),
        ),
    };
    Ok(FetchOut {
        repos,
        authenticated,
        token_source,
        note,
    })
}

#[derive(Serialize, Clone)]
struct LocalRepo {
    name: String,
    path: String,
    remote: String,
    branch: String,
    changes: usize,
    ahead: usize,
    behind: usize,
    has_upstream: bool,
}

fn local_info(path: &Path) -> Option<LocalRepo> {
    if !path.join(".git").exists() {
        return None;
    }
    let remote = git(path, &["remote", "get-url", "origin"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let branch = git(path, &["branch", "--show-current"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let changes = git(path, &["status", "--porcelain", "-uall"])
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);
    let (mut ahead, mut behind, mut has_upstream) = (0usize, 0usize, false);
    if let Ok(s) = git(
        path,
        &["rev-list", "--left-right", "--count", "@{upstream}...HEAD"],
    ) {
        let parts: Vec<&str> = s.split_whitespace().collect();
        if parts.len() == 2 {
            behind = parts[0].parse().unwrap_or(0);
            ahead = parts[1].parse().unwrap_or(0);
            has_upstream = true;
        }
    }
    Some(LocalRepo {
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        path: path.to_string_lossy().to_string(),
        remote,
        branch,
        changes,
        ahead,
        behind,
        has_upstream,
    })
}

#[tauri::command]
fn scan_local(root: String) -> Result<Vec<LocalRepo>, String> {
    let root_p = PathBuf::from(&root);
    if !root_p.is_dir() {
        return Err(format!("项目总文件夹不存在：{}", root));
    }
    let mut out = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(root_p.clone(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if let Some(info) = local_info(&dir) {
            out.push(info);
            continue; // 仓库内部不再往下扫
        }
        if depth >= 2 {
            continue;
        }
        if let Ok(rd) = fs::read_dir(&dir) {
            for entry in rd.flatten() {
                let p = entry.path();
                if !p.is_dir() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
                stack.push((p, depth + 1));
            }
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

#[tauri::command]
fn link_check(path: String) -> Result<LocalRepo, String> {
    let p = PathBuf::from(&path);
    local_info(&p).ok_or_else(|| "所选文件夹不是 Git 仓库（没有 .git）".to_string())
}

#[derive(Serialize)]
struct Change {
    path: String,
    letter: String,
}

#[tauri::command]
fn repo_changes(path: String) -> Result<Vec<Change>, String> {
    let p = PathBuf::from(&path);
    let out = git(&p, &["status", "--porcelain", "-uall"])?;
    let mut changes = Vec::new();
    for line in out.lines() {
        if line.len() < 4 {
            continue;
        }
        let xy = &line[..2];
        let mut file = line[3..].trim().trim_matches('"').to_string();
        if let Some(idx) = file.find(" -> ") {
            file = file[idx + 4..].to_string();
        }
        let letter = if xy == "??" {
            "U"
        } else if xy.contains('D') {
            "D"
        } else if xy.contains('A') {
            "A"
        } else if xy.contains('R') {
            "R"
        } else {
            "M"
        };
        changes.push(Change {
            path: file,
            letter: letter.to_string(),
        });
    }
    Ok(changes)
}

#[tauri::command]
fn file_diff(path: String, file: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let mut diff = git(&p, &["diff", "HEAD", "--", &file]).unwrap_or_default();
    if diff.trim().is_empty() {
        // 未跟踪新文件：和空文件比
        diff = git(&p, &["diff", "--no-index", "--", "/dev/null", &file]).unwrap_or_default();
    }
    if diff.trim().is_empty() {
        let full = p.join(&file);
        if let Ok(text) = fs::read_to_string(&full) {
            diff = text
                .lines()
                .take(300)
                .map(|l| format!("+{}", l))
                .collect::<Vec<_>>()
                .join("\n");
        }
    }
    if diff.chars().count() > 60_000 {
        diff = diff.chars().take(60_000).collect::<String>() + "\n…（差异过大，已截断）";
    }
    Ok(diff)
}

#[tauri::command]
fn commit_repo(
    path: String,
    files: Vec<String>,
    message: String,
    push: bool,
) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.join(".git").exists() {
        return Err("不是 Git 仓库".to_string());
    }
    if files.is_empty() {
        return Err("没有勾选要提交的文件".to_string());
    }
    if message.trim().is_empty() {
        return Err("提交说明为空".to_string());
    }
    for f in &files {
        if f.starts_with('-') || f.contains("..") || Path::new(f).is_absolute() {
            return Err(format!("文件路径不合法：{}", f));
        }
    }
    let mut log = String::new();
    let mut add_args: Vec<&str> = vec!["add", "--"];
    add_args.extend(files.iter().map(|s| s.as_str()));
    log.push_str(&format!("$ git add -- {} 个文件\n", files.len()));
    git(&p, &add_args).map_err(|e| format!("{}\n{}", log, e))?;

    log.push_str(&format!("$ git commit -m \"{}\"\n", message.trim()));
    match git(&p, &["commit", "-m", message.trim()]) {
        Ok(out) => log.push_str(out.trim()),
        Err(e) => return Err(format!("{}\n{}", log, e)),
    }
    if push {
        log.push_str("\n$ git push\n");
        match git(&p, &["push"]) {
            Ok(out) => {
                log.push_str(out.trim());
                log.push_str("\n✓ 已推送到 GitHub");
            }
            Err(e) => {
                return Err(format!(
                    "{}\n推送被拒或失败（未使用强制推送）：\n{}",
                    log, e
                ))
            }
        }
    } else {
        log.push_str("\n✓ 已提交到本地，尚未推送");
    }
    Ok(log)
}

#[tauri::command]
fn push_repo(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.join(".git").exists() {
        return Err("不是 Git 仓库".to_string());
    }
    match git(&p, &["push"]) {
        Ok(out) => Ok(format!("$ git push\n{}\n✓ 已推送到 GitHub", out.trim())),
        Err(e) => Err(format!("$ git push\n推送被拒或失败（未使用强制推送）：\n{}", e)),
    }
}

#[tauri::command]
fn clone_repo(clone_url: String, root: String, name: String) -> Result<String, String> {
    if name.is_empty()
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        return Err("仓库名不合法".to_string());
    }
    let dest = PathBuf::from(&root).join(&name);
    if dest.join(".git").exists() {
        return Ok(format!("↷ {} 本地已存在，跳过克隆", dest.display()));
    }
    if dest.exists() {
        let empty = fs::read_dir(&dest).map(|mut d| d.next().is_none()).unwrap_or(false);
        if !empty {
            return Err(format!("目标文件夹已存在且非空：{}", dest.display()));
        }
    }
    let out = run_cmd(
        "git",
        &["clone", &clone_url, dest.to_str().unwrap_or("")],
        None,
    )?;
    Ok(format!(
        "$ git clone {}\n{}\n✓ 已克隆到 {}",
        clone_url,
        out.trim(),
        dest.display()
    ))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            set_token,
            clear_token,
            check_git,
            fetch_repos,
            scan_local,
            link_check,
            repo_changes,
            file_diff,
            commit_repo,
            push_repo,
            clone_repo
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
