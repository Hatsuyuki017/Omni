// Included in the test bundle instead of Outlook, Graph and their scheduler.
function outlookService({db, reject}) {
  db.exec(`CREATE TABLE IF NOT EXISTS omni_mail (
    uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    public_key TEXT NOT NULL UNIQUE, issued INTEGER, updated INTEGER, payload TEXT
  ) STRICT;
  CREATE TABLE IF NOT EXISTS omni_outlook (
    uid INTEGER PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    binding TEXT NOT NULL, credential TEXT, payload TEXT, updated INTEGER,
    next_sync INTEGER, status TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0
  ) STRICT;`);
  const disabled = () => reject(403, '测试站已停用 Outlook');
  return {
    handle: (_uid, get) => get
      ? {configured:false, connected:false, status:'disconnected', updatedAt:null, items:[]}
      : disabled(),
    callback:disabled, certificate:disabled, cancel() {}, close() {}
  };
}
