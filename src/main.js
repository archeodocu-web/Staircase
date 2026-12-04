import { MODULE_ID } from "./constants.js";
import { StaircasePlacementLayer } from "./placement-layer.js";
import { injectStaircaseControls } from "./toolbar.js";
import { clearPortalHover, clearPortalHoverForRegion, refreshMarkers, registerPortalHoverHotkeys, removeMarkers } from "./overlay.js";
import { migratePortalPairsToAutomaticZones } from "./region-pairs.js";
import { state } from "./state.js";

Hooks.once("init", () => {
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
  void refreshMarkers();
  if (state.placementActive || state.pending) {
    state.placementActive = true;
    canvas.staircase?.activate({ tool: "place" });
  }
});

Hooks.on("canvasTearDown", () => {
  clearPortalHover({ refresh: false });
  removeMarkers();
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

console.info(`Staircase | Module ${MODULE_ID} loaded.`);
