import { allowRule, findRule, matches, networkRules, parseTarget, webAddress } from './rules.js';

const local = chrome.storage.local;
const session = chrome.storage.session;
const net = chrome.declarativeNetRequest;
const locked = chrome.runtime.getURL('locked.html');
const popup = chrome.runtime.getURL('popup.html');
const minute = 60_000;
const defaultMinutes = 5;
const alarm = 'expire';
const iterations = 600_000;
const emptyAttempts = { failures: 0, until: 0 };

// Serialize rule edits, retry counters and expiry events, including across windows.
let queue = Promise.resolve();
function enqueue(job) {
  const result = queue.then(job);
  queue = result.catch(error => console.warn('Latch:', error.message));
  return result;
}

async function derive(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations
  }, key, 256);
  return Array.from(new Uint8Array(bits));
}

async function savePin(pin) {
  if (!/^[0-9]{4,12}$/.test(pin)) throw Error('Your PIN must be 4–12 digits.');
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)));
  await local.set({ verifier: { salt, hash: await derive(pin, salt) }, attempts: emptyAttempts });
}

async function verify(pin) {
  const { verifier, attempts } = await local.get({ verifier: null, attempts: emptyAttempts });
  if (!verifier) throw Error('Set up Latch from the toolbar first.');
  if (attempts.until > Date.now()) {
    throw Error('Try again in ' + Math.ceil((attempts.until - Date.now()) / 1000) + ' seconds.');
  }
  const hash = await derive(pin, verifier.salt);
  if (hash.reduce((diff, byte, i) => diff | (byte ^ verifier.hash[i]), 0) !== 0) {
    const failures = attempts.failures + 1;
    const wait = failures < 5 ? 0 : Math.min(300, 30 * 2 ** (failures - 5));
    await local.set({ attempts: { failures, until: Date.now() + wait * 1000 } });
    throw Error(wait ? 'Incorrect PIN. Try again in ' + wait + ' seconds.' : 'Incorrect PIN. Please try again.');
  }
  if (attempts.failures) await local.set({ attempts: emptyAttempts });
}

async function getRules() {
  return (await local.get({ rules: [] })).rules;
}

async function applyRules(rules) {
  const removeRuleIds = (await net.getDynamicRules()).map(r => r.id);
  await net.updateDynamicRules({ removeRuleIds, addRules: networkRules(rules, locked) });
}

async function getGrants() {
  return (await session.get({ grants: [] })).grants;
}

async function getMinutes() {
  return (await local.get({ idleMinutes: defaultMinutes })).idleMinutes;
}

// Restore the tab index when the MV3 worker wakes. Avoid inspecting every
// embedded frame in every other tab.
let watchedTabs = new Set();
enqueue(async () => {
  watchedTabs = new Set((await getGrants()).map(g => g.tabId));
});

async function setGrants(grants) {
  const removeRuleIds = (await net.getSessionRules()).map(r => r.id);
  await net.updateSessionRules({ removeRuleIds, addRules: grants.map(allowRule) });
  watchedTabs = new Set(grants.map(g => g.tabId));
  await saveDeadlines(grants);
}

async function saveDeadlines(grants) {
  await session.set({ grants });
  if (grants.length) {
    const when = Math.min(...grants.map(g => g.until));
    // Activity in one tab must not repeatedly postpone another tab's alarm.
    if ((await chrome.alarms.get(alarm))?.scheduledTime !== when) {
      await chrome.alarms.create(alarm, { when });
    }
  } else {
    await chrome.alarms.clear(alarm);
  }
}

async function recordActivity(sender, at) {
  const tab = sender.tab;
  if (!tab?.active || !watchedTabs.has(tab.id) || !Number.isSafeInteger(at)) return;
  const grants = await getGrants();
  const grant = grants.find(g => g.tabId === tab.id);
  if (!grant || !matches(grant.rule, tab.url)) return;
  const now = Date.now();
  // A delayed alarm or an event from a previous page must not revive access.
  if (now >= grant.until) return checkTab(tab.id);
  if (at <= grant.lastActive || at > now || !(await chrome.windows.get(tab.windowId)).focused) return;
  grant.lastActive = at;
  grant.until = at + (await getMinutes()) * minute;
  // No network rule changes are necessary while the grant is valid.
  await saveDeadlines(grants);
}

async function changeMinutes(minutes) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw Error('Enter a whole number from 1 to 1,440 minutes.');
  }
  const now = Date.now();
  const grants = (await getGrants())
    .filter(g => g.until > now)
    .map(g => ({ ...g, until: g.lastActive + minutes * minute }))
    .filter(g => g.until > now);
  await local.set({ idleMinutes: minutes });
  await setGrants(grants);
  await guardAll(await getRules(), grants);
  return { minutes };
}

// Network rules handle new requests. Also cover existing pages, back/forward
// cache restores and single-page navigations that never issue a request.
async function guard(tab, rules, grants) {
  const url = tab.url;
  const rule = url && findRule(rules, url);
  if (!rule) return;
  if (grants.some(g => g.tabId === tab.id && g.until > Date.now() && g.rule.id === rule.id)) return;
  if (!tab.discarded) {
    await chrome.scripting.insertCSS({
      target: { tabId: tab.id }, css: 'html { display: none !important; }', origin: 'USER'
    }).catch(() => {});
  }
  await chrome.tabs.update(tab.id, { url: locked + '#' + url });
}

async function guardAll(rules, grants) {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.map(tab => guard(tab, rules, grants)));
}

async function lockAll() {
  await session.remove('admin');
  await setGrants([]);
  await guardAll(await getRules(), []);
}

async function checkTab(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  let grants = await getGrants();
  const grant = grants.find(g => g.tabId === tabId);
  if (grant && (!tab || grant.until <= Date.now() || !matches(grant.rule, tab.pendingUrl || tab.url))) {
    grants = grants.filter(g => g !== grant);
    await setGrants(grants);
  }
  if (tab && !tab.pendingUrl) await guard(tab, await getRules(), grants);
}

async function startAdmin() {
  const token = crypto.randomUUID();
  await session.set({ admin: { token, until: Date.now() + 120_000 } });
  return { token, rules: await getRules(), minutes: await getMinutes() };
}

async function handle(message, sender) {
  const { action, pin } = message;
  if (sender.id !== chrome.runtime.id) throw Error('Invalid request.');
  if (action === 'activity') {
    await recordActivity(sender, message.at);
    return {};
  }
  if (sender.url?.startsWith(locked + '#') && sender.tab && sender.frameId === 0) {
    const source = sender.url.slice(locked.length + 1);
    const url = webAddress(source)?.href;
    const rule = url && findRule(await getRules(), url);
    if (action === 'describe') return { kind: rule?.kind, host: url && new URL(url).hostname, minutes: await getMinutes() };
    if (action !== 'unlock' || !rule) throw Error('This page is no longer locked. Reopen the original link.');
    await verify(pin);
    const tabId = sender.tab.id;
    if ((await chrome.tabs.get(tabId)).url !== sender.url) throw Error('Reopen the locked page.');
    const grants = (await getGrants()).filter(g => g.tabId !== tabId);
    const lastActive = Date.now();
    const until = lastActive + (await getMinutes()) * minute;
    await setGrants([...grants, { tabId, rule, lastActive, until }]);
    return { url };
  }
  if (sender.url !== popup) throw Error('Open Latch from your toolbar.');
  if (action === 'status') {
    return { ready: !!(await local.get('verifier')).verifier, open: (await getGrants()).length };
  }
  if (action === 'lock') {
    await lockAll();
    return {};
  }
  if (action === 'setup') {
    if ((await local.get('verifier')).verifier) throw Error('A PIN already exists. Reopen Latch.');
    await savePin(pin);
    return startAdmin();
  }
  if (action === 'login') {
    await verify(pin);
    return startAdmin();
  }
  const { admin } = await session.get('admin');
  if (!admin || admin.token !== message.token || admin.until <= Date.now()) {
    throw Error('Session expired. Unlock Latch again.');
  }
  if (action === 'timer') return changeMinutes(message.minutes);
  if (action === 'change') {
    await verify(pin);
    await savePin(message.newPin);
    await lockAll();
    return {};
  }
  const rules = await getRules();
  if (action === 'add') {
    const rule = parseTarget(message.value, message.kind, message.label);
    if (rules.some(r => r.kind === rule.kind && r.value === rule.value)) throw Error('Already protected.');
    if (rules.length >= 500) throw Error('The list is full. Remove an item first.');
    rules.unshift({ ...rule, id: crypto.randomUUID() });
  } else if (action === 'remove') {
    const index = rules.findIndex(r => r.id === message.id);
    if (index === -1) throw Error('Item not found.');
    rules.splice(index, 1);
  } else {
    throw Error('Invalid action.');
  }
  if (action === 'add' && rules[0].kind === 'doc') {
    const { regexFilter } = networkRules([rules[0]], locked)[0].condition;
    const result = await net.isRegexSupported({ regex: regexFilter, isCaseSensitive: true, requireCapturing: true });
    if (!result.isSupported) throw Error('File ID too long for this browser. Use the original Google file link.');
  }
  await applyRules(rules);
  try {
    await local.set({ rules });
  } catch (error) {
    await applyRules(await getRules());
    throw error;
  }
  // Remove orphaned exceptions, but don't interrupt work in unrelated tabs.
  const grants = (await getGrants()).filter(g => rules.some(r => r.id === g.rule.id));
  await setGrants(grants);
  await guardAll(rules, grants);
  return { rules };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  enqueue(() => handle(message, sender)).then(respond, error => respond({ error: error.message }));
  return true;
});

chrome.alarms.onAlarm.addListener(event => {
  if (event.name !== alarm) return;
  enqueue(async () => {
    const grants = (await getGrants()).filter(g => g.until > Date.now());
    await setGrants(grants);
    await guardAll(await getRules(), grants);
  });
});
chrome.idle?.onStateChanged.addListener(state => {
  if (state === 'locked') enqueue(lockAll);
});
chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, documentId }) => {
  enqueue(async () => {
    if (frameId === 0) await checkTab(tabId);
    if (!watchedTabs.has(tabId)) return;
    // Docs and other editors can receive keyboard input in a child frame.
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [frameId] };
    chrome.scripting.executeScript({ target, files: ['activity.js'], injectImmediately: true })
      .catch(() => {}); // Frame removed or browser-restricted: keep the existing deadline.
  });
});
chrome.webNavigation.onHistoryStateUpdated.addListener(({ tabId, frameId }) => {
  if (frameId === 0) enqueue(() => checkTab(tabId));
});
chrome.tabs.onActivated.addListener(({ tabId }) => enqueue(() => checkTab(tabId)));
chrome.tabs.onRemoved.addListener(tabId => enqueue(() => checkTab(tabId)));
chrome.tabs.onReplaced.addListener((added, removed) => {
  enqueue(() => checkTab(removed));
  enqueue(() => checkTab(added));
});
async function initialize() {
  await local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await applyRules(await getRules());
  await lockAll();
}
chrome.runtime.onInstalled.addListener(() => enqueue(initialize));
chrome.runtime.onStartup.addListener(() => enqueue(initialize));
