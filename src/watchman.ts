import { EventEmitter } from "events";
import type { Logger } from "./logger.js";
import { createWatchmanClient } from "./utils/watchman-wrapper.js";

export interface FileChange {
  path: string;
  exists: boolean;
  new?: boolean;
  size?: number;
  mode?: number;
}

export interface WatchSubscription {
  expression: Array<string | Array<string>>;
  fields: string[];
  defer?: string[];
  drop?: string[];
  settle?: number;
}

const initialClockTimeoutMs = 3000;

export class WatchmanClient extends EventEmitter {
  private readonly client: ReturnType<typeof createWatchmanClient>;
  private watchRoot?: string;
  private disconnecting = false;
  private logger: Logger;
  private readonly subscriptionHandlers = new Map<string, (data: unknown) => void>();
  private clock?: string; // Track the clock for incremental updates

  constructor(logger: Logger) {
    super();
    this.logger = logger;
    this.client = createWatchmanClient();

    this.client.on("subscription", (data: unknown) => {
      this.logger.debug(`[GLOBAL] Received subscription event: ${JSON.stringify(data)}`);
    });

    this.client.on("error", (error: unknown) => {
      const err = error instanceof Error ? error : new Error(String(error));
      this.logger.error("Watchman client error:", err);
      this.emit("error", err);
    });

    this.client.on("end", () => {
      this.watchRoot = undefined;
      if (this.disconnecting) return;
      this.logger.error("Watchman connection ended unexpectedly");
      this.emit("disconnected");
    });

    this.client.on("subscription", (data: unknown) => {
      this.logger.info(
        `[GLOBAL] Raw subscription event received: ${JSON.stringify(data).substring(0, 200)}`,
      );
    });
  }

  async connect(): Promise<void> {
    this.disconnecting = false;
    return new Promise((resolve, reject) => {
      this.client.capabilityCheck(
        { optional: [], required: ["relative_root"] },
        (error: Error | null) => {
          if (error) {
            reject(new Error(`Watchman capability check failed: ${error.message}`));
          } else {
            this.logger.info("Connected to Watchman");
            resolve();
          }
        },
      );
    });
  }

  async watchProject(projectRoot: string): Promise<void> {
    const root = await new Promise<string>((resolve, reject) => {
      this.client.command(["watch-project", projectRoot], (error, response) => {
        if (error) reject(new Error(`Failed to watch project: ${error.message}`));
        else if (typeof response?.watch === "string") resolve(response.watch);
        else reject(new Error("Watchman did not return a project root"));
      });
    });
    this.watchRoot = root;
    this.logger.info(`Watching project at: ${root}`);
    this.clock = await this.initialClock(root);
  }

  private async initialClock(root: string): Promise<string | undefined> {
    // fb-watchman serializes commands. A stalled clock must not block subscribe.
    const client = createWatchmanClient();
    let timer: NodeJS.Timeout | undefined;
    try {
      const clock = await new Promise<string | undefined>((resolve, reject) => {
        timer = setTimeout(() => resolve(undefined), initialClockTimeoutMs);
        client.on("error", reject);
        void client.command(["clock", root], (error, response) => {
          if (error) reject(error);
          else resolve(response?.clock);
        });
      });
      if (clock) this.logger.debug(`Initial clock obtained: ${clock}`);
      else this.logger.debug("Clock request did not respond, continuing without initial clock");
      return clock;
    } catch (error) {
      this.logger.warn(
        `Failed to get initial clock: ${error instanceof Error ? error.message : error}`,
      );
      return undefined;
    } finally {
      clearTimeout(timer);
      await client.end();
    }
  }

  async subscribe(
    _projectRoot: string,
    subscriptionName: string,
    subscription: WatchSubscription,
    callback: (files: Array<{ name: string; exists: boolean; type?: string }>) => void,
    exclusionExpressions?: Array<[string, string[]]>,
  ): Promise<void> {
    if (!this.watchRoot) {
      throw new Error("No project is being watched");
    }

    this.logger.debug(`Creating subscription ${subscriptionName}`);

    const enhancedExpression = exclusionExpressions?.length
      ? ["allof", subscription.expression, ...exclusionExpressions]
      : subscription.expression;
    this.logger.debug(
      exclusionExpressions?.length
        ? `Applied ${exclusionExpressions.length} exclusion expressions`
        : "No exclusion expressions provided, using original expression",
    );

    const enhancedSubscription = {
      ...subscription,
      expression: enhancedExpression,
      ...(this.clock ? { since: this.clock } : {}),
    };

    this.logger.debug(`Subscription expression: ${JSON.stringify(enhancedExpression)}`);
    if (this.clock) {
      this.logger.debug(`Using clock for incremental updates: ${this.clock}`);
    } else {
      this.logger.debug("No clock available, will receive initial full sync");
    }

    return new Promise((resolve, reject) => {
      const handler = (data: unknown) => {
        const eventStr = JSON.stringify(data);
        this.logger.debug(`[HANDLER-${subscriptionName}] Watchman event: ${eventStr}`);

        const resp = data as {
          subscription: string;
          files?: Array<{
            name: string;
            exists: boolean;
            new?: boolean;
            size?: number;
            mode?: number;
          }>;
          state?: string;
          is_fresh_instance?: boolean;
          clock?: string;
          unilateral?: boolean;
        };

        if (resp.subscription === subscriptionName) {
          this.logger.info(`[MATCH] Subscription ${subscriptionName} matched!`);

          this.logger.info(
            `  unilateral: ${resp.unilateral}, is_fresh: ${resp.is_fresh_instance}, state: ${resp.state}, files: ${resp.files?.length || 0}`,
          );

          if (resp.clock) {
            this.clock = resp.clock;
            this.logger.debug(`Updated clock to: ${this.clock}`);
          }

          if (resp.state) {
            this.logger.info(`  State change: ${resp.state}`);
            return;
          }

          if (!resp.files || resp.files.length === 0) {
            this.logger.info(`  No files in event`);
            return;
          }

          const changes = resp.files.map((file) => ({
            name: file.name,
            exists: file.exists,
            type: file.new ? "new" : undefined,
          }));

          this.logger.info(`  Processing ${changes.length} file changes`);
          callback(changes);
        } else {
          this.logger.info(
            `[SKIP] Event for different subscription: ${resp.subscription} (wanted: ${subscriptionName})`,
          );
        }
      };

      this.logger.debug(`Registering handler for subscription: ${subscriptionName}`);
      this.client.on("subscription", handler);

      const command = ["subscribe", this.watchRoot, subscriptionName, enhancedSubscription];
      this.logger.debug(`Sending subscribe command: ${JSON.stringify(command)}`);
      this.client.command(command, (error: Error | null, resp?: unknown) => {
        if (error) {
          this.logger.error(`Subscription creation failed: ${error.message}`);
          this.client.removeListener("subscription", handler);
          reject(new Error(`Failed to create subscription: ${error.message}`));
          return;
        }

        this.logger.debug(`Subscription response: ${JSON.stringify(resp)}`);
        const previousHandler = this.subscriptionHandlers.get(subscriptionName);
        if (previousHandler) this.client.removeListener("subscription", previousHandler);
        this.subscriptionHandlers.set(subscriptionName, handler);
        this.logger.info(`Subscription created: ${subscriptionName}`);
        this.logger.debug(
          `Active subscriptions: ${Array.from(this.subscriptionHandlers.keys()).join(", ")}`,
        );
        resolve();
      });
    });
  }

  async unsubscribe(subscriptionName: string): Promise<void> {
    if (!this.subscriptionHandlers.has(subscriptionName) || !this.watchRoot) {
      return;
    }

    return new Promise((resolve) => {
      this.client.command(
        ["unsubscribe", this.watchRoot, subscriptionName],
        (error: Error | null) => {
          if (error) {
            this.logger.warn(`Failed to unsubscribe ${subscriptionName}: ${error.message}`);
          }
          const handler = this.subscriptionHandlers.get(subscriptionName);
          if (handler) this.client.removeListener("subscription", handler);
          this.subscriptionHandlers.delete(subscriptionName);
          resolve();
        },
      );
    });
  }

  async disconnect(): Promise<void> {
    for (const subscriptionName of this.subscriptionHandlers.keys()) {
      await this.unsubscribe(subscriptionName);
    }

    if (this.watchRoot) {
      await new Promise<void>((resolve) => {
        this.client.command(["watch-del", this.watchRoot], () => {
          resolve();
        });
      });
    }

    this.disconnecting = true;
    this.watchRoot = undefined;
    await this.client.end();
  }

  isConnected(): boolean {
    return this.watchRoot !== undefined;
  }
}
