import {
  DEFAULT_MARKER_SIZE_PERCENT, DEFAULT_LANDING_RADIUS, LANDING_RADIUS_SETTING,
  MARKER_SIZE_SETTING,
  MODULE_ID
} from "./constants.js";
import { StaircasePlacementLayer } from "./placement-layer.js";
import { injectStaircaseControls } from "./toolbar.js";
import {
  clearPortalHover,
  clearPortalHoverForRegion,
  refreshMarkers,
  registerPortalHoverHotkeys,
  removeMarkers,
  updateMarkerZoomScale
} from "./overlay.js";
import { migratePortalPairsToAutomaticZones, refreshOccupiedLandings } from "./region-pairs.js";
import { registerTeleportSocket } from "./region-teleport.js";
import { state } from "./state.js";

let landingRefreshTimer = null;
function scheduleLandingRefresh() {
  if (!game.user?.isGM || game.users?.activeGM?.id !== game.user.id) return;
  if (landingRefreshTimer !== null) clearTimeout(landingRefreshTimer);
  landingRefreshTimer = setTimeout(() => {
    landingRefreshTimer = null;
    void migratePortalPairsToAutomaticZones();
  }, 300);
}

const pendingScenes = new Map();
function scheduleOccupancyRefresh(token) {
  const scene = token.parent;
  if (!scene || !game.user?.isGM || game.users?.activeGM?.id !== game.user.id) return;
  clearTimeout(pendingScenes.get(scene));
  pendingScenes.set(scene, setTimeout(() => {
    pendingScenes.delete(scene);
    void refreshOccupiedLandings(scene).catch(error => console.error("Staircase | Landing refresh failed", error));
  }, 80));
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, MARKER_SIZE_SETTING, {
    name: "staircase.settings.markerSize.name",
    hint: "staircase.settings.markerSize.hint",
    scope: "client",
    config: true,
    type: Number,
    range: { min: 20, max: 100, step: 5 },
    default: DEFAULT_MARKER_SIZE_PERCENT,
    onChange: () => updateMarkerZoomScale()
  });

  game.settings.register(MODULE_ID, LANDING_RADIUS_SETTING, {
    name: "staircase.settings.landingRadius.name",
    hint: "staircase.settings.landingRadius.hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 30, max: 40, step: 1 },
    default: DEFAULT_LANDING_RADIUS,
    onChange: scheduleLandingRefresh
  });

  CONFIG.Canvas.layers.staircase = {
    group: "interface",
    layerClass: StaircasePlacementLayer
  };
  console.info("Staircase | Automatic native Region teleport zones registered.");
});

Hooks.once("ready", () => {
  registerPortalHoverHotkeys();
  registerTeleportSocket();
  // Only the active GM migrates existing pairs. New pairs receive their
  // landing Regions and native Teleport Token behaviors during creation.
  void migratePortalPairsToAutomaticZones();
});

Hooks.on("getSceneControlButtons", injectStaircaseControls);

Hooks.on("canvasReady", () => {
  updateMarkerZoomScale(canvas.stage?.scale?.x ?? canvas.app?.stage?.scale?.x);
  void refreshMarkers();
  if (state.placementActive || state.pending) {
    state.placementActive = true;
    canvas.staircase?.activate({ tool: "place" });
  }
});

Hooks.on("canvasPan", (_canvas, position) => {
  updateMarkerZoomScale(position?.scale);
});

Hooks.on("canvasTearDown", () => {
  clearPortalHover({ refresh: false });
  removeMarkers();
  state.lastZoomScale = null;
});
function externalTeleport(region) {
  const behaviors = region?.behaviors?.contents ?? region?.behaviors ?? [];
  return !region?.getFlag?.(MODULE_ID, "managed") && [...behaviors].some(b => b.type === "teleportToken");
}
Hooks.on("createRegion", (region) => {
  if (externalTeleport(region)) scheduleLandingRefresh();
  if (region?.getFlag?.(MODULE_ID, "managed")) void refreshMarkers();
});
Hooks.on("updateRegion", (region, changes, options) => {
  if (changes?.shapes && !options?.staircaseSync && (externalTeleport(region) || region.getFlag?.(MODULE_ID, "managed"))) {
    scheduleLandingRefresh();
  }
  if (region?.getFlag?.(MODULE_ID, "managed") || region?.flags?.[MODULE_ID]?.managed) void refreshMarkers();
});
for (const hook of ["createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) {
  Hooks.on(hook, behavior => {
    if (behavior.type === "teleportToken" && !behavior.getFlag?.(MODULE_ID, "managed")) scheduleLandingRefresh();
  });
}
Hooks.on("deleteRegion", (region) => {
  if (externalTeleport(region) || region?.getFlag?.(MODULE_ID, "managed")) scheduleLandingRefresh();
  if (region?.getFlag?.(MODULE_ID, "managed") || region?.flags?.[MODULE_ID]?.managed) {
    clearPortalHoverForRegion(region);
    void refreshMarkers();
  }
});

// Keep automatically managed landing points valid when movement-blocking
// Walls/Doors change or when the Tokens entering an endpoint change footprint.
Hooks.on("createWall", scheduleLandingRefresh);
Hooks.on("updateWall", scheduleLandingRefresh);
Hooks.on("deleteWall", scheduleLandingRefresh);
Hooks.on("createToken", scheduleOccupancyRefresh);
Hooks.on("deleteToken", scheduleOccupancyRefresh);
Hooks.on("updateToken", (token, changes) => {
  if (["x", "y", "level", "width", "height"].some(key => Object.hasOwn(changes, key))) {
    scheduleOccupancyRefresh(token);
  }
});

console.info(`Staircase | Module ${MODULE_ID} loaded.`);
