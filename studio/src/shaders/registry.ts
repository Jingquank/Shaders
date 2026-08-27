import silkSrc from '../engines/silk.engine.js?raw';
import auroraSrc from '../engines/aurora.engine.js?raw';
import webSrc from '../engines/web.engine.js?raw';
import globeSrc from '../engines/globe.engine.js?raw';
import crowdSrc from '../engines/crowd.engine.js?raw';
import scaleSrc from '../engines/scale.engine.js?raw';
import palSrc from '../engines/pal.engine.js?raw';
// @ts-ignore -- extracted verbatim data module
import { EFFECTS as EFFECTS_RAW } from './registry.data.js';
import type { RawEffect, ShaderId } from './types';

export const EFFECTS = EFFECTS_RAW as unknown as Record<ShaderId, RawEffect>;

export const SHADER_IDS = Object.keys(EFFECTS) as ShaderId[];

/** Stock engine source strings — the single text that runs live, seeds the
 *  editor, and is inlined into standalone exports. */
export const ENGINE_SOURCES: Record<ShaderId, string> = {
  silk: silkSrc,
  aurora: auroraSrc,
  web: webSrc,
  globe: globeSrc,
  crowd: crowdSrc,
  pal: palSrc,
  scale: scaleSrc,
};

export function isShaderId(id: unknown): id is ShaderId {
  return typeof id === 'string' && id in EFFECTS;
}
