import {
  MODULE_ID,
  DEFAULT_REGION_RADIUS_FACTOR,
  MIN_REGION_RADIUS,
  DEFAULT_PORTAL_TYPE,
  PORTAL_TYPES
} from "./constants.js";
import { findSafeLandingPoint, occupiedLanding, portalTriggerRadius, safeLandingRegionRadius } from "./wall-placement.js";

const activePairOperations = new Set();

export function getRegionFlag(region, key) {
  return region?.getFlag?.(MODULE_ID, key) ?? region?.flags?.[MODULE_ID]?.[key] ?? null;
}

export function isStaircaseRegion(region) {
  return getRegionFlag(region, "managed") === true && getRegionFlag(region, "role") !== "landing";
}

/** Resolve a Region UUID against the current Scene collections, not a stale object. */
export function getCurrentRegion(regionOrUuid) {
  const uuid = typeof regionOrUuid === "string" ? regionOrUuid : regionOrUuid?.uuid;
  if (!uuid) return null;

  const parts = uuid.split(".");
  if (parts.length !== 4 || parts[0] !== "Scene" || parts[2] !== "Region") return null;
  const scene = game.scenes.get(parts[1]);
  const current = scene?.regions?.get(parts[3]) ?? null;
  return current?.uuid === uuid ? current : null;
}

export function isCurrentStaircaseRegion(regionOrUuid) {
  const current = getCurrentRegion(regionOrUuid);
  return Boolean(current && isStaircaseRegion(current));
}

export function regionPosition(region) {
  // Treat the native Region shape as the source of truth if a GM adjusts it.
  const circle = region?.shapes?.find?.((shape) => shape.type === "circle");
  if (circle && Number.isFinite(circle.x) && Number.isFinite(circle.y)) return { x: circle.x, y: circle.y };
  const x = getRegionFlag(region, "x");
  const y = getRegionFlag(region, "y");
  if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  return null;
}

/**
 * Resolve the two current endpoint documents for a pair. The reciprocal UUID
 * references are preferred; pairId is a recovery path for an interrupted
 * create/link operation. It never uses an old Region object as an authority.
 */
export async function resolvePortalPair(regionOrUuid) {
  const uuid = typeof regionOrUuid === "string" ? regionOrUuid : regionOrUuid?.uuid;
  const region = getCurrentRegion(uuid);
  if (!region || !isStaircaseRegion(region)) return [];

  const pairId = getRegionFlag(region, "pairId");
  const partnerUuid = getRegionFlag(region, "partnerUuid");
  if (partnerUuid) {
    try {
      const resolved = await fromUuid(partnerUuid);
      const partner = getCurrentRegion(resolved?.uuid ?? partnerUuid);
      const reciprocal = partner && isStaircaseRegion(partner)
        && getRegionFlag(partner, "partnerUuid") === region.uuid
        && (!pairId || !getRegionFlag(partner, "pairId") || getRegionFlag(partner, "pairId") === pairId);
      if (reciprocal) return [region, partner];
    } catch (error) {
      console.warn("Staircase | Could not resolve reciprocal portal endpoint; checking pair ID.", error);
    }
  }

  if (pairId) {
    const matches = game.scenes.contents.flatMap((scene) => scene.regions?.contents ?? [])
      .filter((candidate) => isStaircaseRegion(candidate) && getRegionFlag(candidate, "pairId") === pairId)
      .map((candidate) => getCurrentRegion(candidate.uuid))
      .filter(Boolean);
    if (matches.length === 2 && matches.some((candidate) => candidate.uuid === region.uuid)) {
      return matches;
    }
  }

  // Keep a surviving endpoint manageable if its partner was removed manually.
  return [region];
}

/**
 * Return an existing Staircase endpoint at the same map location. Each endpoint
 * can belong to exactly one portal pair; overlapping duplicate endpoints are
 * rejected instead of creating stacked or ambiguous multi-links.
 */
export function findOccupiedPortalEndpoint(point) {
  const scene = point?.sceneId ? game.scenes.get(point.sceneId) : null;
  if (!scene || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const gridSize = Number(scene.grid?.size) || 100;
  const tolerance = Math.max(2, Math.min(12, gridSize * 0.08));
  const toleranceSquared = tolerance * tolerance;
  const levelId = point.levelId ?? null;

  return (scene.regions?.contents ?? []).find((region) => {
    if (!isStaircaseRegion(region)) return false;
    if ((getRegionFlag(region, "levelId") ?? null) !== levelId) return false;
    const existing = regionPosition(region);
    if (!existing) return false;
    const dx = existing.x - point.x;
    const dy = existing.y - point.y;
    return (dx * dx + dy * dy) <= toleranceSquared;
  }) ?? null;
}

export function getRadius(scene, point = null) {
  if (point) return portalTriggerRadius(scene, point, point.levelId ?? null);
  const gridSize = Number(scene?.grid?.size) || 100;
  return Math.max(MIN_REGION_RADIUS, gridSize * DEFAULT_REGION_RADIUS_FACTOR);
}

function regionData({ name, point, pairId, scene, partnerSceneId, portalType }) {
  const radius = getRadius(scene, point);
  const flags = {
    [MODULE_ID]: {
      managed: true,
      role: "trigger",
      pairId,
      portalType,
      x: point.x,
      y: point.y,
      levelId: point.levelId ?? null,
      sideHint: point.sideHint ?? null,
      partnerUuid: null,
      partnerSceneId,
      landingUuid: null,
      disabled: false,
      hidden: false,
      locked: false
    }
  };
  const data = {
    name,
    shapes: [{
      type: "circle",
      x: point.x,
      y: point.y,
      radius,
      gridBased: false
    }],
    color: "#d8a34a",
    // Native Region behaviors are inactive while the Region itself is hidden.
    // Keep it active and restrict visual display to the Region layer. In V14
    // visibility is a numeric CONST.REGION_VISIBILITY value, not a string.
    hidden: false,
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    displayMeasurements: false,
    highlightMode: "shapes",
    flags
  };
  if (point.levelId) data.levels = [point.levelId];
  return data;
}

function landingRegionData({ point, pairId, scene, sourceRegionUuid }) {
  const radius = safeLandingRegionRadius(scene, point, point.levelId ?? null);
  const flags = {
    [MODULE_ID]: {
      managed: false,
      role: "landing",
      pairId,
      forEndpointUuid: sourceRegionUuid,
      x: point.x,
      y: point.y,
      levelId: point.levelId ?? null
    }
  };
  const data = {
    name: "Staircase – Landepunkt",
    shapes: [{ type: "circle", x: point.x, y: point.y, radius, gridBased: false }],
    color: "#d8a34a",
    hidden: false,
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    displayMeasurements: false,
    highlightMode: "shapes",
    flags
  };
  if (point.levelId) data.levels = [point.levelId];
  return data;
}

function managedTeleportBehavior(region) {
  const behaviors = region?.behaviors?.contents ?? region?.behaviors ?? [];
  return [...behaviors].find((behavior) =>
    behavior?.type === "teleportToken" && behavior.getFlag?.(MODULE_ID, "managed") === true
  ) ?? null;
}

function teleportBehaviorData(landingRegion, pairId, disabled) {
  return {
    name: "Staircase – Automatische Teleportierung",
    type: "teleportToken",
    disabled,
    system: {
      choice: false,
      destinations: [landingRegion.uuid],
      placement: "center",
      revealed: false,
      snap: false
    },
    flags: {
      [MODULE_ID]: { managed: true, pairId }
    }
  };
}

async function ensureTeleportBehavior(sourceRegion, landingRegion) {
  if (!sourceRegion || !landingRegion) throw new Error("STAIRCASE_LANDING_REGION_MISSING");
  // Core Teleport Token behavior has one global disabled switch; a locked
  // portal therefore blocks every user until it is unlocked.
  const disabled = getRegionFlag(sourceRegion, "disabled") === true || getRegionFlag(sourceRegion, "locked") === true;
  const data = teleportBehaviorData(landingRegion, getRegionFlag(sourceRegion, "pairId"), disabled);
  const existing = managedTeleportBehavior(sourceRegion);
  if (existing) {
    await existing.update({
      name: data.name,
      disabled,
      "system.choice": false,
      "system.destinations": [landingRegion.uuid],
      "system.placement": "center",
      "system.revealed": false,
      "system.snap": false
    });
    return existing;
  }
  const created = await sourceRegion.createEmbeddedDocuments("RegionBehavior", [data]);
  const behavior = created?.[0];
  if (!behavior) throw new Error("STAIRCASE_TELEPORT_BEHAVIOR_CREATE_FAILED");
  if (behavior.invalid) {
    console.error("Staircase | Foundry rejected the native Teleport Token behavior data.", behavior.validationFailures);
    throw new Error("STAIRCASE_TELEPORT_BEHAVIOR_INVALID");
  }
  return behavior;
}

function planNativeLanding(endpoint, previous) {
  const hint = getRegionFlag(endpoint, "sideHint") ?? regionPosition(previous);
  return findSafeLandingPoint(endpoint.parent, regionPosition(endpoint), [{ width: 1, height: 1 }],
    getRegionFlag(endpoint, "levelId"), endpoint, hint);
}

async function updateLanding(landing, point) {
  const circle = landing.shapes?.[0];
  const levelId = point.levelId;
  if (circle?.x === point.x && circle?.y === point.y && circle?.radius === point.radius &&
      !landing.hidden && getRegionFlag(landing, "levelId") === levelId &&
      (!levelId || Array.from(landing.levels ?? []).includes(levelId))) return;
  await landing.update({
    hidden: false,
    visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [{ type: "circle", x: point.x, y: point.y, radius: point.radius, gridBased: false }],
    "flags.staircase.x": point.x, "flags.staircase.y": point.y,
    "flags.staircase.levelId": levelId,
    ...(levelId ? { levels: [levelId] } : {})
  });
}

// Rotate a native landing away from a newly occupied spot without rebuilding
// every behavior in the world on each Token movement.
export async function refreshOccupiedLandings(scene, newPairId = null) {
  if (!game.user?.isGM || game.users?.activeGM?.id !== game.user.id) return;
  for (const landing of scene.regions?.contents ?? []) {
    if (getRegionFlag(landing, "role") !== "landing") continue;
    const previous = regionPosition(landing);
    if (!previous || (newPairId && getRegionFlag(landing, "pairId") === newPairId)) continue;
    if (!newPairId && !occupiedLanding(scene, landing, previous)) continue;
    const source = getCurrentRegion(getRegionFlag(landing, "forEndpointUuid"));
    if (!source || getRegionFlag(source, "landingUuid") !== landing.uuid) continue;
    const endpoint = getCurrentRegion(getRegionFlag(source, "partnerUuid"));
    if (endpoint?.parent !== scene || !isStaircaseRegion(endpoint)) continue;
    const point = planNativeLanding(endpoint, landing);
    if (point) await updateLanding(landing, point);
    else if (newPairId) await ensureEndpointAutomation(source, endpoint);
  }
}

// Synchronize BOTH trigger shapes before measuring landing clearances.
async function syncTrigger(endpoint) {
  const point = regionPosition(endpoint);
  if (!point) return;
  const levelId = getRegionFlag(endpoint, "levelId");
  const hint = getRegionFlag(endpoint, "sideHint");
  const moved = point.x !== getRegionFlag(endpoint, "x") || point.y !== getRegionFlag(endpoint, "y");
  const sideHint = moved ? null : hint;
  const radius = portalTriggerRadius(endpoint.parent, { ...point, sideHint }, levelId);
  const shape = endpoint.shapes?.[0];
  if (!moved && !endpoint.hidden && shape?.type === "circle" && shape.radius === radius &&
      (!levelId || Array.from(endpoint.levels ?? []).includes(levelId))) return;
  await endpoint.update({
    hidden: false, visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
    shapes: [{ type: "circle", ...point, radius, gridBased: false }],
    "flags.staircase.x": point.x, "flags.staircase.y": point.y,
    "flags.staircase.sideHint": sideHint,
    ...(levelId ? { levels: [levelId] } : {})
  }, { staircaseSync: true });
}

async function ensureEndpointAutomation(sourceRegion, destinationEndpoint) {
  const pairId = getRegionFlag(sourceRegion, "pairId");
  const sourceScene = sourceRegion?.parent;
  const destinationScene = destinationEndpoint?.parent;
  const destinationPoint = regionPosition(destinationEndpoint);
  if (!pairId || !sourceScene || !destinationScene || !destinationPoint ||
      !isStaircaseRegion(sourceRegion) || !isStaircaseRegion(destinationEndpoint)) {
    throw new Error("STAIRCASE_ENDPOINT_INVALID_FOR_AUTOMATION");
  }

  // Critical: the landing region for endpoint A belongs in endpoint B's Scene,
  // not in A's Scene. It is offset from B's trigger so the arriving Token is
  // outside B and cannot immediately bounce back.
  const destinationLevelId = getRegionFlag(destinationEndpoint, "levelId");
  const candidates = game.scenes.contents.flatMap((item) => item.regions?.contents ?? []).filter((candidate) =>
    getRegionFlag(candidate, "role") === "landing"
    && getRegionFlag(candidate, "pairId") === pairId
    && getRegionFlag(candidate, "forEndpointUuid") === sourceRegion.uuid
  );
  let landing = candidates.find((candidate) => candidate.parent?.id === destinationScene.id) ?? null;

  // Remove orphaned/obsolete landings for this direction if the paired endpoint
  // was moved to a different Scene, or an earlier interrupted migration left
  // duplicates. Never delete the actual trigger Regions.
  const obsoleteLandings = candidates.filter((candidate) => candidate.uuid !== landing?.uuid);
  if (obsoleteLandings.length) {
    await Promise.allSettled(obsoleteLandings.map((candidate) => candidate.delete()));
  }

  const safePoint = planNativeLanding(destinationEndpoint, landing);
  const regionLayerVisibility = CONST.REGION_VISIBILITY?.LAYER ?? 0;
  if (!safePoint) {
    await sourceRegion.update({ "flags.staircase.landingUuid": null });
    // A portal endpoint is still a valid user placement even when the map has
    // no reachable landing pocket. Preserve the trigger Region and report the
    // missing direction rather than rolling back both portal endpoints.
    const existingBehavior = managedTeleportBehavior(sourceRegion);
    if (existingBehavior && !existingBehavior.disabled) {
      await existingBehavior.update({ disabled: true });
    }
    console.warn("Staircase | No wall-reachable landing pocket exists for this endpoint; the portal pair itself will remain placed.", {
      pairId,
      sourceRegionUuid: sourceRegion.uuid,
      destinationEndpointUuid: destinationEndpoint.uuid,
      destinationSceneId: destinationScene.id,
      destinationPoint
    });
    return null;
  }
  if (safePoint.footprintFit === false) {
    console.warn("Staircase | Using a compact wall-clear landing center because the full 1x1 Token footprint does not fit nearby.", {
      pairId,
      sourceRegionUuid: sourceRegion.uuid,
      destinationEndpointUuid: destinationEndpoint.uuid,
      safePoint
    });
  }
  const point = { ...safePoint, levelId: destinationLevelId };

  if (!landing) {
    const data = landingRegionData({
      point, pairId, scene: destinationScene, sourceRegionUuid: sourceRegion.uuid
    });
    landing = await createOnScene(destinationScene, data);
  } else {
    await updateLanding(landing, point);
  }

  await sourceRegion.update({
    hidden: false,
    visibility: regionLayerVisibility,
    "flags.staircase.role": "trigger",
    "flags.staircase.landingUuid": landing.uuid
  });
  const currentSource = getCurrentRegion(sourceRegion.uuid);
  const currentLanding = getCurrentRegion(landing.uuid);
  await ensureTeleportBehavior(currentSource, currentLanding);
  return currentLanding;
}

async function createOnScene(scene, data) {
  const created = await scene.createEmbeddedDocuments("Region", [data]);
  const region = created?.[0];
  if (!region) throw new Error("STAIRCASE_REGION_CREATE_REJECTED");
  return region;
}

async function removeCreatedRegions(regions) {
  const groups = new Map();
  for (const region of regions.filter(Boolean)) {
    const current = getCurrentRegion(region.uuid);
    if (!current) continue;
    const list = groups.get(current.parent.id) ?? [];
    list.push(current.id);
    groups.set(current.parent.id, list);
  }
  const results = await Promise.allSettled([...groups].map(([sceneId, ids]) =>
    game.scenes.get(sceneId)?.deleteEmbeddedDocuments("Region", ids)
  ));
  const errors = results.filter((result) => result.status === "rejected");
  if (errors.length) console.error("Staircase | Creation rollback was incomplete.", errors);
}

/** Create two native Regions and link them with reciprocal UUIDs. */
export async function createRegionPair(firstPoint, secondPoint, portalType = DEFAULT_PORTAL_TYPE) {
  if (!firstPoint?.sceneId || !secondPoint?.sceneId) throw new Error("STAIRCASE_INVALID_POINT");
  if (!Number.isFinite(firstPoint.x) || !Number.isFinite(firstPoint.y) ||
      !Number.isFinite(secondPoint.x) || !Number.isFinite(secondPoint.y)) {
    throw new Error("STAIRCASE_INVALID_POINT");
  }
  if (!game.user?.isGM) throw new Error("STAIRCASE_GM_ONLY");
  if (!PORTAL_TYPES.includes(portalType)) portalType = DEFAULT_PORTAL_TYPE;

  const firstScene = game.scenes.get(firstPoint.sceneId);
  const secondScene = game.scenes.get(secondPoint.sceneId);
  if (!firstScene || !secondScene) throw new Error("STAIRCASE_SCENE_NOT_FOUND");
  if (findOccupiedPortalEndpoint(firstPoint) || findOccupiedPortalEndpoint(secondPoint)) {
    throw new Error("STAIRCASE_ENDPOINT_OCCUPIED");
  }

  const pairId = foundry.utils.randomID(16);
  const firstData = regionData({
    name: game.i18n.localize(`${MODULE_ID}.regionName`),
    point: firstPoint,
    pairId,
    scene: firstScene,
    partnerSceneId: secondScene.id,
    portalType
  });
  const secondData = regionData({
    name: game.i18n.localize(`${MODULE_ID}.regionName`),
    point: secondPoint,
    pairId,
    scene: secondScene,
    partnerSceneId: firstScene.id,
    portalType
  });

  let firstRegion;
  let secondRegion;
  let firstLanding;
  let secondLanding;
  try {
    firstRegion = await createOnScene(firstScene, firstData);
    secondRegion = await createOnScene(secondScene, secondData);

    await Promise.all([
      firstRegion.update({ "flags.staircase.partnerUuid": secondRegion.uuid }),
      secondRegion.update({ "flags.staircase.partnerUuid": firstRegion.uuid })
    ]);

    const automationResults = await Promise.allSettled([
      ensureEndpointAutomation(getCurrentRegion(firstRegion.uuid), getCurrentRegion(secondRegion.uuid)),
      ensureEndpointAutomation(getCurrentRegion(secondRegion.uuid), getCurrentRegion(firstRegion.uuid))
    ]);
    [firstLanding, secondLanding] = automationResults.map((result) =>
      result.status === "fulfilled" ? result.value : null
    );

    const linkedFirst = getCurrentRegion(firstRegion.uuid);
    const linkedSecond = getCurrentRegion(secondRegion.uuid);
    if (!linkedFirst || !linkedSecond ||
        getRegionFlag(linkedFirst, "partnerUuid") !== linkedSecond.uuid ||
        getRegionFlag(linkedSecond, "partnerUuid") !== linkedFirst.uuid) {
      throw new Error("STAIRCASE_REGION_LINK_FAILED");
    }

    for (const [index, result] of automationResults.entries()) {
      if (result.status === "rejected") {
        console.error("Staircase | Portal endpoints were saved, but one automatic landing direction could not be configured.", {
          pairId,
          direction: index === 0 ? "first-to-second" : "second-to-first",
          error: result.reason
        });
      }
    }
  } catch (error) {
    await removeCreatedRegions([firstRegion, secondRegion, firstLanding, secondLanding]);
    throw error;
  }

  // Older pairs must also avoid the newly introduced trigger circles.
  for (const scene of new Set([firstScene, secondScene])) {
    await refreshOccupiedLandings(scene, pairId).catch(error => console.warn("Staircase | Landing refresh failed", error));
  }
  return {
    pairId,
    firstRegion: getCurrentRegion(firstRegion.uuid),
    secondRegion: getCurrentRegion(secondRegion.uuid),
    automationReady: Boolean(firstLanding && secondLanding)
  };
}

/**
 * Upgrade pre-3.2.7 endpoint pairs in place. Legacy Regions were created with
 * hidden=true and had marker-click teleportation; native Region Behaviors need
 * active Regions, so we activate them while restricting their visual display
 * to the Region layer.
 */
export async function migratePortalPairsToAutomaticZones() {
  if (!game.user?.isGM || game.users?.activeGM?.id !== game.user.id) return;
  const processed = new Set();
  const endpoints = game.scenes.contents.flatMap((scene) => scene.regions?.contents ?? [])
    .filter((region) => isStaircaseRegion(region));

  for (const endpoint of endpoints) {
    try { await syncTrigger(endpoint); }
    catch (error) { console.error("Staircase | Could not synchronize trigger.", endpoint.uuid, error); }
  }
  for (const endpoint of endpoints) {
    const pairId = getRegionFlag(endpoint, "pairId");
    if (!pairId || processed.has(pairId)) continue;
    processed.add(pairId);
    const currentEndpoints = await resolvePortalPair(endpoint.uuid);
    if (currentEndpoints.length !== 2) {
      console.warn("Staircase | Automatic-zone migration skipped an incomplete portal pair.", {
        pairId, endpointUuid: endpoint.uuid, endpointCount: currentEndpoints.length
      });
      continue;
    }
    try {
      const [first, second] = currentEndpoints.map((current) => getCurrentRegion(current.uuid));
      await Promise.all([
        ensureEndpointAutomation(first, second),
        ensureEndpointAutomation(second, first)
      ]);
      console.info("Staircase | Portal pair upgraded to automatic Region teleport zones.", {
        pairId,
        endpointUuids: currentEndpoints.map((current) => current.uuid)
      });
    } catch (error) {
      console.error("Staircase | Could not upgrade a portal pair to automatic Region teleport zones.", {
        pairId, error
      });
    }
  }
}

async function withPairOperation(regionOrUuid, operation) {
  if (!game.user?.isGM) return null;
  const initial = getCurrentRegion(regionOrUuid);
  if (!initial || !isStaircaseRegion(initial)) return null;
  const lockKey = getRegionFlag(initial, "pairId") || initial.uuid;
  if (activePairOperations.has(lockKey)) return null;

  activePairOperations.add(lockKey);
  try {
    const endpoints = await resolvePortalPair(initial.uuid);
    if (!endpoints.length) return null;
    return await operation(endpoints);
  } finally {
    activePairOperations.delete(lockKey);
  }
}

async function updateEndpointFlags(endpoints, updates) {
  const expectedFlags = Object.entries(updates)
    .filter(([key]) => key.startsWith("flags.staircase."))
    .map(([key, value]) => [key.slice("flags.staircase.".length), value]);

  const apply = async (targets) => {
    const groups = new Map();
    for (const endpoint of targets) {
      const current = getCurrentRegion(endpoint.uuid);
      if (!current) throw new Error("STAIRCASE_ENDPOINT_MISSING_DURING_UPDATE");
      const list = groups.get(current.parent.id) ?? [];
      list.push({ _id: current.id, ...updates });
      groups.set(current.parent.id, list);
    }
    return await Promise.allSettled([...groups].map(([sceneId, sceneUpdates]) => {
      const scene = game.scenes.get(sceneId);
      if (!scene) throw new Error("STAIRCASE_SCENE_NOT_FOUND");
      return scene.updateEmbeddedDocuments("Region", sceneUpdates);
    }));
  };

  const isComplete = () => endpoints.every((endpoint) => {
    const current = getCurrentRegion(endpoint.uuid);
    return current && expectedFlags.every(([key, value]) => getRegionFlag(current, key) === value);
  });

  await apply(endpoints);
  if (!isComplete()) {
    // Cross-Scene updates are two document operations, not a transaction. Retry
    // only the endpoints that did not receive the requested state, then verify.
    const missing = endpoints.filter((endpoint) => {
      const current = getCurrentRegion(endpoint.uuid);
      return !current || expectedFlags.some(([key, value]) => getRegionFlag(current, key) !== value);
    });
    await apply(missing);
    if (!isComplete()) throw new Error("STAIRCASE_PAIR_UPDATE_INCOMPLETE");
  }

  const behaviorStateChanged = expectedFlags.some(([key]) => key === "locked" || key === "disabled");
  if (behaviorStateChanged) {
    await Promise.all(endpoints.map(async (endpoint) => {
      const current = getCurrentRegion(endpoint.uuid);
      const behavior = managedTeleportBehavior(current);
      if (!behavior) return;
      const disabled = !getRegionFlag(current, "landingUuid") ||
        getRegionFlag(current, "locked") === true || getRegionFlag(current, "disabled") === true;
      if (behavior.disabled !== disabled) await behavior.update({ disabled });
    }));
  }
}

/** Delete both endpoints as one operation per Scene and verify the outcome. */
export async function deleteRegionPair(regionOrUuid) {
  return await withPairOperation(regionOrUuid, async (endpoints) => {
    if (endpoints.some((endpoint) => getRegionFlag(endpoint, "locked") === true)) return false;

    const pairId = getRegionFlag(endpoints[0], "pairId");
    const allPairRegions = pairId
      ? game.scenes.contents.flatMap((scene) => scene.regions?.contents ?? []).filter((region) =>
        getRegionFlag(region, "pairId") === pairId &&
        (isStaircaseRegion(region) || getRegionFlag(region, "role") === "landing")
      )
      : endpoints;
    const pairUuids = allPairRegions.map((region) => region.uuid);
    const groups = new Map();
    for (const region of allPairRegions) {
      const current = getCurrentRegion(region.uuid);
      if (!current) continue;
      const ids = groups.get(current.parent.id) ?? [];
      ids.push(current.id);
      groups.set(current.parent.id, ids);
    }

    const firstPass = await Promise.allSettled([...groups].map(([sceneId, ids]) => {
      const scene = game.scenes.get(sceneId);
      return scene ? scene.deleteEmbeddedDocuments("Region", ids) : Promise.resolve([]);
    }));

    let survivors = pairUuids.map((uuid) => getCurrentRegion(uuid)).filter(Boolean);
    if (survivors.length) {
      const retry = await Promise.allSettled(survivors.map((region) => region.delete()));
      survivors = pairUuids.map((uuid) => getCurrentRegion(uuid)).filter(Boolean);
      if (survivors.length) {
        console.error("Staircase | Pair deletion did not remove every endpoint and landing Region.", {
          pairUuids,
          firstPass,
          retry,
          survivors: survivors.map((region) => region.uuid)
        });
        throw new Error("STAIRCASE_PAIR_DELETE_INCOMPLETE");
      }
    }
    return true;
  });
}

export async function toggleRegionDisabled(regionOrUuid) {
  return await withPairOperation(regionOrUuid, async (endpoints) => {
    if (endpoints.some((endpoint) => getRegionFlag(endpoint, "locked") === true)) return null;
    const next = !endpoints.some((endpoint) => getRegionFlag(endpoint, "disabled") === true);
    await updateEndpointFlags(endpoints, { "flags.staircase.disabled": next });
    return next;
  });
}

export async function toggleRegionHidden(regionOrUuid) {
  return await withPairOperation(regionOrUuid, async (endpoints) => {
    if (endpoints.some((endpoint) => getRegionFlag(endpoint, "locked") === true)) return null;
    const next = !endpoints.some((endpoint) => getRegionFlag(endpoint, "hidden") === true);
    await updateEndpointFlags(endpoints, { "flags.staircase.hidden": next });
    return next;
  });
}

export async function toggleRegionLocked(regionOrUuid) {
  return await withPairOperation(regionOrUuid, async (endpoints) => {
    const next = !endpoints.every((endpoint) => getRegionFlag(endpoint, "locked") === true);
    await updateEndpointFlags(endpoints, { "flags.staircase.locked": next });
    return next;
  });
}

export async function setRegionPairType(regionOrUuid, portalType) {
  if (!PORTAL_TYPES.includes(portalType)) return false;
  return await withPairOperation(regionOrUuid, async (endpoints) => {
    if (endpoints.some((endpoint) => getRegionFlag(endpoint, "locked") === true)) return false;
    await updateEndpointFlags(endpoints, { "flags.staircase.portalType": portalType });
    return true;
  });
}
