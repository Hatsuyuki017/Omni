// Keep academic links outside the tab, even when the destination forbids framing.
document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (link && /^https?:$/.test(link.protocol) && link.origin !== location.origin) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
}, true);
