import { t, heading, $ } from './shared.js';
import { user, api } from './session.js';
import { mountExperiments } from './experiments.js';

let dispose;
export function closeExperiments() {
  dispose?.();
  dispose = undefined;
}

export function experiments(summary, filterLink) {
  closeExperiments();
  const href = '#/experiments';
  if (!user) {
    if (!summary) $('view').textContent = t('请从本机服务打开实验监控。', 'Open the local service to monitor experiments.');
    return;
  }
  if (!summary) {
    heading(t('实验监控', 'Experiments'), '', '<a class="btn" href="#/research">' + t('科研总览', 'Research') + '</a>');
    $('view').innerHTML = '<div class="pad" id="experiment-page"></div>';
  }
  dispose = mountExperiments(summary || $('experiment-page'), {
    t, href, overview: !!summary, filterLink,
    cloudHref: 'https://omni-test-hatsuyuki017.onrender.com/omni/#experiments',
    request: body => api('omni/experiments', body ? 'POST' : 'GET', body),
    async research() {
      const [R, { hrefFor }] = await Promise.all([import('./research/api.js'), import('./research/editor.js')]);
      await R.load(true);
      return R.items().filter(i => ['project','paper','note','doc','notebook','ink'].includes(i.kind))
        .map(i => ({ id: i.id, kind: i.kind, title: i.title, href: hrefFor(i) }));
    }
  });
}
