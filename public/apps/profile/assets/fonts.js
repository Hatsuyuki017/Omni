/* fonts.js — typographic plans, one set per script.
 *
 * Ported from Hatsuyuki017/Stylish-Calendar (js/fonts.js), keeping only its
 * Latin (English) and 简体中文 plans. The plans, their stacks and their notes
 * are the calendar's own. The one change is in the Google Fonts requests: this
 * page sets research titles in italic and the name at weight 700, so the Latin
 * faces also fetch their italic and 700 cuts where the family has them,
 * instead of leaving the browser to fake them.
 *
 * A language does not just need its words translated; it needs a face that
 * belongs to its own written tradition. Each plan names a real one (Song-
 * dynasty woodblock, the regular brush hand, Garamond's romans, the Swiss
 * grotesques) and supplies a full stack for display, body and data.
 *
 * Latin glyphs always come from the Latin face named in the plan, and CJK
 * glyphs from the CJK face, so a page that mixes "Applied Mathematics" with
 * 应用数学 stays in one voice.
 *
 * Web fonts are fetched only when a plan is actually used: `apply` rewrites a
 * single <link>, and the chooser loads every plan for the current script in
 * one go so the specimens render truthfully.
 */
(function (window) {
  'use strict';

  var GF = 'https://fonts.googleapis.com/css2?';

  /* Shared fallbacks. The CJK tails are only ever reached by CJK codepoints. */
  var SC = "'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei'";
  var MONO = "ui-monospace, 'SF Mono', Menlo, monospace";

  var F = {
    fraunces: 'Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;0,9..144,700;1,9..144,400',
    spectral: 'Spectral:ital,wght@0,300;0,400;0,500;0,600;1,400',
    plexMono: 'IBM+Plex+Mono:wght@400;500;600',
    playfair: 'Playfair+Display:ital,wght@0,400;0,600;0,700;1,400',
    lora: 'Lora:ital,wght@0,400;0,500;0,600;0,700;1,400',
    garamond: 'EB+Garamond:ital,wght@0,400;0,500;0,600;0,700;1,400',
    cutive: 'Cutive+Mono',
    bricolage: 'Bricolage+Grotesque:opsz,wght@12..96,400;12..96,600;12..96,700',
    workSans: 'Work+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400',
    notoSerifSC: 'Noto+Serif+SC:wght@400;600;700',
    notoSansSC: 'Noto+Sans+SC:wght@300;400;500;700',
    zcool: 'ZCOOL+XiaoWei',
    maShan: 'Ma+Shan+Zheng',
    wenkai: 'LXGW+WenKai+TC'
  };

  var PLANS = {

    /* ---------------- Latin: English ---------------- */
    latin: [
      { id: 'ledger', name: 'Ledger', note: 'Tufte-style editorial — an optical-size serif over a screen-tuned book face.',
        families: [F.fraunces, F.spectral, F.plexMono],
        display: "'Fraunces', 'Iowan Old Style', Georgia, serif",
        body: "'Spectral', Georgia, 'Iowan Old Style', serif",
        mono: "'IBM Plex Mono', " + MONO },

      { id: 'didone', name: 'Didone', note: 'The high-contrast moderns of Bodoni and Didot, c. 1790.',
        families: [F.playfair, F.lora, F.plexMono],
        display: "'Playfair Display', Didot, 'Bodoni 72', Georgia, serif",
        body: "'Lora', Georgia, serif",
        mono: "'IBM Plex Mono', " + MONO },

      { id: 'renaissance', name: 'Renaissance', note: 'After Claude Garamont’s French romans of the 1540s.',
        families: [F.garamond, F.cutive],
        display: "'EB Garamond', 'Adobe Garamond Pro', Garamond, serif",
        body: "'EB Garamond', Garamond, Georgia, serif",
        mono: "'Cutive Mono', " + MONO },

      { id: 'grotesque', name: 'Grotesque', note: 'The Swiss grotesque lineage of Akzidenz and Helvetica, recut.',
        families: [F.bricolage, F.workSans, F.plexMono],
        display: "'Bricolage Grotesque', 'Helvetica Neue', Arial, sans-serif",
        body: "'Work Sans', 'Helvetica Neue', Arial, sans-serif",
        mono: "'IBM Plex Mono', " + MONO }
    ],

    /* ---------------- 简体中文 ---------------- */
    'zh-Hans': [
      { id: 'song', name: '宋体', note: '承宋代刻本传统，横细竖粗，是书籍正文的标准字形。',
        families: [F.notoSerifSC, F.spectral, F.fraunces, F.plexMono],
        display: "'Fraunces', 'Noto Serif SC', " + SC + ", serif",
        body: "'Spectral', 'Noto Serif SC', " + SC + ", serif",
        mono: "'IBM Plex Mono', 'Noto Serif SC', " + MONO },

      { id: 'kai', name: '楷体', note: '楷书笔意，起收有锋，取法钟繇、王羲之一路的正书。',
        families: [F.wenkai, F.zcool, F.garamond],
        display: "'EB Garamond', 'ZCOOL XiaoWei', 'LXGW WenKai TC', 'Kaiti SC', STKaiti, serif",
        body: "'EB Garamond', 'LXGW WenKai TC', 'Kaiti SC', STKaiti, " + SC + ", serif",
        mono: "'LXGW WenKai TC', 'Kaiti SC', " + MONO },

      { id: 'hei', name: '黑体', note: '现代无衬线，笔画等粗，清晰醒目，宜于屏幕。',
        families: [F.notoSansSC, F.workSans, F.plexMono],
        display: "'Work Sans', 'Noto Sans SC', " + SC + ", sans-serif",
        body: "'Work Sans', 'Noto Sans SC', " + SC + ", sans-serif",
        mono: "'IBM Plex Mono', 'Noto Sans SC', " + MONO },

      { id: 'brush', name: '书法', note: '标题取行书笔法，正文仍用宋体，动静相济。',
        families: [F.maShan, F.notoSerifSC, F.spectral, F.fraunces, F.plexMono],
        display: "'Ma Shan Zheng', 'Fraunces', 'Noto Serif SC', cursive, serif",
        body: "'Spectral', 'Noto Serif SC', " + SC + ", serif",
        mono: "'IBM Plex Mono', 'Noto Serif SC', " + MONO }
    ]
  };

  // Keep the current homepage typography available alongside the original combinations.
  function homepage(name, note) {
    return { id: 'homepage', name: name, note: note, families: [],
      display: 'Display, Georgia, serif', body: 'Outfit, system-ui, sans-serif', mono: 'JetBrains, monospace' };
  }
  PLANS.latin.unshift(homepage('Homepage', 'DM Serif Display, Outfit and JetBrains Mono.'));
  PLANS['zh-Hans'].unshift(homepage('主页原版', 'DM Serif Display、Outfit 与 JetBrains Mono，中文使用系统字体。'));

  /* A line for the specimens. The Chinese one opens Wang Xizhi's Orchid
     Pavilion Preface, with Latin and figures alongside so the pairing in
     each plan is visible. */
  var SPECIMEN = {
    latin: 'Aa Bb Qq 123',
    'zh-Hans': '永和九年 Aa 123'
  };

  /* This page's two languages, by the codes its ZH/EN switch uses. */
  var SCRIPT = { en: 'latin', zh: 'zh-Hans' };

  /** Which plan set a language draws on. */
  function scriptFor(lang) {
    return SCRIPT[lang] || (PLANS[lang] ? lang : 'latin');
  }

  function specimen(lang) { return SPECIMEN[scriptFor(lang)]; }

  function plansFor(lang) { return PLANS[scriptFor(lang)]; }

  function plan(lang, id) {
    var list = plansFor(lang);
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0];
  }

  function url(families) {
    var seen = Object.create(null), parts = [];
    families.forEach(function (f) {
      if (seen[f]) return;
      seen[f] = 1;
      parts.push('family=' + f);
    });
    return GF + parts.join('&') + '&display=swap';
  }

  function linkTag(id) {
    var el = document.getElementById(id);
    if (!el) {
      el = document.createElement('link');
      el.id = id;
      el.rel = 'stylesheet';
      document.head.appendChild(el);
    }
    return el;
  }

  /** Put a plan on the page. Returns the plan actually applied. */
  function apply(lang, id) {
    var p = plan(lang, id);
    var link = linkTag('fontPlan');
    if (p.families.length) {
      var href = url(p.families);
      if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    } else {
      link.removeAttribute('href');
    }

    var s = document.documentElement.style;
    s.setProperty('--display', p.display);
    s.setProperty('--body-font', p.body);
    s.setProperty('--mono', p.mono);
    // Fraunces' optical-size and "wonk" settings are meaningless on any other
    // face, so only ask for them when Fraunces is the one being drawn.
    s.setProperty('--display-vf', /Fraunces/.test(p.display) ? "'SOFT' 30, 'WONK' 1, 'opsz' 90" : 'normal');
    return p;
  }

  /** Preload every plan for a script, so the specimens are honest. */
  function preloadAll(lang) {
    var all = [];
    plansFor(lang).forEach(function (p) { all = all.concat(p.families); });
    linkTag('fontSpecimens').setAttribute('href', url(all));
  }

  /* ---------- the plan each language remembers (Stylish-Calendar keeps
     settings.fonts[lang]; this page keeps the same map in localStorage) ---------- */
  var KEY = 'fonts';
  function chosen() {
    try { return JSON.parse(window.localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function choose(lang, id) {
    var all = chosen();
    all[lang] = id;
    try { window.localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* storage unavailable */ }
    return apply(lang, id);
  }
  /** Put the plan this language remembers on the page. */
  function applyFor(lang) { return apply(lang, chosen()[lang]); }

  window.Fonts = {
    PLANS: PLANS, scriptFor: scriptFor, plansFor: plansFor, specimen: specimen,
    plan: plan, apply: apply, preloadAll: preloadAll,
    chosen: chosen, choose: choose, applyFor: applyFor
  };
})(window);
