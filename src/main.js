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
import { state } from "./state.js";

let wallLandingRefreshTimer = null;
function scheduleLandingRefreshAfterWallChange() {
  if (!game.user?.isGM || game.users?.activeGM?.id !== game.user.id) return;
  if (wallLandingRefreshTimer !== null) clearTimeout(wallLandingRefreshTimer);
  wallLandingRefreshTimer = setTimeout(() => {
    wallLandingRefreshTimer = null;
    void migratePortalPairsToAutomaticZones();
  }, 300);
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

// Keep automatically managed landing points valid when a GM creates, edits,
// opens, closes, or deletes movement-blocking walls and doors.
Hooks.on("createWall", scheduleLandingRefreshAfterWallChange);
Hooks.on("updateWall", scheduleLandingRefreshAfterWallChange);
Hooks.on("deleteWall", scheduleLandingRefreshAfterWallChange);

console.info(`Staircase | Module ${MODULE_ID} loaded.`);
