import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  parseWaitData,
  resolveSmokeRoute,
  scrollPageToSelector,
  waitForPageData,
} from '../scripts/smoke-automator.mjs';

test('smoke defaults to app.json pages[0]', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-smoke-route-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({ appid: 'wx123' }));
  await writeFile(path.join(tempDir, 'app.json'), JSON.stringify({
    pages: ['pages/home/index', 'pages/mine/index'],
  }));

  assert.equal(await resolveSmokeRoute(tempDir), '/pages/home/index');
});

test('smoke keeps an explicit route override', async () => {
  assert.equal(await resolveSmokeRoute('/not/read', 'pages/mine/index'), '/pages/mine/index');
  assert.equal(await resolveSmokeRoute('/not/read', '/pages/account/index'), '/pages/account/index');
});

test('smoke rejects app.json without a first page', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-smoke-empty-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({ appid: 'wx123' }));
  await writeFile(path.join(tempDir, 'app.json'), JSON.stringify({ pages: [] }));

  await assert.rejects(resolveSmokeRoute(tempDir), /pages\[0\] 缺失/);
});

test('smoke resolves app.json through project.config miniprogramRoot', async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'wx-smoke-nested-'));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await mkdir(path.join(tempDir, 'miniprogram'), { recursive: true });
  await writeFile(path.join(tempDir, 'project.config.json'), JSON.stringify({
    appid: 'wx0000000000000000',
    miniprogramRoot: 'miniprogram/',
  }));
  await writeFile(path.join(tempDir, 'miniprogram', 'app.json'), JSON.stringify({
    pages: ['pages/home/index'],
  }));

  assert.equal(await resolveSmokeRoute(tempDir), '/pages/home/index');
});

test('smoke parses and deduplicates wait-data keys', () => {
  assert.deepEqual(parseWaitData('districts, addons,banners,districts'), [
    'districts',
    'addons',
    'banners',
  ]);
});

test('smoke waits until every requested data array is populated', async () => {
  const states = [
    { districts: [], addons: [] },
    { districts: [{ name: 'north' }], addons: [] },
    { districts: [{ name: 'north' }], addons: [{ name: 'addon-a' }] },
  ];
  let readIndex = 0;
  let clock = 0;
  const page = {
    data: async () => states[Math.min(readIndex++, states.length - 1)],
  };
  const data = await waitForPageData(page, ['districts', 'addons'], {
    timeout: 1000,
    interval: 10,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });

  assert.equal(data.districts.length, 1);
  assert.equal(data.addons.length, 1);
  assert.equal(readIndex, 3);
});

test('smoke fails closed when requested page data never loads', async () => {
  let clock = 0;
  await assert.rejects(waitForPageData({ data: async () => ({ districts: [] }) }, 'districts', {
    timeout: 20,
    interval: 10,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  }), /等待页面数据超时：districts/);
});

test('smoke scrolls to an element offset before taking evidence', async () => {
  const calls = [];
  const page = {
    $: async (selector) => selector === '.addon-list' ? { offset: async () => ({ top: 980 }) } : null,
    waitFor: async (ms) => calls.push(['waitFor', ms]),
  };
  const miniProgram = {
    pageScrollTo: async (top) => calls.push(['pageScrollTo', top]),
  };

  const result = await scrollPageToSelector(miniProgram, page, '.addon-list');
  assert.deepEqual(result, { selector: '.addon-list', scrollTop: 956 });
  assert.deepEqual(calls, [['pageScrollTo', 956], ['waitFor', 250]]);
});
