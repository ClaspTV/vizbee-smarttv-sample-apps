declare module 'vizbee-sdk' {
  import type { VizbeeSDK } from '@vizbeetv/sdk';
  const sdk: VizbeeSDK | undefined;
  export { sdk as default };
}

declare module 'vizbee-homesso-sdk' {
  export * from '@vizbeetv/homesso-sdk';
}
