// Blog uses the same Markdown renderer, KaTeX and paper styles as Quiz Ledger.
// Drafts are separate so reopening a post never replaces its last saved text.
const KEY = 'omni.blog.v1';

function parseBook(text) {
  const book = JSON.parse(text);
  const validText = p => typeof p?.title === 'string' && typeof p.body === 'string';
  const validPost = p => validText(p) && p.title.trim() && p.body.trim() &&
    typeof p.id === 'string' && /^[a-z0-9-]{1,80}$/i.test(p.id) && p.id !== 'new' &&
    typeof p.updated === 'string' && new Date(p.updated).toISOString() === p.updated;
  if (book?.app !== 'omni-blog' || book.version !== 1 || !Array.isArray(book.posts) ||
      !book.posts.every(validPost) || !Array.isArray(book.drafts)) throw new Error('Invalid blog backup');
  const ids = new Set(book.posts.map(p => p.id));
  if (ids.size !== book.posts.length || !book.drafts.every(d => validText(d) && (d.id === 'new' || ids.has(d.id))) ||
      new Set(book.drafts.map(d => d.id)).size !== book.drafts.length) throw new Error('Invalid draft or duplicate ID');
  return book;
}

function readBook(raw) {
  return raw === null ? { app: 'omni-blog', version: 1, posts: [], drafts: [] } : parseBook(raw);
}

const newestFirst = (a, b) => b.updated.localeCompare(a.updated);

export function listPosts() {
  try {
    return readBook((window.omniStorage || localStorage).getItem(KEY)).posts.sort(newestFirst)
      .map(({ id, title, updated }) => ({ id, title, updated }));
  } catch {
    // Don't break the overview if storage has been disabled. The Blog shows the error.
    return [];
  }
}

function download(name, content, type) {
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function renderBlog(container, { lang = 'zh', id = '', adapter = null }) {
  const storage = adapter || window.omniStorage || localStorage;
  const ROOT = adapter?.root || '#/learning/blog';
  const t = (zh, en) => lang === 'en' ? en : zh;
  const h = window.QL.esc;
  const root = document.createElement('div');
  root.className = 'pad stack blog';
  container.replaceChildren(root);
  container.scrollTop = 0;
  const find = selector => root.querySelector(selector);
  const back = `<a class="btn btn--ghost" href="${ROOT}">← ${t('文章列表', 'All posts')}</a>`;
  const date = value => new Date(value).toLocaleDateString(lang === 'en' ? 'en-AU' : 'zh-CN', {
    year: 'numeric', month: 'short', day: 'numeric'
  });

  let book, snapshot;
  try {
    snapshot = storage.getItem(KEY);
    book = readBook(snapshot);
  } catch {
    root.innerHTML = `<p class="fb fb--bad" role="alert">${t('无法读取 Blog，请检查浏览器的网站存储权限和本地数据。', 'Could not read Blog. Check your browser storage permissions and local data.')}</p>`;
    return;
  }

  function notice(text, error = false) {
    const el = find('[role="status"]');
    el.className = error ? 'fb fb--bad' : 'panel__note';
    el.textContent = text;
    el.hidden = !text;
  }

  function write(next) {
    try {
      if (storage.getItem(KEY) !== snapshot) {
        notice(t('其他窗口已修改 Blog。请先复制未保存的文字，再刷新页面。', 'Blog changed in another window. Copy any unsaved text before refreshing.'), true);
        return false;
      }
      const raw = JSON.stringify(next);
      storage.setItem(KEY, raw);
      snapshot = raw;
      book = next;
      return true;
    } catch {
      notice(t('保存失败，请复制未保存的文字并检查浏览器的存储空间。', 'Could not save. Copy your unsaved text and check browser storage.'), true);
      return false;
    }
  }

  function confirmChange(message, action, proceed) {
    const dialog = document.createElement('dialog');
    dialog.className = 'sheet';
    dialog.setAttribute('aria-labelledby', 'blog-question');
    dialog.innerHTML = `<form class="sheet__form" method="dialog">
      <p class="sheet__body" id="blog-question">${h(message)}</p>
      <footer class="sheet__foot"><span class="spacer"></span>
        <button autofocus class="btn btn--ghost" value="cancel">${t('取消', 'Cancel')}</button>
        <button class="btn btn--solid" value="yes">${action}</button>
      </footer></form>`;
    root.append(dialog);
    dialog.onclose = () => {
      dialog.remove();
      if (dialog.returnValue === 'yes') proceed();
    };
    dialog.showModal();
  }

  function showList() {
    const drafts = new Set(book.drafts.map(d => d.id));
    const posts = book.posts.slice().sort(newestFirst);
    const rows = posts.map(p => `<a class="blog-item" href="${ROOT}/${p.id}">
        <span>${h(p.title)} ${drafts.has(p.id) ? `<span class="tag">${t('有草稿', 'Draft')}</span>` : ''}</span>
        <time class="panel__note" datetime="${p.updated}">${date(p.updated)}</time></a>`).join('');
    root.innerHTML = `<section class="panel">
      <header class="panel__head"><h3 class="panel__title">${t('文章', 'Posts')}</h3>
        <a class="btn btn--solid" href="${ROOT}/new">${drafts.has('new') ? t('继续草稿', 'Resume draft') : t('＋ 写文章', '+ Write a post')}</a>
      </header>
      ${rows || `<div class="empty"><p>${t('还没有保存的文章。', 'No saved posts yet.')}</p></div>`}
      <footer class="qnav">
        <span class="panel__note">${adapter ? h(adapter.note) : window.omniStorage ? t('文章和草稿保存在本机账户中。','Posts and drafts are stored in your local account.') : t('文章和草稿仅保存在当前浏览器中。', 'Posts and drafts are stored in this browser only.')}</span>
        <span class="spacer"></span>
        <button class="btn btn--sm" type="button" data-export ${posts.length || drafts.size ? '' : 'disabled'}>${t('导出备份', 'Export backup')}</button>
        <button class="btn btn--sm" type="button" data-import>${t('导入备份', 'Import backup')}</button>
        <input type="file" accept=".json,application/json" hidden>
      </footer><p role="status" hidden></p>
    </section>`;
    find('[data-export]').onclick = () => download('omni-blog.json', JSON.stringify(book, null, 2), 'application/json');
    const file = find('input');
    find('[data-import]').onclick = () => file.click();
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      file.value = '';
      let incoming;
      try {
        incoming = parseBook(await selected.text());
      } catch {
        notice(t('文件不是有效的 Omni Blog 备份。', 'This file is not a valid Omni Blog backup.'), true);
        return;
      }
      if (!root.isConnected) return;
      const ids = new Set(posts.map(p => p.id));
      const added = incoming.posts.filter(p => !ids.has(p.id));
      const extra = incoming.drafts.filter(d => !drafts.has(d.id));
      if (!added.length && !extra.length) {
        notice(t('没有可新增的文章或草稿。', 'No new posts or drafts to add.'));
        return;
      }
      confirmChange(t(`导入 ${added.length} 篇文章和 ${extra.length} 份草稿？已存在的文章和草稿将保留。`,
        `Import ${added.length} posts and ${extra.length} drafts? Existing posts and drafts will be kept.`),
      t('导入', 'Import'), () => {
        if (write({ ...book, posts: posts.concat(added), drafts: book.drafts.concat(extra) })) {
          showList();
          notice(t('已导入备份。', 'Backup imported.'));
        }
      });
    };
  }

  if (!id) return showList();
  const post = book.posts.find(p => p.id === id);
  if (id !== 'new' && !post) {
    root.innerHTML = `<div class="row">${back} <p>${t('没有找到这篇文章。', 'This post could not be found.')}</p></div>`;
    return;
  }

  const draft = () => book.drafts.find(d => d.id === id);
  const otherDrafts = () => book.drafts.filter(d => d.id !== id);
  const remove = t('删除', 'Delete');

  function readPost() {
    root.innerHTML = `<div class="row">${back}<span class="spacer"></span>
        <button class="btn btn--danger" data-delete>${remove}</button>
        <button class="btn" data-md>${t('下载 Markdown', 'Download Markdown')}</button>
        <button class="btn btn--solid" data-edit>${draft() ? t('继续编辑草稿', 'Resume draft') : t('编辑', 'Edit')}</button></div>
      <p role="status" hidden></p>
      <article class="panel"><header class="panel__head">
        <h3 class="panel__title">${h(post.title)}</h3>
        <time class="panel__note" datetime="${post.updated}">${date(post.updated)}</time>
      </header><div class="notes__view rich"></div></article>`;
    find('.notes__view').innerHTML = window.QL.md(post.body);
    find('[data-md]').onclick = () => download(post.title.slice(0, 80).replace(/[\\/:*?"<>|]/g, '_') + '.md',
      '# ' + post.title + '\n\n' + post.body + '\n', 'text/markdown');
    find('[data-edit]').onclick = edit;
    find('[data-delete]').onclick = () => confirmChange(t(`删除《${post.title}》及其草稿？`, `Delete “${post.title}” and its draft?`), remove, () => {
      if (write({ ...book, posts: book.posts.filter(p => p.id !== id), drafts: otherDrafts() })) location.hash = ROOT;
    });
  }

  function edit() {
    const initial = draft() || post;
    const discard = t('放弃草稿', 'Discard draft');
    root.innerHTML = `<form class="panel notes">
      <header class="panel__head"><h3 class="panel__title">${post ? t('编辑文章', 'Edit post') : t('写文章', 'Write a post')}</h3>
        <span class="panel__note" role="status">${draft() ? t('已恢复草稿', 'Draft restored') : ''}</span>
      </header>
      <input type="text" name="title" required aria-label="${t('标题', 'Title')}" placeholder="${t('标题', 'Title')}">
      <textarea rows="12" required aria-label="${t('正文', 'Body')}" placeholder="${t('正文，支持 Markdown 和 LaTeX 公式', 'Write in Markdown with LaTeX math')}"></textarea>
      <div class="row">${back}
        <button class="btn btn--ghost" type="button" data-discard>${discard}</button><span class="spacer"></span>
        <button class="btn btn--solid" type="submit">${t('保存文章', 'Save post')}</button>
      </div>
      <section data-preview-area><div class="eyebrow">${t('预览', 'Preview')}</div><div class="notes__view rich"></div></section>
    </form>`;
    const title = find('input'), body = find('textarea'), form = find('form');
    title.value = initial?.title || '';
    body.value = initial?.body || '';
    function preview() {
      find('[data-preview-area]').hidden = !body.value.trim();
      find('.notes__view').innerHTML = window.QL.md(body.value);
    }
    preview();
    if (post) body.focus();
    else title.focus();
    let timer;
    form.oninput = event => {
      event.target.setCustomValidity('');
      const drafts = otherDrafts();
      const changed = title.value !== (post?.title || '') || body.value !== (post?.body || '');
      if (changed) drafts.push({ id, title: title.value, body: body.value });
      if (write({ ...book, drafts })) notice(changed ? (adapter ? t('草稿已更新','Draft updated') : t('草稿已自动保存', 'Draft saved')) : '');
      clearTimeout(timer);
      timer = setTimeout(() => { if (form.isConnected) preview(); }, 120);
    };
    find('[data-discard]').onclick = () => {
      const leave = () => post ? readPost() : location.hash = ROOT;
      if (!draft()) return leave();
      confirmChange(t('放弃本次编辑的内容？', 'Discard your unsaved edits?'), discard, () => {
        if (write({ ...book, drafts: otherDrafts() })) leave();
      });
    };
    form.onsubmit = event => {
      event.preventDefault();
      for (const field of [title, body]) {
        if (!field.value.trim()) {
          field.setCustomValidity(t('请填写此项。', 'This field is required.'));
          field.reportValidity();
          return;
        }
      }
      const saved = { id: post?.id || crypto.randomUUID(), title: title.value.trim(),
        body: body.value, updated: new Date().toISOString() };
      const posts = [saved, ...book.posts.filter(p => p.id !== id)];
      if (!write({ ...book, posts, drafts: otherDrafts() })) return;
      if (post) renderBlog(container, { lang, id, adapter });
      else location.hash = ROOT + '/' + saved.id;
    };
  }

  if (post) readPost();
  else edit();
}
