import { notify } from "./constants.js";
import { state } from "./state.js";
import { createRegionPair, findOccupiedPortalEndpoint } from "./region-pairs.js";
import { refreshMarkers } from "./overlay.js";

const VALID_PORTAL_TYPES = new Set(["stairs", "door", "window", "ladder"]);

function rememberReturnLayer() {
  if (state.placementActive || !canvas?.activeLayer) return;
  const active = canvas.activeLayer;
  if (active !== canvas.staircase) state.returnLayerName = active.name ?? active.options?.name ?? null;
}

function restoreReturnLayer() {
  const requestedName = state.returnLayerName;
  state.returnLayerName = null;

  const layers = canvas?.layers ?? [];
  const layer = requestedName
    ? layers.find((candidate) => candidate !== canvas.staircase &&
      (candidate.name === requestedName || candidate.options?.name === requestedName))
    : null;

  // If Foundry has already activated another layer, do not fight the user's choice.
  const active = canvas?.activeLayer;
  if (active && active !== canvas.staircase) return;
  (layer ?? canvas?.getCollectionLayer?.("Token") ?? canvas?.tokens ?? null)?.activate?.();
}

async function restoreTokenControls() {
  try {
    // Use the public V14 SceneControls API so both the UI highlight and the
    // actual canvas interaction layer return to ordinary token selection.
    if (typeof ui?.controls?.activate === "function") {
      await ui.controls.activate({ control: "tokens", tool: "select" });
      return;
    }
  } catch (error) {
    console.warn("Staircase | Could not restore the Tokens scene control through SceneControls.", error);
  }
  (canvas?.getCollectionLayer?.("Token") ?? canvas?.tokens ?? null)?.activate?.();
}

async function restoreStaircaseSelectTool() {
  try {
    // Keep the module's own control group active after placing a pair. The
    // select tool is non-placement mode; portal hover and management remain
    // available without switching the UI to Foundry's Token controls.
    if (typeof ui?.controls?.activate === "function") {
      await ui.controls.activate({ control: "staircase", tool: "select" });
      return;
    }
  } catch (error) {
    console.warn("Staircase | Could not activate its own Select tool through SceneControls.", error);
  }
  if (canvas?.ready && canvas.staircase) canvas.staircase.activate({ tool: "select" });
}

function activatePlacementLayer() {
  rememberReturnLayer();
  state.placementActive = true;
  if (canvas?.ready && canvas.staircase) canvas.staircase.activate({ tool: "place" });
}

/** Stop capturing map clicks after exactly two endpoints have been placed. */
export async function finishPlacementMode({ returnToTokens = false, returnToSelect = false } = {}) {
  state.placementActive = false;
  if (returnToSelect) {
    await restoreStaircaseSelectTool();
    return;
  }
  canvas?.staircase?.deactivate();
  if (returnToTokens) {
    state.returnLayerName = null;
    await restoreTokenControls();
  } else restoreReturnLayer();
}

export function setPlacementActive(active) {
  if (active) {
    activatePlacementLayer();
    if (canvas?.ready) notify("info", state.pending ? "messages.placementResume" : "messages.placementReady");
    return;
  }

  const hadPending = Boolean(state.pending);
  state.pending = null;
  void finishPlacementMode();
  if (hadPending) notify("info", "messages.pendingCancelled");
  void refreshMarkers();
}

export function setPlacementTool(toolName) {
  if (toolName === "select") {
    rememberReturnLayer();
    const hadPending = Boolean(state.pending);
    state.pending = null;
    state.activeTool = "select";
    state.placementActive = false;
    if (canvas?.ready && canvas.staircase) canvas.staircase.activate({ tool: "select" });
    if (hadPending) notify("info", "messages.pendingCancelled");
    void refreshMarkers();
    return;
  }

  if (!VALID_PORTAL_TYPES.has(toolName)) return;
  if (state.pending && state.pending.portalType !== toolName) {
    state.pending = null;
    notify("info", "messages.pendingCancelled");
  }
  state.activeTool = toolName;
  state.portalType = toolName;
  activatePlacementLayer();
  notify("info", `messages.${toolName}Selected`);
}

export function cancelPending() {
  const hadPending = Boolean(state.pending);
  state.pending = null;
  void finishPlacementMode();
  if (hadPending) notify("info", "messages.pendingCancelled");
  else notify("info", "messages.placementStopped");
  void refreshMarkers();
}

export async function placeEndpoint(point) {
  if (!game.user?.isGM) {
    notify("warn", "messages.onlyGM");
    void finishPlacementMode();
    return;
  }
  // Ignore rapid third/further clicks while a two-endpoint pair is being saved.
  if (state.creatingPair || !state.placementActive) return;

  if (!state.pending) {
    const occupied = findOccupiedPortalEndpoint({
      sceneId: canvas.scene.id, x: point.x, y: point.y, levelId: canvas.level?.id ?? null
    });
    if (occupied) {
      notify("warn", "messages.endpointAlreadyUsed");
      return;
    }
    state.pending = {
      sceneId: canvas.scene.id,
      x: point.x,
      y: point.y,
      sideHint: point.sideHint,
      levelId: canvas.level?.id ?? null,
      portalType: state.portalType
    };
    notify("info", "messages.firstPlaced");
    try { await refreshMarkers(); }
    catch (error) { console.error("Staircase | Could not refresh the pending marker.", error); }
    return;
  }

  const first = state.pending;
  const second = {
    sceneId: canvas.scene.id,
    x: point.x,
    y: point.y,
    sideHint: point.sideHint,
    levelId: canvas.level?.id ?? null
  };

  if (first.sceneId === second.sceneId && first.x === second.x && first.y === second.y) {
    notify("warn", "messages.samePoint");
    return;
  }

  if (findOccupiedPortalEndpoint(second)) {
    notify("warn", "messages.endpointAlreadyUsed");
    return;
  }

  // Lock the placement layer while saving: no third point can become the start
  // of another pair during asynchronous Region creation.
  state.pending = null;
  state.creatingPair = true;
  let automationReady = true;
  try {
    const createdPair = await createRegionPair(first, second, first.portalType ?? state.portalType);
    automationReady = Boolean(createdPair?.automationReady);
  } catch (error) {
    console.error("Staircase | Could not create the portal pair.", error);
    state.creatingPair = false;
    // If the user left the placement tool while the async save was running,
    // do not leave a stale first point waiting in the background.
    state.pending = state.placementActive ? first : null;
    if (error?.message === "STAIRCASE_ENDPOINT_OCCUPIED") {
      notify("warn", "messages.endpointAlreadyUsed");
    } else {
      notify("error", "messages.createFailed");
    }
    if (state.placementActive) {
      try { await refreshMarkers(); }
      catch (renderError) { console.error("Staircase | Could not refresh markers after creation failure.", renderError); }
    }
    return;
  }

  // A pair always has exactly two endpoints. Exit placement mode and return
  // to Staircase's own Select tool rather than switching to Tokens/select.
  state.creatingPair = false;
  await finishPlacementMode({ returnToSelect: true });
  notify("info", "messages.pairCreated");
  if (!automationReady) notify("warn", "messages.pairCreatedLandingWarning");
  try { await refreshMarkers(); }
  catch (error) { console.error("Staircase | Portal pair exists, but marker refresh failed.", error); }
}
