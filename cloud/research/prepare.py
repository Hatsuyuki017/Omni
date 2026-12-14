"""Package only reviewed sources for the shared Omni account host, never local data."""
import argparse
from pathlib import Path
import shutil
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
UI = ROOT / 'public/research'
PDF = ROOT / 'public/vendor/pdfjs'
MODULES = ('api bibtex editor goodnotes index ink library manage markdown notebook pdf '
           'reader sanitize ui zip').split()


def edit(path, changes):
    text = path.read_text(encoding='utf-8')
    for old, new in changes:
        if old not in text:
            raise ValueError(f'{path.name}: incompatible research UI at {old[:48]}')
        text = text.replace(old, new)
    path.write_text(text, encoding='utf-8')


def build(target):
    target = target.resolve()
    files = target / 'assets/research'
    kernel = target / 'assets/runtime'
    files.mkdir(parents=True, exist_ok=True)
    kernel.mkdir(exist_ok=True)
    for name in ['omni_metadata.py','omni_db.py','omni_research.py']:
        shutil.copyfile(ROOT / name, target / name)
    for name in ['service.mjs','research_backend.py','runtime.py','runtime.json']:
        shutil.copyfile(HERE / name, target / name)
    for name in MODULES:
        shutil.copyfile(UI / (name+'.js'), files / (name+'.js'))
    for name in ['kernel.html','kernel-worker.js','kernel-frame.js']:
        shutil.copyfile(UI / name, kernel / name)
    for file in PDF.rglob('*'):
        if file.is_dir():
            continue
        if file.is_symlink() or not (file.name.startswith('LICENSE') or file.name=='VERSION'
            or file.suffix in {'.js','.mjs','.ttf','.pfb','.wasm','.bcmap'}):
            raise ValueError('Unexpected PDF.js resource: '+file.name)
        dest = target / 'assets/pdfjs' / file.relative_to(PDF)
        dest.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(file,dest)
    edit(files/'api.js', [("'api/research/","'/api/research/"),
        ("sha + (name ? '?name='", "sha + '?account=' + uid() + (name ? '&name='")])
    edit(files/'markdown.js', [("'api/research/files/' + sha", "'/api/research/files/' + sha + '?account=' + window.omniUser.id")])
    edit(files/'manage.js', [
        ('href="api/research/export"', 'href="/api/research/export?account=${R.uid()}"'),
        ('资料只保存在这台 Mac，本机私人文件不会自动上传。','备份包含当前账号的科研资料，请妥善保管下载的文件。'),
        ('Data stays on this Mac; nothing private is uploaded automatically.', 'Keep a secure copy of your downloaded archive.')])
    edit(files/'library.js', [
        ('href="api/research/export?id=', 'href="/api/research/export?account=${R.uid()}&id='),
        ('科研资料保存在本机 Omni 数据库与 ~/Library/Application Support/Omni/research/，不会自动上传到云端。',
         '科研资料保存在当前云端账号下。本机资料需主动导入。单个文件上限 16 MiB，附件总额 32 MiB。'),
        ('Research data is stored in the local Omni database and ~/Library/Application Support/Omni/research/. Nothing is uploaded to the cloud automatically.',
         'Saved to your cloud account. Local material must be imported explicitly. Files are limited to 16 MiB each and 32 MiB in total.')])
    edit(files/'ui.js', [
        ('本机数据库写入失败。','云端保存失败，请稍后重试。'),
        ('Could not write to the local database.','Could not save to your account. Please retry.'),
        ("    size_limit:", """    busy: t('服务繁忙，请稍后重试。','Please retry in a moment.'),
    account_changed: t('账号已切换，请刷新后重试。','Your account changed. Please reload.'),
    quota: t('科研空间不足，请先导出并清理资料。','Research storage is full. Export and clean up your library.'),
    size_limit:""")])
    edit(files/'index.js', [
        ("  document.getElementById('heading').hidden = true;",""),
        ('export async function leaveResearch() {', '''export async function flushResearch() {
  await chain;
  return !current?.dirty?.();
}

export function exitResearch() {
  ++version;
  chain = chain.then(leaveResearch);
  return chain;
}

export async function leaveResearch() {'''),
        ('  await leaveResearch();\n  const [, sub', '  await leaveResearch();\n  if (token !== version) return;\n  const [, sub')])
    book = files/'notebook.js'
    text = book.read_text(encoding='utf-8')
    edit(book, [(text[text.index('const PYODIDE'):text.index('const running')],
        "function runtimeIndex() { return new URL('__RUNTIME_PATH__', location.origin).href; }\n\n"),
        ("new URL('kernel.html', import.meta.url)", "new URL('kernel.html', index)")])
    frame = kernel/'kernel-frame.js'
    text = frame.read_text(encoding='utf-8')
    edit(frame, [(text[text.index('  const origin'):text.index('  const send')],
                  "  const index = new URL('./', here).href;\n"),
                 ("  if (!allowedIndex) { send({ type: 'fatal', error: 'runtime_location' }); return; }\n",'')])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', type=Path, help='Quiz server/research directory')
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    if args.check:
        with tempfile.TemporaryDirectory() as tmp:
            stage=Path(tmp)
            build(stage)
            for item in stage.rglob('*'):
                if not item.is_file():
                    continue
                path=args.target/item.relative_to(stage)
                if not path.is_file() or path.is_symlink() or path.read_bytes()!=item.read_bytes():
                    raise SystemExit(f'Rebuild the account host research assets before publishing: {path}')
    else:
        build(args.target)
