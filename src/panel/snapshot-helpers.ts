import type { PanelSummary, TargetPanelEntry } from "./types.js";

export function computeSummary(
  targets: TargetPanelEntry[],
  options?: { scriptFailures?: number },
): PanelSummary {
  const activeDaemonKeys = new Set<string>();
  let building = 0;
  let targetFailures = 0;
  for (const { name, status } of targets) {
    if (status.lastBuild?.status === "building") building++;
    if (status.lastBuild?.status === "failure") targetFailures++;
    if (status.process?.isActive) {
      const { pid } = status.process;
      activeDaemonKeys.add(
        typeof pid === "number" || typeof pid === "string" ? String(pid) : `target:${name}`,
      );
    }
  }

  const scriptFailures = options?.scriptFailures ?? 0;
  return {
    totalTargets: targets.length,
    building,
    failures: targetFailures + scriptFailures,
    targetFailures,
    scriptFailures,
    running: activeDaemonKeys.size,
    activeDaemons: [...activeDaemonKeys],
  };
}

export function computePreferredIndex(targets: TargetPanelEntry[]): number {
  const buildingIndex = targets.findIndex((entry) => entry.status.lastBuild?.status === "building");
  if (buildingIndex !== -1) {
    return buildingIndex;
  }
  const failedIndex = targets.findIndex((entry) => entry.status.lastBuild?.status === "failure");
  if (failedIndex !== -1) {
    return failedIndex;
  }
  return 0;
}
