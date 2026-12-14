"""Prepare a staged Quiz + Omni browser bundle for the invitation-only test site."""
from pathlib import Path


NOTICE = """<div class="test-strip" lang="zh-CN">
  <strong>测试环境 · 仅使用模拟数据</strong>
  <a href="/__gate/logout">退出测试站</a>
</div>"""

STYLE = """
/* The strip occupies its own row. Neither the desktop scroll panes nor the
   mobile navigation should be obscured when the text wraps or is enlarged. */
.test-strip {
  position:sticky; top:0; z-index:6; display:flex; flex-wrap:wrap;
  align-items:center; justify-content:space-between; gap:0 12px;
  padding:0 clamp(12px,2.4vw,28px); border-bottom:1px solid #dfab50;
  color:#472907; background:#ffe3a6;
  font:500 .84rem/1.45 system-ui,sans-serif; letter-spacing:.025em;
}
.test-strip strong { display:flex; align-items:center; gap:9px; padding:7px 0; }
.test-strip strong::before {
  content:""; width:.5rem; height:.5rem; border-radius:50%;
  background:#97430c; box-shadow:0 0 0 3px #97430c20; flex:none;
}
.test-strip a {
  display:inline-flex; align-items:center; min-height:38px; margin-left:auto;
  text-decoration:underline; text-underline-offset:3px;
}
.test-strip a:focus-visible { outline-color:currentColor; outline-offset:0; }
@media (min-width:861px) {
  body { display:grid; grid-template-rows:auto minmax(0,1fr); grid-template-columns:minmax(0,1fr); }
}
@media (max-width:860px) {
  html { scroll-padding-top:3rem; }
  .test-strip { font-size:.78rem; letter-spacing:0; }
  .test-strip a { min-height:44px; }
}
"""


class _Source:
    """Apply anchored edits once. A changed upstream layout must stop packaging."""

    def __init__(self, root: Path, name: str):
        self.path = root / name
        if self.path.resolve() != self.path or not self.path.is_file():
            raise ValueError(f"Expected a staged file at {name}")
        self.text = self.path.read_text(encoding="utf-8")

    def edit(self, start: str, new: str = "", *, until: str = ""):
        if self.text.count(start) != 1:
            raise ValueError(f"{self.path.name}: expected one occurrence of {start!r}")
        before, _, after = self.text.partition(start)
        if until:
            if until not in after:
                raise ValueError(f"{self.path.name}: missing end marker {until!r}")
            after = after[after.index(until):]
        self.text = before + new + after


def _account(js):
    # No public feed or login fallback to a different origin, even on a stale host.
    js.edit("  let enabled = hosted;", "  const enabled = hosted;\n", until="  const $ =")
    js.edit("credentials:open ? 'omit' : 'same-origin'", "credentials:'same-origin'")
    js.edit("open && !hosted && cfg.publicOrigin ? cfg.publicOrigin : origin", "location.origin")
    if "  function accountLink(issue)" in js.text:
        js.edit("  function accountLink(issue)", "  const accountLink = () => '#account';\n",
                until="  const loginLink =")
    else:
        js.edit("${!hosted && enabled ? h(origin)+'/' : ''}")
        js.edit("!hosted && enabled ? origin+'/#account' : '#account'", "'#account'")
    js.edit("    const guide =", until="    return panel(title,")
    js.edit("enabled ? loginLink() : guide", "enabled ? loginLink() : ''")
    js.edit("    const right = (hosted ? (QL.omni ?",
            """    const right = `<a class="btn btn--ghost" href="#overview">${tr('返回总览','Overview')}</a>`+
""", until="      (user ? btn('logout'")
    js.edit("replaceState(null,'','/#account')", "replaceState(null,'','/omni/#account')")
    js.edit("        if (!hosted) { location.assign(", until="        try { root.sessionStorage.setItem")
    js.edit("        if (enabled && !hosted) location.assign(", "        ", until="go('account');")

    # Strip actions as well as fields. Preserve normal login, logout and owner MFA.
    js.edit("  const codeField =", until="  function form(")
    js.edit("  function emailTools()", until="  function reportLink(")
    js.edit("+btn('email',", until="+\n        (user.owner?")
    js.edit("+\n          field('email',", until=" : ''}")
    js.edit("资料用于账户管理，仅本人和项目拥有者可查看。绑定并验证邮箱后才能找回密码。",
            "请使用虚构资料和专用测试密码。")
    js.edit("Only you and the owner can access your profile. Verify your email to enable password recovery.",
            "Use fictional details and a password reserved for testing.")
    js.edit("${!register?btn('forgot',", until='<span class="account-error" id="authError"')
    js.edit(",[tr('邮箱','Email'),user.email || '—']")
    js.edit("    // Omni loads the owner's Outlook settings", until="    document.addEventListener('submit',e=>")
    js.edit("    on('email',", until="    function changedSession()")
    js.edit("Quiz Ledger 和 Omni 共用账号。注销将永久删除", "注销测试账号将永久删除本站的")
    js.edit("、Outlook 授权和邮件摘要，并退出所有设备。", "、科研资料及附件，并在所有设备退出测试账号。请先在科研管理页备份资料。")
    js.edit("your shared Quiz Ledger and Omni account", "your test account")
    js.edit("conference notes, Outlook connection and mail summaries", "conference notes, research documents and attachments")


def _workspace(js):
    # Remove Overview/Account panels, OAuth callbacks, timers and event handlers.
    js.edit("  const outside=", until="  function paths()")
    js.edit("  const outlookHosts=", until="  function stage(name)")
    js.edit("${outside('https://outlook.office.com", until="\n")
    js.edit("    mountMail(root.querySelector('.om-panels'),true);\n")
    js.edit("    closeMail();\n")
    js.edit("        const message=mailCallback();", until="        const anchor=host.querySelector(")
    js.edit("        mountMail(anchor,false);\n")
    js.edit("Omni 与 Quiz Ledger 共用账号、密码、UID 和练习进度。", "测试账号和练习进度仅在本站使用。")
    js.edit("Omni and Quiz Ledger share your account, password, UID and practice history.",
            "Your test account and practice history stay on this site.")
    js.edit("document.title=QL.t('nav.'+name)", "document.title='[测试] '+QL.t('nav.'+name)")
    # A saved homepage can exercise the feature without leaving the Omni test site.
    js.edit("    const {hostname} = new URL(value);", """    const {hostname, origin, pathname} = new URL(value);
    if (origin !== location.origin || pathname !== '/omni/') return false;""")
    js.edit('placeholder="https://example.com"', 'placeholder="${location.origin}/omni/#overview"')
    js.edit("请输入以 https:// 或 http:// 开头且不含用户名或密码的完整网址。", "请填写本站 /omni/ 页面的完整网址。")
    js.edit("Enter a full https:// or http:// URL without a username or password.",
            "Enter the full URL of a page under /omni/ on this test site.")


def prepare_ui(root: Path):
    """Modify only the extracted browser files, after cloud/build.py has run."""
    root = root.resolve()
    if (root / ".git").exists():
        raise ValueError("Expected an extracted package, not a Git checkout")
    page, css, app, account, config, views, markdown = files = [
        _Source(root, name) for name in (
            "index.html", "server/omni/omni.css", "server/omni/omni.js",
            "js/community.js", "js/config.js", "js/views.js", "js/md.js"
        )
    ]
    page.edit('<div class="shell">', NOTICE + '\n<div class="shell">')
    css.edit(".om-mail-entry { display:grid;", until=".om-panels { display:grid;")
    css.edit("  .om-mail-entry { grid-template-columns:", until="  .om-day { flex-direction:")
    css.text += STYLE
    _workspace(app)
    _account(account)
    # The server injects the live config. A raw static copy must also stay offline.
    config.text = "window.QL_CONFIG = {};\n"
    # The 11-type editor moved the prompt out of views.js into templates.js.
    prompts = views
    if (root / "js/templates.js").exists():
        prompts = _Source(root, "js/templates.js")
        files.append(prompts)
    prompts.edit("  // Keep the public URLs", "  var bankSite = location.origin + '/omni/';\n",
                 until="  function promptLink(")
    if (root / "js/entry.js").exists():
        # The test host has no alternate account domain to probe.
        entry = _Source(root, "js/entry.js")
        entry.text = "document.querySelector('a[data-primary]')?.setAttribute('href','/omni/#account');\n"
        files.append(entry)
    if (root / "js/rankings.js").exists():
        rankings = _Source(root, "js/rankings.js")
        rankings.edit("(hosted ? '#account' : s.origin + '/#account')", "'#account'")
        rankings.edit("真实账号的服务器判分成绩", "测试账号的服务器判分成绩")
        rankings.edit("Server-graded results of real accounts", "Server-graded results of test accounts")
        files.append(rankings)
    # Keep user-provided Markdown link labels, without turning them into exit links.
    markdown.edit("        return /^(https?", "        return label;", until="\n")

    # Inspect new browser modules as well, without rewriting their source.
    edited = {source.path for source in files}
    scripts = [_Source(root, str(p.relative_to(root))) for p in (root / "js").glob("*.js")
               if p not in edited]
    for source in files + scripts:
        for token in ("hatsuyuki.app", ".onrender.com", "github.com/", "cfg.pages", "'/#home'", "'/#account'",
                      "outlook.", "Outlook", "microsoftonline.com", "request('mail'", "request('email/",
                      "request('reset/", "mountMail(", "mailCallback(", "closeMail("):
            if token in source.text:
                raise ValueError(f"{source.path.name}: unexpected browser reference {token!r}")
    for source in files:
        source.path.write_text(source.text, encoding="utf-8")
