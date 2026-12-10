import {
  DEFAULT_REGION_RADIUS_FACTOR,
  MIN_REGION_RADIUS
} from "./constants.js";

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
    if (Math.abs(p) < 1e-9) {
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

function segmentCrossesWall(origin, destination, wall) {
  const c = wall?.c ?? wall?._source?.c;
  if (!Array.isArray(c) || c.length < 4) return false;

  const [x1, y1, x2, y2] = c.map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return false;

  const rx = destination.x - origin.x;
  const ry = destination.y - origin.y;
  const sx = x2 - x1;
  const sy = y2 - y1;
  const denominator = rx * sy - ry * sx;
  const qpx = x1 - origin.x;
  const qpy = y1 - origin.y;

  if (Math.abs(denominator) < 1e-9) return false;
  const t = (qpx * sy - qpy * sx) / denominator;
  const u = (qpx * ry - qpy * rx) / denominator;
  // Ignore contact at the portal's own origin. This permits portal markers
  // to be placed directly in a doorway while rejecting walls crossed farther
  // along the landing path.
  return t > 0.06 && t < 0.98 && u >= -1e-6 && u <= 1 + 1e-6;
}

function sceneBounds(scene) {
  const width = Number(scene?.width ?? scene?.dimensions?.sceneWidth ?? scene?.dimensions?.width);
  const height = Number(scene?.height ?? scene?.dimensions?.sceneHeight ?? scene?.dimensions?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? width : null,
    height: Number.isFinite(height) && height > 0 ? height : null
  };
}

function candidateIsSafe(origin, candidate, footprint, walls, levelId, clearance, bounds) {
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

  for (const wall of walls) {
    if (!wallBlocksMovement(wall, levelId)) continue;
    const c = wall.c ?? wall._source?.c;
    if (!Array.isArray(c) || c.length < 4) continue;
    const [x1, y1, x2, y2] = c.map(Number);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;

    if (segmentIntersectsRectangle(x1, y1, x2, y2, rect)) return false;
    if (segmentCrossesWall(origin, candidate, wall)) return false;
  }
  return true;
}

/**
 * Find a landing point close to a portal endpoint without placing the Token
 * footprint over a movement-blocking wall. The preferred direction remains
 * biased toward the Scene centre, but a candidate is accepted only when its
 * full Token footprint is clear and the path from the portal does not cross
 * another blocking wall.
 */
export function findSafeLandingPoint(scene, origin, tokens, levelId = null) {
  if (!scene || !Number.isFinite(origin?.x) || !Number.isFinite(origin?.y)) return null;

  const gridSize = Math.max(1, Number(scene.grid?.size) || Number(scene.dimensions?.size) || 100);
  const footprint = tokenFootprint(tokens, gridSize);
  const portalRadius = Math.max(MIN_REGION_RADIUS, gridSize * DEFAULT_REGION_RADIUS_FACTOR);
  const clearance = Math.max(3, gridSize * 0.035);
  const minimumDistance = portalRadius + footprint.halfDiagonal + gridSize * 0.2;
  const maximumDistance = minimumDistance + gridSize * 6;
  const walls = scene.walls?.contents ?? [];
  const bounds = sceneBounds(scene);

  const centerX = bounds.width !== null ? bounds.width / 2 : origin.x + 1;
  const centerY = bounds.height !== null ? bounds.height / 2 : origin.y;
  let preferredAngle = Math.atan2(centerY - origin.y, centerX - origin.x);
  if (!Number.isFinite(preferredAngle)) preferredAngle = 0;

  const directions = Array.from({ length: 32 }, (_, index) => {
    const angle = (Math.PI * 2 * index) / 32;
    let difference = Math.abs(angle - preferredAngle) % (Math.PI * 2);
    if (difference > Math.PI) difference = (Math.PI * 2) - difference;
    return { angle, difference };
  }).sort((a, b) => a.difference - b.difference);

  const step = Math.max(8, gridSize * 0.25);
  for (let radius = minimumDistance; radius <= maximumDistance + 1e-6; radius += step) {
    for (const direction of directions) {
      const candidate = {
        x: origin.x + Math.cos(direction.angle) * radius,
        y: origin.y + Math.sin(direction.angle) * radius
      };
      if (candidateIsSafe(origin, candidate, footprint, walls, levelId, clearance, bounds)) {
        return { ...candidate, levelId: levelId ?? null };
      }
    }
  }

  return null;
}

export function maximumWorldTokenFootprint() {
  const tokens = game.scenes?.contents?.flatMap((scene) => scene.tokens?.contents ?? []) ?? [];
  return tokens.length ? tokens : [{ width: 1, height: 1, rotation: 0 }];
}

export function safeLandingRegionRadius(scene, tokens) {
  const gridSize = Math.max(1, Number(scene?.grid?.size) || Number(scene?.dimensions?.size) || 100);
  return tokenFootprint(tokens, gridSize).halfDiagonal + gridSize * 0.2;
}
