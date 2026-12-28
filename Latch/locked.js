import { $, feedback, formatMinutes, pinFields, run, send } from './ui.js';
import { webAddress } from './rules.js';

$('leave').onclick = async () => {
  const { id } = await chrome.tabs.getCurrent();
  await chrome.tabs.create({});
  await chrome.tabs.remove(id);
};

function showTimer(minutes) {
  $('idleHint').textContent = 'Locks after ' + formatMinutes(minutes) + ' of inactivity.';
}

run(async () => {
  const { kind, host, minutes } = await send('describe');
  showTimer(minutes);
  if (!kind) {
    const original = webAddress(location.hash.slice(1));
    $('headline').textContent = 'No active lock';
    if (original && original.hostname === host) {
      $('host').textContent = host;
      $('continue').hidden = false;
      $('continue').onclick = () => location.replace(original.href);
    } else feedback('Open a protected website or file to use Latch.');
    return;
  }
  $('headline').textContent = kind === 'doc' ? 'This file is locked' : 'This site is locked';
  $('host').textContent = host;
  pinFields('fields', [['pin', 'PIN', 'Enter your PIN']]);
  $('unlock').hidden = false;
  $('pin').focus();
});

$('unlock').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const pin = $('pin').value;
    $('pin').value = '';
    $('pin').focus();
    const { url } = await send('unlock', { pin });
    location.replace(url);
  });
};
window.addEventListener('hashchange', () => location.reload());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.rules) location.reload();
  if (area === 'local' && changes.idleMinutes) showTimer(changes.idleMinutes.newValue);
});
