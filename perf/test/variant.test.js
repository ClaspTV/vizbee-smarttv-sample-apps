// @ts-check
'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanBundle, bundleProblems, verifyBundle, runtimeProblems, muxProblems } from '../lib/variant.js';

/** @param {Record<string, string>} files @returns {string} */
function makeBuild(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-variant-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'assets', name), src);
  return dir;
}

const SDK = 'if(window){window.VizbeeSDK=Pa;window.vizbee=window.VizbeeSDK}';
const HOMESSO = 'window.dispatchEvent(new Event("VIZBEE_HOMESSO_READY"));';
const SDK_UNMINIFIED = 'window.VizbeeSDK = VizbeeSDK$1;';
const APP = 'console.log("[VZBPERF] app launched");var x=window.VZB&&window.VZB.VERSION;';
const INTEGRATION = 'log.info("continuity started");fetch(base+"/accountregcode");';

test('vanilla build passes as without-Vizbee and fails as with-Vizbee', () => {
  const dir = makeBuild({ 'index-a.js': APP, 'index-legacy-b.js': APP, 'polyfills-c.js': '' });
  assert.deepEqual(scanBundle(dir), { modernSdk: 0, legacySdk: 0, homesso: 0, faro: 0, integration: 0, mux: 0 });
  assert.doesNotThrow(() => verifyBundle(dir, false));
  assert.throws(() => verifyBundle(dir, true), /expected 1 Vizbee SDK/);
});

test('one SDK in modern + legacy passes as with-Vizbee', () => {
  const dir = makeBuild({ 'index-a.js': SDK, 'index-b.js': APP + INTEGRATION, 'index-c.js': HOMESSO, 'index-legacy-c.js': SDK, 'index-legacy-d.js': APP + INTEGRATION + HOMESSO });
  assert.deepEqual(scanBundle(dir), { modernSdk: 1, legacySdk: 1, homesso: 1, faro: 0, integration: 4, mux: 0 });
  assert.doesNotThrow(() => verifyBundle(dir, true));
  assert.throws(() => verifyBundle(dir, false), /expected 0 Vizbee SDK/);
});

test('single-bundle unminified build (Tizen legacy config, deep dive) is detected', () => {
  const dir = makeBuild({ 'index-a.js': APP + INTEGRATION + HOMESSO + SDK_UNMINIFIED });
  assert.equal(scanBundle(dir).modernSdk, 1);
  assert.doesNotThrow(() => verifyBundle(dir, true));
});

test('two SDKs in one build (the old static samsung import) fail', () => {
  const dir = makeBuild({ 'index-a.js': SDK, 'index-b.js': SDK });
  assert.match(bundleProblems(scanBundle(dir), true).join(), /found 2/);
});

test('Faro in a perf build fails both variants', () => {
  const dir = makeBuild({ 'index-a.js': APP + 'url:"https://faro-collector-prod-us-east-2.grafana.net/collect/x"' });
  assert.throws(() => verifyBundle(dir, false), /Faro/);
});

test('runtime probe must match the case', () => {
  assert.deepEqual(runtimeProblems({ sdk: false, homesso: false, faro: false }, false), []);
  assert.deepEqual(runtimeProblems({ sdk: true, homesso: true, faro: false }, true), []);
  assert.equal(runtimeProblems({ sdk: true, homesso: true, faro: false }, false).length, 2);
  assert.equal(runtimeProblems({ sdk: false, homesso: true, faro: false }, true).length, 1);
  assert.match(runtimeProblems({ sdk: false, homesso: false, faro: true }, false).join(), /Faro/);
});

test('vanilla build with the app integration code still in it fails', () => {
  const dir = makeBuild({ 'index-a.js': APP + INTEGRATION });
  assert.throws(() => verifyBundle(dir, false), /integration code is in the bundle/);
});

test('with-Vizbee build missing the app integration code fails', () => {
  const dir = makeBuild({ 'index-a.js': APP + SDK + HOMESSO });
  assert.throws(() => verifyBundle(dir, true), /integration code is missing/);
});

const MUX = 'var u="https://cdn.jsdelivr.net/npm/mux-embed@5.9.0/dist/mux.js";';

test('Mux build must carry mux-embed; other builds must not', () => {
  const muxBuild = makeBuild({ 'index-a.js': APP + MUX });
  assert.equal(scanBundle(muxBuild).mux, 1);
  assert.doesNotThrow(() => verifyBundle(muxBuild, false, true));
  assert.throws(() => verifyBundle(muxBuild, false, false), /Mux monitoring is in the bundle/);
  const plain = makeBuild({ 'index-a.js': APP });
  assert.throws(() => verifyBundle(plain, false, true), /Mux monitoring is missing/);
});

test('runtime Mux probe must match the case', () => {
  assert.deepEqual(muxProblems(true, true), []);
  assert.deepEqual(muxProblems(false, false), []);
  assert.match(muxProblems(false, true).join(), /not monitoring/);
  assert.match(muxProblems(true, false).join(), /without Mux/);
});

test('HomeSSO SDK must be bundled in with-Vizbee builds only', () => {
  const noSso = makeBuild({ 'index-a.js': APP + INTEGRATION + SDK });
  assert.throws(() => verifyBundle(noSso, true), /expected 1 HomeSSO SDK/);
  const vanilla = makeBuild({ 'index-a.js': APP + HOMESSO });
  assert.throws(() => verifyBundle(vanilla, false), /expected 0 HomeSSO SDK/);
});
