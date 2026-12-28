// Run with Node 22+ and Chrome for Testing: node tests/browser.mjs /path/to/chrome
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const extension = resolve('Latch');
const profile = mkdtempSync(join(tmpdir(), 'latch-test-'));
const browser = spawn(process.argv[2], [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--disable-sync', '--remote-debugging-pipe', '--user-data-dir=' + profile,
  '--disable-extensions-except=' + extension, '--load-extension=' + extension, 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
browser.stderr.on('data', buf => {
  if (process.env.DEBUG || /extension|Latch/i.test(buf)) console.log(buf.toString().trim());
});
const server = createServer((req, res) => res.end('Private page'));
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
let sequence = 0;
const waiting = new Map();
let buffer = '';
browser.stdio[4].setEncoding('utf8').on('data', chunk => {
  buffer += chunk;
  while (buffer.includes('\0')) {
    const end = buffer.indexOf('\0');
    const msg = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (msg.id) {
      waiting.get(msg.id)?.(msg);
      waiting.delete(msg.id);
    } else if (msg.method === 'Runtime.exceptionThrown') console.error(msg.params.exceptionDetails);
  }
});
function call(method, params = {}, sessionId) {
  const id = ++sequence;
  return new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error(method + ' timed out')), 8000);
    waiting.set(id, msg => {
      clearTimeout(timeout);
      if (msg.error) fail(Error(msg.error.message));
      else ok(msg.result);
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}
async function until(fn, label) {
  for (let i = 0; i < 80; i++) {
    if (await fn()) return;
    await sleep(80);
  }
  throw Error('Timed out: ' + label);
}
async function page(url) {
  const { targetId } = await call('Target.createTarget', { url });
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
  const command = (name, params) => call(name, params, sessionId);
  await command('Runtime.enable');
  async function evaluate(expression) {
    const value = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description || expression);
    return value.result.value;
  }
  return {
    evaluate,
    command,
    go: url => command('Page.navigate', { url }),
    async wait(expression) {
      try {
        await until(() => evaluate(expression).catch(() => false), expression);
      } catch (error) {
        console.log(await evaluate('[location.href,document.body?.innerText]'));
        throw error;
      }
    },
    async shot(name, width = 382, height = 600) {
      if (!process.env.SHOTS) return;
      await command('Page.bringToFront');
      await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      const { data } = await command('Page.captureScreenshot');
      writeFileSync(join(tmpdir(), name + '.png'), Buffer.from(data, 'base64'));
    }
  };
}
try {
  let worker;
  await until(async () => {
    const { targetInfos } = await call('Target.getTargets');
    worker = targetInfos.find(t => t.url.endsWith('/worker.js'));
    return worker;
  }, 'extension worker');
  const base = new URL('.', worker.url).href;
  console.log('Loaded', base);
  const popup = await page(base + 'popup.html');
  const ui = popup.evaluate;
  await popup.wait("document.querySelector('#confirm')");
  await popup.shot('setup');
  await ui("pin.value=document.getElementById('confirm').value='018273';authenticate.requestSubmit()");
  await popup.wait('!home.hidden');
  await popup.shot('empty');
  const target = origin + '/private?hello=1&x=2#heading=h.title';
  const first = await page(target);
  await first.wait("document.body?.innerText === 'Private page'");
  await ui("add.click()");
  await popup.shot('add');
  await ui("address.value='www.example.com';addForm.requestSubmit()");
  await popup.wait("count.textContent==='1'");
  const domain = await page('https://private.example.com/notes');
  await domain.wait("document.querySelector('#pin') && host.innerText==='private.example.com'");
  await ui("signout.click()");
  await popup.wait("!auth.hidden && !document.body.hasAttribute('aria-busy')");
  await ui("chrome.tabs.query({}).then(tabs=>chrome.tabs.update(tabs.find(t=>t.url.startsWith('" + origin + "')).id,{active:true}))");
  await ui("pin.value='018273';authenticate.requestSubmit()");
  await popup.wait("!home.hidden && !document.getElementById('current').hidden");
  await popup.shot('current');
  await ui("quick.click()");
  await popup.wait("count.textContent==='2'");
  await first.wait("document.querySelector('#pin')");
  const fileId = '1xZZ_0w1xT13-YVXRZJQ5tX2lwKw1jEUx7YhQyA80_JA';
  await ui("add.click();address.value='https://docs.google.com/document/u/0/d/" + fileId + "/edit';address.dispatchEvent(new Event('input'));fileName.value='Private notes';addForm.requestSubmit()");
  await popup.wait("count.textContent==='3'");
  await popup.shot('home');
  const file = await page('https://docs.google.com/document/d/' + fileId + '/view?usp=sharing');
  await file.wait("document.querySelector('#headline')?.textContent === 'This file is locked'");
  await file.go('https://drive.google.com/open?id=' + fileId);
  await file.wait("location.hash.startsWith('#https://drive.google.com/open') && !!document.querySelector('#pin')");
  console.log('Google Docs and Drive link protection passed');
  const second = await page(target);
  await second.wait("document.querySelector('#pin')");
  await second.shot('locked', 1000, 740);
  await second.evaluate("pin.value='1111';unlock.requestSubmit()");
  await second.wait("feedback.innerText.includes('Incorrect')");
  await second.evaluate("pin.value='018273';unlock.requestSubmit()");
  await second.wait("document.body?.innerText === 'Private page'");
  assert.equal(await second.evaluate('location.href'), target);
  await first.wait("document.querySelector('#pin')");
  console.log('Existing tab, network redirect, wrong PIN, exact URL restore and tab isolation passed');
  await popup.wait("idleValue.textContent==='5 minutes'");
  await ui("idleSettings.click();minutes.value='0';idleForm.requestSubmit()");
  assert.equal(await ui('idleEditor.hidden'), false);
  await ui("minutes.value='7';minutes.dispatchEvent(new Event('input'))");
  assert.equal(await ui("presets.querySelector('[aria-pressed=true]')===null"), true);
  await popup.shot('timer');
  await ui("idleForm.requestSubmit()");
  await popup.wait("!home.hidden && idleValue.textContent==='7 minutes'");
  await first.wait("idleHint.textContent.includes('7 minutes')");
  const grants = () => ui("chrome.storage.session.get('grants').then(s=>s.grants)");
  const [original] = await grants();
  assert.equal(original.until - original.lastActive, 7 * 60000);
  await first.evaluate("pin.value='018273';unlock.requestSubmit()");
  await first.wait("document.body?.innerText === 'Private page'");
  const other = (await grants()).find(g => g.tabId !== original.tabId);
  const deadline = async () => (await grants()).find(g => g.tabId === original.tabId)?.until;
  await second.command('Page.bringToFront');
  await second.wait("document.visibilityState==='visible'");
  await second.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true}));document.body.style.height='3000px';scrollTo(0,50)");
  await sleep(200);
  assert.equal(await deadline(), original.until, 'scripted events do not renew access');
  await second.command('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 100, y: 100, deltaX: 0, deltaY: 140 });
  await until(async () => (await deadline()) > original.until, 'wheel activity');
  const afterScroll = await deadline();
  await second.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', text: 'x' });
  await until(async () => (await deadline()) > afterScroll, 'typing activity');
  const afterTyping = await deadline();
  await second.evaluate(`(() => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    frame.contentDocument.body.contentEditable = 'true';
    frame.contentDocument.body.focus();
  })()`);
  await sleep(250);
  await second.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', text: 'z' });
  await until(async () => (await deadline()) > afterTyping, 'editor iframe typing');
  assert.equal((await grants()).find(g => g.tabId === other.tabId).until, other.until);
  if (process.env.REAL_TIME) {
    await ui("idleSettings.click();minutes.value='1';idleForm.requestSubmit()");
    await popup.wait("!home.hidden && idleValue.textContent==='1 minute'");
    await sleep(35000);
    const before = await deadline();
    await second.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'q', text: 'q' });
    await until(async () => (await deadline()) > before, 'renewal after worker idle');
    await sleep(26000);
    await first.wait("document.querySelector('#pin')");
    assert.equal(await second.evaluate('location.href'), target);
    await sleep(34000);
    await second.wait("document.querySelector('#pin')");
    console.log('Live test: background tab locked at one minute, active tab stayed open and then locked after one idle minute');
  }
  await ui("idleSettings.click();presets.querySelector('[data-time=\"5\"]').click();idleForm.requestSubmit()");
  await popup.wait("!home.hidden && idleValue.textContent==='5 minutes'");
  console.log('Timer settings, real wheel and keyboard input, editor frames, synthetic event rejection and per-tab isolation passed');
  await ui("lockAll.click()");
  await second.wait("document.querySelector('#pin')");
  await popup.wait("!auth.hidden && !document.body.hasAttribute('aria-busy')");
  await second.evaluate("pin.value='018273';unlock.requestSubmit()");
  await second.wait("document.body?.innerText === 'Private page'");
  await second.go('about:blank');
  await popup.wait("chrome.declarativeNetRequest.getSessionRules().then(list=>!list.length)");
  await second.go(target);
  await second.wait("document.querySelector('#pin')");
  console.log('Leaving the site revoked the tab grant');
  await second.evaluate("pin.value='018273';unlock.requestSubmit()");
  await second.wait("document.body?.innerText === 'Private page'");
  assert.equal(await ui("chrome.alarms.get('expire').then(a=>Math.round((a.scheduledTime-Date.now())/60000))"), 5);
  // Exercise the real alarm listener without a five-minute sleep.
  await ui(`(async () => {
    const { grants } = await chrome.storage.session.get('grants');
    grants[0].until = Date.now();
    await chrome.storage.session.set({ grants });
    await chrome.alarms.create('expire', { when: Date.now()+100 });
  })()`);
  await second.wait("document.querySelector('#pin')");
  console.log('Scheduled expiry re-locked the existing page');
  await ui("pin.value='018273';authenticate.requestSubmit()");
  await popup.wait('!home.hidden');
  await ui("settings.click()");
  await popup.shot('change');
  await ui("old.value='018273';document.getElementById('new').value=repeat.value='123456';changeForm.requestSubmit()");
  await popup.wait("!auth.hidden && feedback.innerText.includes('PIN changed')");
  await ui("pin.value='018273';authenticate.requestSubmit()");
  await popup.wait("feedback.innerText.includes('Incorrect')");
  await ui("pin.value='123456';authenticate.requestSubmit()");
  await popup.wait('!home.hidden');
  await ui("items.querySelector('.icon').click();items.querySelector('.danger').click()");
  await popup.wait("count.textContent==='2'");
  await file.wait("document.querySelector('#continue')?.hidden === false");
  console.log('Lock all, change PIN, old PIN rejection and rule removal passed');
  await ui("signout.click()");
  await popup.wait("!auth.hidden && !document.body.hasAttribute('aria-busy')");
  for (let i = 0; i < 5; i++) {
    await ui("pin.value='8888';authenticate.requestSubmit()");
    await popup.wait("!document.body.hasAttribute('aria-busy')");
  }
  assert.match(await ui('feedback.innerText'), /30 seconds/);
  await second.evaluate("pin.value='123456';unlock.requestSubmit()");
  await second.wait("feedback.innerText.includes('Try again')");
  console.log('Shared PIN cooldown passed');
} finally {
  server.close();
  await call('Browser.close').catch(() => browser.kill());
}
