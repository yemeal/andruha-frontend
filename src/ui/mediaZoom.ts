export const MIN_MEDIA_SCALE = 1;
export const MAX_MEDIA_SCALE = 4;

const WHEEL_ZOOM_SPEED = 0.002;

export type MediaZoom = {
  scale: number;
  x: number;
  y: number;
};

export type MediaZoomBox = {
  /** Размер кадра медиа до масштабирования. */
  width: number;
  height: number;
  /** Размер области, в которую кадр масштабируется и обрезается. */
  viewportWidth: number;
  viewportHeight: number;
};

export type MediaZoomPoint = { x: number; y: number };

export type MediaZoomPinch = {
  focal: MediaZoomPoint;
  distance: number;
};

export const MEDIA_ZOOM_IDENTITY: MediaZoom = { scale: 1, x: 0, y: 0 };

export function clampMediaScale(scale: number): number {
  if (Number.isNaN(scale)) return MIN_MEDIA_SCALE;
  return Math.min(MAX_MEDIA_SCALE, Math.max(MIN_MEDIA_SCALE, scale));
}

function clampOffset(
  offset: number,
  media: number,
  viewport: number,
  scale: number,
): number {
  if (!Number.isFinite(offset)) return 0;
  const limit = Math.max(0, (media * scale - viewport) / 2);
  if (limit === 0) return 0;
  return Math.min(limit, Math.max(-limit, offset));
}

export function clampMediaZoom(state: MediaZoom, box: MediaZoomBox): MediaZoom {
  const scale = clampMediaScale(state.scale);
  if (scale === MIN_MEDIA_SCALE) return { ...MEDIA_ZOOM_IDENTITY };
  const width = Math.max(0, box.width);
  const height = Math.max(0, box.height);
  return {
    scale,
    x: clampOffset(state.x, width, Math.max(0, box.viewportWidth), scale),
    y: clampOffset(state.y, height, Math.max(0, box.viewportHeight), scale),
  };
}

export function zoomToMediaScale(
  state: MediaZoom,
  scale: number,
  focal: MediaZoomPoint,
  box: MediaZoomBox,
): MediaZoom {
  const target = clampMediaScale(scale);
  if (target === MIN_MEDIA_SCALE) return { ...MEDIA_ZOOM_IDENTITY };
  const base = clampMediaZoom(state, box);
  const ratio = target / base.scale;
  const x = focal.x - (focal.x - base.x) * ratio;
  const y = focal.y - (focal.y - base.y) * ratio;
  return clampMediaZoom({ scale: target, x, y }, box);
}

export function zoomMediaBy(
  state: MediaZoom,
  factor: number,
  focal: MediaZoomPoint,
  box: MediaZoomBox,
): MediaZoom {
  if (Number.isNaN(factor) || factor < 0) return clampMediaZoom(state, box);
  const scale = clampMediaScale(state.scale) * factor;
  return zoomToMediaScale(state, scale, focal, box);
}

export function wheelMediaZoom(
  state: MediaZoom,
  deltaY: number,
  focal: MediaZoomPoint,
  box: MediaZoomBox,
): MediaZoom {
  if (!Number.isFinite(deltaY) || deltaY === 0)
    return clampMediaZoom(state, box);
  return zoomMediaBy(state, Math.exp(-deltaY * WHEEL_ZOOM_SPEED), focal, box);
}

export function panMediaZoom(
  state: MediaZoom,
  dx: number,
  dy: number,
  box: MediaZoomBox,
): MediaZoom {
  if (!Number.isFinite(dx) || !Number.isFinite(dy))
    return clampMediaZoom(state, box);
  const base = clampMediaZoom(state, box);
  return clampMediaZoom(
    { scale: base.scale, x: base.x + dx, y: base.y + dy },
    box,
  );
}

export function pinchMediaZoom(
  startState: MediaZoom,
  start: MediaZoomPinch,
  current: MediaZoomPinch,
  box: MediaZoomBox,
): MediaZoom {
  const base = clampMediaZoom(startState, box);
  if (
    !Number.isFinite(start.distance) ||
    start.distance <= 0 ||
    !Number.isFinite(current.distance) ||
    current.distance <= 0
  )
    return base;
  const scale = clampMediaScale(
    base.scale * (current.distance / start.distance),
  );
  if (scale === MIN_MEDIA_SCALE) return { ...MEDIA_ZOOM_IDENTITY };
  const ratio = scale / base.scale;
  const x = current.focal.x - (start.focal.x - base.x) * ratio;
  const y = current.focal.y - (start.focal.y - base.y) * ratio;
  return clampMediaZoom({ scale, x, y }, box);
}

export function mediaZoomStyle(
  state: MediaZoom,
): Record<string, string> | undefined {
  if (state.scale === MIN_MEDIA_SCALE && state.x === 0 && state.y === 0)
    return undefined;
  return {
    "--media-zoom-scale": String(state.scale),
    "--media-zoom-x": `${state.x}px`,
    "--media-zoom-y": `${state.y}px`,
  };
}
