// Foundry owns its loaded textures and may evict them between canvas draws.
// Pin only our own sources, and drop all module references on canvas teardown.
const pinned = new Set();
const warned = new Set();
let fallback = null;
let timer = null;
let retryDelay = 2000;

function usable(texture) {
  if (!texture || texture === PIXI.Texture.EMPTY || texture === PIXI.Texture.WHITE ||
      texture.destroyed || texture.valid === false) return false;
  const base = texture.baseTexture ?? texture.source;
  return Boolean(base && !base.destroyed && base.valid !== false &&
    texture.width > 0 && texture.height > 0);
}

// A small, locally owned portal arrow keeps the target visible even if the
// server cannot supply an SVG. This is the only texture we may destroy.
function fallbackIcon() {
  if (usable(fallback)) return fallback;
  const image = document.createElement("canvas");
  image.width = image.height = 64;
  const ctx = image.getContext("2d");
  ctx.fillStyle = "#202833";
  ctx.strokeStyle = "#ffca70";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(32, 32, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(15, 32);
  ctx.lineTo(47, 32);
  ctx.moveTo(34, 19);
  ctx.lineTo(47, 32);
  ctx.lineTo(34, 45);
  ctx.stroke();
  fallback = PIXI.Texture.from(image);
  return fallback;
}

// A map belongs to exactly one detached overlay build. A late load can
// never repopulate the next scene's cache or clear its retry timer.
export async function loadIcon(icons, path, isCurrent, optional = false) {
  if (!isCurrent()) return null;
  if (usable(icons.get(path))) return icons.get(path);
  if (!icons.has(path)) {
    const loader = foundry.canvas.TextureLoader;
    if (!pinned.has(path) && loader?.pinSource && loader?.unpinSource) {
      try {
        loader.pinSource(path);
        pinned.add(path);
      } catch (error) {
        console.warn("Staircase | Could not pin icon. Using normal texture loading.", path, error);
      }
    }
    let texture, failure;
    try {
      texture = await foundry.canvas.loadTexture(path);
    } catch (error) {
      failure = error;
    }
    if (!isCurrent()) return null;
    if (usable(texture)) {
      icons.set(path, texture);
      warned.delete(path);
      return texture;
    }
    if (!warned.has(path)) {
      console.warn("Staircase | Icon unavailable, will retry.", path, failure ?? "Invalid texture");
      warned.add(path);
    }
    icons.set(path, null);
  }
  return optional ? null : fallbackIcon();
}

export function watchIcons(icons, isCurrent, refresh) {
  clearTimeout(timer);
  timer = null;
  if (!icons.size) return;
  const missing = [...icons.values()].includes(null);
  if (!missing) retryDelay = 2000;
  const retryAt = Date.now() + retryDelay;
  // Inspect at most six distinct textures, never every portal or every frame.
  function check() {
    timer = null;
    if (!isCurrent()) return;
    for (const [path, texture] of icons) {
      if (texture && !usable(texture)) {
        console.warn("Staircase | Expired icon detected, refreshing markers.", path);
        refresh();
        return;
      }
    }
    if (missing && Date.now() >= retryAt) {
      retryDelay = Math.min(60000, retryDelay * 2);
      refresh();
      return;
    }
    timer = setTimeout(check, 2000);
  }
  timer = setTimeout(check, 2000);
}

export function releaseIcons() {
  clearTimeout(timer);
  timer = null;
  retryDelay = 2000;
  for (const path of pinned) {
    try { foundry.canvas.TextureLoader?.unpinSource?.(path); }
    catch (error) { console.warn("Staircase | Could not unpin icon.", path, error); }
  }
  pinned.clear();
  warned.clear();
  if (fallback && !fallback.destroyed) fallback.destroy(true);
  fallback = null;
}
