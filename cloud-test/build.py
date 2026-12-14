"""Build an empty directory from the current Omni sources and one pinned, public Quiz commit."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from prepare_ui import prepare_ui
from assemble_research import assemble

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
QUIZ = '0f60397abcc86d348227a4aab3dcae81220214d5'
PARTS = ('LICENSE', 'index.html', 'js', 'css', 'banks', 'templates', 'vendor', 'server')


def export_quiz(dest, repo):
    with TemporaryDirectory(prefix='omni-quiz-') as temp:
        if repo is None:
            repo = Path(temp) / 'source'
            subprocess.run(['git', 'init', '-q', '--bare', str(repo)], check=True)
            subprocess.run(['git', '-C', str(repo), 'fetch', '--quiet', '--depth=1', '--no-tags',
                            'https://github.com/Hatsuyuki017/Quiz.git', QUIZ], check=True, timeout=150)
        # Read committed files only, even when an agent is editing the same sources.
        archive = Path(temp) / 'module.tar'
        subprocess.run(['git', '-C', str(repo), 'archive', '-o', str(archive), QUIZ, '--', *PARTS], check=True)
        subprocess.run(['tar', '-xf', str(archive), '-C', str(dest)], check=True)
    if any(p.is_symlink() or p.name.startswith('.env') or p.suffix in {'.sqlite', '.pem', '.key', '.db'}
           for p in dest.rglob('*')):
        raise ValueError('Unexpected file in Quiz package')
    for name in ('main.mjs', 'local.mjs', 'keys.mjs'):
        (dest / 'server' / name).unlink()
    shutil.rmtree(dest / 'server/omni')


def build(dest, repo=None, runtime=None):
    dest = dest.resolve()
    dest.mkdir(mode=0o700, parents=True, exist_ok=False)
    export_quiz(dest, repo)
    # Only the disposable export is patched. Keep the pinned Quiz branch unchanged.
    subprocess.run(['git', 'apply', str(HERE / 'agent-route.patch')], cwd=dest, check=True)
    module = dest / 'server/omni'
    subprocess.run([sys.executable, '-B', str(ROOT / 'cloud/build.py'), str(module)], check=True)
    prepare_ui(dest)
    assemble(dest, runtime)
    # Keep the storage schema and size accounting, omit OAuth, credential handling and timers.
    service = module / 'service.mjs'
    code = service.read_text(encoding='utf-8')
    integration = '\n'.join((ROOT / 'cloud' / name).read_text(encoding='utf-8')
                            for name in ('outlook.mjs', 'graph.mjs'))
    if code.count(integration) != 1:
        raise ValueError('Unexpected Outlook bundle')
    service.write_text(code.replace(integration, (HERE / 'no-mail.mjs').read_text(encoding='utf-8')),
                       encoding='utf-8')
    for name in ('gate.mjs', 'omni-test.mjs', 'test-app.mjs'):
        shutil.copyfile(HERE / name, dest / 'server' / name)
    profile = json.loads((ROOT / 'environments/test.json').read_text(encoding='utf-8'))
    (dest / 'server/profile.json').write_text(json.dumps(profile), encoding='utf-8')
    (dest / 'server/quiz-revision.txt').write_text(QUIZ + '\n', encoding='ascii')
    print('Prepared Omni test site with Quiz', QUIZ)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dest', type=Path, help='A new directory outside the source tree')
    parser.add_argument('--quiz', type=Path, help='Use a local clone instead of fetching the pinned commit')
    parser.add_argument('--runtime', type=Path, help='Verify and reuse cached Pyodide files')
    args = parser.parse_args()
    build(args.dest, args.quiz, args.runtime)
