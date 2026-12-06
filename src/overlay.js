import {
  DEFAULT_MARKER_SIZE_PERCENT,
  DEFAULT_PORTAL_TYPE,
  MARKER_BASE_SIZE,
  MARKER_ICONS,
  MARKER_SIZE_SETTING,
  MAX_MARKER_ZOOM_ADJUSTMENT,
  STATUS_ICONS,
  MODULE_ID,
  PORTAL_TYPES,
  notify
} from "./constants.js";
import {
  deleteRegionPair,
  getCurrentRegion,
  getRegionFlag,
  isStaircaseRegion,
  regionPosition,
  resolvePortalPair,
  setRegionPairType,
  toggleRegionDisabled,
  toggleRegionHidden,
  toggleRegionLocked
} from "./region-pairs.js";
import { state } from "./state.js";

function markerSizePercent() {
  try {
    const value = Number(game.settings.get(MODULE_ID, MARKER_SIZE_SETTING));
    if (Number.isFinite(value)) return Math.min(100, Math.max(20, value));
  } catch (_error) {
    // The setting may not be registered yet during early module initialization.
  }
  return DEFAULT_MARKER_SIZE_PERCENT;
}

function currentZoomScale() {
  const value = Number(
    state.lastZoomScale ?? canvas.stage?.scale?.x ?? canvas.app?.stage?.scale?.x ??
    canvas.dimensions?.scale?.default ?? 1
  );
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function applyMarkerSize(sprite, zoomScale = currentZoomScale()) {
  if (!sprite || sprite.destroyed) return;

  const referenceZoom = Number(canvas.dimensions?.scale?.default ?? 1);
  const currentZoom = Number(zoomScale);
  const rawCompensation = Number.isFinite(referenceZoom) && referenceZoom > 0 &&
    Number.isFinite(currentZoom) && currentZoom > 0
    ? referenceZoom / currentZoom
    : 1;
  const compensation = Math.min(
    1 + MAX_MARKER_ZOOM_ADJUSTMENT,
    Math.max(1 - MAX_MARKER_ZOOM_ADJUSTMENT, rawCompensation)
  );
  const size = MARKER_BASE_SIZE * (markerSizePercent() / 100) * compensation;

  sprite.width = size;
  sprite.height = size;
  sprite.staircaseBaseScaleX = sprite.scale.x;
  sprite.staircaseBaseScaleY = sprite.scale.y;
  if (state.hoveredSprite === sprite) setMarkerHoverScale(sprite, true);
}

function setMarkerHoverScale(sprite, hovered) {
  if (!sprite || sprite.destroyed) return;
  const x = sprite.staircaseBaseScaleX ?? sprite.scale.x;
  const y = sprite.staircaseBaseScaleY ?? sprite.scale.y;
  const factor = hovered ? 1.12 : 1;
  sprite.scale.set(x * factor, y * factor);
}

/** Update visible markers after a zoom or local marker-size setting change. */
export function updateMarkerZoomScale(zoomScale) {
  const nextZoom = Number(zoomScale);
  if (Number.isFinite(nextZoom) && nextZoom > 0) {
    const previousZoom = state.lastZoomScale;
    state.lastZoomScale = nextZoom;
    // canvasPan also fires during ordinary dragging; only resize when zoom changes.
    if (Number.isFinite(previousZoom) && Math.abs(previousZoom - nextZoom) < 0.0001) return;
  }
  const effectiveZoom = currentZoomScale();
  for (const sprite of state.markerSprites.values()) applyMarkerSize(sprite, effectiveZoom);
  if (state.pendingSprite) applyMarkerSize(state.pendingSprite, effectiveZoom);
}

function portalType(region) {
  const type = getRegionFlag(region, "portalType");
  return PORTAL_TYPES.includes(type) ? type : DEFAULT_PORTAL_TYPE;
}

function regionsOnScene() {
  const currentLevelId = canvas.level?.id ?? null;
  return canvas.scene?.regions?.contents?.filter((region) => {
    if (!isStaircaseRegion(region)) return false;
    const levelId = getRegionFlag(region, "levelId");
    return !levelId || levelId === currentLevelId;
  }) ?? [];
}

function dismissPortalTooltip() {
  if (!state.tooltipElement) return;
  game.tooltip?.dismissLockedTooltip?.(state.tooltipElement);
  state.tooltipElement = null;
}

function closePortalMenu() {
  const cleanup = state.portalMenuCleanup;
  state.portalMenuCleanup = null;
  cleanup?.();
}

function clearHoveredPortal(regionUuid = null) {
  if (regionUuid && state.hoveredRegionUuid !== regionUuid) return;
  const sprite = state.hoveredSprite;
  if (sprite && !sprite.destroyed) {
    sprite.tint = 0xffffff;
    setMarkerHoverScale(sprite, false);
  }
  state.hoveredSprite = null;
  state.hoveredRegionUuid = null;
  dismissPortalTooltip();
}

function destroyContainer(container) {
  if (!container || container.destroyed) return;
  container.removeFromParent();
  container.destroy({ children: true });
}

function removeContainer() {
  clearHoveredPortal();
  const container = state.markerContainer;
  state.markerContainer = null;
  state.markerSprites = new Map();
  state.pendingSprite = null;
  destroyContainer(container);
}

async function getMarkerTexture(type) {
  if (state.markerTextures.has(type)) return state.markerTextures.get(type);
  const path = MARKER_ICONS[type] ?? MARKER_ICONS[DEFAULT_PORTAL_TYPE];
  const texture = await foundry.canvas.loadTexture(path);
  state.markerTextures.set(type, texture);
  return texture;
}

async function getStatusTexture(status) {
  if (state.statusTextures.has(status)) return state.statusTextures.get(status);
  const path = STATUS_ICONS[status];
  if (!path) return null;
  const texture = await foundry.canvas.loadTexture(path);
  state.statusTextures.set(status, texture);
  return texture;
}

/** GM-only badges communicate portal state without changing the player marker. */
async function addGmStatusBadges(sprite, region) {
  if (!game.user?.isGM) return;
  const statuses = [];
  if (getRegionFlag(region, "locked") === true) statuses.push("locked");
  if (getRegionFlag(region, "hidden") === true) statuses.push("hidden");
  for (let index = 0; index < statuses.length; index += 1) {
    try {
      const texture = await getStatusTexture(statuses[index]);
      if (!texture) continue;
      const badge = new PIXI.Sprite(texture);
      badge.anchor.set(0.5);
      badge.width = 20;
      badge.height = 20;
      badge.position.set(16, statuses.length === 1 ? -15 : (index === 0 ? -15 : 15));
      badge.eventMode = "none";
      badge.zIndex = 5;
      badge.label = statuses[index] === "locked" ? "Staircase locked" : "Staircase hidden from players";
      sprite.addChild(badge);
    } catch (error) {
      // A missing status asset must never suppress the actual portal marker.
      console.warn(`Staircase | Could not render the ${statuses[index]} status badge.`, error);
    }
  }
}

/** Resolve a marker's Region afresh for every interaction; never trust a captured document. */
function resolveSpriteRegion(sprite) {
  if (!sprite?.staircaseRegionUuid) return null;
  const region = getCurrentRegion(sprite.staircaseRegionUuid);
  return region && isStaircaseRegion(region) ? region : null;
}

/** Draw a same-Scene connector as a rotated one-pixel Pixi Sprite. GM-only. */
export function createPortalLine(container, region, partner) {
  if (region.parent.id !== partner.parent.id) return null;
  const a = regionPosition(region);
  const b = regionPosition(partner);
  if (!a || !b) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length <= 0) return null;

  const line = new PIXI.Sprite(PIXI.Texture.WHITE);
  line.anchor.set(0, 0.5);
  line.position.set(a.x, a.y);
  line.width = length;
  line.height = 3;
  line.rotation = Math.atan2(dy, dx);
  line.tint = 0x9db7c7;
  line.alpha = 0.82;
  line.eventMode = "none";
  line.zIndex = 0;
  container.addChild(line);
  return line;
}

function pointerCoordinates(event) {
  const native = event?.nativeEvent ?? event?.originalEvent ?? event?.data?.originalEvent;
  const x = Number(native?.clientX ?? event?.clientX);
  const y = Number(native?.clientY ?? event?.clientY);
  return {
    left: `${Number.isFinite(x) ? x + 14 : 24}px`,
    top: `${Number.isFinite(y) ? y + 14 : 24}px`,
    right: "auto",
    bottom: "auto"
  };
}

async function showPartnerTooltip(regionUuid, event) {
  if (!game.user?.isGM) return;
  const region = getCurrentRegion(regionUuid);
  if (!region || !isStaircaseRegion(region) || state.hoveredRegionUuid !== regionUuid) return;

  dismissPortalTooltip();
  const endpoints = await resolvePortalPair(regionUuid);
  if (state.hoveredRegionUuid !== regionUuid || !getCurrentRegion(regionUuid)) return;
  const current = getCurrentRegion(regionUuid);
  const partner = endpoints.find((endpoint) => endpoint.uuid !== regionUuid) ?? null;

  const sceneId = partner?.parent?.id ?? getRegionFlag(current, "partnerSceneId");
  const sceneName = partner?.parent?.name ?? game.scenes.get(sceneId)?.name ?? game.i18n.localize(`${MODULE_ID}.messages.unknownScene`);
  const destinationType = partner ? portalType(partner) : portalType(current);
  const destinationTypeName = game.i18n.localize(`${MODULE_ID}.types.${destinationType}`);
  const location = partner ? regionPosition(partner) : null;
  const sameScene = sceneId === current.parent?.id;
  const details = location
    ? `${sameScene ? game.i18n.localize(`${MODULE_ID}.messages.otherPoint`) : game.i18n.localize(`${MODULE_ID}.messages.destinationPoint`)} · X ${Math.round(location.x)}, Y ${Math.round(location.y)}`
    : game.i18n.localize(`${MODULE_ID}.messages.partnerUnavailable`);
  const destination = game.i18n.format(`${MODULE_ID}.messages.connectedTo`, {
    scene: sceneName,
    type: destinationTypeName,
    details
  });
  const deleteHint = game.i18n.localize(`${MODULE_ID}.messages.hoverDeleteHint`);
  const statusHints = [];
  if (getRegionFlag(current, "locked") === true || (partner && getRegionFlag(partner, "locked") === true)) {
    statusHints.push(game.i18n.localize(`${MODULE_ID}.messages.lockedStatus`));
  }
  if (getRegionFlag(current, "hidden") === true || (partner && getRegionFlag(partner, "hidden") === true)) {
    statusHints.push(game.i18n.localize(`${MODULE_ID}.messages.hiddenStatus`));
  }
  const tooltipText = [destination, ...statusHints, deleteHint].join("\n");

  try {
    state.tooltipElement = game.tooltip?.createLockedTooltip?.(
      pointerCoordinates(event),
      tooltipText,
      { cssClass: "staircase-portal-tooltip" }
    ) ?? null;
  } catch (error) {
    console.warn("Staircase | Could not show portal destination tooltip.", error);
  }
}

function addMenuButton(menu, label, action, { disabled = false, active = false, danger = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "staircase-portal-menu__item";
  if (active) button.classList.add("is-active");
  if (danger) button.classList.add("is-danger");
  button.disabled = disabled;
  button.textContent = label;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const uuid = menu.dataset.regionUuid;
    closePortalMenu();
    void runPortalMenuAction(uuid, action);
  });
  menu.appendChild(button);
}

function addMenuDivider(menu) {
  const divider = document.createElement("div");
  divider.className = "staircase-portal-menu__divider";
  menu.appendChild(divider);
}

async function runPortalMenuAction(regionUuid, action) {
  if (!game.user?.isGM) return;
  const region = getCurrentRegion(regionUuid);
  if (!region || !isStaircaseRegion(region)) return;

  try {
    if (action === "lock") {
      const locked = await toggleRegionLocked(regionUuid);
      if (locked === null) notify("warn", "messages.operationBusy");
      else notify("info", locked ? "messages.lockedOn" : "messages.lockedOff");
    } else if (action === "hidden") {
      const hidden = await toggleRegionHidden(regionUuid);
      if (hidden === null) notify("warn", getRegionFlag(getCurrentRegion(regionUuid), "locked") ? "messages.portalLocked" : "messages.operationBusy");
      else notify("info", hidden ? "messages.hiddenOn" : "messages.hiddenOff");
    } else if (action === "disabled") {
      const disabled = await toggleRegionDisabled(regionUuid);
      if (disabled === null) notify("warn", getRegionFlag(getCurrentRegion(regionUuid), "locked") ? "messages.portalLocked" : "messages.operationBusy");
      else notify("info", disabled ? "messages.disabledOn" : "messages.disabledOff");
    } else if (action.startsWith("type:")) {
      const type = action.slice(5);
      const changed = await setRegionPairType(regionUuid, type);
      if (!changed) notify("warn", getRegionFlag(getCurrentRegion(regionUuid), "locked") ? "messages.portalLocked" : "messages.operationBusy");
    } else if (action === "destination") {
      await viewPortalDestination(regionUuid);
    } else if (action === "delete") {
      const deleted = await deleteRegionPair(regionUuid);
      if (deleted === true) notify("info", "messages.pairDeleted");
      else if (deleted === null) notify("warn", "messages.operationBusy");
      else notify("warn", getRegionFlag(getCurrentRegion(regionUuid), "locked") ? "messages.portalLocked" : "messages.deleteFailed");
    }
  } catch (error) {
    console.error("Staircase | Portal management action failed.", { regionUuid, action, error });
    notify("error", action === "delete" ? "messages.deleteFailed" : "messages.updateFailed");
  } finally {
    await refreshMarkers();
  }
}

function openPortalMenu(regionUuid, event) {
  if (!game.user?.isGM || state.placementActive) return;
  const region = getCurrentRegion(regionUuid);
  if (!region || !isStaircaseRegion(region)) return;

  closePortalMenu();
  const native = event?.nativeEvent ?? event?.originalEvent ?? event?.data?.originalEvent;
  const x = Number(native?.clientX ?? event?.clientX ?? 24);
  const y = Number(native?.clientY ?? event?.clientY ?? 24);
  const locked = getRegionFlag(region, "locked") === true;
  const hidden = getRegionFlag(region, "hidden") === true;
  const disabled = getRegionFlag(region, "disabled") === true;
  const type = portalType(region);
  const menu = document.createElement("div");
  menu.className = "staircase-portal-menu";
  menu.dataset.regionUuid = regionUuid;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", game.i18n.localize(`${MODULE_ID}.menu.title`));

  const title = document.createElement("div");
  title.className = "staircase-portal-menu__title";
  title.textContent = game.i18n.localize(`${MODULE_ID}.menu.title`);
  menu.appendChild(title);

  addMenuButton(menu, game.i18n.localize(locked ? `${MODULE_ID}.menu.unlock` : `${MODULE_ID}.menu.lock`), "lock", { active: locked });
  addMenuDivider(menu);
  addMenuButton(menu, game.i18n.localize(hidden ? `${MODULE_ID}.menu.show` : `${MODULE_ID}.menu.hide`), "hidden", { disabled: locked });
  addMenuButton(menu, game.i18n.localize(disabled ? `${MODULE_ID}.menu.enable` : `${MODULE_ID}.menu.disable`), "disabled", { disabled: locked });
  addMenuDivider(menu);

  const typeHeader = document.createElement("div");
  typeHeader.className = "staircase-portal-menu__section";
  typeHeader.textContent = game.i18n.localize(`${MODULE_ID}.menu.portalType`);
  menu.appendChild(typeHeader);
  for (const portalTypeKey of PORTAL_TYPES) {
    addMenuButton(menu, game.i18n.localize(`${MODULE_ID}.types.${portalTypeKey}`), `type:${portalTypeKey}`, {
      disabled: locked,
      active: type === portalTypeKey
    });
  }

  addMenuDivider(menu);
  addMenuButton(menu, game.i18n.localize(`${MODULE_ID}.menu.viewDestination`), "destination");
  addMenuButton(menu, game.i18n.localize(`${MODULE_ID}.menu.deletePair`), "delete", { disabled: locked, danger: true });

  const left = Math.max(8, Math.min(Number.isFinite(x) ? x : 24, window.innerWidth - 230));
  const top = Math.max(8, Math.min(Number.isFinite(y) ? y : 24, window.innerHeight - 360));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  document.body.appendChild(menu);

  const onOutside = (pointerEvent) => {
    if (!menu.contains(pointerEvent.target)) closePortalMenu();
  };
  const onKey = (keyEvent) => {
    if (keyEvent.key === "Escape") {
      keyEvent.preventDefault();
      closePortalMenu();
    }
  };
  const onContext = (contextEvent) => contextEvent.preventDefault();
  document.addEventListener("pointerdown", onOutside, true);
  document.addEventListener("keydown", onKey, true);
  menu.addEventListener("contextmenu", onContext);
  state.portalMenuCleanup = () => {
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onKey, true);
    menu.removeEventListener("contextmenu", onContext);
    menu.remove();
  };
}

async function viewPortalDestination(regionUuid) {
  const region = getCurrentRegion(regionUuid);
  if (!region || !isStaircaseRegion(region)) return false;
  const endpoints = await resolvePortalPair(regionUuid);
  const partner = endpoints.find((endpoint) => endpoint.uuid !== regionUuid);
  if (!partner) {
    notify("warn", "messages.partnerMissing");
    return false;
  }

  const targetScene = partner.parent;
  const targetLevelId = getRegionFlag(partner, "levelId");
  if (canvas.scene?.id !== targetScene.id || (targetLevelId && canvas.level?.id !== targetLevelId)) {
    await targetScene.view(targetLevelId ? { level: targetLevelId } : {});
  }
  const point = regionPosition(partner);
  if (point) {
    if (typeof canvas.animatePan === "function") canvas.animatePan(point);
    else canvas.pan(point);
  }
  return true;
}

// A GM can use a marker as a scene-navigation control when no Token is
// currently controlled. This is intentionally separate from Region teleport:
// Token movement continues to be handled by Foundry's native Region behavior.
let portalSceneActivationInProgress = false;

async function activatePortalDestination(regionUuid) {
  if (!game.user?.isGM || portalSceneActivationInProgress) return false;
  portalSceneActivationInProgress = true;
  try {
    const region = getCurrentRegion(regionUuid);
    if (!region || !isStaircaseRegion(region)) return false;

    const endpoints = await resolvePortalPair(regionUuid);
    const partner = endpoints.find((endpoint) => endpoint.uuid !== regionUuid);
    if (!partner?.parent) {
      notify("warn", "messages.partnerMissing");
      return false;
    }

    const targetScene = partner.parent;
    const targetLevelId = getRegionFlag(partner, "levelId");
    const viewOptions = targetLevelId ? { level: targetLevelId } : {};

    // Activate is deliberate: unlike view(), it sets the world-active Scene
    // and pulls the connected users along. pullUsers also handles a Scene that
    // was already active while users were viewing other Scenes.
    await targetScene.activate({ pullUsers: true, viewOptions });

    const point = regionPosition(partner);
    if (point && canvas.ready && canvas.scene?.id === targetScene.id) {
      if (typeof canvas.animatePan === "function") canvas.animatePan(point);
      else canvas.pan(point);
    }
    return true;
  } catch (error) {
    console.error("Staircase | Could not activate the portal destination Scene.", { regionUuid, error });
    notify("error", "messages.sceneSwitchFailed");
    return false;
  } finally {
    portalSceneActivationInProgress = false;
  }
}

function nativePointerEvent(event) {
  return event?.nativeEvent ?? event?.originalEvent ?? event?.data?.originalEvent ?? null;
}

let markerInputView = null;
let markerInputCleanup = null;

/**
 * Convert a browser pointer position into Pixi renderer coordinates and find
 * the marker under it. The marker sprites themselves stay event-transparent,
 * so a click on top of a portal can never steal Token selection or movement.
 */
function markerAtPointer(event) {
  const renderer = canvas.app?.renderer;
  const eventSystem = renderer?.events ?? renderer?.plugins?.interaction;
  if (typeof eventSystem?.mapPositionToPoint !== "function") return null;
  if (!Number.isFinite(event?.clientX) || !Number.isFinite(event?.clientY)) return null;

  const global = new PIXI.Point();
  eventSystem.mapPositionToPoint(global, event.clientX, event.clientY);
  for (const [regionUuid, sprite] of state.markerSprites) {
    if (!sprite || sprite.destroyed || !sprite.visible) continue;
    const bounds = sprite.getBounds();
    if (bounds?.contains?.(global.x, global.y)) return { regionUuid, sprite };
  }
  return null;
}

function registerMarkerDomEvents() {
  const view = canvas.app?.view ?? canvas.app?.renderer?.canvas;
  if (!view) return;
  if (markerInputView === view && markerInputCleanup) return;
  markerInputCleanup?.();
  markerInputView = view;

  const onPointerMove = (event) => {
    if (!game.user?.isGM || state.placementActive) return;
    const hit = markerAtPointer(event);
    if (!hit) {
      clearHoveredPortal();
      return;
    }
    if (state.hoveredSprite === hit.sprite) return;
    clearHoveredPortal();
    state.hoveredSprite = hit.sprite;
    state.hoveredRegionUuid = hit.regionUuid;
    hit.sprite.tint = 0xff982e;
    setMarkerHoverScale(hit.sprite, true);
    void showPartnerTooltip(hit.regionUuid, event);
  };

  const onPointerDown = (event) => {
    // Only an unmodified left-click by a GM with no controlled Token navigates.
    // With a controlled Token, Foundry retains its normal click/selection logic.
    if (!game.user?.isGM || state.placementActive || event.button !== 0) return;
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if ((canvas.tokens?.controlled?.length ?? 0) > 0) return;
    const hit = markerAtPointer(event);
    if (!hit) return;

    // The marker is visually transparent to Pixi so Token interaction is not
    // affected elsewhere. On this precise hit, consume the pointer event before
    // Foundry can interpret the click as a canvas interaction.
    event.preventDefault();
    event.stopImmediatePropagation();
    void activatePortalDestination(hit.regionUuid);
  };

  const onContextMenu = (event) => {
    if (!game.user?.isGM || state.placementActive) return;
    const hit = markerAtPointer(event);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    openPortalMenu(hit.regionUuid, event);
  };

  const onPointerLeave = () => clearHoveredPortal();
  // Capture before Foundry's canvas handlers so a marker click cannot also
  // select a Token or start a canvas drag underneath the marker.
  view.addEventListener("pointerdown", onPointerDown, true);
  view.addEventListener("pointermove", onPointerMove);
  view.addEventListener("contextmenu", onContextMenu);
  view.addEventListener("pointerleave", onPointerLeave);
  markerInputCleanup = () => {
    view.removeEventListener("pointerdown", onPointerDown, true);
    view.removeEventListener("pointermove", onPointerMove);
    view.removeEventListener("contextmenu", onContextMenu);
    view.removeEventListener("pointerleave", onPointerLeave);
    markerInputCleanup = null;
    markerInputView = null;
  };
}

function isObsoleteRefresh(generation, sceneId) {
  return generation !== state.markerRefreshGeneration || !canvas.ready ||
    !canvas.controls || canvas.scene?.id !== sceneId;
}

/**
 * Draw markers into a detached container. Only the newest completed refresh is
 * committed, so asynchronous texture loads cannot resurrect deleted markers
 * or replace a marker set belonging to a scene that is no longer active.
 */
export async function refreshMarkers() {
  const generation = ++state.markerRefreshGeneration;
  closePortalMenu();
  if (!canvas.ready || !canvas.controls || !canvas.scene) return;
  const sceneId = canvas.scene.id;
  const container = new PIXI.Container();
  container.label = "Staircase portal markers";
  container.eventMode = "passive";
  container.sortableChildren = true;
  const markerSprites = new Map();
  let pendingSprite = null;
  const regions = regionsOnScene();
  const validPairs = new Map();

  for (const region of regions) {
    const endpoints = await resolvePortalPair(region.uuid);
    if (isObsoleteRefresh(generation, sceneId)) {
      destroyContainer(container);
      return;
    }
    if (endpoints.length === 2) validPairs.set(region.uuid, endpoints.find((item) => item.uuid !== region.uuid));
    else if (game.user?.isGM) validPairs.set(region.uuid, null); // GM can still see and remove an orphan.
  }

  // Destination links are intentionally visible only to the GM.
  if (game.user?.isGM) {
    for (const region of regions) {
      const partner = validPairs.get(region.uuid);
      if (!partner || region.id.localeCompare(partner.id) >= 0) continue;
      try { createPortalLine(container, region, partner); }
      catch (error) { console.error("Staircase | Could not render a portal connection line.", error); }
    }
  }

  if (state.pending?.sceneId === sceneId) {
    const pendingType = state.pending.portalType ?? state.portalType ?? DEFAULT_PORTAL_TYPE;
    try {
      const texture = await getMarkerTexture(pendingType);
      if (isObsoleteRefresh(generation, sceneId)) {
        destroyContainer(container);
        return;
      }
      const pending = new PIXI.Sprite(texture);
      pending.anchor.set(0.5);
      applyMarkerSize(pending);
      pending.position.set(state.pending.x, state.pending.y);
      pending.alpha = 0.55;
      pending.eventMode = "none";
      pending.zIndex = 1;
      pendingSprite = pending;
      container.addChild(pending);
    } catch (error) {
      if (isObsoleteRefresh(generation, sceneId)) {
        destroyContainer(container);
        return;
      }
      console.error("Staircase | Could not load the pending portal icon.", error);
    }
  }

  for (const region of regions) {
    if (isObsoleteRefresh(generation, sceneId)) {
      destroyContainer(container);
      return;
    }
    const partner = validPairs.get(region.uuid);
    if (!partner && !game.user?.isGM) continue;
    if (getRegionFlag(region, "hidden") && !game.user.isGM) continue;
    const point = regionPosition(region);
    if (!point) continue;
    if (!game.user.isGM && canvas.visibility?.testVisibility) {
      const visible = canvas.visibility.testVisibility(new PIXI.Point(point.x, point.y), { tolerance: 2 });
      if (!visible) continue;
    }

    try {
      const texture = await getMarkerTexture(portalType(region));
      if (isObsoleteRefresh(generation, sceneId)) {
        destroyContainer(container);
        return;
      }
      const current = getCurrentRegion(region.uuid);
      if (!current || !isStaircaseRegion(current)) continue;
      const sprite = new PIXI.Sprite(texture);
      sprite.anchor.set(0.5);
      applyMarkerSize(sprite);
      sprite.position.set(point.x, point.y);
      sprite.alpha = getRegionFlag(current, "disabled") ? 0.48 : 1;
      sprite.label = "Staircase portal";
      sprite.staircaseRegionUuid = current.uuid;
      // Native Region tokenMoveIn behavior handles Token teleportation. The
      // marker remains Pixi-event-transparent; a narrowly scoped DOM capture
      // handler provides GM scene navigation only when no Token is controlled.
      sprite.eventMode = "none";
      await addGmStatusBadges(sprite, current);
      if (isObsoleteRefresh(generation, sceneId)) {
        sprite.destroy({ children: true });
        destroyContainer(container);
        return;
      }
      markerSprites.set(current.uuid, sprite);
      container.addChild(sprite);
    } catch (error) {
      if (isObsoleteRefresh(generation, sceneId)) {
        destroyContainer(container);
        return;
      }
      console.error("Staircase | Could not load a portal marker icon.", error);
    }
  }

  if (isObsoleteRefresh(generation, sceneId)) {
    destroyContainer(container);
    return;
  }

  const previousContainer = state.markerContainer;
  canvas.controls.addChild(container);
  state.markerContainer = container;
  state.markerSprites = markerSprites;
  state.pendingSprite = pendingSprite;
  updateMarkerZoomScale();
  registerMarkerDomEvents();

  // Preserve the hover identity across a render replacement only when that
  // Region still exists and has a fresh marker in the new container.
  if (state.hoveredRegionUuid) {
    const replacement = markerSprites.get(state.hoveredRegionUuid);
    if (replacement) {
      state.hoveredSprite = replacement;
      replacement.tint = 0xff982e;
      setMarkerHoverScale(replacement, true);
    } else {
      clearHoveredPortal();
    }
  }
  destroyContainer(previousContainer);
}

export async function deleteHoveredPortalPair(regionUuid = state.hoveredRegionUuid) {
  if (!game.user?.isGM || !regionUuid) return false;
  clearHoveredPortal(regionUuid);
  closePortalMenu();
  try {
    const region = getCurrentRegion(regionUuid);
    if (!region || !isStaircaseRegion(region)) {
      await refreshMarkers();
      return false; // already removed elsewhere; this is not a user-facing error.
    }
    const deleted = await deleteRegionPair(regionUuid);
    if (deleted !== true) {
      const message = deleted === null
        ? "messages.operationBusy"
        : (getRegionFlag(getCurrentRegion(regionUuid), "locked") ? "messages.portalLocked" : "messages.deleteFailed");
      notify("warn", message);
      await refreshMarkers();
      return false;
    }
    notify("info", "messages.pairDeleted");
    await refreshMarkers();
    return true;
  } catch (error) {
    console.error("Staircase | Could not delete hovered portal pair.", error);
    notify("error", "messages.deleteFailed");
    await refreshMarkers();
    return false;
  }
}

/** Remove all marker sprites during canvas teardown. */
export function removeMarkers() {
  state.markerRefreshGeneration += 1;
  closePortalMenu();
  markerInputCleanup?.();
  removeContainer();
}

export function clearPortalHover({ refresh = true } = {}) {
  const hadHover = Boolean(state.hoveredRegionUuid);
  clearHoveredPortal();
  if (refresh && hadHover) void refreshMarkers();
}

export function clearPortalHoverForRegion(region) {
  if (region?.uuid && state.hoveredRegionUuid === region.uuid) clearHoveredPortal(region.uuid);
  if (region?.uuid && state.portalMenuCleanup) {
    // The menu always re-resolves its target by UUID; close it if that target
    // was externally deleted to avoid leaving controls for a stale placeable.
    const menu = document.querySelector(".staircase-portal-menu");
    if (menu?.dataset?.regionUuid === region.uuid) closePortalMenu();
  }
}

export function registerPortalHoverHotkeys() {
  if (state.hotkeysRegistered) return;
  state.hotkeysRegistered = true;
  document.addEventListener("keydown", (event) => {
    if (!game.user?.isGM) return;
    const target = event.target;
    const editing = target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
    if (editing) return;

    if ((event.key === "Delete" || event.key === "Backspace") && state.hoveredRegionUuid) {
      event.preventDefault();
      event.stopPropagation();
      void deleteHoveredPortalPair();
    }
  });
}

