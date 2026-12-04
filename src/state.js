export const state = {
  placementActive: false,
  creatingPair: false,
  activeTool: "stairs",
  portalType: "stairs",
  pending: null,
  markerContainer: null,
  markerSprites: new Map(),
  markerRefreshGeneration: 0,
  markerTextures: new Map(),
  statusTextures: new Map(),
  hoveredRegionUuid: null,
  hoveredSprite: null,
  tooltipElement: null,
  portalMenuCleanup: null,
  hotkeysRegistered: false,
  returnLayerName: null,
  socketRequestIds: new Set()
};
