// A standard Google file ID survives edit/view links and account switches.
const googleHost = /^(docs|drive)\.google\.com\.?$/;
const filePrefix = '^[!-~]*(?:/d/(?:e/)?|[?&](?:id|key)=)';
const fileEnd = '(?:[/?&#]|$)';
const filePattern = new RegExp('(?:/d/(?:e/)?|[?&](?:id|key)=)([A-Za-z0-9_-]{6,})' + fileEnd);

export function webAddress(value) {
  try {
    const url = new URL(value);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url;
  } catch { /* Not a web address. */ }
  return null;
}

export function parseTarget(input, kind = 'auto', label = '') {
  let value = input.trim();
  if (!value || /\s/.test(value) || value.includes('\\')) throw Error('Enter a domain or a complete web link.');
  if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
  const url = webAddress(value);
  if (!url) throw Error('Use an HTTP or HTTPS address without login details.');
  const id = googleHost.test(url.hostname) && (url.pathname + url.search).match(filePattern)?.[1];
  if (kind !== 'site' && id) {
    if (id.length > 256) throw Error('That file ID is too long. Use the original Google file link.');
    return { kind: 'doc', value: id, label: label.trim().slice(0, 80) || 'Untitled Google file' };
  }
  if (kind === 'doc' || (kind === 'auto' && googleHost.test(url.hostname) && url.pathname !== '/')) {
    throw Error('Paste a Google file link, or select Website to lock the whole domain.');
  }
  const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
  if (host.length > 253 || (host !== 'localhost' && !host.includes('.')) ||
      !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw Error('Enter a valid domain, like example.com.');
  }
  return { kind: 'site', value: host, label: host };
}

function covers(domain, host) {
  return domain === host || host.endsWith('.' + domain);
}

function matchesAddress(rule, address) {
  const host = address.hostname.replace(/\.$/, '');
  if (rule.kind === 'site') return covers(rule.value, host);
  if (!covers('docs.google.com', host) && !covers('drive.google.com', host)) return false;
  const path = address.pathname + address.search;
  const match = new RegExp(filePrefix + rule.value + fileEnd);
  if (match.test(path)) return true;
  // An already-open page may have percent-escaped ID characters.
  try { return match.test(decodeURI(path)); } catch { return false; }
}

export function matches(rule, url) {
  const address = webAddress(url);
  return !!address && matchesAddress(rule, address);
}

export function findRule(rules, url) {
  if (!rules.length) return;
  const address = webAddress(url);
  if (!address) return;
  return rules.find(r => r.kind === 'doc' && matchesAddress(r, address)) ||
    rules.find(r => r.kind === 'site' && matchesAddress(r, address));
}

function condition(rule, resourceTypes) {
  // Domain conditions keep the redirect regex within Chromium's 2 KB
  // compiled size budget. The regex must begin at zero to preserve the URL.
  const scope = rule.kind === 'doc' ? {
    requestDomains: ['docs.google.com', 'drive.google.com'],
    regexFilter: filePrefix + rule.value + fileEnd
  } : {
    requestDomains: [rule.value],
    regexFilter: '^https?://'
  };
  return { ...scope, isUrlFilterCaseSensitive: true, resourceTypes };
}

export function networkRules(rules, lockURL) {
  return rules.flatMap((rule, i) => [
    {
      id: i * 2 + 1, priority: rule.kind === 'doc' ? 4 : 2,
      action: { type: 'redirect', redirect: { regexSubstitution: lockURL + '#\\0' } },
      condition: condition(rule, ['main_frame'])
    },
    {
      id: i * 2 + 2, priority: rule.kind === 'doc' ? 4 : 2, action: { type: 'block' },
      condition: condition(rule, ['sub_frame'])
    }
  ]);
}

export function allowRule(grant) {
  return {
    id: grant.tabId + 1, priority: grant.rule.kind === 'doc' ? 5 : 3, action: { type: 'allow' },
    condition: { ...condition(grant.rule, ['main_frame', 'sub_frame']), tabIds: [grant.tabId] }
  };
}
