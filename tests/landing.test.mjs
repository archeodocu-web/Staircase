import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findSafeLandingPoint, findSafeLandingPoints, portalTriggerRadius, placementPoint
} from "../src/wall-placement.js";
import {
  createRegionPair, migratePortalPairsToAutomaticZones, refreshOccupiedLandings, getCurrentRegion,
  toggleRegionLocked
} from "../src/region-pairs.js";

globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };
const origin = { x: 500, y: 500 };
const wall = (x, extra = {}) => ({ c: [x, 0, x, 1000], ...extra });
const scene = (walls = [], extra = {}) => ({ width: 1000, height: 1000, grid: { size: 100 }, walls, ...extra });
const land = (s, p = origin, token = {}, level = null, target) =>
  findSafeLandingPoint(s, p, [token], level, target);
const distance = (p, q = origin) => Math.hypot(p.x - q.x, p.y - q.y);
function box(w, h = w) {
  return [wall(500 - w), wall(500 + w),
    { c: [0, 500 - h, 1000, 500 - h] }, { c: [0, 500 + h, 1000, 500 + h] }];
}
const circle = (p, radius) => ({ type: "circle", x: p.x, y: p.y, radius });
const trigger = (p, r) => ({ shapes: [circle(p, r)], behaviors: [{ type: "teleportToken" }] });

test("open area, default and configured radii, actual trigger separation", () => {
  for (const radius of [35, 30, 40, 37]) {
    globalThis.game = { settings: { get: () => radius } };
    const t = trigger(origin, 67);
    const p = land(scene(), origin, {}, null, t);
    assert.equal(p.radius, radius);
    assert.ok(distance(p) > 67 + Math.max(radius, 50));
  }
  delete globalThis.game;
  assert.equal(land(scene()).radius, 35);
});
test("walls within the first two pixels and diagonal walls cannot be crossed", () => {
  for (const x of [500.1, 501, 502, 525, 568, 601]) {
    const p = land(scene([wall(x)]));
    assert.ok(p.x + 50 <= x && p.footprintFit);
  }
  const p = land(scene([{ c: [1, 1000, 1001, 0] }]));
  assert.ok(p.x + p.y + 100 <= 1001);
});
test("door states, non-movement walls and Levels", () => {
  for (const props of [{ move: 0 }, { door: 1, ds: 1 }, { isDoor: true, isOpen: true }, { levels: new Set(["upper"]) }]) {
    assert.ok(land(scene([wall(505, props)]), origin, {}, "lower").x > 505);
  }
  assert.ok(land(scene([wall(505, { door: 1, ds: 2, levels: ["lower"] })]), origin, {}, "lower").x < 505);
});
test("grid snap keeps the clicked side of the wall", () => {
  const s = scene([wall(500)]);
  for (const x of [499.8, 504]) {
    const raw = { x, y: 500 };
    const p = placementPoint(s, raw, origin, null);
    const q = findSafeLandingPoint(s, p, [{}], null, null, p.sideHint);
    assert.ok((q.x - 500) * (x - 500) > 0);
  }
  assert.ok(placementPoint(s, { x: 493, y: 500 }, { x: 510, y: 500 }).x < 500);
});
test("exact-width off-axis corridor and fractional Token", () => {
  const passage = scene([wall(459), wall(559)]);
  const p = land(passage);
  assert.equal(p.x, 509);
  assert.ok(p.footprintFit);
  assert.ok(land(scene([wall(475), wall(525)]), origin, { width: 0.5, height: 0.5 }).footprintFit);
});
test("small closed pocket shrinks zones, impossible pocket fails safely", () => {
  for (const width of [12, 19, 24, 35, 42]) {
    const s = scene(box(width));
    const p = land(s);
    assert.ok(p && !p.footprintFit && p.radius >= 1);
    assert.ok(distance(p) >= portalTriggerRadius(s, origin) + p.radius + 2);
    assert.ok(Math.max(Math.abs(p.x - 500), Math.abs(p.y - 500)) + p.radius < width);
  }
  assert.equal(land(scene(box(4))), null);
});
test("padded Scene uses the canvas offset on all edges", () => {
  const s = scene([], { dimensions: { sceneRect: { x: 250, y: 250, width: 1000, height: 1000 } } });
  for (const x of [252, 1248]) {
    const p = land(s, { x, y: 1248 });
    assert.ok(p.x >= 300 && p.x <= 1200 && p.y <= 1200 && p.y >= 300);
    assert.ok(p.footprintFit);
  }
});
test("neighboring circle, polygon and unrelated region", () => {
  const preferred = land(scene());
  const neighbor = trigger(preferred, 39);
  assert.ok(distance(land(scene([], { regions: [neighbor] })), preferred) > 89);
  const polygon = { behaviors: neighbor.behaviors, bounds: { x: 520, y: 430, width: 150, height: 140 },
    polygons: [{ points: [520,430,670,430,670,570,520,570] }] };
  const p = land(scene([], { regions: [polygon] }));
  assert.ok(p.x + p.radius < 520 || Math.abs(p.y - 500) > 70 + p.radius);
  assert.deepEqual(land(scene([], { regions: [{ ...neighbor, behaviors: [] }] })), preferred);
});
test("Foundry Region membership vetoes unsafe positions in small rooms", () => {
  const s = scene(box(40));
  const t = trigger(origin, 28);
  const probe = { parent: s, testInsideRegion: () => true };
  assert.equal(land(s, origin, probe, null, t), null);
  probe.testInsideRegion = (_r, data) => data.x + 50 > 500;
  assert.ok(land(s, origin, probe, null, t).x <= 500);
});
test("group placement avoids occupied rectangles and other arrivals", () => {
  const s = scene([], { tokens: [{ x: 548, y: 450 }] });
  const points = findSafeLandingPoints(s, origin, Array.from({ length: 5 }, () => ({})));
  assert.equal(points.length, 5);
  points.push({ x: 598, y: 500 });
  for (const [i, p] of points.entries()) for (const q of points.slice(i + 1)) {
    assert.ok(Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) >= 100);
  }
});

// Minimal in-memory Foundry document doubles for creation, refresh and click tests.
class Collection extends Map {
  get contents() { return [...this.values()]; }
}
let serial = 0;
function document(parent, data, kind) {
  const id = String(++serial);
  return { ...data, id, parent, uuid: parent.uuid + "." + kind + "." + id,
    getFlag(module, key) { return this.flags?.[module]?.[key]; },
    async update(changes) {
      for (const [key, value] of Object.entries(changes)) {
        const path = key.split(".");
        const last = path.pop();
        path.reduce((obj, k) => obj[k] ??= {}, this)[last] = value;
      }
    },
    async updateEmbeddedDocuments(type, updates) {
      return await Promise.all(updates.map(({ _id, ...changes }) => this.regions.get(_id).update(changes)));
    },
    async createEmbeddedDocuments(type, inputs) {
      const result = inputs.map(data => document(this, data, type));
      for (const doc of result) {
        if (type === "Region") {
          doc.behaviors = new Collection();
          this.regions.set(doc.id, doc);
        } else this.behaviors.set(doc.id, doc);
      }
      return result;
    },
    clone(changes) {
      const s = this.parent;
      return { ...this, ...changes,
        async teleportTokens(tokens, options) {
          assert.equal(options.snap, false);
          assert.equal(options.placement, "center");
          assert.deepEqual(changes.behaviors, []);
          const point = changes.shapes[0];
          return new Map(tokens.map(token => {
            token.parent.tokens.delete(token.id);
            const moved = { ...token, parent: s, x: point.x - 50, y: point.y - 50 };
            s.tokens.set(token.id, moved);
            return [token, moved];
          }));
        }
      };
    }
  };
}
function world() {
  const user = { id: "gm", isGM: true, active: true };
  const scenes = new Collection();
  globalThis.game = { user, scenes, users: { activeGM: user }, i18n: { localize: x => x } };
  globalThis.fromUuid = async uuid => getCurrentRegion(uuid);
  globalThis.foundry = { utils: { randomID: () => String(++serial) } };
  globalThis.Hooks = { call: () => true, callAll: () => {} };
  globalThis.ui = { notifications: {} };
  const result = ["one", "two"].map(id => {
    const s = document({}, scene(), "Scene");
    Object.assign(s, { id, uuid: "Scene." + id, regions: new Collection(), tokens: new Collection() });
    scenes.set(id, s);
    return s;
  });
  return result;
}
const pair = () => createRegionPair({ ...origin, sceneId: "one" }, { ...origin, sceneId: "two" });
test("native pair migration rechecks new walls and keeps the link while blocked", async () => {
  const [a, b] = world();
  const { firstRegion: first, automationReady } = await pair();
  assert.ok(automationReady);
  const behavior = first.behaviors.contents[0];
  const landing = getCurrentRegion(first.flags.staircase.landingUuid);
  assert.equal(landing.parent, b);
  assert.equal(landing.shapes[0].radius, 35);
  b.walls = [wall(501)];
  await migratePortalPairsToAutomaticZones();
  assert.ok(landing.shapes[0].x < 501);
  b.walls = box(4);
  await migratePortalPairsToAutomaticZones();
  assert.equal(behavior.disabled, true);
  await toggleRegionLocked(first);
  await toggleRegionLocked(first);
  assert.equal(behavior.disabled, true);
  b.walls = [];
  await migratePortalPairsToAutomaticZones();
  assert.equal(behavior.disabled, false);
  assert.equal(behavior.system.destinations[0], landing.uuid);
  assert.equal(a.regions.size, 2);
  assert.equal(b.regions.size, 2);
  const old = landing.shapes[0];
  b.tokens.set("arrived", { x: old.x - 50, y: old.y - 50 });
  await refreshOccupiedLandings(b);
  assert.ok(distance(landing.shapes[0], old) >= 100);
});
test("marker click moves the selected group to separate checked centers", async () => {
  const [a, b] = world();
  b.walls = [wall(501)];
  const { firstRegion } = await pair();
  const { teleportFromMarker } = await import("../src/region-teleport.js");
  globalThis.canvas = { scene: b, ready: true, tokens: { get: () => ({ control: () => true }) } };
  for (const id of ["p1", "p2", "p3"]) a.tokens.set(id, { id, parent: a, width: 1, height: 1 });
  await teleportFromMarker(firstRegion.uuid, ["p1", "p2"]);
  assert.equal(a.tokens.size, 1);
  assert.equal(b.tokens.size, 2);
  assert.ok(b.tokens.contents.every(t => t.x + 100 <= 501));
  assert.ok(distance(...b.tokens.contents) >= 100);
});
test("crowded room still separates centers where full footprints overlap", () => {
  const points = findSafeLandingPoints(scene(box(42)), origin, [{}, {}]);
  assert.ok(distance(...points) > 40);
});
test("init registers radius in world settings and preserves marker size control", async () => {
  const callbacks = {};
  const settings = {};
  globalThis.Hooks = { on: () => {}, once: (name, callback) => callbacks[name] = callback };
  globalThis.CONFIG = { Canvas: { layers: {} } };
  globalThis.foundry = { canvas: { layers: { InteractionLayer: class {} } } };
  globalThis.game = { settings: { register: (_m, key, data) => settings[key] = data } };
  await import("../src/main.js");
  callbacks.init();
  assert.equal(settings.markerSize.scope, "client");
  assert.equal(settings.landingRadius.scope, "world");
  assert.deepEqual(settings.landingRadius.range, { min: 30, max: 40, step: 1 });
  assert.equal(settings.landingRadius.default, 35);
});
