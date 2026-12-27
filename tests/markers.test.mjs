import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };
globalThis.Hooks = { on() {} };
const { refreshMarkers, removeMarkers, updateMarkerZoomScale } = await import("../src/overlay.js");
const { state } = await import("../src/state.js");

class Container {
  children = [];
  scale = { x: 1, y: 1, set(x, y = x) { this.x = x; this.y = y; } };
  position = { set() {} };
  addChild(child) { child.parent = this; this.children.push(child); return child; }
  removeFromParent() {
    if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this);
    this.parent = null;
  }
  destroy({ children }) {
    if (children) this.children.forEach(c => c.destroy({ children }));
    this.destroyed = true;
  }
}
class Sprite extends Container {
  constructor(texture) { super(); this.texture = texture; }
  anchor = { set() {} };
  events = {};
  on(name, fn) { this.events[name] = fn; }
  set width(w) { this.scale.x = w / 64; }
  set height(h) { this.scale.y = h / 64; }
}
const texture = () => ({ destroy() { this.destroyed = true; }, valid: true, baseTexture: { valid: true }, width: 64, height: 64 });
globalThis.PIXI = {
  Container, Sprite, Circle: class { constructor(x, y, radius) { this.radius = radius; } },
  Texture: { WHITE: texture(), EMPTY: texture(), from: texture }
};
function world(loadTexture, { gm = false, flags = [{}] } = {}) {
  const regions = new Map();
  const scene = { id: "s", regions };
  for (const [i, extra] of flags.entries()) {
    const id = String(i);
    regions.set(id, { id, uuid: 'Scene.s.Region.' + id, parent: scene,
      flags: { staircase: { managed: true, portalType: "stairs", x: 120 * i, y: 50, ...extra } } });
  }
  regions.contents = [...regions.values()];
  globalThis.canvas = { ready: true, scene, controls: new Container(), app: { view: new EventTarget() } };
  globalThis.game = { scenes: new Map([["s", scene]]), user: { isGM: gm }, settings: { get: () => 70 } };
  const pinned = new Set();
  globalThis.foundry = { canvas: { loadTexture, TextureLoader: {
    pinSource: src => pinned.add(src), unpinSource: src => pinned.delete(src)
  } } };
  return pinned;
}
const marker = (id = 0) => state.markerSprites.get('Scene.s.Region.' + id);
afterEach(() => {
  removeMarkers();
  state.pending = null;
  state.lastZoomScale = null;
});

test("expired base texture after canvas teardown must not leave a clickable blank marker", async () => {
  const a = texture(), b = texture();
  let loads = 0;
  world(async () => ++loads === 1 ? a : b);
  await refreshMarkers();
  assert.equal(marker().texture, a);
  removeMarkers();
  a.baseTexture.destroyed = true;
  a.baseTexture.valid = false;
  await refreshMarkers();
  assert.equal(typeof marker().events.pointerdown, "function");
  assert.ok(marker().hitArea.radius > 0);
  assert.equal(marker().texture, b);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
function mockClock(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.after(() => t.mock.timers.reset());
}
test("a live marker with an expired texture recovers without a region update", async t => {
  mockClock(t);
  const a = texture(), b = texture();
  let loads = 0;
  const pinned = world(async () => ++loads === 1 ? a : b, { flags: [{}, {}] });
  await refreshMarkers();
  assert.equal(loads, 1);
  assert.equal(pinned.size, 1);
  const old = marker();
  a.destroyed = true;
  t.mock.timers.tick(2000);
  await flush();
  assert.ok(old.destroyed);
  assert.equal(marker().texture, b);
  assert.equal(marker(1).texture, b);
  assert.equal(canvas.controls.children.length, 1);
  assert.equal(typeof marker().events.pointerdown, "function");
  updateMarkerZoomScale(2);
  assert.equal(marker().hitArea.radius * marker().scale.x * 2, 52);
  removeMarkers();
  assert.equal(pinned.size, 0);
  assert.ok(!b.destroyed);
  b.valid = false;
  t.mock.timers.tick(8000);
  await flush();
  assert.equal(loads, 2);
  assert.equal(canvas.controls.children.length, 0);
});

test("null, empty and rejected loads show a fallback, retry with backoff and recover", async t => {
  mockClock(t);
  globalThis.document = { createElement: () => ({
    getContext: () => new Proxy({}, { get: () => () => {} })
  }) };
  t.after(() => { delete globalThis.document; });
  let loads = 0;
  const good = texture();
  world(async () => {
    loads++;
    if (loads === 1) return null;
    if (loads === 2) return PIXI.Texture.EMPTY;
    if (loads === 3) throw new Error("offline");
    return good;
  }, { flags: [{}, {}] });
  state.pending = { sceneId: "s", x: 10, y: 20, portalType: "stairs" };
  await refreshMarkers();
  const fallback = marker().texture;
  assert.ok(fallback.valid && fallback !== good && fallback !== PIXI.Texture.EMPTY);
  assert.equal(state.pendingSprite.texture, fallback);
  assert.equal(marker(1).texture, fallback);
  for (const [ms, count] of [[2000, 2], [2000, 2], [2000, 3], [8000, 4]]) {
    t.mock.timers.tick(ms);
    await flush();
    assert.equal(loads, count);
  }
  assert.equal(marker().texture, good);
  assert.equal(state.pendingSprite.texture, good);
  removeMarkers();
  assert.equal(fallback.destroyed, true);
  assert.ok(!good.destroyed);
});

test("hidden portals, other levels and landings remain excluded for players", async () => {
  const pinned = world(async () => texture(), {
    flags: [{ hidden: true }, { levelId: "up" }, { role: "landing" }, { disabled: true }]
  });
  await refreshMarkers();
  assert.deepEqual([...state.markerSprites.keys()], ["Scene.s.Region.3"]);
  assert.equal(marker(3).alpha, 0.48);
  assert.equal(pinned.size, 1);
});
test("four portal types and GM badges share only valid textures; lost badge recovers", async t => {
  mockClock(t);
  const flags = ["door", "stairs", "ladder", "window"].map(portalType => ({ portalType, locked: true, hidden: true }));
  const pinned = world(async path => ({ ...texture(), path }), { gm: true, flags });
  await refreshMarkers();
  assert.equal(pinned.size, 6);
  for (const [i, flag] of flags.entries()) {
    assert.ok(marker(i).texture.path.endsWith('/' + flag.portalType + '.svg'));
    assert.equal(marker(i).children.length, 2);
  }
  const old = marker().children[0].texture;
  old.baseTexture = null;
  t.mock.timers.tick(2000);
  await flush();
  assert.notEqual(marker().children[0].texture, old);
  assert.equal(marker().children[0].texture.path, old.path);
  removeMarkers();
  assert.equal(pinned.size, 0);
});

test("late load from a previous canvas cannot overwrite markers or pin sources again", async () => {
  const delayed = Promise.withResolvers();
  const started = Promise.withResolvers();
  const pinned = world(() => { started.resolve(); return delayed.promise; });
  const first = refreshMarkers();
  await started.promise;
  removeMarkers();
  const fresh = texture();
  foundry.canvas.loadTexture = async () => fresh;
  canvas.scene.regions.get("0").flags.staircase.portalType = "ladder";
  await refreshMarkers();
  delayed.resolve(texture());
  await first;
  assert.equal(marker().texture, fresh);
  assert.deepEqual([...pinned], ["modules/staircase/icons/ladder.svg"]);
  assert.equal(canvas.controls.children.length, 1);
});

test("without pinSource, a normal redraw replaces an invalid texture and preserves hover", async () => {
  world(async () => texture());
  delete foundry.canvas.TextureLoader;
  await refreshMarkers();
  const old = marker();
  old.texture.valid = false;
  state.hoveredSprite = old;
  state.hoveredRegionUuid = old.staircaseRegionUuid;
  await refreshMarkers();
  assert.ok(marker().texture.valid);
  assert.equal(state.hoveredSprite, marker());
  assert.equal(marker().tint, 0xff982e);
});

test("restoring WebGL refreshes the current overlay once, without closing its menu", async () => {
  let loads = 0;
  world(async () => { loads++; return texture(); });
  await refreshMarkers();
  await refreshMarkers();
  const old = marker();
  let closed = 0;
  state.portalMenuCleanup = () => closed++;
  canvas.app.view.dispatchEvent(new Event("webglcontextrestored"));
  await flush();
  assert.ok(old.destroyed);
  assert.equal(closed, 0);
  assert.equal(loads, 3);
  removeMarkers();
  assert.equal(closed, 1);
  canvas.app.view.dispatchEvent(new Event("webglcontextrestored"));
  await flush();
  assert.equal(loads, 3);
});
