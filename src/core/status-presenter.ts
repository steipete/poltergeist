import type { IStateManager } from "../interfaces.js";
import type { PoltergeistState } from "../state.js";
import type { PoltergeistConfig } from "../types.js";
import type { Logger } from "../logger.js";
import type { Target } from "../types.js";

function persistedStatus(state: PoltergeistState): string {
  if (!state.process?.isActive) return state.lastBuild?.status || "stopped";
  const start = state.process.startTime;
  const graceMs = 30_000;
  return typeof start === "string" && Date.now() - Date.parse(start) > graceMs
    ? "failure"
    : "running";
}

export interface StatusPresenterDeps {
  logger: Logger;
  stateManager: IStateManager;
}

export class StatusPresenter {
  constructor(private readonly deps: StatusPresenterDeps) {}

  public async getStatus(
    config: PoltergeistConfig,
    targetStates: Map<
      string,
      {
        target: Target;
        watching: boolean;
        pendingFiles: Set<string>;
        lastBuild?: PoltergeistState["lastBuild"];
      }
    >,
  ): Promise<Record<string, unknown>> {
    const status: Record<string, unknown> = {};
    const targets = targetStates.size
      ? config.targets.filter((target) => targetStates.has(target.name))
      : config.targets;
    for (const target of targets) {
      const state = targetStates.get(target.name);
      const file = await this.deps.stateManager.readState(target.name);
      if (!file) {
        status[target.name] = { status: "not running", enabled: target.enabled, type: target.type };
        continue;
      }
      status[target.name] = {
        status: state ? "idle" : persistedStatus(file),
        enabled: target.enabled,
        type: target.type,
        process: file.process,
        lastBuild: state ? file.lastBuild || state.lastBuild : file.lastBuild,
        appInfo: file.appInfo,
        ...(state && { pendingFiles: state.pendingFiles.size }),
        buildStats: file.buildStats,
        buildCommand: target.buildCommand,
        ...(file.postBuildResults && { postBuild: Object.values(file.postBuildResults) }),
      };
    }
    return status;
  }
}
