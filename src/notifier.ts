import notifier from "./utils/notifier-wrapper.js";

export class BuildNotifier {
  constructor(
    private config: {
      enabled: boolean;
      successSound?: string;
      failureSound?: string;
      buildStart?: boolean;
      buildFailed?: boolean;
      buildSuccess?: boolean;
    },
  ) {}

  async notifyBuildStart(target: string, projectName: string, targetName?: string): Promise<void> {
    if (!this.enabled("buildStart")) return;
    notifier.notify({
      title: `🔨 ${projectName} - ${targetName || target}`,
      message: "Build started...",
      sound: false,
      icon: "🔨",
      timeout: 2,
    });
  }

  private enabled(event: "buildStart" | "buildFailed" | "buildSuccess"): boolean {
    return (
      Boolean(this.config.enabled && this.config[event]) &&
      process.env.POLTERGEIST_NOTIFICATIONS !== "false"
    );
  }

  async notifyBuildFailed(title: string, message: string, iconPath?: string): Promise<void> {
    if (!this.enabled("buildFailed")) return;
    notifier.notify({
      title,
      message,
      sound: this.config.failureSound || "Basso",
      timeout: 10,
      ...(iconPath ? { appIcon: iconPath } : { icon: "❌" }),
    });
  }

  async notifyBuildComplete(title: string, message: string, iconPath?: string): Promise<void> {
    if (!this.enabled("buildSuccess")) return;
    notifier.notify({
      title,
      message,
      sound: this.config.successSound || "Glass",
      timeout: 3,
      ...(iconPath ? { appIcon: iconPath } : { icon: "✅" }),
    });
  }

  async notifyPoltergeistStarted(targets: string[]): Promise<void> {
    if (!this.config.enabled) {
      return;
    }

    notifier.notify({
      title: "👻 Poltergeist Started",
      message: `Watching ${targets.join(" and ")} for changes`,
      sound: false,
      timeout: 3,
    });
  }

  async notifyPoltergeistStopped(): Promise<void> {
    if (!this.config.enabled) {
      return;
    }

    notifier.notify({
      title: "💤 Poltergeist Stopped",
      message: "File watching has been stopped",
      sound: false,
      timeout: 3,
    });
  }
}
