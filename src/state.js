export const state = {
  placementActive: false,
  creatingPair: false,
  activeTool: "select",
  portalType: "stairs",
  pending: null,
  markerContainer: null,
  markerSprites: new Map(),
  pendingSprite: null,
  lastZoomScale: null,
  markerRefreshGeneration: 0,
  hoveredRegionUuid: null,
  hoveredSprite: null,
  tooltipElement: null,
  portalMenuCleanup: null,
  hotkeysRegistered: false,
  returnLayerName: null,
  socketRequestIds: new Set()
};
