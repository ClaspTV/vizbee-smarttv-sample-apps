# Vizbee SDK integration

The app integrates the Vizbee Continuity SDK one way only: the **npm package
`@vizbeetv/sdk` in elementless mode**. The HomeSSO SDK also comes from npm
(`@vizbeetv/homesso-sdk/<es>`, same `<es>` as the continuity SDK); nothing is loaded
from a Vizbee CDN by the app itself. There are no script-tag builds, no element
mode, no dev/qa/prod origin switch and no build-switching redirect.

| Platform | Bundled build | Notes |
|---|---|---|
| Samsung Tizen | `@vizbeetv/sdk/samsung-el/<es>` | `$WEBAPIS/webapis/webapis.js` injected by `vite.config.ts` |
| LG webOS | `@vizbeetv/sdk/lg-el/<es>` | `webOSTV.js` injected by `vite.config.ts` |
| Xbox | `@vizbeetv/sdk/xbox-el/<es>` | WebView2 shell attaches `Vizbee.Xbox.WebView2Bridge` |
| Vizio SmartCast | `@vizbeetv/sdk/vizio-el/<es>` | companion lib injected by `vite.config.ts`; the SDK waits for it |
| Fire TV, desktop | none | Fire TV uses the native bridge (`platforms/firetv`); desktop is local dev |

`<es>` is `es5` (default) or `es6`, chosen at build time with `VIZBEE_ES`.

## How the build picks the SDK

`vite.config.ts` → `resolveVizbeeSdk()` aliases the module id `vizbee-sdk` to exactly
one entry:

- `@vizbeetv/sdk/<plat>-el/<VIZBEE_ES>` for the build mode;
- `VIZBEE_SDK_NPM_PACKAGE` pins it exactly (the perf harness uses this); a package
  that is not the mode's elementless build fails the build;
- `PERF_SDK_DIR=<SDK repo>/dist/npm` swaps in a local SDK build, on every platform;
- `VZB_ENABLED=false` (perf "without Vizbee"), desktop and Fire TV get
  `src/services/vizbee/sdk.stub.ts`, so no SDK code is bundled.
- `VZB_ENABLED=false` also swaps `VizbeeService` and `HomeSSOService` for the empty
  `*.vanilla.ts` stubs (`vanillaServices` plugin), so the vanilla build carries no Vizbee
  integration code. The stubs implement the real classes' public methods, so `tsc`
  catches drift.

`__VIZBEE_SDK__` carries the chosen package name (or `''`) into the app.

## Code map

| File | Role |
|---|---|
| `src/services/vizbee/sdk.ts` | The only SDK import: `loadVizbeeSdk()` lazy-imports `vizbee-sdk` after first paint |
| `src/services/vizbee/VizbeeService.ts` | `init(appId)`, deeplink handler, `startPlayback()`, `takeStartPosition()`, `sdkVersion()` |
| `src/services/vizbee/playback.ts` | `attachPlayback()`: builds the `PlayerAdapter` + `VideoInfo`, maps app states to `PlayerState` |
| `src/types/vizbee-sdk.d.ts` | Types for the `vizbee-sdk` and `vizbee-homesso-sdk` aliases |
| `src/services/homesso/HomeSSOService.ts` | The only HomeSSO import: `import('vizbee-homesso-sdk')` after `VizbeeService.sdkReady()`; sign-in flow + modal preview |
| `src/features/player/PlayerPage.ts` | Calls `startPlayback()`, pushes `notifyState()` from `<video>` events, calls `end()` on exit |

Types come from `@vizbeetv/sdk` with `import type` only. Never import a runtime value
from `@vizbeetv/sdk` or a subpath outside `sdk.ts`: the root constants module sets
`window.VizbeeSDK`, and a subpath import bundles and runs that whole SDK.

## Lifecycle

1. **Init** (`App.ts`, after first paint): `loadVizbeeSdk()`, then
   `ContinuityContext.getInstance()`, `setDeeplinkHandler()`, `start(appId)`.
   `HomeSSOService.init()` waits for `VizbeeService.sdkReady()`, then imports the HomeSSO
   SDK and calls `manager.init()`, which needs `window.vizbee.continuity.xmessages` (set by
   the continuity SDK). Desktop has no continuity SDK, so HomeSSO runs preview-only there.
2. **Playback** (`PlayerPage`): `startPlayback(meta, controls)` returns
   `{ notifyState, end }` straight away. The adapter is attached as soon as the SDK
   accepts it: `setPlayerAdapterWithVideoInfo` returns `false` until the SDK's platform
   player is ready, so the session retries every 500 ms (up to 60 s). This covers a
   deep-link boot, where the player renders before the SDK has loaded. The last state
   is pushed on attach.
3. **States**: `loadstart` → loading, `playing` → playing, `pause` → paused,
   `waiting` → buffering, `ended` → ended, `error` → error. The app never pushes
   INTERRUPTED; `removePlayerAdapter` does that.
4. **End**: leaving the player calls `end()` → `removePlayerAdapter`.
5. **Cast while playing**: the deeplink handler marks a switch, so the old session
   skips `removePlayerAdapter` and the new session's `setPlayerAdapterWithVideoInfo`
   replaces it (no extra INTERRUPTED to the phone). The cast's `startTime` is applied
   on `loadedmetadata`.
6. **Sender stop**: `stop_implicit` and `stop_reason_before_next_video` are ignored;
   any other reason exits the player.

## Hosted builds

| Folder | Build | Script |
|---|---|---|
| `<platform>/` | elementless ES5 | `npm run ship:<platform>` |
| `<platform>-es6/` | elementless ES6 | `npm run ship:<platform>:es6` |

`<platform>` is `tizen`, `webos`, `xbox`, `viziosmartcast` (scripts use `vizio`).
The installed TV shells load `<platform>/`, so shipping needs no reinstall. Hosted
builds carry `PERF_HOOKS=true` for the long perf run.

## Known SDK gaps (7.9.2) the app works around

- Types declare `HTMLAdAdapter` and `PlayerAdapter.updateVideoStatus`, which do not
  exist at runtime; not used here.
- `VideoInfo` / `VideoStatus` are typed as interfaces, but the runtime only accepts
  instances from `vizbee.continuity.messages`; the app always constructs them.
- Setting an adapter reports PLAYING on the next poll unless a state is pushed; the
  app pushes its current state on attach.
- `removePlayerAdapter` always sends INTERRUPTED, including after ENDED.
- No init-complete callback; hence the attach retry.
