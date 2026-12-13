// Source pigments and SVGs are preserved in palettes.js. Derive UI colours per palette.
const themePicker = (() => {
  const root = document.documentElement;
  const el = id => document.getElementById(id);
  const navy = {
    id:'navy-gold', n:'Navy & Gold', z:'深蓝与金', g:'homepage', h:'blue', s:'muted',
    bg:'#faf8f5', ink:'#1a1a2e', cats:['#003876','#c4a661','#2d6a9f','#091426','#faf8f5'], tex:'none',
    src:'Junzhou Shang', dark:false, icon:'<path d="M12 2 22 12 12 22 2 12Z" fill="none" stroke="#c4a661" stroke-width="1.4"/>'
  };
  const catalog = [navy,...window.QL.PALETTES];
  const groups = {
    homepage:['Homepage','主页主题'],ledger:['Originals','账簿原色'],rock:['Rock albums','摇滚唱片'],anime:['Anime','日本动画'],
    classical:['Classical antiquity','西方古典'],renaissance:['Renaissance','文艺复兴'],film:['Film','电影'],china:['Classical China','中国古典'],
    japan:['Traditional Japan','日本传统'],place:['Places','地域风情'],book:['Literature','文学'],game:['Games','游戏'],people:['People','人物']
  };
  const hues = {neutral:'黑白灰',brown:'棕',red:'红',orange:'橙',yellow:'黄',green:'绿',cyan:'青',blue:'蓝',purple:'紫',pink:'粉'};
  const styles = {mono:'单色',muted:'沉稳',soft:'柔和',vivid:'鲜明'};
  const text = (en,zh) => root.lang.startsWith('zh') ? zh : en;
  const name = p => text(p.n,p.z);
  const dialog = el('palette-library');
  const trigger = el('palette-button');
  let serial = 0;
  let active = navy;
  let dark;
  function read(key) {try {return localStorage.getItem(key);} catch {return null;}}
  function write(key,value) {try {localStorage.setItem(key,value);} catch { /* Optional preferences. */ }}
  function channels(hex) {return [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));}
  function mix(a,b,weight) {
    const target = channels(b);
    return '#'+channels(a).map((v,i) => Math.round(v+(target[i]-v)*weight).toString(16).padStart(2,'0')).join('');
  }
  function lum(hex) {
    const rgb = channels(hex).map(v => v/255).map(v => v<=0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
  }
  function ratio(a,b) {
    const x=lum(a)+0.05, y=lum(b)+0.05;
    return Math.max(x,y)/Math.min(x,y);
  }
  // Make the smallest adjustment toward the palette's own ink that works on every surface.
  function readable(pigment,backs,ink,min=4.7) {
    for (let step=0;step<=50;step++) {
      const color=mix(pigment,ink,step/50);
      if (backs.every(back => ratio(color,back)>=min)) return color;
    }
    return ink;
  }
  function colours(p,night) {
    const reversed = night !== p.dark;
    const paper = reversed ? p.ink : p.bg;
    const ink = reversed ? p.bg : p.ink;
    const end = night ? '#000000' : '#ffffff';
    const page = mix(paper,end,night?.17:.51);
    const surface = night ? mix(page,ink,.07) : mix(page,end,.54);
    const backs=[page,surface];
    const [a,b,c,d,e]=p.cats;
    const deep = mix(paper,end,.14);
    const cover = mix(deep,a,.18);
    const strongInk=mix(ink,night?'#ffffff':'#000000',.2);
    const glow = readable(mix(cover,c,.24),[strongInk],page);
    const coverBacks=[deep,cover,glow];
    const link=readable(a,backs,strongInk);
    return {
      page,surface,ink:strongInk,body:readable(mix(strongInk,page,.15),backs,strongInk),
      muted:readable(mix(strongInk,page,.40),backs,strongInk),blue:link,
      gold:readable(b,backs,strongInk),line:mix(page,strongInk,.17),
      deep,cover,glow,'cover-ink':readable(ink,coverBacks,strongInk),'cover-accent':readable(b,coverBacks,strongInk),
      'paper-tag':readable(a,backs,strongInk,6), 'career-tag':readable(b,backs,strongInk,6),'project-tag':readable(c,backs,strongInk,6),'award-tag':readable(d,backs,strongInk,6),
      'p-bg':p.bg,'p-ink':p.ink,'p-a':a,'p-b':b,'p-c':c,'p-d':d,'p-e':e
    };
  }
  const properties = new Set();
  function paint(p,night) {
    properties.forEach(key => root.style.removeProperty('--'+key));
    root.classList.toggle('dark',night);
    if (p===navy) {
      delete root.dataset.palette;
    } else {
      for (const [key,value] of Object.entries(colours(p,night))) {
        root.style.setProperty('--'+key,value);
        properties.add(key);
      }
      root.dataset.palette=p.id;
    }
    trigger.innerHTML=icon(p);
    trigger.title=text('Colour schemes','主题配色')+' · '+name(p);
    trigger.setAttribute('aria-label',trigger.title);
  }
  function icon(p) {
    const prefix='palette-icon-'+(++serial)+'-';
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+p.icon.replace(/~/g,prefix)+'</svg>';
  }
  function nativeMode(p) {
    if (p!==navy) return p.dark;
    const stored=read('profile-theme');
    return stored ? stored==='dark' : matchMedia('(prefers-color-scheme:dark)').matches;
  }
  function restore() {
    let pref;
    try {pref=JSON.parse(read('profile-palette'));} catch { /* Ignore obsolete values. */ }
    let id=pref?.id;
    if (!id) {
      try {id=JSON.parse(read('scheme'))?.id;} catch { /* Previous homepage preference. */ }
    }
    active=catalog.find(p=>p.id===id) || navy;
    dark=typeof pref?.dark==='boolean' ? pref.dark : nativeMode(active);
    paint(active,dark);
  }
  function choose(p,night) {
    active=p;dark=night;
    paint(p,night);
    write('profile-palette',JSON.stringify({id:p.id,dark:night}));
    if (p===navy) write('profile-theme',night?'dark':'light');
    syncTheme();
  }
  function options(id,label,entries) {
    const select=el('palette-'+id);
    const prev=select.value;
    select.replaceChildren(new Option(label,''),...entries.map(([key,value])=>new Option(value,key)));
    select.value=prev || '';
    select.setAttribute('aria-label',label);
  }
  function sample(p) {
    const night=p===active ? dark : nativeMode(p);
    const sw=p===navy ? {cover:'#10294b','cover-ink':'#ffffff','cover-accent':'#d5ba7a',surface:night?'#142847':'#ffffff',ink:night?'#e8eaed':'#1a1a2e'} : colours(p,night);
    const box=el('palette-sample');
    box.replaceChildren();
    const title=document.createElement('strong');title.textContent=name(p);
    const subtitle=document.createElement('small');subtitle.textContent=text('Applied Mathematics','应用数学');
    const cover=document.createElement('div');cover.style.background=sw.cover;cover.style.color=sw['cover-ink'];cover.append(title,subtitle);subtitle.style.color=sw['cover-accent'];
    const note=document.createElement('p');note.textContent=text(p.be,p.bio)||text('Royal blue with gold accents.','深蓝底色，金色点缀。');note.style.background=sw.surface;note.style.color=sw.ink;
    box.append(cover,note);
  }
  function renderList() {
    const query=el('palette-search').value.trim().toLowerCase();
    const match=catalog.filter(p => {
      const values={group:p.g,hue:p.h,style:p.s,tone:p.dark?'dark':'light'};
      return Object.entries(values).every(([k,v])=>!el('palette-'+k).value || el('palette-'+k).value===v) &&
        (!query || [p.n,p.z,p.src,p.id,p.bio,p.be].join(' ').toLowerCase().includes(query));
    });
    el('palette-count').textContent=match.length+' / '+catalog.length;
    const list=el('palette-list');
    list.replaceChildren();
    for (const [key,label] of Object.entries(groups)) {
      const items=match.filter(p=>p.g===key);
      if (!items.length) continue;
      const heading=document.createElement('h4');heading.textContent=text(...label);
      const grid=document.createElement('div');grid.className='scheme-grid';
      for (const p of items) {
        const btn=document.createElement('button');btn.className='scheme-choice';
        btn.dataset.id=p.id;btn.title=text(p.be,p.bio)||name(p);
        btn.setAttribute('aria-pressed',String(active===p));
        const vars=[p.bg,p.ink,...p.cats].map((v,i)=>'--p-'+['bg','ink','a','b','c','d','e'][i]+':'+v).join(';');
        btn.innerHTML='<span class="chip-icon" style="'+vars+'">'+icon(p)+'</span>';
        const label=document.createElement('span');label.className='choice-name';label.textContent=name(p);
        const chips=document.createElement('span');chips.className='swatches';
        chips.innerHTML=p.cats.map(c=>'<i style="background:'+c+'"></i>').join('');
        label.append(chips);btn.append(label);grid.append(btn);
        btn.onfocus=btn.onpointerenter=()=>sample(p);
        btn.onclick=()=>{choose(p,p===active ? dark : nativeMode(p));dialog.close();};
      }
      list.append(heading,grid);
    }
    if (!match.length) list.textContent=text('No matching schemes','没有符合条件的配色');
  }
  function localize() {
    trigger.title=text('Colour schemes','主题配色')+' · '+name(active);
    trigger.setAttribute('aria-label',trigger.title);
    el('palette-close').setAttribute('aria-label',text('Close','关闭'));
    const input=el('palette-search');input.placeholder=text('Search by name, source or description','搜索主题名称、出处或说明');input.setAttribute('aria-label',input.placeholder);
    options('group',text('All collections','全部系列'),Object.entries(groups).map(([k,v])=>[k,text(...v)]));
    for (const [id,label,values] of [['hue',text('All hues','全部色系'),hues],['style',text('All styles','全部风格'),styles]]) {
      options(id,label,Object.entries(values).map(([k,v])=>[k,text(k,v)]));
    }
    options('tone',text('All paper tones','全部纸色'),[['light',text('Light','浅色')],['dark',text('Dark','深色')]]);
    if (dialog.open) {sample(active);renderList();}
  }
  trigger.onclick=()=>{dialog.showModal();sample(active);renderList();el('palette-search').focus();};
  el('palette-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>trigger.focus({preventScroll:true}));
  el('palette-search').oninput=renderList;
  for (const select of dialog.querySelectorAll('select')) select.onchange=renderList;
  el('palette-reset').onclick=()=>{dialog.querySelectorAll('input,select').forEach(el=>el.value='');renderList();sample(active);};
  restore();
  window.omniProfilePalette = p => { active = p; dark = p.dark; paint(p, dark); syncTheme(); };
  return {localize,toggleMode:()=>choose(active,!dark)};
})();
