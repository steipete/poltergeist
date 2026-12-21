import type { EventEmitter } from "node:events";

export interface WatchmanCapabilities {
  optional: string[];
  required?: string[];
}

export interface WatchmanExpression {
  expression: any[];
  fields: string[];
}

export interface WatchmanSubscribeOptions extends WatchmanExpression {
  since?: string;
  relative_root?: string;
  defer?: string[];
  drop?: string[];
}

export type WatchmanCallback = (error: Error | null, resp?: any) => void;

// The native client accepts arbitrary commands in addition to its documented overloads.
interface NativeClient extends EventEmitter {
  command(args: unknown[], callback: WatchmanCallback): void;
  capabilityCheck(capabilities: WatchmanCapabilities, callback: WatchmanCallback): void;
  end(): void;
}

export class WatchmanClientWrapper {
  private client?: NativeClient;
  private loadPromise?: Promise<NativeClient>;

  // Listeners and commands must share the same client during Bun's lazy CommonJS import.
  private loadWatchman(): Promise<NativeClient> {
    return (this.loadPromise ??= this.initializeWatchman());
  }

  private async initializeWatchman(): Promise<NativeClient> {
    try {
      const watchman = await import("fb-watchman");
      const { Client } = watchman.default || watchman;
      this.client = new Client();
      return this.client;
    } catch (error) {
      console.error("fb-watchman not available:", error);
      throw new Error("Watchman is required for file watching. Please install fb-watchman.");
    }
  }

  async capabilityCheck(
    capabilities: WatchmanCapabilities,
    callback: WatchmanCallback,
  ): Promise<void> {
    try {
      const client = await this.loadWatchman();
      client.capabilityCheck(capabilities, callback);
    } catch (error) {
      callback(error as Error);
    }
  }

  async command(cmd: unknown[], callback: WatchmanCallback): Promise<void> {
    try {
      const client = await this.loadWatchman();
      client.command(cmd, callback);
    } catch (error) {
      callback(error as Error);
    }
  }

  async subscribe(
    root: string,
    name: string,
    options: WatchmanSubscribeOptions,
    callback: WatchmanCallback,
  ): Promise<void> {
    const { expression, fields, since, relative_root, defer, drop } = options;
    return this.command(
      [
        "subscribe",
        root,
        name,
        {
          expression,
          fields,
          ...(since && { since }),
          ...(relative_root && { relative_root }),
          ...(defer && { defer }),
          ...(drop && { drop }),
        },
      ],
      callback,
    );
  }

  async unsubscribe(root: string, name: string, callback: WatchmanCallback): Promise<void> {
    return this.command(["unsubscribe", root, name], callback);
  }

  async end(): Promise<void> {
    const client = this.client;
    if (!client) return;
    this.client = undefined;
    this.loadPromise = undefined;
    // fb-watchman can finish socket discovery after end() cancels its command queue.
    client.once("connect", () => client.end());
    client.end();
  }

  on(event: string, handler: (...args: any[]) => void): void {
    if (this.client) {
      this.client.on(event, handler);
      return;
    }
    this.loadWatchman()
      .then((client) => client.on(event, handler))
      .catch((error) => console.error("Failed to add event listener:", error));
  }

  removeListener(event: string, handler: (...args: any[]) => void): void {
    this.client?.removeListener(event, handler);
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.loadWatchman();
      return true;
    } catch {
      return false;
    }
  }
}

export function createWatchmanClient(): WatchmanClientWrapper {
  return new WatchmanClientWrapper();
}

export default { createWatchmanClient, WatchmanClientWrapper };
