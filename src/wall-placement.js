import {
  DEFAULT_REGION_RADIUS_FACTOR, DEFAULT_LANDING_RADIUS, LANDING_RADIUS_SETTING, MODULE_ID,
  MIN_REGION_RADIUS
} from "./constants.js";

const GEOMETRY_EPSILON = 1e-7;
const WALL_MARGIN = 1;
const TRIGGER_GAP = 2;

function desiredRadius() {
  const value = Number(globalThis.game?.settings?.get?.(MODULE_ID, LANDING_RADIUS_SETTING) ?? DEFAULT_LANDING_RADIUS);
  return Number.isFinite(value) ? Math.min(40, Math.max(30, value)) : DEFAULT_LANDING_RADIUS;
}

function gridPixels(scene) {
  return Math.max(1, Number(scene.grid?.size) || Number(scene.dimensions?.size) || 100);
}

function tokenSize(token, scene) {
  const size = token?.parent === scene ? token.getSize?.() : null;
  const grid = gridPixels(scene);
  return {
    width: size?.width || (Number(token?.width) || 1) * grid,
    height: size?.height || (Number(token?.height) || 1) * grid
  };
}

function wallAppliesToLevel(wall, levelId) {
  if (!levelId) return true;
  const levels = wall?.levels ?? wall?._source?.levels;
  if (!levels) return true;

  let ids = [];
  if (typeof levels === "string") ids = [levels];
  else if (Array.isArray(levels)) ids = levels.map((level) => typeof level === "string" ? level : level?.id);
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
  const open = wall.isOpen ?? (Number(wall.ds ?? wall._source?.ds) === (CONST.WALL_DOOR_STATES?.OPEN ?? 1));
  if (isDoor && open) return false;
  return true;
}

function wallSegment(wall) {
  const coordinates = wall?.c ?? wall?._source?.c;
  if (!coordinates || coordinates.length < 4) return null;
  const [x1, y1, x2, y2] = Array.from(coordinates, Number);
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
  return Array.from(collection.values?.() ?? collection)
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

// Wall and Region coordinates include Foundry's padding.
function sceneBounds(scene) {
  const d = scene.dimensions ?? {};
  const rect = d.sceneRect;
  const minX = rect?.x ?? d.sceneX ?? 0;
  const minY = rect?.y ?? d.sceneY ?? 0;
  const width = rect?.width ?? d.sceneWidth ?? scene.width ?? d.width ?? Infinity;
  const height = rect?.height ?? d.sceneHeight ?? scene.height ?? d.height ?? Infinity;
  return { minX, minY, maxX: minX + width, maxY: minY + height };
}

function edgeDistance({ x, y }, b) {
  return Math.min(x - b.minX, b.maxX - x, y - b.minY, b.maxY - y);
}

function freeRadius(point, bounds, walls) {
  let distance = edgeDistance(point, bounds);
  for (const wall of walls) distance = Math.min(distance, pointSegmentDistance(point.x, point.y, wall));
  return distance;
}

export function portalTriggerRadius(scene, point, levelId = null) {
  const walls = sceneBlockingWalls(scene, levelId);
  const bounds = sceneBounds(scene);
  const free = freeRadius(point, bounds, walls);
  const requested = Math.max(MIN_REGION_RADIUS, gridPixels(scene) * DEFAULT_REGION_RADIUS_FACTOR);
  const radius = Math.max(MIN_REGION_RADIUS, Math.min(requested, (free - 2) * 0.6));
  if (free >= radius + 8) return radius;

  // Keep the 28px entry target in corridors. Only shrink it in a genuinely
  // enclosed pocket where no direction leaves space for a separate landing.
  for (let r = radius; r > 4; r = Math.floor(r * 0.7)) {
    for (let i = 0; i < 64; i++) {
      const angle = i * Math.PI / 32;
      const p = { x: point.x + Math.cos(angle) * (r + 6), y: point.y + Math.sin(angle) * (r + 6) };
      if (freeRadius(p, bounds, walls) >= 3 && !pathBlocked(point, p, walls, point.sideHint)) return r;
    }
  }
  return 4;
}

export function safeLandingRegionRadius(scene, point, levelId = null) {
  if (Number.isFinite(point.radius)) return point.radius;
  const free = freeRadius(point, sceneBounds(scene), sceneBlockingWalls(scene, levelId));
  return Math.max(1, Math.min(desiredRadius(), Math.floor(free - WALL_MARGIN)));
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

// Do not skip the first pixels: a wall 0.2 px from the marker still counts.
// A point exactly ON a wall may depart it, but only on the indicated side.
function pathBlocked(origin, point, walls, sideHint) {
  for (const w of walls) {
    if (!segmentIntersectsSegment(origin.x, origin.y, point.x, point.y, w)) continue;
    if (!pointOnSegment(origin.x, origin.y, w.x1, w.y1, w.x2, w.y2)) return true;
    const side = cross(w.x1, w.y1, w.x2, w.y2, point.x, point.y);
    if (Math.abs(side) <= GEOMETRY_EPSILON) return true;
    if (sideHint && side * cross(w.x1, w.y1, w.x2, w.y2, sideHint.x, sideHint.y) < -GEOMETRY_EPSILON) return true;
  }
  return false;
}

// Grid snapping must not silently move a click to the other side of a wall.
export function placementPoint(scene, raw, snapped, levelId) {
  const walls = sceneBlockingWalls(scene, levelId);
  const hint = { x: raw.x, y: raw.y };
  const rounded = { x: Math.round(snapped.x), y: Math.round(snapped.y) };
  const atWall = p => walls.some(w => pointOnSegment(p.x, p.y, w.x1, w.y1, w.x2, w.y2));
  // Reverse the segment so a snap exactly onto the wall is permitted.
  if (!pathBlocked(rounded, hint, walls, null)) {
    return atWall(rounded) ? { ...rounded, sideHint: hint } : rounded;
  }
  const candidates = [Math.floor(raw.x), Math.ceil(raw.x)].flatMap(x =>
    [Math.floor(raw.y), Math.ceil(raw.y)].map(y => ({ x, y })));
  candidates.sort((a, b) => Math.hypot(a.x - raw.x, a.y - raw.y) - Math.hypot(b.x - raw.x, b.y - raw.y));
  const point = candidates.find(p => !pathBlocked(p, hint, walls, null)) ?? hint;
  return atWall(point) && (point.x !== hint.x || point.y !== hint.y) ? { ...point, sideHint: hint } : point;
}

function rectangle(p, size) {
  return {
    minX: p.x - size.width / 2, maxX: p.x + size.width / 2,
    minY: p.y - size.height / 2, maxY: p.y + size.height / 2
  };
}

function touchesRect(wall, rect) {
  return wall.maxX > rect.minX && wall.minX < rect.maxX &&
    wall.maxY > rect.minY && wall.minY < rect.maxY &&
    segmentIntersectsRectangle(wall.x1, wall.y1, wall.x2, wall.y2, rect);
}

function occupiedRects(scene, levelId, ignored) {
  const rects = [];
  for (const token of scene.tokens?.contents ?? scene.tokens ?? []) {
    if (ignored.includes(token) || (levelId && token.level && (token.level.id ?? token.level) !== levelId)) continue;
    const size = tokenSize(token, scene);
    const x = token._source?.x ?? token.x;
    const y = token._source?.y ?? token.y;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      rects.push({ minX: x, minY: y, maxX: x + size.width, maxY: y + size.height });
    }
  }
  return rects;
}

export function occupiedLanding(scene, landing, point) {
  const size = gridPixels(scene);
  const rect = rectangle(point, { width: size, height: size });
  return occupiedRects(scene, flag(landing, "levelId"), []).some(other => overlaps(rect, other));
}

function flag(region, key) {
  return region?.getFlag?.(MODULE_ID, key) ?? region?.flags?.[MODULE_ID]?.[key];
}

// Always include the actual destination trigger, even during pair creation.
// Native teleport Regions from other modules can be polygons or have holes.
function teleportZones(scene, origin, levelId, target) {
  const zones = [];
  const regions = new Set(scene.regions?.contents ?? scene.regions ?? []);
  if (target) regions.add(target);
  let hasOrigin = false;
  for (const region of regions) {
    const managed = flag(region, "managed") && flag(region, "role") !== "landing";
    const behaviors = region.behaviors?.contents ?? region.behaviors ?? [];
    if (region !== target && !managed && ![...behaviors].some(b => b.type === "teleportToken" && !b.disabled)) continue;
    if (region !== target && (!wallAppliesToLevel(region, levelId) ||
        (levelId && flag(region, "levelId") && flag(region, "levelId") !== levelId))) continue;
    const shapes = Array.from(region.shapes ?? []);
    const circle = shapes.length === 1 && shapes[0].type === "circle" && !shapes[0].gridBased ? shapes[0] : null;
    if (circle) {
      if (circle.x === origin.x && circle.y === origin.y) hasOrigin = true;
      zones.push({ x: circle.x, y: circle.y, radius: circle.radius, region });
    } else if (region.bounds) {
      const { x, y, width, height } = region.bounds;
      const edges = [];
      for (const polygon of region.polygons ?? []) {
        const points = polygon.points;
        if (!points?.length) continue;
        for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
          edges.push({ x1: points[j], y1: points[j + 1], x2: points[i], y2: points[i + 1] });
        }
      }
      zones.push({ rect: { minX: x, minY: y, maxX: x + width, maxY: y + height }, region, edges });
    }
  }
  if (!hasOrigin) zones.push({ ...origin, radius: portalTriggerRadius(scene, origin, levelId) });
  return zones;
}

function rectDistance(p, rect) {
  return Math.hypot(Math.max(0, rect.minX - p.x, p.x - rect.maxX),
    Math.max(0, rect.minY - p.y, p.y - rect.maxY));
}

function zoneDistance(p, zone, requested) {
  if (!zone.rect) return Math.hypot(p.x - zone.x, p.y - zone.y) - zone.radius;
  const lower = rectDistance(p, zone.rect);
  if (lower >= requested + TRIGGER_GAP || !zone.edges.length) return lower;
  // Even-odd containment also handles holes and disconnected shapes.
  let inside = false;
  let distance = Infinity;
  for (const edge of zone.edges) {
    const { x1, y1, x2, y2 } = edge;
    if ((y1 > p.y) !== (y2 > p.y) && p.x < x1 + (p.y - y1) * (x2 - x1) / (y2 - y1)) inside = !inside;
    distance = Math.min(distance, pointSegmentDistance(p.x, p.y, edge));
  }
  return inside ? 0 : distance;
}

function overlaps(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

// testInsideRegion needs a TokenDocument belonging to the destination Scene.
// Use a non-persisted 1x1 probe for the stored native landing.
function destinationProbe(scene, token) {
  if (token?.parent === scene) return token;
  try {
    const Token = globalThis.CONFIG?.Token?.documentClass;
    if (Token) return new Token({ name: "Staircase", width: token?.width || 1,
      height: token?.height || 1, elevation: token?.elevation ?? 0 }, { parent: scene });
  } catch (_error) { /* Fall back to the geometric center check. */ }
  return null;
}

function landingSearch(scene, origin, levelId, target, ignored, sideHint) {
  const bounds = sceneBounds(scene);
  const grid = gridPixels(scene);
  const requested = desiredRadius();
  const zones = teleportZones(scene, origin, levelId, target);
  const occupied = occupiedRects(scene, levelId, ignored);
  const walls = sceneBlockingWalls(scene, levelId);
  const dx = (bounds.minX + bounds.maxX) / 2 - origin.x;
  const dy = (bounds.minY + bounds.maxY) / 2 - origin.y;
  const facing = Number.isFinite(dx + dy) ? Math.atan2(dy, dx) : 0;
  const directions = Array.from({ length: 96 }, (_, i) => {
    const angle = i * Math.PI / 48;
    return { x: Math.cos(angle), y: Math.sin(angle), penalty: 1 - Math.cos(angle - facing) };
  }).sort((a, b) => a.penalty - b.penalty);

  return function find(token) {
    const probe = destinationProbe(scene, token);
    const size = tokenSize(probe ?? token, scene);
    const half = Math.max(size.width, size.height) / 2;
    const trigger = Math.max(...zones.filter(z => z.x === origin.x && z.y === origin.y).map(z => z.radius));
    const min = trigger + TRIGGER_GAP + 1;
    const ideal = Math.ceil(trigger + Math.max(half, requested) + TRIGGER_GAP + 1);
    // Keep searches local, including on very large maps. Cache the relevant
    // wall segments once instead of reconstructing every wall for each point.
    const max = ideal + Math.ceil(Math.max(80, grid * 1.5, half * 2));
    const reach = max + half + requested;
    const localWalls = walls.filter(w =>
      w.maxX >= origin.x - reach && w.minX <= origin.x + reach &&
      w.maxY >= origin.y - reach && w.minY <= origin.y + reach);
    let best = null;
    let score = Infinity;
    const visit = (x, y, requireFit = false) => {
      const p = { x, y };
      const distance = Math.hypot(x - origin.x, y - origin.y);
      if (distance < min || distance > max) return;
      const edge = edgeDistance(p, bounds);
      if (edge < 2 || pathBlocked(origin, p, localWalls, sideHint)) return;
      const rect = rectangle(p, size);
      let radius = Math.min(requested, edge - WALL_MARGIN);
      let clearance = edge;
      let fit = rect.minX >= bounds.minX && rect.maxX <= bounds.maxX &&
        rect.minY >= bounds.minY && rect.maxY <= bounds.maxY;
      for (const wall of localWalls) {
        const d = pointSegmentDistance(x, y, wall);
        if (d < 2) return;
        clearance = Math.min(clearance, d);
        radius = Math.min(radius, d - WALL_MARGIN);
        if (fit && touchesRect(wall, rect)) fit = false;
      }
      if (requireFit && !fit) return;
      let nearTrigger = false;
      let contacts;
      for (const z of zones) {
        const gap = zoneDistance(p, z, requested);
        radius = Math.min(radius, gap - TRIGGER_GAP);
        if (radius < 1) return;
        const contact = z.rect ? overlaps(rect, z.rect) : rectDistance(z, rect) <= z.radius + 1;
        if (!contact) continue;
        nearTrigger = true;
        if (probe?.testInsideRegion && z.region) (contacts ??= []).push(z.region);
      }
      // When the room is too small to separate all footprints, still
      // distribute their centers instead of stacking the entire group.
      let occupancyCost = 0;
      for (const other of occupied) {
        if (!overlaps(rect, other)) continue;
        const dx = x - (other.minX + other.maxX) / 2;
        const dy = y - (other.minY + other.maxY) / 2;
        occupancyCost = Math.max(occupancyCost, 2 * max + 2 * Math.max(0, half * 2 - Math.hypot(dx, dy)));
      }
      const alignment = ((x - origin.x) * Math.cos(facing) + (y - origin.y) * Math.sin(facing)) / distance;
      const cost = (fit ? 0 : 12 * max) + (nearTrigger ? 5 * max : 0) +
        occupancyCost + Math.abs(distance - ideal) +
        1.5 * (requested - radius) + Math.max(0, half - clearance) + 6 * (1 - alignment);
      if (cost >= score) return;
      if (contacts) {
        try {
          if (contacts.some(region => probe.testInsideRegion(region, { x: rect.minX, y: rect.minY }))) return;
        } catch (_error) { return; }
      }
      score = cost;
      best = { x, y, radius: Math.floor(radius), levelId, footprintFit: fit, rect };
    };

    const ring = r => {
      for (const d of directions) {
        visit(Math.round(origin.x + d.x * r), Math.round(origin.y + d.y * r));
        if (score < 0.01) break;
      }
    };
    ring(ideal);
    for (let delta = 3; delta <= Math.max(max - ideal, ideal - min) + 3 && delta <= score + 3; delta += 3) {
      if (ideal - delta >= min - 1) ring(ideal - delta);
      if (ideal + delta <= max + 1) ring(ideal + delta);
    }
    // Pixel-accurate rescue for narrow, off-axis corridors and tiny pockets.
    // Avoid scanning an entire Scene if all approaches are obstructed.
    if (!best || !best.footprintFit) {
      const requireFit = !!best;
      const limit = Math.min(max, ideal + Math.min(80, grid), 240);
      for (let y = Math.ceil(origin.y - limit); y <= origin.y + limit; y++) {
        for (let x = Math.ceil(origin.x - limit); x <= origin.x + limit; x++) {
          if ((x - origin.x) ** 2 + (y - origin.y) ** 2 > limit ** 2) continue;
          visit(x, y, requireFit);
        }
      }
    }
    if (!best) return null;
    const { rect, ...point } = best;
    occupied.push(rect);
    // Reuse the chosen side if the endpoint is exactly on a wall.
    sideHint = point;
    return point;
  };
}

export function findSafeLandingPoints(scene, origin, tokens, levelId = null, target = null, sideHint = null) {
  if (!scene || !Number.isFinite(origin?.x) || !Number.isFinite(origin?.y)) return null;
  const find = landingSearch(scene, origin, levelId, target, tokens, sideHint ?? flag(target, "sideHint"));
  const points = tokens.map(find);
  return points.every(Boolean) ? points : null;
}

export function findSafeLandingPoint(scene, origin, tokens, levelId = null, target = null, sideHint = null) {
  return findSafeLandingPoints(scene, origin, tokens?.length ? tokens : [{}], levelId, target, sideHint)?.[0] ?? null;
}
