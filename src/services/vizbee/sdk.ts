import type { VizbeeSDK } from '@vizbeetv/sdk';

export async function loadVizbeeSdk(): Promise<VizbeeSDK | null> {
  if (!__VZB_ENABLED__ || !__VIZBEE_SDK__) return null;
  const mod = await import('vizbee-sdk');
  return mod.default ?? null;
}
