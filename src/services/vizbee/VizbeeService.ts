import type { VideoInfo, VizbeeSDK } from '@vizbeetv/sdk';
import { Logger } from '@/services/logger/Logger';
import { findVideo, registerVideo } from '@/data/videos';
import { services } from '@/services/ServiceContainer';
import { loadVizbeeSdk } from './sdk';
import {
  attachPlayback,
  type AttachedPlayback,
  type PlaybackState,
  type VizbeePlayback,
  type VizbeePlaybackControls,
  type VizbeeVideoMeta,
} from './playback';

export type { PlaybackState, VizbeePlayback, VizbeePlaybackControls, VizbeeVideoMeta } from './playback';

const ATTACH_RETRY_MS = 500;
const ATTACH_MAX_TRIES = 120;
const NO_PLAYBACK: VizbeePlayback = { notifyState: () => {}, end: () => {} };

export class VizbeeService {
  private readonly log = new Logger('VizbeeService');
  private started = false;
  private loaded: Promise<VizbeeSDK | null> | null = null;
  private sdk: VizbeeSDK | null = null;
  private retryAttach: (() => void) | null = null;
  private activePlayback: VizbeePlayback | null = null;
  private switchingVideo = false;
  private readonly deeplinkGuids = new Map<string, string>();
  private readonly startPositions = new Map<string, number>();

  init(appId: string): void {
    if (this.started) {
      this.log.warn('init called twice; ignoring');
      return;
    }
    this.started = true;
    this.loaded = this.start(appId);
  }

  sdkReady(): Promise<VizbeeSDK | null> {
    return this.loaded ?? Promise.resolve(null);
  }

  private async start(appId: string): Promise<VizbeeSDK | null> {
    let sdk: VizbeeSDK | null;
    try {
      sdk = await loadVizbeeSdk();
    } catch (e) {
      this.log.error('failed to load Vizbee SDK', e);
      return null;
    }
    if (!sdk) {
      this.log.info('no Vizbee SDK in this build; continuity disabled');
      return null;
    }
    try {
      const ctx = sdk.continuity.ContinuityContext.getInstance();
      ctx.getAppAdapter().setDeeplinkHandler((info) => this.onDeeplink(info));
      ctx.start(appId);
      this.sdk = sdk;
      this.log.info('continuity started', { appId, sdk: __VIZBEE_SDK__, version: sdk.VERSION });
      this.retryAttach?.();
      return sdk;
    } catch (e) {
      this.log.error('continuity start failed', e);
      return null;
    }
  }

  sdkVersion(): string | null {
    return this.sdk?.VERSION ?? null;
  }

  takeStartPosition(videoId: string): number {
    const sec = this.startPositions.get(videoId) ?? 0;
    this.startPositions.delete(videoId);
    return sec;
  }

  startPlayback(meta: VizbeeVideoMeta, controls: VizbeePlaybackControls): VizbeePlayback {
    this.switchingVideo = false;
    if (!__VZB_ENABLED__ || !__VIZBEE_SDK__) return NO_PLAYBACK;

    const guid = this.deeplinkGuids.get(meta.id) ?? `category:${meta.isLive ? 'live' : 'vod'}::media:${meta.id}`;
    let state: PlaybackState = 'loading';
    let attached: AttachedPlayback | null = null;
    let ended = false;
    let tries = 0;
    let timer: number | undefined;

    const stopRetrying = (): void => {
      window.clearInterval(timer);
      timer = undefined;
      if (this.retryAttach === tryAttach) this.retryAttach = null;
    };
    const tryAttach = (): void => {
      if (ended || attached) return;
      if (this.sdk) {
        try {
          attached = attachPlayback(this.sdk, meta, guid, controls, state, this.log);
        } catch (e) {
          this.log.error('attach playback failed', e);
        }
      }
      if (attached) {
        stopRetrying();
      } else if (++tries >= ATTACH_MAX_TRIES) {
        this.log.warn('continuity not ready; playback not reported to the sender', { id: meta.id });
        stopRetrying();
      }
    };

    const playback: VizbeePlayback = {
      notifyState: (next) => {
        state = next;
        attached?.notifyState(next);
      },
      end: () => {
        if (ended) return;
        ended = true;
        stopRetrying();
        if (this.activePlayback === playback) this.activePlayback = null;
        attached?.detach(!this.switchingVideo);
      },
    };

    this.activePlayback?.end();
    this.activePlayback = playback;
    this.retryAttach = tryAttach;
    tryAttach();
    if (!attached && !ended && this.retryAttach === tryAttach) {
      timer = window.setInterval(tryAttach, ATTACH_RETRY_MS);
    }
    return playback;
  }

  reset(): void {
    this.activePlayback?.end();
  }

  private onDeeplink(videoInfo: VideoInfo): void {
    const guid = videoInfo?.guid ?? '';
    const videoUrl = videoInfo?.videoUrl ?? '';
    const startTimeSec = Math.max(0, (videoInfo?.startTime ?? 0) / 1000);
    this.log.info('deeplink received', {
      guid,
      title: videoInfo?.title,
      videoUrl,
      deeplink: videoInfo?.deeplink,
      isLive: videoInfo?.isLive,
      startTimeSec,
      customMetadata: videoInfo?.customMetadata,
    });
    if (!guid) {
      this.log.warn('deeplink: missing guid; ignoring', videoInfo);
      return;
    }

    const mediaId = guid.split(':').pop() ?? guid;
    let video = findVideo(guid) ?? findVideo(mediaId);
    if (!video) {
      if (!videoUrl) {
        this.log.warn('deeplink: no catalog match and no videoUrl to play', { guid, mediaId });
        return;
      }
      video = {
        id: guid,
        title: videoInfo?.title || 'Cast video',
        description: videoInfo?.desc || '',
        posterUrl: videoInfo?.imgUrl || '',
        videoUrl,
        durationSec: 0,
        isLive: videoInfo?.isLive,
      };
      registerVideo(video);
      this.log.info('deeplink: registered cast video', { id: video.id, videoUrl });
    }

    this.deeplinkGuids.set(video.id, guid);
    if (startTimeSec > 0) this.startPositions.set(video.id, startTimeSec);
    this.switchingVideo = this.activePlayback !== null;
    this.log.info('deeplink: navigating to player', { id: video.id, startTimeSec });
    services().router.navigate(`/player/${encodeURIComponent(video.id)}`);
  }
}
