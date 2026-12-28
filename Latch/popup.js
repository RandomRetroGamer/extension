import { $, feedback, formatMinutes, icon, pinFields, run, send } from './ui.js';
import { findRule, parseTarget, webAddress } from './rules.js';

let token, timer, current, setup;
let idleMinutes;
let rules = [];
let filter = 'all';
let kind = 'site';
const lockPrefix = chrome.runtime.getURL('locked.html#');

function screen(id) {
  feedback('');
  document.querySelectorAll('section').forEach(el => { el.hidden = el.id !== id; });
  $('local').hidden = id === 'home';
  $('tools').hidden = id !== 'home';
  document.querySelectorAll('input').forEach(input => { input.value = ''; });
  window.scrollTo(0, 0);
}

async function auth(message) {
  clearTimeout(timer);
  token = null;
  rules = [];
  current = null;
  $('items').replaceChildren();
  screen('auth');
  const { ready, open } = await send('status');
  setup = !ready;
  $('headline').textContent = setup ? 'Create your PIN' : 'Unlock Latch';
  $('intro').textContent = setup ? 'Protect websites and individual Google Docs with one PIN.' : 'Enter your PIN to manage protected sites and files.';
  const fields = [['pin', setup ? 'New PIN' : 'PIN', setup ? '4–12 digits' : 'Enter your PIN']];
  if (setup) fields.push(['confirm', 'Confirm PIN', 'Repeat your PIN']);
  pinFields('authFields', fields);
  $('submit').querySelector('span').textContent = setup ? 'Create PIN' : 'Unlock settings';
  $('instantLock').hidden = !open;
  $('hint').textContent = setup ? 'Keep your PIN safe. There’s no recovery option.' :
    open ? open + (open === 1 ? ' tab is' : ' tabs are') + ' temporarily unlocked.' : 'All protected tabs are locked.';
  $('pin').focus();
  if (message) feedback(message, true);
}

function select(group, value) {
  $(group).querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === value));
}

function render() {
  $('idleValue').textContent = formatMinutes(idleMinutes);
  $('count').textContent = rules.length;
  $('current').hidden = !current || !!findRule(rules, current.url);
  if (current) {
    $('currentKind').textContent = current.kind === 'doc' ? 'Current Google file' : 'Current website';
    $('currentName').textContent = current.label;
  }
  select('filters', filter);
  $('items').replaceChildren();
  const visible = rules.filter(rule => filter === 'all' || filter === rule.kind);
  $('empty').hidden = !!visible.length;
  $('items').hidden = !visible.length;
  $('emptyTitle').textContent = rules.length ? 'Nothing in this category' : 'Nothing protected yet';
  for (const rule of visible) {
    const row = document.createElement('div');
    row.className = 'row entry';
    const mark = document.createElement('div');
    mark.className = 'mark ' + rule.kind;
    mark.append(icon(rule.kind === 'doc' ? 'file' : 'globe'));
    const info = document.createElement('div');
    info.className = 'grow';
    const title = document.createElement('strong');
    title.textContent = rule.label;
    title.title = rule.label;
    const detail = document.createElement('span');
    detail.textContent = rule.kind === 'doc' ? 'Google file · …' + rule.value.slice(-6) : 'Website & subdomains';
    info.append(title, detail);
    const trash = document.createElement('button');
    trash.className = 'icon';
    trash.title = 'Remove protection for ' + rule.label;
    trash.setAttribute('aria-label', trash.title);
    trash.append(icon('trash'));
    trash.onclick = () => {
      const cancel = document.createElement('button');
      cancel.className = 'compact';
      cancel.textContent = 'Cancel';
      cancel.onclick = render;
      const remove = document.createElement('button');
      remove.className = 'danger compact';
      remove.textContent = 'Remove';
      remove.onclick = () => edit('remove', { id: rule.id });
      detail.textContent = 'Remove protection?';
      row.replaceChildren(info, cancel, remove);
    };
    row.append(mark, info, trash);
    $('items').append(row);
  }
}

function home() {
  screen('home');
  render();
}

function edit(action, data) {
  run(async () => {
    rules = (await send(action, { token, ...data })).rules;
    if (action === 'add') filter = 'all';
    home();
    feedback(action === 'add' ? 'Protection added.' : 'Protection removed.', true);
  });
}

$('authenticate').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const pin = $('pin').value;
    if (setup && pin !== $('confirm').value) throw Error('The PINs don’t match.');
    $('pin').select();
    const result = await send(setup ? 'setup' : 'login', { pin });
    token = result.token;
    idleMinutes = result.minutes;
    rules = result.rules;
    timer = setTimeout(() => run(() => auth()), 120_000);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url?.startsWith(lockPrefix) ? tab.url.slice(lockPrefix.length) : tab?.url;
    if (webAddress(url)) {
      try {
        const label = tab.title?.replace(/ - Google (Docs|Sheets|Slides)$/, '') || '';
        current = { url, ...parseTarget(url, 'auto', label) };
      } catch { /* Unsupported Google view: let the user choose manually. */ }
    }
    filter = 'all';
    home();
  });
};

$('quick').onclick = () => edit('add', { value: current.url, kind: current.kind, label: current.label });
$('filters').querySelectorAll('button').forEach(b => {
  b.onclick = () => { filter = b.dataset.kind; render(); feedback(''); };
});

function type(value) {
  kind = value;
  select('types', kind);
  const doc = kind === 'doc';
  $('addressLabel').textContent = doc ? 'Google file link' : 'Website address';
  $('address').placeholder = doc ? 'https://docs.google.com/document/d/…' : 'example.com';
  $('nameField').hidden = !doc;
  $('scope').textContent = doc ? 'Locks this file only, including edit and view links. Supports Docs, Sheets and Slides.' :
    'Locks the entire domain and its subdomains, not just a single page.';
}
$('add').onclick = () => {
  screen('editor');
  type(filter === 'doc' ? 'doc' : 'site');
  $('address').focus();
};
$('types').querySelectorAll('button').forEach(b => {
  b.onclick = () => { type(b.dataset.kind); feedback(''); $('address').focus(); };
});
$('address').oninput = () => {
  feedback('');
  try {
    if (parseTarget($('address').value).kind === 'doc') type('doc');
  } catch { /* Validate the complete address on submit. */ }
};
$('addForm').onsubmit = event => {
  event.preventDefault();
  edit('add', { value: $('address').value, kind, label: $('fileName').value });
};
function highlightPreset() {
  for (const button of $('presets').children) {
    button.setAttribute('aria-pressed', Number(button.dataset.time) === $('minutes').valueAsNumber);
  }
}
$('idleSettings').onclick = () => {
  screen('idleEditor');
  $('minutes').value = idleMinutes;
  highlightPreset();
  $('minutes').select();
};
$('minutes').oninput = highlightPreset;
for (const button of $('presets').children) {
  button.onclick = () => {
    $('minutes').value = button.dataset.time;
    highlightPreset();
  };
}
$('idleForm').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const result = await send('timer', { token, minutes: $('minutes').valueAsNumber });
    idleMinutes = result.minutes;
    home();
    feedback('Inactivity timer saved.', true);
  });
};
$('settings').onclick = () => {
  screen('security');
  pinFields('changeFields', [
    ['old', 'Current PIN', 'Enter your PIN'],
    ['new', 'New PIN', '4–12 digits'],
    ['repeat', 'Confirm new PIN', 'Repeat your new PIN']
  ]);
  $('old').focus();
};
$('changeForm').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    if ($('new').value !== $('repeat').value) throw Error('The new PINs don’t match.');
    await send('change', { token, pin: $('old').value, newPin: $('new').value });
    await auth('PIN changed. All protected tabs locked.');
  });
};
document.querySelectorAll('.back').forEach(b => { b.onclick = home; });
$('signout').onclick = () => run(() => auth());
$('instantLock').onclick = $('lockAll').onclick = () => run(async () => {
  await send('lock');
  await auth('All protected tabs locked.');
});
run(() => auth());
