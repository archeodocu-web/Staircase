# Staircase 3.2.7

Staircase creates paired automatic teleport zones using native Foundry VTT V14 **Region** documents and the built-in **Teleport Token** Region Behavior. A player or GM does not click a marker and does not need to preselect a Token: moving a Token into a trigger Region starts the teleport automatically.

## Create a portal pair

1. As GM, open the left Scene Controls and select the Staircase group below Walls.
2. Choose Stairs, Door, Window, or Ladder.
3. Click the first trigger point.
4. Click the second trigger point on the same Scene, or switch Scenes and click the destination trigger point.
5. Staircase creates two linked trigger Regions and two separate landing Regions, then returns to the normal Token tool.

Points snap to the grid by default. Hold **Shift** to place at the exact clicked location. Right-click or Escape cancels an unfinished pair. To create another pair, explicitly activate Staircase again.

## How automatic teleportation works

- Each endpoint is an active native Region with a built-in **Teleport Token** behavior subscribed to Foundry's `tokenMoveIn` event.
- When a Token is moved into the trigger zone, Foundry automatically moves it to the paired endpoint's separate landing Region.
- The landing Region has no teleport behavior. For an A-to-B trip it is created in B’s Scene, just beyond B’s trigger zone; the reverse direction has its own landing Region in A’s Scene. A Token therefore arrives outside the reverse trigger instead of being bounced straight back.
- The landing Region is sized for the largest Token across the world and uses the destination endpoint's Level when one is set.
- The endpoint and landing Region shapes are only shown on the Regions layer. They remain active during normal play without drawing large coloured areas over the map.
- Portal icons remain decorative. They no longer intercept left-clicks or trigger teleportation; normal Token selection and dragging are left to Foundry.

## GM portal management

- Hover a marker to highlight it and show the destination Scene and coordinates. This information is GM-only.
- Press **Delete** or **Backspace** while hovering to delete the complete pair, including both landing Regions.
- Right-click a marker to open the independent Staircase portal menu. It does not change the active Canvas layer.
- The menu can lock/unlock a portal, hide/show its marker for players, enable/disable automatic teleportation, change the pair's icon type, show the destination, or delete both endpoints and their landing Regions.
- A locked pair disables its automatic Region Behaviors for **all users**, including the GM. Unlock it to reactivate the zones. The separate disabled setting also disables teleportation for all users.
- Hiding a marker only hides the icon for players; it does not deactivate the underlying Region. The hide option is therefore visual concealment, not access control.

## Existing portal migration

When the module is updated to 3.2.7, the active GM automatically upgrades existing Staircase portal pairs from versions 3.2.4–3.2.6. It creates the two landing Regions, activates the endpoint Regions, and adds the native Teleport Token Behaviors. The existing portal pair IDs, endpoint UUIDs, positions, types, and player marker visibility flags are retained.

Only the active GM performs the migration. Keep the world open until the migration messages appear in the GM console. If a pair cannot be migrated, Staircase logs its pair ID and the reason so it can be inspected without deleting the original endpoints.

## Synchronization and document lifecycle

- Scene Regions are the persistent source of truth; Staircase does not keep a parallel portal database in Scene flags.
- Each trigger endpoint carries `flags.staircase` metadata and stores its reciprocal endpoint UUID.
- Each landing Region is linked to its trigger endpoint by UUID and shares the pair ID.
- Native Foundry Region Behaviors handle `tokenMoveIn` and the teleport operation. Foundry requires Region events to be triggered by a GM; keep a GM connected during play. Staircase no longer waits for a selected Token or intercepts a marker click.
- Marker callbacks retain only a Region UUID and resolve the current Region from the Scene collection when an interaction occurs.
- Pair updates are grouped per Scene, and incomplete cross-Scene updates are checked and retried. Pair deletion is guarded against concurrent local operations, batched per Scene, and verified against the live Scene collections.
- Refreshes use a generation check so a slower texture load cannot replace a newer marker set or resurrect markers from a previous Scene state.

## Install / update

1. Shut Foundry down.
2. Back up the current world and the existing `Data/modules/staircase` folder.
3. Remove the existing `Data/modules/staircase` folder completely; do not merge files.
4. Extract the ZIP and copy the contained `staircase` folder into `Data/modules/`.
5. Verify that `Data/modules/staircase/module.json` exists and reports version **3.2.7**.
6. Start Foundry V14 and enable **Staircase** in Add-on Modules.
7. Open the world as GM and allow the one-time portal migration to finish.
8. Keep the original **Stairways** module disabled and leave its folder/data untouched.

## Verification status

The package is checked for JavaScript syntax, valid JSON, expected native Region behavior data, and ZIP contents. A live Foundry V14 test with an actual GM and player client has not been performed in this environment. The first in-world test should cover: GM same-Scene teleport, player same-Scene teleport, player cross-Scene teleport in both directions, and arrival outside the reverse trigger zone.
