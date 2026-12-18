export const MODULE_ID = "staircase";
export const SOCKET_NAME = "module.staircase";
export const LAYER_NAME = "staircase";
export const DEFAULT_PORTAL_TYPE = "stairs";
export const PORTAL_TYPES = Object.freeze(["stairs", "door", "window", "ladder"]);
export const STATUS_ICONS = Object.freeze({
  locked: `modules/${MODULE_ID}/icons/status-locked.svg`,
  hidden: `modules/${MODULE_ID}/icons/status-hidden.svg`
});
export const MARKER_ICONS = Object.freeze({
  stairs: `modules/${MODULE_ID}/icons/stairs.svg`,
  door: `modules/${MODULE_ID}/icons/door.svg`,
  window: `modules/${MODULE_ID}/icons/window.svg`,
  ladder: `modules/${MODULE_ID}/icons/ladder.svg`
});
export const DEFAULT_REGION_RADIUS_FACTOR = 0.45;
export const MARKER_SIZE_SETTING = "markerSize";
export const DEFAULT_MARKER_SIZE_PERCENT = 70;
export const MARKER_BASE_SIZE = 46;
export const MAX_MARKER_ZOOM_ADJUSTMENT = 0.10;
export const MIN_REGION_RADIUS = 28;

export function localize(key, data) {
  const path = `${MODULE_ID}.${key}`;
  return data ? game.i18n.format(path, data) : game.i18n.localize(path);
}

export function notify(kind, keyOrMessage, data) {
  const message = keyOrMessage.startsWith?.(`${MODULE_ID}.`)
    ? (data ? game.i18n.format(keyOrMessage, data) : game.i18n.localize(keyOrMessage))
    : localize(keyOrMessage, data);
  ui.notifications?.[kind]?.(message);
}

export const LANDING_RADIUS_SETTING = "landingRadius";
export const DEFAULT_LANDING_RADIUS = 35;
