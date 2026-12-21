export interface NotificationOptions {
  title: string;
  message: string;
  sound?: string | boolean;
  timeout?: number;
  icon?: string;
  appIcon?: string;
}

// Keep the CommonJS dependency lazy for the Bun build. All callers share the
// in-flight import, including notifications that arrive before it resolves.
async function loadNotifier() {
  try {
    const module = await import("node-notifier");
    return module.default ?? module;
  } catch (error) {
    console.debug("node-notifier not available, notifications disabled:", error);
    return null;
  }
}

let loading: ReturnType<typeof loadNotifier> | undefined;

export const notifier = {
  async isAvailable(): Promise<boolean> {
    return (await (loading ??= loadNotifier())) !== null;
  },

  async notify(options: NotificationOptions): Promise<void> {
    const client = await (loading ??= loadNotifier());
    if (!client) return;

    const { title, message, timeout, sound, appIcon, icon } = options;
    const payload: NotificationOptions = { title, message, timeout };
    if (sound !== undefined) payload.sound = sound;
    if (appIcon) payload.appIcon = appIcon;
    else if (icon) payload.icon = icon;

    try {
      client.notify(payload);
    } catch (error) {
      console.debug("Notification failed:", error);
    }
  },
};

export default notifier;
