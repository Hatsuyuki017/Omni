"""Build the allow-listed Omni assets that run in Quiz Ledger. No home paths or credentials."""
import argparse
import base64
import gzip
import re
from pathlib import Path

SRC = Path(__file__).resolve().parent
PUBLIC = SRC.parent / 'public'
CAL = PUBLIC / 'apps' / 'calendar'

def read(path):
    return path.read_text(encoding='utf-8')

def calendar():
    html = read(CAL / 'index.html')
    scripts = ['palettes', 'palette-notes', 'i18n', 'fonts', 'util', 'store', 'theme',
               'calendar', 'heatmap', 'stats', 'categories', 'app']
    code = [read(SRC / 'calendar-bridge.js')]
    for name in scripts:
        text = read(CAL / 'js' / (name + '.js'))
        if name == 'fonts':
            # No third-party fonts or requests inside the opaque-origin frame.
            text = text.replace("if (link.getAttribute('href') !== href) link.setAttribute('href', href);", '')
            text = text.replace("linkTag('fontSpecimens').setAttribute('href', url(all));", '')
        code.append(text)
    script = '\n;\n'.join(code).replace('</script', r'<\/script')
    css = '\n'.join(read(p) for p in [CAL / 'css/themes.css', CAL / 'css/app.css', PUBLIC / 'embed.css'])
    html = re.sub(r'<script src="[^"]+"></script>|<link rel="(?:preconnect|stylesheet)"[^>]*>', '', html)
    html = html.replace('</head>', '<style>'+css+'</style></head>')
    html = html.replace('</body>', '<script>'+script+'</script></body>')
    assert html.count('<script>') == 1 and '<script src' not in html
    return gzip.compress(html.encode(), compresslevel=9, mtime=0)

def build(dest):
    dest.mkdir(exist_ok=True, parents=True)
    modules = ['service.mjs', 'experiments.mjs', 'outlook.mjs', 'graph.mjs']
    url_check = read(PUBLIC / 'homepage-url.js')
    service = '\n'.join(read(SRC / name) for name in modules) + '\n' + url_check
    icon = base64.b64encode((PUBLIC / 'icon.svg').read_bytes()).decode('ascii')
    (dest / 'service.mjs').write_text(service.replace('__OMNI_ICON__', icon), encoding='utf-8')
    (dest / 'calendar.html.gz').write_bytes(calendar())
    editor = read(PUBLIC / 'blog.js').replace('export function ', 'function ')
    homepage = read(PUBLIC / 'homepage.js').replace("import { validHomepageUrl } from './homepage-url.js';", url_check)
    web = read(SRC / 'workspace.js')
    navigation = read(PUBLIC / 'research/navigation.js').replace('export function ', 'function ')
    web = web.replace('/* RESEARCH_NAVIGATION */', navigation)
    experiments = read(PUBLIC / 'experiments.js').replace('export function ', 'function ')
    assert web.count('/* EXPERIMENTS */') == 1
    web = web.replace('/* EXPERIMENTS */', experiments)
    assert web.count('/* HOMEPAGE */') == 1
    web = web.replace('/* HOMEPAGE */', homepage.replace('export function ', 'function '))
    assert web.count('/* BLOG_EDITOR */') == 1
    (dest / 'omni.js').write_text(web.replace('/* BLOG_EDITOR */', editor), encoding='utf-8')
    (dest / 'omni.css').write_text(read(PUBLIC / 'blog.css')+'\n'+read(SRC / 'workspace.css')+'\n'+read(PUBLIC / 'experiments.css')+'\n'+read(PUBLIC / 'research/research.css'), encoding='utf-8')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target', type=Path, help='Quiz Ledger server/omni directory')
    build(parser.parse_args().target)
