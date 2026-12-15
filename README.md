# Staircase 3.2.14
### Automatic Portals for Foundry Virtual Tabletop V14

**Module ID:** `staircase`

## About the Project

Staircase makes travelling between locations in Foundry VTT simple and seamless.

Game Masters can create automatic teleportation connections using Stairs, Doors, Windows, or Ladders. Players simply move their tokens into a designated area, and Foundry automatically transports them to the linked destination.

No clicking portal icons, selecting tokens, or manually activating teleportation is required.

## Features

- **Automatic Teleportation:** Move a token into a trigger zone to activate teleportation.
- **Scene Connections:** Connect locations on the same Scene or between different Scenes.
- **Multiple Portal Types:** Stairs, Doors, Windows, and Ladders.
- **Smart Landing Zones:** Separate landing areas prevent tokens from immediately teleporting back.
- **Portal Management:** Game Masters can lock, hide, enable, disable, change icons, or delete portal connections.
- **Native Integration:** Uses Foundry VTT's built-in Region documents and Teleport Token behavior.

## Installation

1. Shut down Foundry VTT.
2. Back up your world and existing `Data/modules/staircase` folder.
3. Completely remove the old `staircase` folder. Do not merge files.
4. Extract the ZIP and copy the new `staircase` folder into `Data/modules/`.
5. Verify that `Data/modules/staircase/module.json` exists and reports version 3.2.14.
6. Start Foundry VTT V14 and enable Staircase under Add-on Modules.
7. Open your world as GM and allow the one-time portal migration to finish.
8. Keep the original **Stairways** module disabled and leave its files untouched.

**Important:** A Game Master must remain connected during gameplay because Foundry requires Region events to be triggered by a GM.

## Project Goal

Staircase aims to make travelling through virtual worlds feel natural. Doors lead somewhere, stairs connect levels, and portals simply work when players walk through them.

No unnecessary clicks. Just seamless movement.

<img width="3440" height="1440" alt="grafik" src="https://github.com/user-attachments/assets/e28f3d18-d15c-4ab1-806b-dcf8be13f010" />

<img width="3440" height="1440" alt="grafik" src="https://github.com/user-attachments/assets/be2df7f3-6ec0-44d7-a5ff-1caae800c0e6" />

