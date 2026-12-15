import {
  DEFAULT_REGION_RADIUS_FACTOR,
  MIN_REGION_RADIUS
} from "./constants.js";

// Keep trigger and landing Regions compact. Their centers, not their circles,
// determine the Token placement; a smaller Region can therefore fit corridors
// and doorways without refusing the portal pair.
const LANDING_CLEARANCE_PX = 8;
const LANDING_REGION_MAX_RADIUS = 10;
const WALL_EDGE_MARGIN_PX = 2;
const POINT_CLEARANCE_PX = 2;
const GEOMETRY_EPSILON = 1e-7;
const PATH_START_EPSILON = 2;

function tokenFootprint(tokens, gridSize) {
  let width = gridSize;
  let height = gridSize;

  for (const token of tokens ?? []) {
    const tokenWidth = Math.max(1, Number(token?.width) || 1) * gridSize;
    const tokenHeight = Math.max(1, Number(token?.height) || 1) * gridSize;
    const rotation = (Number(token?.rotation) || 0) * Math.PI / 180;
    const rotatedWidth = Math.abs(tokenWidth * Math.cos(rotation)) + Math.abs(tokenHeight * Math.sin(rotation));
    const rotatedHeight = Math.abs(tokenWidth * Math.sin(rotation)) + Math.abs(tokenHeight * Math.cos(rotation));
    width = Math.max(width, rotatedWidth);
    height = Math.max(height, rotatedHeight);
  }

  return { width, height, halfDiagonal: Math.hypot(width, height) / 2 };
}

function wallAppliesToLevel(wall, levelId) {
  if (!levelId) return true;
  const levels = wall?.levels;
  if (!levels) return true;

  let ids = [];
  if (Array.isArray(levels)) ids = levels.map((level) => typeof level === "string" ? level : level?.id);
  else if (typeof levels[Symbol.iterator] === "function") {
    ids = [...levels].map((level) => typeof level === "string" ? level : level?.id);
  } else if (Array.isArray(levels.contents)) {
    ids = levels.contents.map((level) => level?.id);
  }

  ids = ids.filter(Boolean);
  return ids.length === 0 || ids.includes(levelId);
}

function wallBlocksMovement(wall, levelId) {
  if (!wall || !wallAppliesToLevel(wall, levelId)) return false;

  const none = CONST.WALL_MOVEMENT_TYPES?.NONE ?? 0;
  const normal = CONST.WALL_MOVEMENT_TYPES?.NORMAL ?? 20;
  const movement = Number(wall.move ?? wall._source?.move ?? normal);
  if (!Number.isFinite(movement) || movement === none) return false;

  const isDoor = Boolean(wall.isDoor ?? (Number(wall.door ?? wall._source?.door) > 0));
  if (isDoor && wall.isOpen === true) return false;
  return true;
}

function wallSegment(wall) {
  const coordinates = wall?.c ?? wall?._source?.c;
  if (!Array.isArray(coordinates) || coordinates.length < 4) return null;
  const [x1, y1, x2, y2] = coordinates.map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;

  return {
    x1, y1, x2, y2,
    minX: Math.min(x1, x2),
    maxX: Math.max(x1, x2),
    minY: Math.min(y1, y2),
    maxY: Math.max(y1, y2)
  };
}

function sceneBlockingWalls(scene, levelId) {
  const collection = scene?.walls?.contents ?? scene?.walls ?? [];
  let walls;
  try {
    walls = Array.from(collection);
  } catch (_error) {
    walls = [];
  }

  return walls
    .filter((wall) => wallBlocksMovement(wall, levelId))
    .map(wallSegment)
    .filter(Boolean);
}

function pointSegmentDistance(px, py, segment) {
  const dx = segment.x2 - segment.x1;
  const dy = segment.y2 - segment.y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= GEOMETRY_EPSILON) return Math.hypot(px - segment.x1, py - segment.y1);

  const projection = Math.max(0, Math.min(1,
    ((px - segment.x1) * dx + (py - segment.y1) * dy) / lengthSquared
  ));
  const closestX = segment.x1 + projection * dx;
  const closestY = segment.y1 + projection * dy;
  return Math.hypot(px - closestX, py - closestY);
}

function sceneBounds(scene) {
  const width = Number(scene?.width ?? scene?.dimensions?.sceneWidth ?? scene?.dimensions?.width);
  const height = Number(scene?.height ?? scene?.dimensions?.sceneHeight ?? scene?.dimensions?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? width : null,
    height: Number.isFinite(height) && height > 0 ? height : null
  };
}

function localFreeRadius(scene, point, levelId = null, blockingWalls = null) {
  if (!scene || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return 0;
  const walls = blockingWalls ?? sceneBlockingWalls(scene, levelId);
  let nearest = Infinity;

  for (const wall of walls) {
    nearest = Math.min(nearest, pointSegmentDistance(point.x, point.y, wall));
  }

  const bounds = sceneBounds(scene);
  if (bounds.width !== null) nearest = Math.min(nearest, point.x, bounds.width - point.x);
  if (bounds.height !== null) nearest = Math.min(nearest, point.y, bounds.height - point.y);

  return nearest;
}

/**
 * Radius of the portal trigger Region at the clicked point.
 * It never blocks placement: the normal radius uses only part of the measured
 * wall/edge clearance, reserving room for a separate landing target.
 */
export function adaptivePortalRadius(scene, point, levelId = null) {
  const gridSize = Math.max(1, Number(scene?.grid?.size) || Number(scene?.dimensions?.size) || 100);
  const requestedRadius = Math.max(MIN_REGION_RADIUS, gridSize * DEFAULT_REGION_RADIUS_FACTOR);
  const freeRadius = localFreeRadius(scene, point, levelId);
  if (!Number.isFinite(freeRadius)) return requestedRadius;
  // Reserve part of the local pocket for the landing marker as well. A trigger
  // Region must not consume the entire gap between nearby walls.
  const availableRadius = Math.max(0, freeRadius - WALL_EDGE_MARGIN_PX);
  return Math.max(1, Math.min(requestedRadius, availableRadius * 0.6));
}

/**
 * Minimum usable footprint for the automatic TokenMoveIn trigger.
 *
 * The landing-point search above still uses adaptivePortalRadius(), which is
 * wall-aware and intentionally compact. The trigger itself must not collapse
 * to a 1px sliver when an endpoint is placed near a wall: a moving Token can
 * skip such a tiny Region between movement updates. A 28px floor gives the
 * automatic Region a dependable entry target while keeping the maximum tied
 * to the normal grid-relative requested radius.
 */
export function portalTriggerRadius(scene, point, levelId = null) {
  return Math.max(MIN_REGION_RADIUS, adaptivePortalRadius(scene, point, levelId));
}

/** Small destination marker radius, clipped to the local wall-free pocket. */
export function safeLandingRegionRadius(scene, point, levelId = null) {
  const freeRadius = localFreeRadius(scene, point, levelId);
  if (!Number.isFinite(freeRadius)) return LANDING_REGION_MAX_RADIUS;
  return Math.max(1, Math.min(LANDING_REGION_MAX_RADIUS, freeRadius - WALL_EDGE_MARGIN_PX));
}

function segmentIntersectsRectangle(x1, y1, x2, y2, rect) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tMin = 0;
  let tMax = 1;

  const clips = [
    [-dx, x1 - rect.minX],
    [dx, rect.maxX - x1],
    [-dy, y1 - rect.minY],
    [dy, rect.maxY - y1]
  ];

  for (const [p, q] of clips) {
    if (Math.abs(p) < GEOMETRY_EPSILON) {
      if (q < 0) return false;
      continue;
    }
    const ratio = q / p;
    if (p < 0) tMin = Math.max(tMin, ratio);
    else tMax = Math.min(tMax, ratio);
    if (tMin > tMax) return false;
  }
  return true;
}

function cross(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointOnSegment(px, py, ax, ay, bx, by) {
  return Math.abs(cross(ax, ay, bx, by, px, py)) <= GEOMETRY_EPSILON
    && px >= Math.min(ax, bx) - GEOMETRY_EPSILON
    && px <= Math.max(ax, bx) + GEOMETRY_EPSILON
    && py >= Math.min(ay, by) - GEOMETRY_EPSILON
    && py <= Math.max(ay, by) + GEOMETRY_EPSILON;
}

/** True when the straight route from the portal to a candidate crosses a wall. */
function segmentIntersectsSegment(ax, ay, bx, by, wall) {
  const { x1: cx, y1: cy, x2: dx, y2: dy } = wall;
  const o1 = cross(ax, ay, bx, by, cx, cy);
  const o2 = cross(ax, ay, bx, by, dx, dy);
  const o3 = cross(cx, cy, dx, dy, ax, ay);
  const o4 = cross(cx, cy, dx, dy, bx, by);

  const opposite = (a, b) =>
    (a > GEOMETRY_EPSILON && b < -GEOMETRY_EPSILON)
    || (a < -GEOMETRY_EPSILON && b > GEOMETRY_EPSILON);

  if (opposite(o1, o2) && opposite(o3, o4)) return true;
  if (Math.abs(o1) <= GEOMETRY_EPSILON && pointOnSegment(cx, cy, ax, ay, bx, by)) return true;
  if (Math.abs(o2) <= GEOMETRY_EPSILON && pointOnSegment(dx, dy, ax, ay, bx, by)) return true;
  if (Math.abs(o3) <= GEOMETRY_EPSILON && pointOnSegment(ax, ay, cx, cy, dx, dy)) return true;
  if (Math.abs(o4) <= GEOMETRY_EPSILON && pointOnSegment(bx, by, cx, cy, dx, dy)) return true;
  return false;
}

function pathCrossesBlockingWall(origin, candidate, blockingWalls) {
  const dx = candidate.x - origin.x;
  const dy = candidate.y - origin.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= PATH_START_EPSILON) return false;

  // If a portal sits on a wall endpoint/doorway, allow the route to leave the
  // portal itself. Any wall farther along the route still blocks the candidate.
  const startOffset = Math.min(PATH_START_EPSILON, distance * 0.1);
  const ux = dx / distance;
  const uy = dy / distance;
  const startX = origin.x + ux * startOffset;
  const startY = origin.y + uy * startOffset;
  const pathBounds = {
    minX: Math.min(startX, candidate.x),
    maxX: Math.max(startX, candidate.x),
    minY: Math.min(startY, candidate.y),
    maxY: Math.max(startY, candidate.y)
  };

  for (const wall of blockingWalls) {
    if (wall.maxX < pathBounds.minX - GEOMETRY_EPSILON ||
        wall.minX > pathBounds.maxX + GEOMETRY_EPSILON ||
        wall.maxY < pathBounds.minY - GEOMETRY_EPSILON ||
        wall.minY > pathBounds.maxY + GEOMETRY_EPSILON) continue;

    if (segmentIntersectsSegment(startX, startY, candidate.x, candidate.y, wall)) return true;
  }
  return false;
}

function candidateIsSafe(candidate, origin, footprint, blockingWalls, clearance, bounds, extraCheck = null) {
  const halfWidth = footprint.width / 2 + clearance;
  const halfHeight = footprint.height / 2 + clearance;

  if (bounds.width !== null && (candidate.x < halfWidth || candidate.x > bounds.width - halfWidth)) return false;
  if (bounds.height !== null && (candidate.y < halfHeight || candidate.y > bounds.height - halfHeight)) return false;

  const rect = {
    minX: candidate.x - halfWidth,
    maxX: candidate.x + halfWidth,
    minY: candidate.y - halfHeight,
    maxY: candidate.y + halfHeight
  };

  for (const wall of blockingWalls) {
    if (segmentIntersectsRectangle(wall.x1, wall.y1, wall.x2, wall.y2, rect)) return false;
  }

  if (blockingWalls.length && pathCrossesBlockingWall(origin, candidate, blockingWalls)) return false;
  if (extraCheck && !extraCheck(candidate)) return false;
  return true;
}

function preferredDirection(origin, bounds) {
  const centerX = bounds.width !== null ? bounds.width / 2 : origin.x + 1;
  const centerY = bounds.height !== null ? bounds.height / 2 : origin.y;
  let angle = Math.atan2(centerY - origin.y, centerX - origin.x);
  if (!Number.isFinite(angle)) angle = 0;
  return angle;
}

function findNearestSafePoint(origin, minimumDistance, footprint, blockingWalls, clearance, bounds, preferredAngle, gridSize, scanStep = null, extraCheck = null) {
  if (bounds.width === null || bounds.height === null) return null;

  const halfWidth = footprint.width / 2 + clearance;
  const halfHeight = footprint.height / 2 + clearance;
  const minX = halfWidth;
  const maxX = bounds.width - halfWidth;
  const minY = halfHeight;
  const maxY = bounds.height - halfHeight;
  if (minX > maxX || minY > maxY) return null;

  const sampleStep = scanStep ?? Math.max(8, Math.min(24, gridSize * 0.24));
  let best = null;
  let bestScore = Infinity;

  for (let y = minY; y <= maxY + GEOMETRY_EPSILON; y += sampleStep) {
    for (let x = minX; x <= maxX + GEOMETRY_EPSILON; x += sampleStep) {
      const dx = x - origin.x;
      const dy = y - origin.y;
      const distance = Math.hypot(dx, dy);
      if (distance < minimumDistance) continue;

      const candidate = { x, y };
      if (!candidateIsSafe(candidate, origin, footprint, blockingWalls, clearance, bounds, extraCheck)) continue;

      const alignment = distance > 0
        ? (dx * Math.cos(preferredAngle) + dy * Math.sin(preferredAngle)) / distance
        : 0;
      const score = distance + (1 - alignment) * gridSize * 0.15;
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
  }
  return best;
}

function searchRadially(origin, minimumDistance, maximumDistance, footprint, blockingWalls, clearance, bounds, preferredAngle, step, extraCheck = null) {
  const directionCount = 64;
  const directions = Array.from({ length: directionCount }, (_, index) => {
    const angle = (Math.PI * 2 * index) / directionCount;
    let difference = Math.abs(angle - preferredAngle) % (Math.PI * 2);
    if (difference > Math.PI) difference = (Math.PI * 2) - difference;
    return { angle, difference };
  }).sort((a, b) => a.difference - b.difference);

  for (let radius = minimumDistance; radius <= maximumDistance + GEOMETRY_EPSILON; radius += step) {
    for (const direction of directions) {
      const candidate = {
        x: origin.x + Math.cos(direction.angle) * radius,
        y: origin.y + Math.sin(direction.angle) * radius
      };
      if (candidateIsSafe(candidate, origin, footprint, blockingWalls, clearance, bounds, extraCheck)) return candidate;
    }
  }
  return null;
}

/**
 * Find a landing point near an endpoint.
 *
 * The strict pass tries to fit the complete incoming Token footprint. If the
 * local corridor is too narrow for that footprint, a second pass keeps the
 * landing CENTER in a wall-free area on the same side of all blocking walls.
 * This prevents a tight Region from making portal creation or teleportation
 * fail solely because the preferred landing circle/Token footprint was too big.
 */
export function findSafeLandingPoint(scene, origin, tokens, levelId = null) {
  if (!scene || !Number.isFinite(origin?.x) || !Number.isFinite(origin?.y)) return null;

  const gridSize = Math.max(1, Number(scene.grid?.size) || Number(scene.dimensions?.size) || 100);
  const footprint = tokenFootprint(tokens, gridSize);
  const portalRadius = adaptivePortalRadius(scene, origin, levelId);
  const blockingWalls = sceneBlockingWalls(scene, levelId);
  const bounds = sceneBounds(scene);
  const preferredAngle = preferredDirection(origin, bounds);
  const strictClearance = Math.max(2, gridSize * 0.02);

  // The actual landing Region radius depends on the candidate's local free
  // space. Validate that dynamically instead of assuming a fixed oversized
  // circle, otherwise a perfectly valid narrow corridor is rejected.
  const landingSeparationIsSafe = (candidate) => {
    const distance = Math.hypot(candidate.x - origin.x, candidate.y - origin.y);
    const candidateRadius = safeLandingRegionRadius(scene, candidate, levelId);
    return distance >= portalRadius + candidateRadius + LANDING_CLEARANCE_PX;
  };
  const minimumDistance = portalRadius + LANDING_CLEARANCE_PX + 1;

  if (blockingWalls.length === 0) {
    const directCandidate = {
      x: origin.x + Math.cos(preferredAngle) * minimumDistance,
      y: origin.y + Math.sin(preferredAngle) * minimumDistance
    };
    if (candidateIsSafe(directCandidate, origin, footprint, [], strictClearance, bounds, landingSeparationIsSafe)) {
      return { ...directCandidate, levelId: levelId ?? null, footprintFit: true };
    }

    const strictFallback = findNearestSafePoint(
      origin, minimumDistance, footprint, [], strictClearance, bounds,
      preferredAngle, gridSize, null, landingSeparationIsSafe
    );
    if (strictFallback) return { ...strictFallback, levelId: levelId ?? null, footprintFit: true };

    // Wall-free but tight maps: keep the exact clicked portal position and
    // use a tiny landing center rather than refusing the portal pair.
    const compactFootprint = { width: 1, height: 1, halfDiagonal: Math.SQRT2 / 2 };
    const compactClearance = 1.5;
    const compactCandidate = {
      x: origin.x + Math.cos(preferredAngle) * minimumDistance,
      y: origin.y + Math.sin(preferredAngle) * minimumDistance
    };
    if (candidateIsSafe(compactCandidate, origin, compactFootprint, [], compactClearance, bounds, landingSeparationIsSafe)) {
      return { ...compactCandidate, levelId: levelId ?? null, footprintFit: false };
    }

    const compactFallback = findNearestSafePoint(
      origin, minimumDistance, compactFootprint, [], compactClearance, bounds,
      preferredAngle, gridSize, 6, landingSeparationIsSafe
    );
    return compactFallback ? { ...compactFallback, levelId: levelId ?? null, footprintFit: false } : null;
  }

  const maximumDistance = bounds.width !== null && bounds.height !== null
    ? Math.hypot(bounds.width, bounds.height)
    : minimumDistance + gridSize * 24;
  const strictStep = Math.max(8, Math.min(24, gridSize * 0.2));
  const strictPoint = searchRadially(
    origin, minimumDistance, maximumDistance, footprint, blockingWalls,
    strictClearance, bounds, preferredAngle, strictStep, landingSeparationIsSafe
  );
  if (strictPoint) return { ...strictPoint, levelId: levelId ?? null, footprintFit: true };

  const strictFallback = findNearestSafePoint(
    origin, minimumDistance, footprint, blockingWalls, strictClearance,
    bounds, preferredAngle, gridSize, null, landingSeparationIsSafe
  );
  if (strictFallback) return { ...strictFallback, levelId: levelId ?? null, footprintFit: true };

  // Compact fallback: preserve wall-side awareness and a clear destination
  // center, but do not require the complete Token footprint to fit. This is
  // what allows a narrow doorway/corridor to keep working without crossing a
  // movement-blocking wall.
  const compactFootprint = { width: 1, height: 1, halfDiagonal: Math.SQRT2 / 2 };
  const compactClearance = POINT_CLEARANCE_PX;
  const compactStep = Math.max(6, Math.min(16, gridSize * 0.12));
  const compactPoint = searchRadially(
    origin, minimumDistance, maximumDistance, compactFootprint, blockingWalls,
    compactClearance, bounds, preferredAngle, compactStep, landingSeparationIsSafe
  );
  if (compactPoint) return { ...compactPoint, levelId: levelId ?? null, footprintFit: false };

  const compactFallback = findNearestSafePoint(
    origin, minimumDistance, compactFootprint, blockingWalls,
    compactClearance, bounds, preferredAngle, gridSize, 6, landingSeparationIsSafe
  );
  if (compactFallback) return { ...compactFallback, levelId: levelId ?? null, footprintFit: false };

  return null;
}
