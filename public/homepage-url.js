// Shared by both browsers and the cloud API. An empty value removes the link.
export function validHomepageUrl(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || value.length > 2048 ||
      /[\s\\\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value)) return false;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || /[@%]|:$/.test(authority)) return false;
  try {
    const {hostname} = new URL(value);
    if (hostname.startsWith('[')) return true; // URL has parsed an IPv6 literal.
    const host = hostname.replace(/\.$/, '');
    // Browsers expand abbreviated, octal and hexadecimal IPv4 literals.
    if (/^[\d.]+$/.test(host) && authority.split(':')[0].replace(/\.$/, '') !== host) return false;
    return host.length <= 253 && host.split('.').every(label =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  } catch { return false; }
}
