import { setPlacementActive, setPlacementTool } from "./pairing.js";

const TOOL_DEFINITIONS = [
  ["stairs", "fa-solid fa-stairs"],
  ["door", "fa-solid fa-door-closed"],
  ["window", "fa-solid fa-window-maximize"],
  ["ladder", "fa-solid fa-bars-staggered"]
];

export function injectStaircaseControls(controls) {
  if (!game.user?.isGM || !controls || controls.staircase) return;

  const wallOrder = Number(controls.walls?.order ?? -1);
  for (const control of Object.values(controls)) {
    if (Number(control?.order ?? -1) > wallOrder) control.order += 1;
  }

  const tools = Object.fromEntries(TOOL_DEFINITIONS.map(([name, icon], order) => [name, {
    name,
    title: `staircase.ui.tools.${name}`,
    icon,
    order,
    interaction: true,
    control: true,
    visible: true
  }]));

  controls.staircase = {
    name: "staircase",
    title: "staircase.ui.controls.group",
    icon: "fa-solid fa-stairs",
    visible: true,
    order: wallOrder + 1,
    activeTool: "stairs",
    onChange: (_event, active) => setPlacementActive(active),
    onToolChange: (_event, tool, active) => {
      if (active) setPlacementTool(tool.name);
    },
    tools
  };
}
