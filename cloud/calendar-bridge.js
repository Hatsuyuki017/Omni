// The calendar is a sandboxed, offline document. Only its parent owns the session.
(() => {
  'use strict';
  let ready, initial;
  const send = message => parent.postMessage(message,location.origin);
  window.LedgerNative={
    ready:new Promise(resolve=>{ ready=resolve; }),
    initialData:null,
    save(text) {
      this.initialData=text;
      send({type:'calendar-save',text});
    }
  };
  addEventListener('message', e=>{
    if (e.source!==parent || e.origin!==location.origin || e.data?.type!=='calendar-init' || initial) return;
    initial=e.data;
    window.omniLang=initial.lang;
    const value=initial.value;
    if (value) {
      value.settings.lang=initial.lang==='en'?'en':'zh-Hans';
      LedgerNative.initialData=JSON.stringify(value);
    }
    ready();
  });
  addEventListener('calendar-ready',()=>{
    const {action,day,entry,colors}=initial;
    if (colors) {
      const apply=()=>Object.entries(colors).forEach(([k,v])=>{
        if (/^--p-(bg|ink|[a-e])$/.test(k) && /^#[a-f0-9]{6}$/i.test(v)) document.documentElement.style.setProperty(k,v);
      });
      apply();
    }
    if (day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day))) {
      App.goDay(day);
      if (action==='new') App.newEntry({day});
      else if (action==='edit' && Store.entry(entry)) App.editEntry(entry);
    }
    send({type:'calendar-open'});
  });
  send({type:'calendar-ready'});
})();
