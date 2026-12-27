## 3.2.24

- Limit icon references to a single overlay build and pin the module’s SVG sources until canvas teardown when Foundry supports it.
- Validate loaded textures and their backing resources. Detect expired live icons and refresh the overlay after WebGL context restoration.
- Show a locally drawn arrow when a portal icon fails to load. Retry with backoff and report the affected path in the browser console.
- Add eight simulated overlay tests. Portal data, teleport behavior, landing calculations and player visibility rules are unchanged.

## 3.2.23

- Added a world setting for the free-space landing radius (30–40 px, default 35 px). Tight spaces adapt to walls, scene padding, and the actual neighboring teleport triggers.
- Removed the 2 px blind spot near walls. Snapped endpoints retain the clicked side of a wall. Local placement checks include a pixel-resolution fallback.
- Reserved distinct arrival positions for selected Tokens on marker clicks, and refresh occupied native landings for later arrivals.
- Kept a blocked direction disabled until a usable landing exists, including across lock/unlock changes.
- Added German setup notes and standalone tests with simulated Foundry documents.

## 3.2.22

- Split portal marker clicks into two explicit actions: a controlled Token click teleports that Token for GMs and players; the GM-only "Portale auswählen" arrow changes only the GM's local Scene view when no Token is controlled.
- Removed global Scene activation from marker navigation; portal browsing no longer activates a Scene or pulls players.
- Replaced DOM coordinate-based marker click detection with a zoom-aware PIXI hit area (104px screen-space diameter) to make manual portal clicks reliable.
- Gave automatic trigger Regions a 28px minimum radius while keeping wall-aware safe-landing calculations compact; this prevents trigger zones collapsing to 1px beside walls.

## 3.2.20

- Fixed portal-click Token selection detection for Foundry VTT V14 by reading `TokenLayer.controlledObjects` in addition to the controlled array, direct placeable control state, and a module-startup `controlToken` hook snapshot.
- Added selection diagnostics to the no-selection marker-click path so remaining selection mismatches can be identified from the browser console.

## 3.2.19
- Track selected Tokens through Foundry's `controlToken` hook and TokenLayer placeables, rather than relying on one controlled-list read at click time.
- Snapshot selected Token IDs on portal-marker click and teleport exactly those selected Tokens; without a selection, the existing GM scene-navigation behavior remains unchanged.

## 3.2.18
- Fixed module startup by defining the missing `module.staircase` socket channel imported by `region-teleport.js`.
- Kept the 3.2.17 portal-click fallback and automatic Region teleport behavior unchanged.

## 3.2.17
- Connected left-clicks on portal markers to the existing manual teleport routine when a Token is selected.
- Kept automatic Foundry Region teleportation and the existing GM marker navigation unchanged.
- Registered the existing socket handler so player-initiated cross-Scene teleports can be processed by the active GM.

## 3.2.15
- Portal trigger Regions now shrink to the measured free space around the user-selected point; tight corridors and doorways no longer reject endpoint placement.
- Landing Regions are compact center targets whose radius adapts to nearby movement-blocking walls and Scene edges.
- Landing selection first attempts the full Token footprint, then falls back to a compact wall-clear landing center on the same side of blocking walls rather than failing solely because the corridor is narrower than the Token.
- Initial landing setup no longer uses every Token in the source Scene as a placement constraint; the actual entering Token dimensions are checked again at teleport time.
- Portal endpoint creation is preserved when a direction has no reachable landing pocket; it no longer rolls back both endpoints solely because landing automation could not be configured.
- Right-click during portal placement is consumed without cancelling the pending first point or exiting placement mode.

## 3.2.14
- Replaced the previous landing-point check with two explicit modes: a fast direct placement when the destination Level has no movement-blocking walls, and a wall-aware search when such walls exist.
- Added a 30px clearance beyond the destination trigger and full landing Region footprint, preventing the landing Region from overlapping the trigger and immediately teleporting back.
- Wall-aware placement now checks both the complete Token footprint and the straight portal-to-landing segment, so it cannot select a clear point across a blocking wall.
- Non-movement walls and open doors do not activate the wall-aware search; Scene-edge fallback uses the same clearance and wall checks.

## 3.2.13
- Fixed safe landing selection using only the Tokens that can enter through the paired source Scene; unrelated oversized Tokens elsewhere in the world no longer prevent portal creation.
- Expanded landing-point search across the bounded destination Scene and added a nearest-safe-point fallback for edge placements and irregular wall layouts.
- Recalculate landing Regions when Tokens are created, deleted, or resized in a portal's source Scene, so future arrivals use the correct footprint.
- Kept movement-blocking Wall and closed Door footprint checks; the path between the portal and landing point remains intentionally unchecked because teleportation does not traverse it.
- Preserved the existing Foundry module manifest structure and module ID; only the version is incremented.

## 3.2.12
- Fixed over-restrictive wall detection during portal creation: the landing Token footprint must be clear of movement-blocking walls, but the imaginary path from the portal to the landing point no longer needs to be walkable. This is especially important when connecting different Scenes.
- Added a dedicated Staircase Select tool for portal-marker hover and management. After a portal pair is created, Staircase now returns to its own Select tool instead of switching the Scene Controls to Tokens/select.

## 3.2.11
- Added automatic wall-aware landing-point selection for both marker-click and native Region teleports.
- Landing placement checks the full Token footprint against movement-blocking Walls and closed Doors, and ignores walls that do not restrict movement.
- Existing automatic landing Regions are recalculated after wall creation, edits, door-state changes, and wall deletion.
- Teleports are cancelled with a clear message when no safe landing point can be found; the module no longer intentionally falls back to a wall-obstructed point.

## 3.2.10
- Fixed player portal markers disappearing when an endpoint was outside the current Token vision/Fog of War visibility test. Portal icons are now shown unless the GM explicitly hides the pair through Staircase.
- Portal endpoints are no longer suppressed for players solely because their partner Region could not be resolved during marker rendering; this prevents a metadata-resolution issue from visually hiding an otherwise visible endpoint.
- Kept the explicit pair-wide "hide/show for players" flag, native teleport Regions, locks, activation state, and teleport behavior unchanged.

## 3.2.9
- Added GM and Assistant GM scene navigation: with no controlled Token, left-clicking a Staircase marker activates its paired destination Scene and pulls connected users along.
- Kept normal Foundry canvas/Token interactions unchanged whenever a Token is controlled or the click is not on a Staircase marker.
- Preserved right-click portal management and automatic native Region `tokenMoveIn` teleportation.
- Added German and English hover guidance and an error notification if destination Scene activation fails.

## 3.2.8
- Added a client-local portal marker size slider (20–100% in 5% steps), defaulting to 70%.
- Added subtle zoom compensation: markers grow by at most 10% when zooming out and shrink by at most 10% when zooming in.
- Applied the same sizing behavior to the in-progress placement preview and kept GM hover highlighting proportional to the configured size.
- Kept the underlying teleport Regions and their trigger areas unchanged.

## 3.2.7
- Replaced click-to-teleport with Foundry V14 native Region "Teleport Token" behaviors triggered automatically on `tokenMoveIn`.
- Each trigger teleports to a separate, behavior-free landing Region in the opposite endpoint’s Scene, offset beyond that opposite trigger zone to prevent immediate return teleports.
- Cross-Scene teleportation is handled by Foundry’s GM-triggered Region event flow rather than player-side Token selection or marker clicks.
- Existing 3.2.4–3.2.6 portal pairs are migrated in place by the active GM; their endpoint Regions are activated without showing their shapes on the normal canvas.
- Corrected Region visibility to use the numeric `CONST.REGION_VISIBILITY.LAYER` value required by Foundry V14.
- Made portal marker sprites pointer-transparent so they cannot intercept Token selection or dragging; GM hover and right-click management remain available.
- Sized landing Regions to accommodate the largest Token across the world and preserved the destination endpoint’s Level assignment.
- A locked pair disables its native Region behavior globally; unlocking reactivates automatic teleportation.

## 3.2.4
- Reworked teleport execution so the Region API result is validated before reporting success.
- Added a GM-only same-Scene fallback that moves Tokens to the destination endpoint if the native Region teleport rejects the operation or leaves Tokens outside the destination Region.
- Reworked the player cross-Scene socket handler so every accepted request returns an explicit success or failure response, including unexpected validation and execution errors.
- Added diagnostics for marker clicks, token selection, active-GM requests, GM request acceptance, and completed teleports.
- Added explicit destination Level options when invoking the Region teleport API and reasserted same-Scene Token control after teleportation.

# Changelog

## 3.2.3
- Removed the GM-only camera-jump fallback: every portal click now requires explicitly selected Tokens and never pretends that changing the viewed Scene is a token teleport.
- GM teleport clicks bypass redundant per-Token ownership pre-checks while preserving Foundry's native Region teleport permission enforcement.
- Player cross-Scene requests are addressed to the exact active GM; only that GM handles the request and returns an explicit result.
- Added source/target Region UUID resolution fallback and diagnostics for cross-Scene requests, validation failures, and completed moves.
- Destination Token selection waits for the destination Scene canvas to be ready.

## 3.2.2
- Fixed player cross-Scene teleports by routing every cross-Scene player request through Foundry's canonical active GM.
- Replaced the custom sorted active-GM selection with `game.users.activeGM` to avoid unanswered socket requests.
- Resolve cross-Scene Region endpoints directly from Scene collections during GM socket handling.
- Restricted portal teleport activation to left-click; right-click is reserved for the GM portal HUD and suppresses the underlying native context menu.

## 3.2.1
- A locked portal pair now blocks player teleportation, both on direct local teleports and on GM-authorized cross-Scene socket requests; the GM can still use the portal.
- Added GM-only lock and hidden-state badges to portal markers (padlock and crossed-out eye); both indicators remain visible even when the marker is hidden from players.
- Added matching status information to the GM hover tooltip and clarified the lock's player-facing behavior in the management menu and notifications.
- GM can teleport with a normal marker click when Tokens are selected; right-click remains reserved for portal management.

## 3.2.0
- Refactored portal endpoint management around current native Region documents and stable Region UUIDs.
- Kept Foundry's native Region document synchronization as the source of truth; no parallel portal-document socket protocol or Scene-flag document store was introduced.
- Added pair-aware update/delete operations with per-pair operation guards, per-Scene batching, post-operation verification, and retry for surviving endpoints.
- Added a separate `locked` state for management protection; it is distinct from disabling teleportation.
- Added a right-click portal management menu for locking, player visibility, activation, portal type, destination viewing, and pair deletion.
- Marker callbacks now resolve the current Region by UUID rather than retaining stale document references.
- Added generation-guarded marker refreshes and hover cleanup during Region deletion and Canvas teardown.
- Kept the placement InteractionLayer temporary; Token selection and dragging remain Foundry's normal interaction path outside the two placement clicks.
- Strengthened teleport validation to require a reciprocal, matching pair and active endpoints.

## 3.1.5
- Added stale Region-reference validation to portal marker interactions.
- Cleared a hovered portal immediately when Foundry emits `deleteRegion`.
- Made deletion idempotent and silently ignore an already-removed hover target instead of showing a misleading warning.
- Guarded asynchronous marker refreshes so older in-flight renders cannot replace newer scene state.

## 3.1.4
- Fixed module startup: exported `removeMarkers`, which was imported by `src/main.js` but missing from `src/overlay.js`.
- Canvas teardown now reliably clears Staircase marker sprites through the exported cleanup function.

## 3.1.3
- Make portal placement one-shot: one activation creates exactly one pair of two endpoints, then the tool exits. A third click cannot extend or chain the completed pair.
- Automatically return the Foundry Scene Controls to the Tokens/select tool after the second point, preventing the placement layer from intercepting token selection and movement.
- Ignore rapid extra clicks while the pair is being saved.
- Reject new endpoints placed on top of existing Staircase endpoints, so one endpoint cannot acquire overlapping/multiple links.
- Preserve GM-only connector lines and destination tooltips, with hover + Delete/Backspace deletion and no persistent selection mode.


## 3.1.2
- Hide same-Scene connector lines from players; keep them visible to the GM only.
- Hide destination tooltips and destination coordinates from players.
- Remove the Select/arrow tool and all persistent portal-selection state.
- GM can hover one endpoint and press Delete/Backspace to remove the complete pair without a preliminary selection click.
- Only one hovered endpoint is highlighted at a time.
- Automatically deactivate the placement layer after a pair is created and restore the previously active Foundry layer, so token selection and dragging work normally.
- Right-click or Escape cancels the pending first point and exits placement mode.
- Preserve the first endpoint while switching scenes to place the second endpoint.


## 3.1.1
- Unified the door, window, and ladder SVG markers to match the stairs marker: identical tile, border, line weight, white stroke, and baseline treatment.
- Removed the window icon’s separate blue accents and the door icon’s amber knob so the set reads as one family.
- Standardized the window toolbar icon on the same Font Awesome solid family as the other portal tools.

## 3.1.0
- Replaced Pixi Graphics line drawing with rotated white-pixel Sprites; this avoids the missing `Graphics.stroke()` method in the user's Foundry V14 runtime.
- Added boxed SVG markers for stairs, doors, windows, and ladders.
- Added portal type tools to the Staircase toolbar.
- Added orange hover/selection highlighting and a tooltip naming the connected scene, portal type, and coordinates.
- GM can select an existing portal pair and delete both endpoints with Delete/Backspace. Alt-click on a marker still teleports the GM.
- Existing 3.0.x portal pairs without a type flag default to the stairs icon.

## 3.0.1
- Isolated line-rendering errors so portal markers and native Region creation remain available.
- Separated portal document creation from post-creation marker refresh to avoid false failure messages and duplicate retries.
- Added the stylesheet file referenced by older cached module metadata.

## 3.0.0
- Recreated the original Stairways-style two-click placement workflow.
- Stores endpoints as native Foundry Regions.
- Uses Foundry native Region teleportation.


## 3.2.21

- Expanded the portal marker pointer hit target to a forgiving 72px minimum and resolve overlapping markers by nearest distance.
- Delegate cross-Scene clicks from non-active GMs to the active GM, matching the player authority path.
- Pass newly teleported Token IDs to `Scene.view({ controlledTokens })` so Foundry establishes the Token view as the destination canvas loads.
- Kept the native automatic Region behavior and its wall-aware trigger geometry unchanged.
