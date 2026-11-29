// @ts-check
'use strict';

import fs from 'node:fs';
import path from 'node:path';

const SDK_MARKER = /VizbeeSDK\s*=\s*[A-Za-z_$]/g;
const FARO_MARKER = /faro-collector/g;
const INTEGRATION_MARKER = /continuity started|deeplink received|accountregcode/g;
const MUX_MARKER = /mux-embed@/g;
const HOMESSO_MARKER = /VIZBEE_HOMESSO_READY/g;

/**
 * @typedef {{ modernSdk: number, legacySdk: number, homesso: number, faro: number, integration: number, mux: number }} BundleScan
 * @typedef {{ sdk: boolean, homesso: boolean, faro: boolean }} RuntimeProbe
 */

/**
 * @param {string} dir built app dir (contains assets/)
 * @returns {BundleScan}
 */
export function scanBundle(dir) {
  const assets = path.join(dir, 'assets');
  /** @type {BundleScan} */
  const scan = { modernSdk: 0, legacySdk: 0, homesso: 0, faro: 0, integration: 0, mux: 0 };
  for (const name of fs.readdirSync(assets)) {
    if (!name.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(assets, name), 'utf8');
    const sdk = (src.match(SDK_MARKER) ?? []).length;
    if (name.includes('-legacy-')) scan.legacySdk += sdk;
    else {
      scan.modernSdk += sdk;
      scan.homesso += (src.match(HOMESSO_MARKER) ?? []).length;
    }
    scan.faro += (src.match(FARO_MARKER) ?? []).length;
    scan.integration += (src.match(INTEGRATION_MARKER) ?? []).length;
    scan.mux += (src.match(MUX_MARKER) ?? []).length;
  }
  return scan;
}

/**
 * @param {BundleScan} scan
 * @param {boolean} withVizbee
 * @param {boolean} [mux]
 * @returns {string[]}
 */
export function bundleProblems(scan, withVizbee, mux = false) {
  const problems = [];
  const want = withVizbee ? 1 : 0;
  if (scan.modernSdk !== want) problems.push(`expected ${want} Vizbee SDK in the bundle, found ${scan.modernSdk}`);
  if (scan.legacySdk > want) problems.push(`expected at most ${want} Vizbee SDK in the legacy bundle, found ${scan.legacySdk}`);
  if (scan.homesso !== want) problems.push(`expected ${want} HomeSSO SDK in the bundle, found ${scan.homesso}`);
  if (!withVizbee && scan.integration > 0) problems.push('the app\'s Vizbee integration code is in the bundle (VizbeeService / HomeSSOService not swapped for the vanilla stubs)');
  if (withVizbee && scan.integration === 0) problems.push('the app\'s Vizbee integration code is missing from the bundle');
  if (scan.faro > 0) problems.push('Grafana Faro is in the bundle (perf builds must set FARO_ENABLED=false)');
  if (mux && scan.mux === 0) problems.push('Mux monitoring is missing from the bundle (MUX_ENABLED=true expected)');
  if (!mux && scan.mux > 0) problems.push('Mux monitoring is in the bundle (MUX_ENABLED should be false for this case)');
  return problems;
}

/**
 * @param {string} dir
 * @param {boolean} withVizbee
 * @param {boolean} [mux]
 * @returns {BundleScan}
 */
export function verifyBundle(dir, withVizbee, mux = false) {
  const scan = scanBundle(dir);
  const problems = bundleProblems(scan, withVizbee, mux);
  if (problems.length) {
    throw new Error(`build ${dir} is not the ${withVizbee ? 'with-Vizbee' : 'without-Vizbee'}${mux ? ' + Mux' : ''} variant: ${problems.join('; ')}`);
  }
  return scan;
}

export const RUNTIME_PROBE =
  "JSON.stringify({sdk:!!window.VizbeeSDK,homesso:!!(window.vizbee&&window.vizbee.homesso),faro:!!window.faro})";

/**
 * @param {RuntimeProbe} probe
 * @param {boolean} withVizbee
 * @returns {string[]}
 */
export function runtimeProblems(probe, withVizbee) {
  const problems = [];
  if (probe.sdk !== withVizbee) problems.push(`Vizbee SDK ${probe.sdk ? 'loaded' : 'not loaded'} on the TV`);
  if (probe.homesso !== withVizbee) problems.push(`HomeSSO SDK ${probe.homesso ? 'loaded' : 'not loaded'} on the TV`);
  if (probe.faro) problems.push('Grafana Faro running on the TV');
  return problems;
}

/**
 * @param {import('./cdp.js').Cdp} cdp
 * @param {boolean} withVizbee
 * @returns {Promise<RuntimeProbe>}
 */
export async function verifyRuntime(cdp, withVizbee) {
  /** @type {RuntimeProbe} */
  const probe = JSON.parse(await cdp.evaluate(RUNTIME_PROBE));
  const problems = runtimeProblems(probe, withVizbee);
  if (problems.length) {
    throw new Error(`running app is not the ${withVizbee ? 'with-Vizbee' : 'without-Vizbee'} variant: ${problems.join('; ')}`);
  }
  return probe;
}

export const MUX_PROBE =
  "(function(){var v=document.querySelector('video');return !!(window.mux&&v&&v.mux)})()";

/**
 * @param {boolean} attached
 * @param {boolean} mux
 * @returns {string[]}
 */
export function muxProblems(attached, mux) {
  if (mux && !attached) return ['Mux is not monitoring the <video> on the TV (mux-embed failed to load or attach)'];
  if (!mux && attached) return ['Mux is monitoring the <video> in a case without Mux'];
  return [];
}

/**
 * Run after a playback phase: the <video> exists only on the player route.
 * @param {import('./cdp.js').Cdp} cdp
 * @param {boolean} mux
 * @returns {Promise<boolean>}
 */
export async function verifyMux(cdp, mux) {
  const attached = Boolean(await cdp.evaluate(MUX_PROBE));
  const problems = muxProblems(attached, mux);
  if (problems.length) throw new Error(`running app is not the ${mux ? 'with-Mux' : 'without-Mux'} variant: ${problems.join('; ')}`);
  return attached;
}
