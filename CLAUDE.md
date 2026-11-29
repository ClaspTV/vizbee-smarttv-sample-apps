# Vizbee Sample Webapp

One TypeScript + Vite + plain-DOM codebase (`src/`), built once per TV platform with `vite build --mode <platform>` into `dist/<platform>/`. TV apps are **hosted**: installed packages are thin shells that load the S3/CloudFront copy, so most changes ship with `npm run ship:<platform>` and no reinstall.

| Platform | Shell / manifest | Build | Deploy / sideload |
|---|---|---|---|
| Desktop (dev) | none | `npm run dev` (:5173), `npm run build` | local only; Vizbee init is skipped |
| Samsung Tizen | `platforms/tizen/config.xml` (`<content src>` = hosted URL) | `build:tizen` → `packages/tizen/*.wgt` (Tizen CLI + signing profile) | `ship:tizen*`; `tizen install -n <wgt> -- packages/tizen` |
| LG webOS | `platforms/webos/appinfo.json` + `index.html` redirect | `build:webos` → `packages/webos/*.ipk` (ares-cli) | `ship:webos*`; `ares-install`, `ares-launch`, `npm run debug:webos` |
| Xbox | `platforms/xbox/shell` (UWP + WebView2, navigates to hosted URL) | `build:xbox` (web only); `.msix` from `.github/workflows/xbox.yml` | `ship:xbox*`; Device Portal sideload of `.msix` + `.cer` |
| Vizio SmartCast | none (hosted URL) | `build:vizio` | `ship:vizio*` |
| Fire TV | `platforms/firetv` (Cordova, `vizbee-bridge` plugin) | `apk:firetv` (`FIRETV_APP_URL`), `dev:firetv` (preview + ngrok + install) | `ship:firetv`; `adb install packages/firetv/*.apk` |

Hosted layout per platform: `<platform>/` = elementless ES5 build (`ship:<platform>`), `<platform>-es6/` = elementless ES6 build (`ship:<platform>:es6`). The TV shells load `<platform>/`.

Key docs: `README.md`, `docs/architecture.md`, `docs/platforms.md`, `docs/features.md` (flags, HomeSSO), `docs/vizbee-sdk.md`, `docs/firetv-architecture.md`, `docs/performance-e2e.md` + `.claude/skills/smarttv-perf/SKILL.md` (perf harness).

## Rules that cause real bugs here

- **One SDK path: npm elementless.** `resolveVizbeeSdk()` in `vite.config.ts` aliases `vizbee-sdk` to `@vizbeetv/sdk/<plat>-el/<VIZBEE_ES>` (es5 default), to `PERF_SDK_DIR` for a local SDK build, or to `src/services/vizbee/sdk.stub.ts` (desktop, Fire TV, `VZB_ENABLED=false`). With `VZB_ENABLED=false` the `vanillaServices` plugin also swaps `VizbeeService` / `HomeSSOService` for `*.vanilla.ts` stubs; add any new public method to both. `src/services/vizbee/sdk.ts` is the only file that imports it. HomeSSO is also npm: the `vizbee-homesso-sdk` alias resolves to `@vizbeetv/homesso-sdk/<same es>`, imported only by `HomeSSOService` after `VizbeeService.sdkReady()` (its `manager.init()` needs the continuity SDK's globals). No flag selects the SDK. See `docs/vizbee-sdk.md`.
- **Only `import type` from `@vizbeetv/sdk`.** A subpath import bundles and runs that SDK in every build (it did, until `perf-harness-v1`, which polluted the perf baseline), and even the root constants module sets `window.VizbeeSDK`. Runtime constants come from the loaded SDK (`continuity.messages.PlayerState`, `continuity.adapters.VideoStopReason`). Perf builds are checked by `perf/lib/variant.js` (one SDK for "with", none for "without", no app integration code in "without", no Faro).
- **Playback attaches late on purpose.** `setPlayerAdapterWithVideoInfo` returns `false` until the SDK's platform player is ready, and a deep-link boot renders the player before the SDK loads. `VizbeeService.startPlayback()` retries every 500 ms; do not replace it with a one-shot call. Never push INTERRUPTED yourself, and do not call `removePlayerAdapter` before switching videos (the deeplink handler marks the switch).
- **One adapter per bundle.** `@active-adapter` is aliased in `vite.config.ts` to `src/core/platform/active/<platform>.ts`. A new platform needs `PLATFORM_MODES` (vite.config.ts), an `active/` shim, `PlatformName`, `PlatformFactory.supportedPlatforms`, `ALL_PLATFORMS` in `scripts/deploy-s3.sh` and, if it has an elementless SDK build, `SDK_SUBPATH` in `vite.config.ts`.
- **Platform scripts are injected per mode in `vite.config.ts`.** Vizio gets the companion lib, Tizen gets `$WEBAPIS/webapis/webapis.js`, webOS gets `vendor/webOSTV.js`. Without `webOSTV.js` the SDK skips every Luna call and reports empty device info. `webOSTV-dev.js` (launch params) is not shipped; the SDK downloads it from its CDN.
- **Do not raise `build.target` above `es2015` or drop `@vitejs/plugin-legacy`.** webOS 4 (Chromium 53) shows a grey screen on ES2017 syntax or module-only bundles. `tsconfig.json` targets ES2017 for type-checking only.
- **Keep hashed asset names.** `deploy-s3.sh` serves `assets/*` as `immutable, max-age=1y` and `index.html` as no-cache. Fixed bundle names froze TVs on old builds.
- **Deploys use `aws s3 sync --delete` into a bucket the SDK shares** (default `vzb-origin-qa`). Xbox excludes `v7/*`, `v7.*` and `es6/*` because the SDK's `xbox/` builds live under the same prefix. Keep those excludes, and do not add a platform folder that matches an SDK segment (ES6 builds go to `<platform>-es6/`, never `<platform>/es6/`).
- **Hosted URLs live in four places:** `platforms/tizen/config.xml`, `platforms/webos/index.html`, `platforms/xbox/shell/MainPage.xaml.cs` and the `FIRETV_APP_URL` default in `scripts/build-firetv.sh`. With a non-default `VIZBEE_DEPLOY_PREFIX` they keep loading the root path until you update them.
- **New remote action:** add it to the `RemoteAction` union and to every platform keymap in `src/core/input/keymaps.ts`, Desktop included.
- **Stale docs:** `docs/platforms.md` Xbox packaging (`AppxManifest.xml`, `build/xbox/`) predates the WebView2 shell.

## Conventions

- Default branch `master`. Branches are `feature/*`, `enhancement/*` and `integration/*`. GitHub PRs are merge commits (`Merge pull request #N …`).
- Commit subjects are short and imperative, sometimes with a scope prefix (`perf: …`, `fix(grafana): …`, `xbox shell: …`). There is no enforced format.
- PR body uses `.github/pull_request_template.md`. Tick `- [x] Generate Xbox Build` to get a sideloadable `.msix`. It unticks on every new push.
- `@vizbeetv/sdk` is pinned to a published release (7.9.2). To test a local SDK build without touching `package.json`, set `PERF_SDK_DIR=<sdk repo>/dist/npm` for any build or perf run.
- TypeScript strict mode, no `.js` in `src/`, named exports, `@/` → `src/`. CSS sits next to its page and is imported once in `src/main.ts`.
- Feature flags resolve as `?ff_<key>=` > localStorage `vsw.flags.v2` > `DEFAULT_FLAGS`. To add a flag, add one entry in `flags.ts`.
- Run: `npm run dev`; `npm run start:<platform>` (build + `vite preview` on :4173). Check: `npm run typecheck` (every `build:*` and `ship:*` runs it first).
- Tests: the app has none. `perf/` is a separate package with its own lockfile: `cd perf && node --test`, `npm run check`, `node perf-e2e.js --check [--platform vizio|webos|tizen]`.
