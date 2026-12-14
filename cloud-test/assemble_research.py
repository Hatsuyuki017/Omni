"""Add the research workspace and test-only transport to an extracted application."""
from pathlib import Path
from shutil import copyfile, copytree, ignore_patterns
import hashlib
from runtime import MANIFEST, install

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def replace(file, old, new):
    text = file.read_text(encoding='utf-8')
    if text.count(old) != 1:
        raise ValueError(f'{file.name}: incompatible module, expected {old!r}')
    file.write_text(text.replace(old, new), encoding='utf-8')


def assemble(dest, runtime):
    server = dest / 'server'
    assets = server / 'assets'
    source = ROOT / 'public'
    copytree(source / 'research', assets / 'research', ignore=ignore_patterns('kernel*', '.*'))
    copytree(source / 'vendor/pdfjs', assets / 'pdfjs', ignore=ignore_patterns('.*'))
    kernel = assets / 'runtime'
    if runtime:
        kernel.mkdir()
        for name, digest in MANIFEST.items():
            src = runtime / name
            if hashlib.sha256(src.read_bytes()).hexdigest() != digest:
                raise ValueError('Invalid runtime file ' + name)
            copyfile(src, kernel / name)
    else:
        install(kernel)
    for name in ('kernel.html', 'kernel-frame.js', 'kernel-worker.js'):
        copyfile(source / 'research' / name, kernel / name)
    for name in ('omni_metadata.py', 'omni_db.py', 'omni_research.py'):
        copyfile(ROOT / name, server / name)
    for name in ('research_backend.py', 'research.mjs'):
        copyfile(HERE / name, server / name)
    css = server / 'omni/omni.css'
    with css.open('a', encoding='utf-8') as stream:
        stream.write('\n' + (source / 'research/research.css').read_text(encoding='utf-8'))
    replace(server / 'http.mjs', "if (req.method === 'POST') Object.assign",
            "if (['POST','PUT'].includes(req.method)) Object.assign")
    replace(dest / 'js/app.js', "'xii', 'xiii']", "'xii', 'xiii', 'xiv', 'xv', 'xvi']")
    copyfile(source / 'apps/quiz/js/palettes.js', dest / 'js/palettes.js')
