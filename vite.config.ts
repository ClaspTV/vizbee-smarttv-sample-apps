import { defineConfig, Plugin } from 'vite';
import legacy from '@vitejs/plugin-legacy';
import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';

const APP_VERSION: string = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version;
const HOMESSO_SDK_VERSION: string = JSON.parse(
  readFileSync(new URL('./node_modules/@vizbeetv/homesso-sdk/package.json', import.meta.url), 'utf8'),
).version;

// Per-platform builds. `vite build --mode <platform>` produces dist/<platform>/
// containing only that platform's adapter. The mode string is replaced inline
// in PlatformFactory's switch (via the __PLATFORM__ define), so unused adapter
// branches tree-shake away.
//
// Modes: 'viziosmartcast' | 'tizen' | 'webos' | 'xbox' | 'desktop'.
// `vite dev` defaults to mode 'development', which we map to 'desktop'.
//
// Target ES2015 for older TV browser engines. The binding constraint is
// webOS 4 (Chromium 53): async/await is native in ES2017 but didn't ship
// until Chrome 55, so an ES2017 bundle throws SyntaxError on parse there and
// renders a grey screen. ES2015 down-levels async/await to generators, which
// Chromium 53 supports; every newer engine (Tizen 5, Vizio, Xbox, webOS 5+)
// handles it fine.
const PLATFORM_MODES = new Set(['viziosmartcast', 'tizen', 'webos', 'xbox', 'firetv', 'desktop']);

const SDK_SUBPATH: Record<string, string> = {
  tizen: 'samsung-el',
  webos: 'lg-el',
  xbox: 'xbox-el',
  viziosmartcast: 'vizio-el',
};
const SDK_PACKAGE_RE = /^@vizbeetv\/sdk\/([a-z]+-el)\/(es5|es6)$/;
const SDK_STUB = fileURLToPath(new URL('./src/services/vizbee/sdk.stub.ts', import.meta.url));

const VANILLA_SWAPS: Record<string, string> = {
  [fileURLToPath(new URL('./src/services/vizbee/VizbeeService.ts', import.meta.url))]: fileURLToPath(
    new URL('./src/services/vizbee/VizbeeService.vanilla.ts', import.meta.url),
  ),
  [fileURLToPath(new URL('./src/services/homesso/HomeSSOService.ts', import.meta.url))]: fileURLToPath(
    new URL('./src/services/homesso/HomeSSOService.vanilla.ts', import.meta.url),
  ),
};

function vanillaServices(enabled: boolean): Plugin {
  return {
    name: 'vanilla-vizbee-services',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (enabled || !importer) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved && VANILLA_SWAPS[resolved.id] ? VANILLA_SWAPS[resolved.id] : null;
    },
  };
}

function resolveEs(): 'es5' | 'es6' {
  const es = process.env.VIZBEE_ES ?? 'es5';
  if (es !== 'es5' && es !== 'es6') throw new Error(`VIZBEE_ES must be es5 or es6, got "${es}"`);
  return es;
}

function resolveVizbeeSdk(platform: string, enabled: boolean): { pkg: string; entry: string; es: 'es5' | 'es6' } {
  const sub = SDK_SUBPATH[platform];
  if (!enabled || !sub) return { pkg: '', entry: SDK_STUB, es: resolveEs() };
  const override = process.env.VIZBEE_SDK_NPM_PACKAGE ?? '';
  const es = resolveEs();
  const pkg = override || `@vizbeetv/sdk/${sub}/${es}`;
  const m = SDK_PACKAGE_RE.exec(pkg);
  if (!m || m[1] !== sub) {
    throw new Error(`VIZBEE_SDK_NPM_PACKAGE "${pkg}" is not the ${platform} elementless build (@vizbeetv/sdk/${sub}/es5|es6)`);
  }
  const localDir = process.env.PERF_SDK_DIR?.replace(/\/$/, '');
  return { pkg, entry: localDir ? `${localDir}/${m[1]}/${m[2]}/index.js` : pkg, es: m[2] as 'es5' | 'es6' };
}
const VIZIO_COMPANION_LIB_URL = 'http://localhost:12345/scfs/cl/js/vizio-companion-lib.js';

// Inject the Vizio companion library <script> only into Vizio builds. The URL
// resolves on the TV's own loopback; on every other platform it would 404, so
// we omit it from the HTML entirely rather than gating at runtime.
function vizioCompanionScript(platform: string): Plugin {
  return {
    name: 'vizio-companion-script',
    transformIndexHtml(html) {
      if (platform !== 'viziosmartcast') return html;
      return html.replace(
        /<\/body>/,
        `    <script src="${VIZIO_COMPANION_LIB_URL}"></script>\n  </body>`,
      );
    },
  };
}

// Inject the Samsung Product API (window.webapis) loader only into Tizen builds.
// $WEBAPIS is resolved by the Tizen Web Runtime to the on-device library path.
// It's a classic (non-module) script so it executes before the deferred module
// bundle — window.webapis is ready by the time app code runs.
const TIZEN_WEBAPIS_SCRIPT =
  '<script type="text/javascript" src="$WEBAPIS/webapis/webapis.js"></script>';
function tizenWebapisScript(platform: string): Plugin {
  return {
    name: 'tizen-webapis-script',
    transformIndexHtml(html) {
      if (platform !== 'tizen') return html;
      return html.replace(/<head>/, `<head>\n    ${TIZEN_WEBAPIS_SCRIPT}`);
    },
  };
}

// Ship LG's webOSTV.js (Apache-2.0) and load it only in webOS builds. It defines
// window.webOS.service.request (a PalmServiceBridge wrapper) — the API the Vizbee
// SDK guards on (`if (window.webOS) webOS.service.request(...)`) to read device
// info (model/firmware/sdkVersion via systemproperty, deviceId via sm, network
// via connectionmanager). Without it window.webOS is undefined and the SDK skips
// every Luna call, so the backend receives empty/unknown device values. Loaded as
// a classic <head> script so window.webOS exists before the deferred module
// bundle (and thus before the SDK) runs. Vendored at vendor/webOSTV.js.
const WEBOS_TV_JS_FILENAME = 'webOSTV.js';
function webosTvScript(platform: string): Plugin {
  return {
    name: 'webos-tv-script',
    transformIndexHtml(html) {
      if (platform !== 'webos') return html;
      return html.replace(
        /<head>/,
        `<head>\n    <script src="${WEBOS_TV_JS_FILENAME}"></script>`,
      );
    },
    generateBundle() {
      if (platform !== 'webos') return;
      this.emitFile({
        type: 'asset',
        fileName: WEBOS_TV_JS_FILENAME,
        source: readFileSync(new URL('./vendor/webOSTV.js', import.meta.url), 'utf8'),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const platform = PLATFORM_MODES.has(mode) ? mode : 'desktop';
  const vzbEnabled = process.env.VZB_ENABLED !== 'false';
  const sdk = resolveVizbeeSdk(platform, vzbEnabled);
  const { es } = sdk;
  const homessoEntry = vzbEnabled ? `@vizbeetv/homesso-sdk/${es}` : SDK_STUB;
  const faroEnabled = process.env.FARO_ENABLED !== 'false';
  const muxEnabled = process.env.MUX_ENABLED === 'true';
  const muxEnvKey = process.env.MUX_ENV_KEY ?? '';

  return {
    base: './',
    // Build-time stamp so the running app can report which build it is (shown
    // in Settings → Device). Each per-folder build gets its own timestamp.
    define: {
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
      __VIZBEE_SDK__: JSON.stringify(sdk.pkg),
      __VIZBEE_ES__: JSON.stringify(es),
      __HOMESSO_SDK_VERSION__: JSON.stringify(HOMESSO_SDK_VERSION),
      __APP_VERSION__: JSON.stringify(APP_VERSION),
      __VZB_ENABLED__: JSON.stringify(vzbEnabled),
      __FARO_ENABLED__: JSON.stringify(faroEnabled),
      __MUX_ENABLED__: JSON.stringify(muxEnabled),
      __MUX_ENV_KEY__: JSON.stringify(muxEnvKey),
      __PERF_HOOKS__: JSON.stringify(process.env.PERF_HOOKS === 'true'),
    },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${fileURLToPath(new URL('./src', import.meta.url))}/` },
        // PlatformFactory imports `@active-adapter`; we point it at the per-
        // platform shim so only one adapter is statically imported and the
        // others tree-shake out of the bundle entirely.
        {
          find: /^@active-adapter$/,
          replacement: fileURLToPath(new URL(`./src/core/platform/active/${platform}.ts`, import.meta.url)),
        },
        { find: /^vizbee-sdk$/, replacement: sdk.entry },
        { find: /^vizbee-homesso-sdk$/, replacement: homessoEntry },
      ],
    },
    plugins: [
      vanillaServices(vzbEnabled),
      vizioCompanionScript(platform),
      tizenWebapisScript(platform),
      webosTvScript(platform),
      // Legacy (nomodule) bundle for pre-ES-module TV engines. Vite's default
      // output is <script type="module">, which only Chromium 61+ runs; webOS 4
      // is Chromium 53, so it silently ignores the module script and renders a
      // grey screen. plugin-legacy emits a SystemJS <script nomodule> fallback
      // (loaded precisely by engines without module support) plus core-js
      // polyfills for the Web APIs missing on these old engines. Modern TVs keep
      // the module build. Skipped for the desktop dev target. targets drives the
      // polyfill set; Chromium 53 (webOS 4) is the oldest engine we ship to.
      ...(platform === 'desktop'
        ? []
        : [legacy({ targets: ['chrome >= 53'], modernPolyfills: true })]),
    ],
    build: {
      target: 'es2015',
      outDir: `dist/${platform}`,
      assetsDir: 'assets',
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        output: {
          // Content-hashed filenames: each build emits a unique URL
          // (index-<hash>.js). This is REQUIRED for correct caching — deploy-s3
          // serves assets/* as `immutable, max-age=1y`, which is only safe when
          // the name changes per build. With a fixed name (assets/index.js) the
          // TV webview cached the bundle for a year and never picked up
          // redeploys (version/date frozen). index.html is served no-cache and
          // is regenerated to point at the new hash, so devices auto-refresh.
          // Nothing references these by a fixed name (the hosted index.html is
          // the only entry point), so hashing is safe for all platform builds.
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    server: {
      host: true,
      port: 5173,
      // Leading dot allows the domain + all subdomains, so rotating
      // ngrok-free URLs work without editing this per session.
      allowedHosts: ['.ngrok-free.app'],
    },
    preview: {
      host: true,
      port: 4173,
      allowedHosts: ['.ngrok-free.app'],
    },
  };
});
