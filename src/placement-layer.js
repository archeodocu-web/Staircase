import { placementPoint } from "./wall-placement.js";
import { placeEndpoint, cancelPending } from "./pairing.js";
import { state } from "./state.js";

export class StaircasePlacementLayer extends foundry.canvas.layers.InteractionLayer {
  static get layerOptions() {
    return { ...super.layerOptions, name: "staircase", zIndex: 125 };
  }

  async _draw() {
    // This layer only captures clicks while the GM is placing a portal pair.
  }

  _onClickLeft(event) {
    if (!game.user?.isGM || !canvas.scene || !state.placementActive) return;
    // While the second endpoint is being saved, consume but ignore extra clicks.
    // They must not leak through to another canvas interaction or start a third point.
    event.stopPropagation();
    if (state.creatingPair) return;
    const point = event.getLocalPosition(this);
    const shiftKey = Boolean(event.shiftKey ?? event.nativeEvent?.shiftKey ?? event.originalEvent?.shiftKey);
    const snapped = !shiftKey && canvas.grid
      ? canvas.grid.getSnappedPoint(point, { mode: CONST.GRID_SNAPPING_MODES.CENTER, resolution: 2 })
      : point;
    void placeEndpoint(placementPoint(canvas.scene, point, snapped, canvas.level?.id));
  }

  _onClickRight(event) {
    if (!state.placementActive) return;
    // Right-click is used for canvas context actions in Foundry. While Staircase
    // captures portal placement, consume it without cancelling the pending
    // endpoint or leaving placement mode.
    event.stopPropagation();
    event.preventDefault?.();
  }

  _onDismissKey(event) {
    if (!state.placementActive) return false;
    event.preventDefault?.();
    cancelPending();
    return true;
  }
}
