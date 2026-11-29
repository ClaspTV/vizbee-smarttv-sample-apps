import { findVideo } from '@/data/videos';
import { services } from '@/services/ServiceContainer';
import { createFocusableButton } from '@/components/FocusableButton';
import { attachMuxMonitor } from '@/services/mux/mux';

const SEEK_STEP_SEC = 10;

let sharedVideoEl: HTMLVideoElement | undefined;

function acquirePlayerVideo(posterUrl: string): HTMLVideoElement {
  if (!sharedVideoEl) {
    sharedVideoEl = document.createElement('video');
    sharedVideoEl.className = 'player__video';
    sharedVideoEl.preload = 'auto';
  }
  const el = sharedVideoEl;
  el.autoplay = true;
  el.poster = posterUrl;
  return el;
}

function detachMuxMonitor(videoEl: HTMLVideoElement): void {
  const monitored = videoEl as unknown as { mux?: { destroy?: () => void } };
  try {
    monitored.mux?.destroy?.();
  } catch {}
}

export function renderPlayerPage(
  root: HTMLElement,
  params: Record<string, string>,
): () => void {
  root.innerHTML = '';
  const id = params.id;
  const video = findVideo(id);
  if (!video) {
    services().router.navigate('/home');
    return () => {};
  }

  const page = document.createElement('div');
  page.className = 'player-page';

  const videoEl = acquirePlayerVideo(video.posterUrl);
  const detachSource = attachVideoSource(videoEl, video);
  const onPlayingLog = (): void => console.log(`[VZBPERF] video playing ${video.id}`);
  videoEl.addEventListener('playing', onPlayingLog, { once: true });
  // Explicit play() backs up the autoplay attribute — TV browsers vary on whether
  // it fires after a hash-route nav where the click's gesture context is consumed.
  videoEl.play().catch((e) => console.warn('autoplay rejected', e?.name, e?.message));

  // Overlay (gradient + metadata + controls)
  const overlay = document.createElement('div');
  overlay.className = 'player__overlay';

  const meta = document.createElement('div');
  meta.className = 'player__meta';
  const title = document.createElement('h1');
  title.className = 'player__title';
  title.textContent = video.title;
  const desc = document.createElement('p');
  desc.className = 'player__desc';
  desc.textContent = video.description;
  meta.appendChild(title);
  meta.appendChild(desc);

  const controls = document.createElement('div');
  controls.className = 'player__controls';
  const timeEl = document.createElement('span');
  timeEl.className = 'player__time';
  timeEl.textContent = '0:00 / --:--';
  const progress = document.createElement('div');
  progress.className = 'player__progress';
  progress.setAttribute('data-focusable', 'true');
  progress.setAttribute('data-claim-axes', 'x');
  progress.setAttribute('tabindex', '-1');
  progress.setAttribute('role', 'slider');
  progress.setAttribute('aria-label', 'Seek');
  const progressFill = document.createElement('div');
  progressFill.className = 'player__progress-fill';
  progress.appendChild(progressFill);

  const seekBy = (deltaSec: number): void => {
    const dur = videoEl.duration || video.durationSec;
    videoEl.currentTime = Math.max(0, Math.min(dur, (videoEl.currentTime || 0) + deltaSec));
  };
  const seekBack = (): void => seekBy(-SEEK_STEP_SEC);
  const seekForward = (): void => seekBy(SEEK_STEP_SEC);

  // Smooth held-key seek for REWIND/FAST_FORWARD: first press starts a setInterval
  // scrub, later keydowns extend a debounce window, keyup/timeout commits.
  let pendingSeekTime: number | undefined;
  let seekDirection: -1 | 1 | 0 = 0;
  let seekAnimInterval: number | undefined;
  let seekCommitTimer: number | undefined;
  let seekLastMs = 0;
  const SEEK_SPEED_PCT = 15; // % of total duration per real-second held

  const updateSeekBar = (t: number): void => {
    const dur = videoEl.duration || video.durationSec;
    if (dur && isFinite(dur)) {
      progressFill.style.width = `${Math.max(0, Math.min(100, (t / dur) * 100))}%`;
    }
    timeEl.textContent = `${formatTime(t)} / ${formatTime(dur)}`;
  };

  const stopSeekAnim = (): void => {
    window.clearInterval(seekAnimInterval);
    seekAnimInterval = undefined;
    seekLastMs = 0;
  };

  const commitSeek = (): void => {
    stopSeekAnim();
    window.clearTimeout(seekCommitTimer);
    seekDirection = 0;
    progressFill.classList.remove('player__progress-fill--scrubbing');
    if (pendingSeekTime !== undefined) {
      videoEl.currentTime = pendingSeekTime;
      pendingSeekTime = undefined;
    }
  };

  const onSeekKeyDown = (direction: -1 | 1): void => {
    if (pendingSeekTime === undefined) {
      // First press: jump immediately and start the animation.
      const dur = videoEl.duration || video.durationSec;
      pendingSeekTime = Math.max(0, Math.min(dur || 0, (videoEl.currentTime ?? 0) + direction * SEEK_STEP_SEC));
      seekDirection = direction;
      // Disable CSS transition so interval ticks render as instant width changes.
      progressFill.classList.add('player__progress-fill--scrubbing');
      updateSeekBar(pendingSeekTime);
      stopSeekAnim();
      seekLastMs = performance.now();
      seekAnimInterval = window.setInterval(() => {
        if (pendingSeekTime === undefined || seekDirection === 0) return;
        const now = performance.now();
        const dt = (now - seekLastMs) / 1000;
        seekLastMs = now;
        const dur = videoEl.duration || video.durationSec;
        const speedSec = ((dur || 0) * SEEK_SPEED_PCT) / 100;
        pendingSeekTime = Math.max(0, Math.min(dur || 0, pendingSeekTime + seekDirection * speedSec * dt));
        updateSeekBar(pendingSeekTime);
      }, 50);
    } else if (seekDirection !== direction) {
      seekDirection = direction; // direction reversed mid-hold
    }
    // Each keydown (repeat or not) proves key is still held — push back commit.
    window.clearTimeout(seekCommitTimer);
    seekCommitTimer = window.setTimeout(commitSeek, 800);
  };

  // keyup is the most reliable "key released" signal on platforms that fire it.
  // commitSeek is idempotent so double-firing with the debounce is harmless.
  const onSeekKeyUp = (e: KeyboardEvent): void => {
    const seekKeyCodes = new Set([412, 417, 179]); // REWIND, FF, PLAY_PAUSE
    if (pendingSeekTime !== undefined && seekKeyCodes.has(e.keyCode)) {
      commitSeek();
    }
  };
  window.addEventListener('keyup', onSeekKeyUp, true);
  const togglePlay = (): void => {
    if (videoEl.paused) videoEl.play().catch((e) => console.warn('video.play() rejected', e?.name, e?.message));
    else videoEl.pause();
  };

  // Return to Home. Shared by STOP/BACK and end-of-playback; the guard prevents
  // double-navigation when 'ended' and the timeupdate fallback fire together.
  let exited = false;
  const exitPlayer = (): void => {
    if (exited) return;
    exited = true;
    services().vizbee.setVideoStop();
    services().router.back('/home');
  };

  services().vizbee.setVideo(
    {
      id: video.id,
      title: video.title,
      url: video.videoUrl,
      description: video.description,
      posterUrl: video.posterUrl,
      isLive: video.isLive,
    },
    {
      videoEl,
      onPlay: () => videoEl.play().catch((e) => console.warn('video.play() rejected', e?.name, e?.message)),
      onPause: () => videoEl.pause(),
      onSeek: (timeSec) => {
        const dur = videoEl.duration || video.durationSec;
        videoEl.currentTime = Math.max(0, Math.min(dur, timeSec));
      },
      onStop: () => {
        videoEl.pause();
        services().router.back('/home');
      },
    },
  );

  const buttons = document.createElement('div');
  buttons.className = 'player__buttons';
  const rewindBtn = createFocusableButton({
    label: `« ${SEEK_STEP_SEC}s`,
    className: 'focusable-btn--ghost player__btn',
    onActivate: seekBack,
  });
  const playPauseBtn = createFocusableButton({
    label: 'Play',
    className: 'focusable-btn--primary player__btn player__btn--play',
    onActivate: togglePlay,
  });
  const forwardBtn = createFocusableButton({
    label: `${SEEK_STEP_SEC}s »`,
    className: 'focusable-btn--ghost player__btn',
    onActivate: seekForward,
  });
  buttons.appendChild(rewindBtn);
  buttons.appendChild(playPauseBtn);
  buttons.appendChild(forwardBtn);

  controls.appendChild(timeEl);
  controls.appendChild(progress);
  controls.appendChild(buttons);

  overlay.appendChild(meta);
  overlay.appendChild(controls);

  page.appendChild(videoEl);
  page.appendChild(overlay);
  root.appendChild(page);

  // Immersive mode: hide the side menu during playback. Focus nav stays active so
  // LEFT/RIGHT moves between buttons; direct seek is on the REWIND/FAST_FORWARD keys.
  const layout = document.querySelector<HTMLElement>('.app-layout');
  layout?.classList.add('app-layout--immersive');
  services().focus.setFocus(playPauseBtn);

  // Reflect playback state in the play/pause label.
  const syncPlayLabel = (): void => {
    playPauseBtn.textContent = videoEl.paused ? 'Play' : 'Pause';
  };
  videoEl.addEventListener('play', syncPlayLabel);
  videoEl.addEventListener('pause', syncPlayLabel);

  // VOD finished — return to the previous page automatically. (Live streams
  // don't fire 'ended', so this is a no-op for them.)
  const onEnded = (): void => exitPlayer();
  videoEl.addEventListener('ended', onEnded);

  // Push player state to the Vizbee SDK. notifyPlayerState() is a no-op in element
  // mode; only active in elementless mode, mirroring how real host apps report state.
  const vzb = services().vizbee;
  const onVzbLoadStart    = (): void => vzb.notifyPlayerState('loading');
  const onVzbLoadedMeta   = (): void => vzb.notifyPlayerState('started');
  const onVzbPlaying      = (): void => vzb.notifyPlayerState('playing');
  const onVzbPause        = (): void => { if (!videoEl.ended) vzb.notifyPlayerState('paused'); };
  const onVzbEnded        = (): void => vzb.notifyPlayerState('ended');
  const onVzbWaiting      = (): void => vzb.notifyPlayerState('buffering');
  const onVzbError        = (): void => vzb.notifyPlayerState('error');
  videoEl.addEventListener('loadstart',      onVzbLoadStart);
  videoEl.addEventListener('loadedmetadata', onVzbLoadedMeta);
  videoEl.addEventListener('playing',        onVzbPlaying);
  videoEl.addEventListener('pause',          onVzbPause);
  videoEl.addEventListener('ended',          onVzbEnded);
  videoEl.addEventListener('waiting',        onVzbWaiting);
  videoEl.addEventListener('error',          onVzbError);
  // loadstart fired before setVideo(), so push the initial state now.
  vzb.notifyPlayerState('loading');

  // Auto-hide overlay after a few seconds of no input.
  let hideTimer: number | undefined;
  const showOverlay = (): void => {
    page.classList.remove('player-page--idle');
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      page.classList.add('player-page--idle');
    }, 3500);
  };
  showOverlay();

  // Progress + time — skip visual update while a debounced seek is pending.
  const onTimeUpdate = (): void => {
    const cur = videoEl.currentTime || 0;
    const dur = videoEl.duration || video.durationSec;
    if (pendingSeekTime === undefined) {
      if (dur && isFinite(dur)) {
        progressFill.style.width = `${(cur / dur) * 100}%`;
      }
      timeEl.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    }

    // Fallback for TV browsers that don't reliably fire 'ended' for HLS VOD;
    // the 1 s threshold gives HLS a segment's worth of headroom.
    const actualDur = videoEl.duration;
    if (isFinite(actualDur) && actualDur > 0 && cur >= actualDur - 1.0) {
      exitPlayer();
    }
  };
  videoEl.addEventListener('timeupdate', onTimeUpdate);

  // Belt-and-suspenders: poll videoEl.ended every 500 ms in case both 'ended'
  // and timeupdate stop firing before the threshold.
  const endedPoll = window.setInterval(() => {
    if (videoEl.ended) exitPlayer();
  }, 500);

  // Global remote shortcuts. LEFT/RIGHT move focus between buttons unless the
  // progress bar is focused, where they seek (1s held for scrub, SEEK_STEP_SEC on tap).
  const offRemote = services().remoteKeys.on(({ action, originalEvent }) => {
    showOverlay();
    switch (action) {
      case 'PLAY':
        videoEl.play().catch((e) => console.warn('video.play() rejected', e?.name, e?.message));
        break;
      case 'PAUSE':
        videoEl.pause();
        break;
      case 'PLAY_PAUSE':
        togglePlay();
        break;
      case 'REWIND':
        onSeekKeyDown(-1);
        break;
      case 'FAST_FORWARD':
        onSeekKeyDown(1);
        break;
      case 'LEFT':
        if (document.activeElement === progress) {
          seekBy(originalEvent.repeat ? -1 : -SEEK_STEP_SEC);
        }
        break;
      case 'RIGHT':
        if (document.activeElement === progress) {
          seekBy(originalEvent.repeat ? 1 : SEEK_STEP_SEC);
        }
        break;
      case 'STOP':
      case 'BACK':
        exitPlayer();
        break;
      default:
        break;
    }
  });

  return () => {
    offRemote();
    window.clearTimeout(hideTimer);
    stopSeekAnim();
    window.clearTimeout(seekCommitTimer);
    window.clearInterval(endedPoll);
    window.removeEventListener('keyup', onSeekKeyUp, true);
    pendingSeekTime = undefined;
    seekDirection = 0;
    services().vizbee.setVideoStop();
    videoEl.pause();
    videoEl.removeEventListener('play', syncPlayLabel);
    videoEl.removeEventListener('pause', syncPlayLabel);
    videoEl.removeEventListener('ended', onEnded);
    videoEl.removeEventListener('loadstart',      onVzbLoadStart);
    videoEl.removeEventListener('loadedmetadata', onVzbLoadedMeta);
    videoEl.removeEventListener('playing',        onVzbPlaying);
    videoEl.removeEventListener('pause',          onVzbPause);
    videoEl.removeEventListener('ended',          onVzbEnded);
    videoEl.removeEventListener('waiting',        onVzbWaiting);
    videoEl.removeEventListener('error',          onVzbError);
    videoEl.removeEventListener('timeupdate',     onTimeUpdate);
    videoEl.removeEventListener('playing',        onPlayingLog);
    detachMuxMonitor(videoEl);
    detachSource();
    videoEl.removeAttribute('src');
    videoEl.load();
    layout?.classList.remove('app-layout--immersive');
  };
}

// HLS plays natively on Safari and most smart-TV browsers; desktop Chrome/Firefox/Edge
// lazy-load HLS.js from a CDN. Returns a detach fn for cleanup.
function attachVideoSource(
  videoEl: HTMLVideoElement,
  video: { id: string; title: string; videoUrl: string },
): () => void {
  const url = video.videoUrl;
  const isHls = /\.m3u8(\?|$)/i.test(url);
  const nativeHls = videoEl.canPlayType('application/vnd.apple.mpegurl') !== '';
  if (!isHls || nativeHls) {
    videoEl.src = url;
    attachMuxMonitor(videoEl, { videoId: video.id, videoTitle: video.title });
    return () => {};
  }
  let hls: { destroy: () => void } | undefined;
  loadHlsJs()
    .then((Hls) => {
      if (!Hls.isSupported()) {
        videoEl.src = url; // Last-ditch — will likely fail, but no worse.
        attachMuxMonitor(videoEl, { videoId: video.id, videoTitle: video.title });
        return;
      }
      const instance = new Hls();
      instance.loadSource(url);
      instance.attachMedia(videoEl);
      hls = instance;
      attachMuxMonitor(videoEl, { hls: instance, Hls, videoId: video.id, videoTitle: video.title });
    })
    .catch(() => {
      videoEl.src = url;
    });
  return () => hls?.destroy();
}

interface HlsStatic {
  new (): { loadSource: (url: string) => void; attachMedia: (el: HTMLVideoElement) => void; destroy: () => void };
  isSupported: () => boolean;
}
let hlsLoader: Promise<HlsStatic> | undefined;
function loadHlsJs(): Promise<HlsStatic> {
  if (hlsLoader) return hlsLoader;
  hlsLoader = new Promise<HlsStatic>((resolve, reject) => {
    const existing = (window as unknown as { Hls?: HlsStatic }).Hls;
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.13/dist/hls.min.js';
    script.async = true;
    script.onload = () => {
      const loaded = (window as unknown as { Hls?: HlsStatic }).Hls;
      if (loaded) resolve(loaded);
      else reject(new Error('hls.js loaded but window.Hls missing'));
    };
    script.onerror = () => reject(new Error('hls.js script failed to load'));
    document.head.appendChild(script);
  });
  return hlsLoader;
}

function formatTime(sec: number): string {
  if (!sec || !isFinite(sec)) return '--:--';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
