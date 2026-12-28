import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowRule, findRule, matches, networkRules, parseTarget } from '../Latch/rules.js';

test('hosts are canonicalized; paths, ports and subdomains are covered', () => {
  const rule = parseTarget(' HTTPS://WWW.Example.com:8080/notes?q=1 ');
  assert.equal(rule.value, 'example.com');
  for (const host of ['example.com', 'example.com.', 'www.example.com:9000', 'a.b.example.com']) {
    assert.ok(matches(rule, 'http://' + host + '/notes'));
  }
  for (const host of ['example.co', 'notexample.com', 'example.com.evil.org']) {
    assert.ok(!matches(rule, 'https://' + host + '/example.com'));
  }
  assert.equal(parseTarget('bücher.example').value, 'xn--bcher-kva.example');
});

test('non-web links and invalid hosts are not accepted', () => {
  for (const bad of ['', 'https://', 'chrome://extensions', 'javascript:alert(1)', 'https://user:pass@example.com',
    'example .org', 'example..org', 'https://*.example.com']) {
    assert.throws(() => parseTarget(bad));
  }
});

test('Google links match one case-sensitive file ID across accounts and views', () => {
  const id = '1ABcd-xyz_8765';
  const source = 'https://docs.google.com/document/u/0/d/' + id + '/edit#heading=h.test';
  const doc = parseTarget(source, 'auto', 'Notes');
  assert.equal(doc.value, id);
  assert.equal(doc.label, 'Notes');
  assert.equal(parseTarget(source, 'site').value, 'docs.google.com');
  assert.throws(() => parseTarget('https://notgoogle.com/document/d/' + id, 'doc'));
  assert.throws(() => parseTarget('https://docs.google.com/document/u/0/', 'doc'));
  assert.throws(() => parseTarget('https://drive.google.com/drive/my-drive'));
  for (const link of [
    source, 'https://docs.google.com/document/d/' + id + '/preview',
    'https://drive.google.com/file/d/' + id + '/view?usp=sharing',
    'https://drive.google.com/open?authuser=0&id=' + id + '&usp=sharing',
    'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=0',
    'https://docs.google.com/presentation/d/' + id + '/present'
  ]) {
    assert.equal(parseTarget(link).value, id);
    assert.ok(matches(doc, link));
  }
  for (const link of [source.replace(id, id + 'z'), source.replace(id, id.toLowerCase()),
    source.replace('google.com', 'google.com.example.com'), source.replace('/d/', '/folder/')]) {
    assert.ok(!matches(doc, link));
  }
});

test('a file lock takes precedence over a website grant; grants apply to one tab', () => {
  const url = 'https://docs.google.com/document/d/1ABcd-xyz_8765/edit';
  const site = parseTarget('google.com');
  const doc = parseTarget(url);
  assert.equal(findRule([site, doc], url), doc);
  const [redirect, block] = networkRules([doc], 'chrome-extension://test/locked.html');
  assert.equal(redirect.action.type, 'redirect');
  assert.equal(block.action.type, 'block');
  const grant = allowRule({ rule: site, tabId: 22 });
  assert.deepEqual(grant.condition.tabIds, [22]);
  assert.ok(grant.priority < redirect.priority);
  assert.ok(allowRule({ rule: doc, tabId: 22 }).priority > redirect.priority);
});
