/**
 * Branded identifier types. They are plain strings at runtime, but the brand
 * stops a MediaId from being passed where a ProjectId is expected.
 */
declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type ProjectId = Brand<string, 'ProjectId'>;
export type MediaId = Brand<string, 'MediaId'>;
export type TrackId = Brand<string, 'TrackId'>;
export type ClipId = Brand<string, 'ClipId'>;
export type EffectInstanceId = Brand<string, 'EffectInstanceId'>;
export type ExportId = Brand<string, 'ExportId'>;

/** Generates a random v4 UUID. Requires a secure context (https or localhost). */
export function createId<T extends string>(): Brand<string, T> {
  return globalThis.crypto.randomUUID() as Brand<string, T>;
}
