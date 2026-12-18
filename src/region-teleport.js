import { SOCKET_NAME, notify } from "./constants.js";
import {
  getCurrentRegion,
  getRegionFlag,
  isStaircaseRegion,
  regionPosition,
  resolvePortalPair
} from "./region-pairs.js";
import { state } from "./state.js";
import { findSafeLandingPoints, safeLandingRegionRadius } from "./wall-placement.js";

const OWNERSHIP_OWNER = CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
const TELEPORT_OPTIONS = Object.freeze({ placement: "center", snap: false, pan: false });

/** Foundry's elected active GM (prefers a non-assistant GM). */
function activeGm() {
  return game.users?.activeGM ?? null;
}

function controlledTokenDocuments() {
  return (canvas.tokens?.controlled ?? []).map((token) => token.document).filter(Boolean);
}

/**
 * Resolve Token documents for a portal activation.
 *
 * Explicitly controlled Tokens remain the primary choice. If the marker click
 * arrives without a controlled Token (for example because the player clicked
 * the portal marker directly), use the Tokens that Foundry reports as being
 * inside the source Region. RegionDocument.tokens is the canonical live set;
 * testInsideRegion is a compatibility/reconciliation fallback.
 */
function tokensInsidePortalRegion(sourceRegion) {
  const scene = sourceRegion?.parent;
  if (!scene) return [];

  const found = new Map();
  const add = (token) => {
    if (!token?.id || token.parent?.id !== scene.id) return;
    if (!game.user?.isGM && !token.testUserPermission?.(game.user, OWNERSHIP_OWNER)) return;
    found.set(token.id, token);
  };

  // Foundry V14 exposes the TokenDocuments currently contained by a Region.
  for (const token of sourceRegion.tokens ?? []) add(token);

  // Recheck the Scene collection as a fallback in case the Region membership
  // set has not yet been refreshed on this client.
  for (const token of scene.tokens?.contents ?? []) {
    let inside = false;
    try {
      inside = typeof token.testInsideRegion === "function" && token.testInsideRegion(sourceRegion);
    } catch (error) {
      console.warn("Staircase | Could not test whether a Token is inside the source portal Region.", {
        tokenId: token.id,
        regionUuid: sourceRegion.uuid,
        error
      });
    }
    if (inside) add(token);
  }

  return [...found.values()];
}

function resolvePortalTokens(sourceRegion, selectedTokenIds = null) {
  const scene = sourceRegion?.parent;
  const sceneId = scene?.id;

  // Marker clicks pass an explicit snapshot of the user's selected Tokens.
  // Do not fall back to every Token inside the Region when that snapshot was
  // supplied: the manual fail-safe must move exactly what the user selected.
  if (Array.isArray(selectedTokenIds)) {
    const selected = selectedTokenIds
      .map((id) => scene?.tokens?.get(id))
      .filter((token) => token?.parent?.id === sceneId);
    return { tokens: selected, source: "marker-selection" };
  }

  const controlled = controlledTokenDocuments().filter((token) => token.parent?.id === sceneId);
  if (controlled.length) return { tokens: controlled, source: "controlled" };
  return { tokens: tokensInsidePortalRegion(sourceRegion), source: "portal-region" };
}

function sendTeleportResult(requestId, requesterId, result) {
  if (!requestId || !requesterId || !game.socket) return;
  game.socket.emit(SOCKET_NAME, {
    type: "teleportResult",
    requestId,
    requesterId,
    ...result
  });
}

async function openDestinationAndSelect(sceneId, tokenIds, levelId) {
  const scene = game.scenes.get(sceneId);
  if (!scene) throw new Error(`Destination Scene ${sceneId} is unavailable to this user.`);

  // Pass the newly-created Token IDs into the Scene view operation itself.
  // This lets Foundry establish the controlled-token view while the new Scene
  // canvas is being drawn, instead of trying to select after a blank canvas or
  // after the first canvasReady event has already fired.
  const viewOptions = {
    ...(levelId ? { level: levelId } : {}),
    ...(tokenIds.length ? {
      controlledTokens: tokenIds,
      panToken: tokenIds[0],
      activeLayer: "tokens"
    } : {})
  };
  if (canvas.scene?.id !== sceneId || (levelId && canvas.level?.id !== levelId)) {
    await scene.view(viewOptions);
  }

  const select = () => {
    if (!canvas.ready || canvas.scene?.id !== sceneId) return false;
    const controlled = [];
    for (const [index, id] of tokenIds.entries()) {
      const placeable = canvas.tokens?.get(id);
      if (placeable?.control({ releaseOthers: index === 0, pan: index === 0 })) controlled.push(id);
    }
    console.info("Staircase | Destination view opened for teleported Token(s).", {
      sceneId,
      requestedTokenIds: tokenIds,
      controlledTokenIds: controlled
    });
    return controlled.length === tokenIds.length;
  };

  if (!select()) {
    const hookId = Hooks.on("canvasReady", () => {
      if (!select()) return;
      Hooks.off("canvasReady", hookId);
    });
  }
}

function getTeleportOptions(targetRegion) {
  const levelId = getRegionFlag(targetRegion, "levelId");
  return {
    ...TELEPORT_OPTIONS,
    ...(levelId ? { level: levelId } : {})
  };
}

/**
 * Call the public RegionDocument API, validating its result rather than
 * treating a resolved Promise as proof that every requested Token moved.
 */
async function teleportWithRegionApi(targetRegion, tokens) {
  if (!targetRegion?.teleportTokens) {
    throw new Error("This Foundry Region does not expose teleportTokens().");
  }
  const moved = await targetRegion.teleportTokens(tokens, getTeleportOptions(targetRegion));
  if (!(moved instanceof Map) || moved.size !== tokens.length) {
    throw new Error(`Region teleport returned ${moved?.size ?? 0} result(s) for ${tokens.length} Token(s).`);
  }
  const movedDocuments = [...moved.values()];
  if (movedDocuments.some((token) => !token?.id)) {
    throw new Error("Region teleport returned an invalid Token document.");
  }
  return moved;
}

/**
 * Same-Scene GM fallback. This is intentionally not used for player requests
 * or cross-Scene moves: it only repairs an in-place token move if the native
 * Region API rejects the GM's local same-Scene operation.
 */
async function moveSameSceneAsGm(targetRegion, tokens, safePoint, cause) {
  const scene = targetRegion.parent;
  if (!game.user?.isGM || !scene || !safePoint || tokens.some((token) => token.parent?.id !== scene.id)) {
    throw cause;
  }

  const gridSize = Number(scene.grid?.size) || 100;
  const updates = tokens.map(token => {
    const size = token.getSize?.();
    return {
      _id: token.id,
      x: safePoint.x - (size?.width ?? (Number(token.width) || 1) * gridSize) / 2,
      y: safePoint.y - (size?.height ?? (Number(token.height) || 1) * gridSize) / 2,
      ...(safePoint.levelId ? { level: safePoint.levelId } : {})
    };
  });

  console.warn("Staircase | Native same-Scene Region teleport failed for the GM; applying a wall-checked same-Scene Token position fallback.", {
    sceneId: scene.id,
    targetRegionUuid: targetRegion.uuid,
    safePoint,
    tokenIds: tokens.map((token) => token.id),
    error: String(cause?.message ?? cause)
  });

  await scene.updateEmbeddedDocuments("Token", updates);
  const moved = new Map();
  for (const token of tokens) {
    const current = scene.tokens.get(token.id);
    if (!current) throw new Error(`Token ${token.id} was not found after the same-Scene fallback.`);
    moved.set(token, current);
  }
  return moved;
}

function sameSceneTokensAreInsideTarget(targetRegion, moved) {
  if (typeof targetRegion?.testPoint !== "function") return true;
  const scene = targetRegion.parent;
  const gridSize = Number(scene?.grid?.size) || 100;
  for (const token of moved.values()) {
    const current = scene?.tokens?.get(token.id) ?? token;
    const size = current.getSize?.();
    const point = {
      x: current.x + (size?.width ?? (Number(current.width) || 1) * gridSize) / 2,
      y: current.y + (size?.height ?? (Number(current.height) || 1) * gridSize) / 2,
      elevation: Number(current.elevation) || 0
    };
    try {
      if (!targetRegion.testPoint(point)) return false;
    } catch (error) {
      console.warn("Staircase | Could not verify a same-Scene Token position against the target Region.", error);
      return true;
    }
  }
  return true;
}

async function createSafeTeleportRegion(targetRegion, safePoint) {
  if (typeof targetRegion?.clone !== "function") {
    throw new Error("Foundry cannot create an ephemeral safe landing Region.");
  }
  const region = await targetRegion.clone({
    name: `${targetRegion.name} – Staircase Safe Landing`,
    shapes: [{
      type: "circle",
      x: safePoint.x,
      y: safePoint.y,
      radius: safeLandingRegionRadius(targetRegion.parent, safePoint, getRegionFlag(targetRegion, "levelId")),
      gridBased: false
    }],
    behaviors: [],
    hidden: false,
    displayMeasurements: false
  }, { parent: targetRegion.parent });
  if (!region?.teleportTokens) throw new Error("Foundry did not create the temporary safe landing Region.");
  return region;
}

async function teleportTokenSet(targetRegion, tokens, { allowSameSceneGmFallback = false } = {}) {
  const sameScene = tokens.every((token) => token.parent?.id === targetRegion.parent?.id);
  const levelId = getRegionFlag(targetRegion, "levelId");
  const origin = regionPosition(targetRegion);
  const partner = getCurrentRegion(getRegionFlag(targetRegion, "partnerUuid"));
  const landing = getCurrentRegion(getRegionFlag(partner, "landingUuid"));
  const hint = getRegionFlag(targetRegion, "sideHint") ?? regionPosition(landing);
  const points = findSafeLandingPoints(targetRegion.parent, origin, tokens, levelId, targetRegion, hint);
  if (!points) throw new Error("STAIRCASE_NO_SAFE_LANDING_POINT");

  // Finish planning before moving the first Token. Foundry places every
  // Token sent to a single center at that same point, so use one per Token.
  const destinations = await Promise.all(points.map(point => createSafeTeleportRegion(targetRegion, point)));
  const result = new Map();
  for (const [i, token] of tokens.entries()) {
    const moved = await moveToLanding(targetRegion, destinations[i], [token], points[i],
      allowSameSceneGmFallback && sameScene && game.user?.isGM);
    result.set(token, moved.values().next().value);
  }
  return result;
}

async function moveToLanding(targetRegion, safeRegion, tokens, safePoint, allowFallback) {
  try {
    const moved = await teleportWithRegionApi(safeRegion, tokens);
    if (allowFallback && !sameSceneTokensAreInsideTarget(safeRegion, moved)) {
      return await moveSameSceneAsGm(
        targetRegion,
        tokens.map((token) => targetRegion.parent.tokens.get(token.id) ?? token),
        safePoint,
        new Error("Foundry resolved the Region teleport but the Token did not arrive inside the wall-checked landing Region.")
      );
    }
    return moved;
  } catch (error) {
    if (allowFallback) {
      return await moveSameSceneAsGm(targetRegion, tokens, safePoint, error);
    }
    throw error;
  }
}

/**
 * Process one cross-Scene player request on the active GM. Every accepted
 * request receives a result, including unexpected validation or API errors,
 * so the requesting player is never left with a silent timeout.
 */
async function teleportAsGM(message) {
  const { gmId, sourceSceneId, sourceRegionUuid, targetRegionUuid, tokenIds, requesterId, requestId } = message;
  if (!game.user?.isGM || !game.user.active || gmId !== game.user.id) return;

  console.info("Staircase | Active GM accepted a player cross-Scene teleport request.", {
    gmId, requesterId, requestId, sourceSceneId, sourceRegionUuid, targetRegionUuid, tokenIds
  });

  try {
    const requester = game.users.get(requesterId);
    const sourceScene = game.scenes.get(sourceSceneId);
    let sourceRegion = getCurrentRegion(sourceRegionUuid);
    let targetRegion = getCurrentRegion(targetRegionUuid);

    if (!sourceRegion) {
      const resolved = await fromUuid(sourceRegionUuid).catch(() => null);
      sourceRegion = getCurrentRegion(resolved?.uuid ?? sourceRegionUuid);
    }
    if (!targetRegion) {
      const resolved = await fromUuid(targetRegionUuid).catch(() => null);
      targetRegion = getCurrentRegion(resolved?.uuid ?? targetRegionUuid);
    }

    const validTokenIds = Array.isArray(tokenIds) && tokenIds.length > 0 && tokenIds.every((id) => typeof id === "string");
    const isValidPair = validTokenIds
      && isStaircaseRegion(sourceRegion)
      && isStaircaseRegion(targetRegion)
      && sourceRegion.parent?.id === sourceSceneId
      && targetRegion.parent?.id !== sourceSceneId
      && getRegionFlag(sourceRegion, "partnerUuid") === targetRegion.uuid
      && getRegionFlag(targetRegion, "partnerUuid") === sourceRegion.uuid
      && (!getRegionFlag(sourceRegion, "pairId") || getRegionFlag(sourceRegion, "pairId") === getRegionFlag(targetRegion, "pairId"))
      && !getRegionFlag(sourceRegion, "disabled")
      && !getRegionFlag(targetRegion, "disabled");

    if (!requester?.active || requester.id === gmId || !sourceScene || !isValidPair) {
      console.warn("Staircase | Cross-Scene request rejected during validation.", {
        requesterActive: Boolean(requester?.active),
        requesterIsGM: Boolean(requester?.isGM),
        requesterIsActiveGM: requester?.id === game.users?.activeGM?.id,
        sourceSceneFound: Boolean(sourceScene),
        sourceRegionFound: Boolean(sourceRegion),
        targetRegionFound: Boolean(targetRegion),
        isValidPair
      });
      sendTeleportResult(requestId, requesterId, { ok: false, reason: "invalid" });
      return;
    }

    if (getRegionFlag(sourceRegion, "locked") === true || getRegionFlag(targetRegion, "locked") === true) {
      sendTeleportResult(requestId, requesterId, { ok: false, reason: "locked" });
      return;
    }
    if (game.paused) {
      sendTeleportResult(requestId, requesterId, { ok: false, reason: "paused" });
      return;
    }

    const tokens = tokenIds.map((id) => sourceScene.tokens.get(id)).filter(Boolean);
    if (tokens.length !== tokenIds.length || tokens.some((token) => !token.testUserPermission(requester, OWNERSHIP_OWNER))) {
      sendTeleportResult(requestId, requesterId, { ok: false, reason: "permission" });
      return;
    }

    const moved = await teleportTokenSet(targetRegion, tokens);
    const tokenIdsAfter = [...moved.values()].map((token) => token.id);
    console.info("Staircase | Active GM completed the player's cross-Scene teleport.", {
      requestId,
      requesterId,
      sourceSceneId,
      targetSceneId: targetRegion.parent.id,
      tokenIdsBefore: tokenIds,
      tokenIdsAfter
    });
    sendTeleportResult(requestId, requesterId, {
      ok: true,
      targetSceneId: targetRegion.parent.id,
      targetLevelId: getRegionFlag(targetRegion, "levelId"),
      tokenIds: tokenIdsAfter
    });
  } catch (error) {
    console.error("Staircase | Active GM failed to process the player's cross-Scene teleport request.", {
      requestId,
      requesterId,
      error
    });
    sendTeleportResult(requestId, requesterId, {
      ok: false,
      reason: error?.message === "STAIRCASE_NO_SAFE_LANDING_POINT" ? "noSafeLanding" : "failed",
      error: String(error?.message ?? error)
    });
  }
}

async function handleSocketMessage(message) {
  if (!message || typeof message !== "object") return;

  if (message.type === "teleportRequest") {
    if (message.gmId !== game.user.id) return;
    await teleportAsGM(message);
    return;
  }

  if (message.type !== "teleportResult" || message.requesterId !== game.user.id) return;
  if (!state.socketRequestIds.has(message.requestId)) return;
  state.socketRequestIds.delete(message.requestId);

  if (!message.ok) {
    if (message.reason === "locked") notify("warn", "messages.portalLocked");
    else if (message.reason === "paused") notify("warn", "messages.paused");
    else if (message.reason === "permission") notify("error", "messages.permission");
    else if (message.reason === "noSafeLanding") notify("warn", "messages.noSafeLanding");
    else notify("error", "messages.teleportFailed");
    console.warn("Staircase | Cross-Scene teleport request was rejected.", message);
    return;
  }

  try {
    await openDestinationAndSelect(message.targetSceneId, message.tokenIds ?? [], message.targetLevelId);
    notify("info", "messages.teleported");
  } catch (error) {
    console.error("Staircase | Tokens were teleported, but the destination Scene could not be opened for the requester.", error);
    notify("warn", "messages.destinationOpenFailed");
  }
}

export function registerTeleportSocket() {
  if (!game.socket) {
    console.error("Staircase | Socket is unavailable; cross-Scene player teleport requests cannot be registered.");
    return;
  }
  game.socket.on(SOCKET_NAME, (message) => {
    void handleSocketMessage(message).catch((error) => {
      console.error("Staircase | Unhandled teleport socket error.", error, message);
    });
  });
  console.info("Staircase | Teleport socket listener registered.");
}

export async function teleportFromMarker(sourceRegionOrUuid, selectedTokenIds = null) {
  const sourceUuid = typeof sourceRegionOrUuid === "string" ? sourceRegionOrUuid : sourceRegionOrUuid?.uuid;
  const sourceRegion = getCurrentRegion(sourceUuid);
  if (!sourceRegion || !isStaircaseRegion(sourceRegion)) {
    console.warn("Staircase | Click ignored: source portal Region is no longer available.", { sourceUuid });
    return;
  }

  try {
    const endpoints = await resolvePortalPair(sourceUuid);
    const currentSource = getCurrentRegion(sourceUuid);
    const targetRegion = endpoints.find((endpoint) => endpoint.uuid !== sourceUuid);
    if (!currentSource || !targetRegion || !isStaircaseRegion(targetRegion) ||
        getRegionFlag(currentSource, "partnerUuid") !== targetRegion.uuid ||
        getRegionFlag(targetRegion, "partnerUuid") !== currentSource.uuid) {
      notify("error", "messages.partnerMissing");
      console.warn("Staircase | Click rejected: reciprocal portal pair could not be resolved.", { sourceUuid, endpoints: endpoints.map((endpoint) => endpoint.uuid) });
      return;
    }

    const locked = getRegionFlag(currentSource, "locked") === true || getRegionFlag(targetRegion, "locked") === true;
    if (locked && !game.user.isGM) {
      notify("warn", "messages.portalLocked");
      return;
    }
    if ((getRegionFlag(currentSource, "disabled") || getRegionFlag(targetRegion, "disabled")) && !game.user.isGM) {
      notify("warn", "messages.disabled");
      return;
    }
    if (game.paused && !game.user.isGM) {
      notify("warn", "messages.paused");
      return;
    }

    const tokenSelection = resolvePortalTokens(currentSource, selectedTokenIds);
    const tokens = tokenSelection.tokens;
    if (!tokens.length) {
      notify("info", "messages.selectToken");
      console.info("Staircase | Portal click found no selected or eligible Token for this source Scene.", {
        userId: game.user.id,
        isGM: game.user.isGM,
        sceneId: currentSource.parent.id,
        sourceRegionUuid: currentSource.uuid,
        controlledPlaceables: canvas.tokens?.controlled?.length ?? 0,
        regionTokenCount: currentSource.tokens?.size ?? [...(currentSource.tokens ?? [])].length,
        sceneTokenCount: currentSource.parent.tokens?.size ?? currentSource.parent.tokens?.contents?.length ?? 0
      });
      return;
    }

    console.info("Staircase | Portal Token selection resolved.", {
      userId: game.user.id,
      isGM: game.user.isGM,
      source: tokenSelection.source,
      tokenIds: tokens.map((token) => token.id),
      sourceRegionUuid: currentSource.uuid
    });

    if (!game.user.isGM && tokens.some((token) => !token.testUserPermission(game.user, OWNERSHIP_OWNER))) {
      notify("error", "messages.permission");
      return;
    }

    if (Hooks.call("PreStaircaseTeleport", {
      sourceRegion: currentSource,
      targetRegion,
      tokens,
      userId: game.user.id
    }) === false) return;

    const isCrossScene = currentSource.parent.id !== targetRegion.parent.id;
    console.info("Staircase | Teleport activated.", {
      userId: game.user.id,
      isGM: game.user.isGM,
      tokenIds: tokens.map((token) => token.id),
      sourceSceneId: currentSource.parent.id,
      targetSceneId: targetRegion.parent.id,
      isCrossScene,
      sourceRegionUuid: currentSource.uuid,
      targetRegionUuid: targetRegion.uuid
    });

    // Cross-Scene Token creation/deletion must be performed by the active GM.
    // Players and non-active GMs delegate to that client; the active GM acts
    // locally. Same-Scene movement remains local for every user.
    const gm = activeGm();
    const isActiveGm = game.user.isGM && gm?.id === game.user.id;
    if (!isCrossScene || isActiveGm) {
      const moved = await teleportTokenSet(targetRegion, tokens, {
        allowSameSceneGmFallback: game.user.isGM && !isCrossScene
      });
      Hooks.callAll("StaircaseTeleport", {
        sourceRegion: currentSource,
        targetRegion,
        tokens,
        moved,
        userId: game.user.id
      });

      if (isCrossScene) {
        const tokenIds = [...moved.values()].map((token) => token.id);
        await openDestinationAndSelect(targetRegion.parent.id, tokenIds, getRegionFlag(targetRegion, "levelId"));
      } else {
        // Same-Scene Region teleports retain document IDs; reassert control in
        // case a system or canvas refresh released the selection during update.
        for (const [index, token] of [...moved.values()].entries()) {
          canvas.tokens?.get(token.id)?.control({ releaseOthers: index === 0 });
        }
      }
      notify("info", "messages.teleported");
      console.info("Staircase | Teleport completed locally.", {
        userId: game.user.id,
        isGM: game.user.isGM,
        isCrossScene,
        tokenIdsBefore: tokens.map((token) => token.id),
        tokenIdsAfter: [...moved.values()].map((token) => token.id)
      });
      return;
    }

    if (!gm?.active) {
      notify("error", "messages.noGM");
      console.error("Staircase | No active GM is available for a cross-Scene teleport.", {
        requesterId: game.user.id,
        requesterIsGM: game.user.isGM,
        isCrossScene
      });
      return;
    }

    const requestId = foundry.utils.randomID(16);
    state.socketRequestIds.add(requestId);
    console.info("Staircase | Sending cross-Scene teleport request to active GM.", {
      gmId: gm.id,
      requestId,
      requesterId: game.user.id,
      sourceSceneId: currentSource.parent.id,
      targetSceneId: targetRegion.parent.id,
      tokenIds: tokens.map((token) => token.id)
    });

    game.socket.emit(SOCKET_NAME, {
      type: "teleportRequest",
      gmId: gm.id,
      requestId,
      requesterId: game.user.id,
      sourceSceneId: currentSource.parent.id,
      sourceRegionUuid: currentSource.uuid,
      targetRegionUuid: targetRegion.uuid,
      tokenIds: tokens.map((token) => token.id)
    });

    window.setTimeout(() => {
      if (!state.socketRequestIds.delete(requestId)) return;
      notify("error", "messages.teleportTimeout");
      console.error("Staircase | The active GM did not return a teleport result before the timeout.", {
        gmId: gm.id,
        requestId,
        requesterId: game.user.id
      });
    }, 15000);
  } catch (error) {
    console.error("Staircase | Teleport execution failed.", error);
    if (error?.message === "STAIRCASE_NO_SAFE_LANDING_POINT") notify("warn", "messages.noSafeLanding");
    else notify("error", "messages.teleportFailed");
  }
}
