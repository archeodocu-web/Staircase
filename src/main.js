import {
  DEFAULT_MARKER_SIZE_PERCENT,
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
import { migratePortalPairsToAutomaticZones } from "./region-pairs.js";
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

function scheduleLandingRefreshAfterTokenFootprintChange(_token, changes = {}) {
  if (["width", "height", "rotation"].some((key) => Object.hasOwn(changes, key))) {
    scheduleLandingRefresh();
  }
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
Hooks.on("createRegion", (region) => {
  if (region?.getFlag?.(MODULE_ID, "managed")) void refreshMarkers();
});
Hooks.on("updateRegion", (region) => {
  if (region?.getFlag?.(MODULE_ID, "managed") || region?.flags?.[MODULE_ID]?.managed) void refreshMarkers();
});
Hooks.on("deleteRegion", (region) => {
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
Hooks.on("createToken", scheduleLandingRefresh);
Hooks.on("deleteToken", scheduleLandingRefresh);
Hooks.on("updateToken", scheduleLandingRefreshAfterTokenFootprintChange);

console.info(`Staircase | Module ${MODULE_ID} loaded.`);
