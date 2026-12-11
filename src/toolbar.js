import { setPlacementActive, setPlacementTool } from "./pairing.js";

const TOOL_DEFINITIONS = [
  ["select", "fa-solid fa-arrow-pointer"],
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

  const tools = Object.fromEntries(TOOL_DEFINITIONS.map(([name, icon], order) => {
    const isSelect = name === "select";
    return [name, {
      name,
      title: `staircase.ui.tools.${name}`,
      icon,
      order,
      // Select is Staircase's portal-management mode, not a Token tool.
      // Placement tools retain their normal map interaction.
      interaction: !isSelect,
      control: !isSelect,
      creation: !isSelect,
      visible: true
    }];
  }));

  controls.staircase = {
    name: "staircase",
    title: "staircase.ui.controls.group",
    icon: "fa-solid fa-stairs",
    visible: true,
    order: wallOrder + 1,
    activeTool: "select",
    onChange: (_event, active) => {
      if (!active) {
        setPlacementActive(false);
        return;
      }
      setPlacementTool(controls.staircase?.activeTool ?? "select");
    },
    onToolChange: (_event, tool, active) => {
      if (active) setPlacementTool(tool.name);
    },
    tools
  };
}
