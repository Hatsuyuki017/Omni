/* Imported banks live in their own account document, separate from practice backups. */
(function (root) {
  'use strict';
  const QL = root.QL, {catalog, validation, ui} = QL;
  const key = 'quiz-ledger.banks.v1', semester = 'local-banks';
  const tr = (zh,en) => QL.lang === 'zh' ? zh : en;
  const storage = () => root.parent.omniStorage || root.localStorage;
  const library = {id:semester,label:{zh:'我的题库',en:'My banks'},courses:[]};
  let banks = [], source = null, warning = '';

  function prepare(input) {
    const info = validation.offering(input?.course);
    const raw = validation.publishable(input, info.school);
    if (catalog.courses[raw.id]) {
      throw Error(tr('题库 ID 已存在，请更换 ID 后再导入。','This bank ID is already in use. Choose a different ID.'));
    }
    const entry = {id:raw.id, code:raw.course.code, title:info.title, semester, local:true,
      slot:library.courses.length % 5 + 1};
    const bank = catalog.normalise(raw,entry);
    return {raw,entry,bank};
  }

  function mount({entry,bank}) {
    if (!library.courses.length) catalog.semesters.push(library);
    library.courses.push(entry);
    catalog.courses[entry.id] = entry;
    catalog.banks[entry.id] = bank;
  }

  function restore() {
    try {
      source = storage().getItem(key);
      const list = source === null ? [] : JSON.parse(source);
      if (!Array.isArray(list)) throw Error('invalid_document');
      banks = list;
      for (const raw of banks) mount(prepare(raw));
    } catch {
      warning = tr('无法完整读取已导入的题库。请刷新后重试，原文件已保留。',
        'Some banks could not be restored. Reload to retry. Your saved data has been kept.');
    }
  }

  function write(next) {
    if (warning) throw Error(warning);
    const target = storage(), body = JSON.stringify(next);
    if (target.getItem(key) !== source) {
      throw Error(tr('其他窗口已修改题库，请刷新页面。','Another window changed your banks. Reload this page.'));
    }
    // The local server accepts a maximum of 16 MiB per JSON request.
    if (root.parent.omniStorage && new Blob([JSON.stringify({[key]:{body,version:0}})]).size > 16*1024*1024) {
      throw Error(tr('题库总量超过本机服务的保存上限。','Your banks exceed the local server storage limit.'));
    }
    target.setItem(key,body);
    banks = next;
    source = body;
  }

  function select(id) {
    ui.semester = catalog.courses[id].semester;
    ui.selected = [id];
    ui.scourse = ui.wcourse = ui.hcourse = 'all';
    Object.assign(ui.setup,{scope:'all',types:null,tags:null,difficulty:null});
    QL.store.setPref('semester',ui.semester);
    QL.store.setPref('selected',ui.selected);
    QL.store.setPref('setup',ui.setup);
  }

  function controls() {
    // Wait for the initial catalog render so it cannot replace an open file picker.
    if (!QL.app?.isReady()) return '';
    return '<button type="button" class="btn btn--sm" data-act="choose-bank">' +
      tr('导入题库 JSON','Import bank JSON') + '</button><input id="bankFile" type="file" accept=".json,application/json" hidden>';
  }

  function details() {
    if (warning) return '<p class="fb fb--bad" role="alert">' + QL.esc(warning) + '</p>';
    if (ui.semester !== semester) return '';
    return '<details class="local-banks"><summary>' + tr('管理已导入的题库','Manage imported banks') +
      '</summary>' + banks.map(({id,course}) => '<div class="row"><span>' +
        QL.esc(course.title + ' · ' + id) + '</span><button type="button" class="btn btn--sm btn--danger" data-act="remove-bank" data-arg="' +
        QL.esc(id) + '">' + tr('移除','Remove') + '</button></div>').join('') + '</details>';
  }

  function metadata(course) {
    return QL.esc(course.scope === 'general' ? [tr('通用题库','General'),course.year].filter(Boolean).join(' · ')
      : course.institution + ' · ' + course.term) + ' · ';
  }

  function wire({actions,ask,render,toast}) {
    const error = e => toast(e.name === 'QuotaExceededError' ?
      tr('浏览器空间不足，题库未保存。','Browser storage is full. The bank was not saved.') : e.message,true);
    actions['choose-bank'] = () => document.getElementById('bankFile').click();
    document.addEventListener('change',async event => {
      const input = event.target;
      if (input.id !== 'bankFile' || !input.files?.length) return;
      const file = input.files[0];
      input.value = '';
      try {
        if (file.size > validation.limit) throw Error(tr('单个题库不能超过 2 MiB。','Each bank must be at most 2 MiB.'));
        const text = await file.text();
        let raw;
        try { raw = JSON.parse(text); }
        catch { throw Error(tr('无法解析题库，请检查 JSON 文件。','Check the JSON syntax in the selected file.')); }
        const item = prepare(raw);
        write([...banks,item.raw]);
        mount(item);
        select(item.entry.id);
        render();
        toast(tr('已导入并选中题库，可开始练习。','Bank imported and selected for practice.'));
      } catch (e) { error(e); }
    });
    actions['remove-bank'] = async id => {
      if (!catalog.courses[id]?.local) return;
      if (QL.quiz.round?.courses.includes(id)) {
        toast(tr('当前练习使用此题库，请先交卷以保留作答。','Submit the current round before removing this bank.'),true);
        return;
      }
      if (!await ask(tr('确认移除题库「','Remove “') + catalog.courses[id].title +
        tr('」吗？历史、笔记和统计会保留。','”? Your history, notes and statistics will be kept.'))) return;
      try {
        write(banks.filter(b => b.id !== id));
        delete catalog.courses[id];
        delete catalog.banks[id];
        delete ui.setup.units[id];
        library.courses = library.courses.filter(c => c.id !== id);
        if (!library.courses.length) catalog.semesters = catalog.semesters.filter(s => s !== library);
        const term = library.courses.length ? library : catalog.semester(catalog.defaultSemester);
        select(ui.selected.find(c => c !== id) || term.courses[0].id);
        await catalog.loadMany(term.courses.map(c => c.id));
        render();
        toast(tr('已移除题库，作答记录已保留。','Bank removed. Practice history retained.'));
      } catch (e) { error(e); }
    };
  }

  QL.localBanks = {restore,select,controls,details,metadata,wire};
})(window);
