import { appendFileSync } from "node:fs";
import {
  type Component,
  Container,
  Markdown,
  type MarkdownTheme,
  ProcessTerminal,
  Spacer,
  Text,
} from "@earendil-works/pi-tui";

import type { Logger } from "../logger.js";
import { cycleChannelIndex, DEFAULT_LOG_CHANNEL } from "../utils/log-channels.js";
import { filterTestLogs, formatLogs, LOG_OVERHEAD_LINES } from "./log-utils.js";
import type { StatusPanelController } from "./panel-controller.js";
import {
  getDefaultSummaryMode,
  getRowSummaries,
  getSummaryModes,
  hasSummaryRow,
  resolveSummaryMode,
  getLogChannels,
  getSelectedChannel,
  syncLogChannelState,
} from "./panel-state.js";
import {
  colors,
  formatAiSummary,
  formatDirtyFiles,
  formatFooter,
  formatHeader,
  formatTargets,
  splitStatusScripts,
} from "./render-utils.js";
import { buildTargetRows, type TargetRow } from "./target-tree.js";
import { createPanelTui, getPanelLogDirectory, preparePanelLogs } from "./terminal.js";
import { limitSummaryLines } from "./text-utils.js";
import type { PanelSnapshot, TargetPanelEntry } from "./types.js";
import { buildPanelViewState, type PanelViewState } from "./view-state.js";

const LOG_FETCH_LIMIT = 40;
const BANNER_MS = 15_000;
const SUMMARY_FRACTION = 0.5; // summary gets half of remaining lines when selected

class PanelView extends Container {
  private readonly header = new Text("", 0, 0);
  private readonly targets = new Text("", 0, 0);
  private readonly globalScripts = new Text("", 0, 0);
  private readonly dirtyFiles = new Text("", 0, 0);
  private readonly aiHeader = new Text("", 0, 0);
  private readonly aiMarkdown = new Markdown("", 0, 0, getPanelMarkdownTheme(), {
    color: colors.text,
  });
  private readonly logs = new Text("", 0, 0);
  private readonly footer = new Text("", 0, 0);

  constructor() {
    super();
    this.addChild(this.header);
    this.addChild(new Spacer(1));
    this.addChild(this.targets);
    this.addChild(this.globalScripts);
    this.addChild(this.dirtyFiles);
    this.addChild(this.aiHeader);
    this.addChild(this.aiMarkdown);
    this.addChild(this.logs);
    this.addChild(this.footer);
  }

  public update(state: PanelViewState): void {
    const { snapshot } = state;
    const { scriptsByTarget, globalScripts } = splitStatusScripts(snapshot.statusScripts ?? []);
    const rowStart = state.rows.length + (state.summaryRowLabel ? 1 : 0);
    const rowSummaries = state.rowSummaries.map((row, idx) => ({
      ...row,
      selected: state.selectedRowIndex === rowStart + idx,
    }));
    this.header.setText(formatHeader(snapshot, state.width));
    this.targets.setText(
      formatTargets(
        state.rows,
        state.selectedRowIndex,
        scriptsByTarget,
        state.width,
        state.summaryRowLabel
          ? { label: state.summaryRowLabel, selected: state.summarySelected }
          : undefined,
        rowSummaries,
        state.summaryModes,
        state.summarySelected ? state.activeSummaryKey : undefined,
        snapshot,
        globalScripts,
      ),
    );
    const scriptBannerText = state.scriptBanner
      ? `${colors.failure("Script")} ${state.scriptBanner}`
      : "";
    this.globalScripts.setText(scriptBannerText);
    const showSummary = state.summarySelected || Boolean(state.customSummary);
    if (showSummary) {
      const summaryDivider = colors.line("─".repeat(Math.max(4, state.width)));
      const summaryLimit = Math.max(1, Math.floor(state.logLimit * SUMMARY_FRACTION));
      if (state.customSummary) {
        const headerText = colors.header(`\n${state.customSummary.label}:`);
        this.aiHeader.setText(`${headerText}\n${summaryDivider}`);
        const body = state.customSummary.lines.join("\n").trim();
        const maxSummaryLines =
          state.logLimit > 0
            ? Math.max(state.logLimit, state.customSummary.maxLines ?? 50)
            : (state.customSummary.maxLines ?? 50);
        const limitedBody = limitSummaryLines(body || colors.muted("No output"), maxSummaryLines);
        this.dirtyFiles.setText("");
        this.aiMarkdown.setText(limitedBody);
      } else if (state.summaryMode === "ai") {
        const aiSummary = formatAiSummary(snapshot.git.summary ?? []);
        if (aiSummary && aiSummary.body.trim().length > 0) {
          this.dirtyFiles.setText("");
          const headerText = aiSummary.header ?? colors.header("AI Summary of changed files:");
          this.aiHeader.setText(`\n${headerText}\n${summaryDivider}`);
          const limitedBody = limitSummaryLines(aiSummary.body.trim(), summaryLimit);
          this.aiMarkdown.setText(limitedBody);
        } else {
          const limitedDirty = limitSummaryLines(
            formatDirtyFiles(snapshot, state.width),
            summaryLimit,
          );
          this.dirtyFiles.setText(limitedDirty);
          this.aiHeader.setText("");
          this.aiMarkdown.setText("");
        }
      } else {
        const limitedDirty = limitSummaryLines(
          formatDirtyFiles(snapshot, state.width),
          summaryLimit,
        );
        const dirtyBody = limitedDirty.trim().length > 0 ? limitedDirty : colors.muted("Git clean");
        this.aiHeader.setText(`${colors.header("\nGit dirty files:")}\n${summaryDivider}`);
        this.dirtyFiles.setText(`${dirtyBody}\n${summaryDivider}`);
        this.aiMarkdown.setText("");
      }
    } else {
      this.dirtyFiles.setText("");
      this.aiHeader.setText("");
      this.aiMarkdown.setText("");
    }
    if (state.shouldShowLogs) {
      const entry = state.rows[state.selectedRowIndex]?.target;
      const logText = formatLogs(
        entry,
        state.logChannel,
        state.logLines,
        state.width,
        state.logLimit,
        state.logViewMode,
        state.logBanner,
      );
      this.logs.setText(logText);
    } else {
      this.logs.setText("");
    }
    this.footer.setText(formatFooter(state.controlsLine, state.width));
  }
}

class InputBridge implements Component {
  constructor(private readonly handler: (input: string) => void) {}

  render(_width: number): string[] {
    return [];
  }

  invalidate(): void {
    // no cached state to clear
  }

  handleInput(data: string): void {
    this.handler(data);
  }
}

interface PanelAppOptions {
  controller: StatusPanelController;
  logger: Logger;
}

export class PanelApp {
  private readonly controller: StatusPanelController;
  private readonly logger: Logger;
  private readonly terminal = new ProcessTerminal();
  private readonly logDirectory = getPanelLogDirectory();
  private readonly tui = createPanelTui(this.terminal, this.logDirectory);
  private readonly inputBridge = new InputBridge((input) => {
    this.handleInput(input);
  });
  private readonly view = new PanelView();
  private readonly debugInput = process.env.POLTERGEIST_INPUT_DEBUG === "1";
  private exitPromise?: Promise<void>;
  private exitResolver?: () => void;
  private unsubscribe?: () => void;
  private unsubscribeScripts?: () => void;
  private logTimer?: NodeJS.Timeout;
  private logBackoff?: NodeJS.Timeout;
  private lastActiveLogPoll = 0;
  private pendingLogRefresh?: Promise<void>;
  private disposed = false;
  private started = false;
  private resizeListenerAttached = false;
  private userNavigated = false;
  private scriptBanner?: {
    text: string;
    expires: number;
    durationMs: number;
    targets?: string[];
  };
  private bannerTimeout?: NodeJS.Timeout;
  // Left/right cycles through available log channels for the selected target.
  private logChannelIndex = new Map<string, number>();
  // If only a single channel exists, left/right toggles between all/test-filtered logs.
  private logViewMode: "all" | "tests" = "all";
  // Left/right while on summary toggles AI vs Git summary.
  private summaryMode: string = "ai";
  // Persist last manually selected summary mode when navigating.
  private lastManualSummaryMode: string | null = null;
  // Cache flattened rows per snapshot to avoid redundant tree builds.
  private cachedRowsVersion: number | null = null;
  private cachedRows: TargetRow[] = [];
  private unsubscribeLogs?: () => void;
  private lastHeaderText: string | null = null;
  private snapshot: PanelSnapshot;
  // Index within the flattened target list (tree order); may point to summary/custom rows.
  private selectedRowIndex: number;
  private logLines: string[] = [];
  private logChannelLabel: string = DEFAULT_LOG_CHANNEL;
  private readonly handleTerminalResize = () => {
    if (this.disposed) {
      return;
    }

    this.invalidateTuiCache();
    this.updateView();
  };

  constructor(options: PanelAppOptions) {
    this.controller = options.controller;
    this.logger = options.logger;
    this.snapshot = this.controller.getSnapshot();
    const initialRows = this.getRows();
    const preferred = this.snapshot.targets[this.snapshot.preferredIndex];
    this.selectedRowIndex = preferred
      ? Math.max(
          0,
          initialRows.findIndex((row) => row.target.name === preferred.name),
        )
      : 0;
    this.summaryMode = getDefaultSummaryMode(this.snapshot);
    this.logChannelIndex = syncLogChannelState(this.snapshot.targets, this.logChannelIndex);
    this.logChannelLabel = getSelectedChannel(
      this.logChannelIndex,
      initialRows[this.selectedRowIndex]?.target,
    );

    this.tui.addChild(this.view);
    // Input bridge never renders anything but receives all keyboard input.
    this.tui.addChild(this.inputBridge);
    this.tui.setFocus(this.inputBridge);
  }

  public start(): Promise<void> {
    if (this.exitPromise) {
      return this.exitPromise;
    }

    preparePanelLogs(this.logDirectory);

    this.exitPromise = new Promise((resolve) => {
      this.exitResolver = resolve;
    });

    this.updateView();

    this.unsubscribe = this.controller.onUpdate((snapshot) => {
      this.handleSnapshot(snapshot);
    });
    this.unsubscribeLogs = this.controller.onLogUpdate(() => {
      this.queueLogRefresh();
    });
    this.unsubscribeScripts = this.controller.onScriptEvent((event) => {
      const where = event.kind === "summary" ? `summary (${event.placement})` : "status";
      this.logger.warn(
        `[Panel] Script ${where} "${event.label}" exited ${event.exitCode ?? "null"}`,
      );
      const label =
        where === "status" && event.targets?.length
          ? `${event.label} [${event.targets.join(", ")}]`
          : event.label;
      this.scriptBanner = {
        text: `${label} exited ${event.exitCode ?? "null"}`,
        expires: Date.now() + BANNER_MS,
        durationMs: BANNER_MS,
        targets: event.targets,
      };
      if (this.bannerTimeout) {
        clearTimeout(this.bannerTimeout);
      }
      this.bannerTimeout = setTimeout(() => {
        if (this.scriptBanner && this.scriptBanner.expires <= Date.now()) {
          this.scriptBanner = undefined;
          this.updateView();
        }
      }, BANNER_MS);
      this.updateView();
    });

    this.tui.start();
    this.started = true;
    this.tui.requestRender();
    if (typeof process.stdout.on === "function") {
      process.stdout.on("resize", this.handleTerminalResize);
      this.resizeListenerAttached = true;
    }
    this.queueLogRefresh();
    this.updateLogPolling();

    return this.exitPromise;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribeLogs?.();
    this.unsubscribeScripts?.();
    this.unsubscribe = this.unsubscribeLogs = this.unsubscribeScripts = undefined;
    if (this.resizeListenerAttached && typeof process.stdout.off === "function") {
      process.stdout.off("resize", this.handleTerminalResize);
      this.resizeListenerAttached = false;
    }
    if (this.bannerTimeout) {
      clearTimeout(this.bannerTimeout);
      this.bannerTimeout = undefined;
    }
    if (this.logTimer) {
      clearInterval(this.logTimer);
      this.logTimer = undefined;
    }
    this.pendingLogRefresh = undefined;
    this.tui.stop();
    if (this.exitResolver) {
      this.exitResolver();
      this.exitResolver = undefined;
    }
  }

  private handleSnapshot(next: PanelSnapshot): void {
    this.snapshot = next;
    this.logChannelIndex = syncLogChannelState(next.targets, this.logChannelIndex);
    const ordered = this.getRows();
    const preferred = !this.userNavigated && next.targets[next.preferredIndex];
    const index = preferred ? ordered.findIndex((row) => row.target.name === preferred.name) : -1;
    this.selectedRowIndex =
      index >= 0 ? index : Math.min(this.selectedRowIndex, this.maxRowIndex(ordered));

    const selectedEntry = ordered[this.selectedRowIndex]?.target;
    this.logChannelLabel = getSelectedChannel(this.logChannelIndex, selectedEntry);
    const resolved = resolveSummaryMode(getSummaryModes(this.snapshot), this.summaryMode);
    this.summaryMode = this.lastManualSummaryMode ?? resolved;
    this.updateView();
    this.queueLogRefresh();
    this.updateLogPolling();
  }

  private handleInput(input: string): void {
    if (this.disposed || !input) return;

    if (this.debugInput) {
      const bytesHex = [...Buffer.from(input)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ");
      appendFileSync(
        "/tmp/poltergeist-panel-input.log",
        `[PanelInputDebug] ${new Date().toISOString()} bytes=${bytesHex} text=${JSON.stringify(input)}\n`,
      );
    }

    // Byte-by-byte handling (mirrors working pitui loop).
    for (let i = 0; i < input.length;) {
      const char = input[i];

      const lower = char.toLowerCase();
      if (lower === "q") {
        if (this.debugInput) {
          appendFileSync("/tmp/poltergeist-panel-input.log", "[PanelInputDebug] exit via q\n");
        }
        this.dispose();
        return;
      }
      if (lower === "p") {
        void this.controller.pause();
        i += 1;
        continue;
      }
      if (lower === "s") {
        // Start daemon if not running; otherwise stop it.
        if ((this.snapshot.summary?.running ?? 0) > 0) {
          void this.controller.stopDaemon();
        } else {
          void this.controller.startDaemon();
        }
        i += 1;
        continue;
      }
      if (lower === "r") {
        if (this.snapshot.paused) {
          void this.controller.resume().then(() => {
            // Optimistically reflect resume immediately so the header updates.
            this.snapshot = { ...this.snapshot, paused: false };
            this.updateView();
          });
        } else {
          void this.controller.forceRefresh();
        }
        i += 1;
        continue;
      }
      if (lower === "b") {
        this.setLogViewMode("all");
        i += 1;
        continue;
      }
      if (lower === "t") {
        this.setLogViewMode("tests");
        i += 1;
        continue;
      }
      if (lower === "d") {
        // Dismiss script banner manually.
        this.scriptBanner = undefined;
        this.updateView();
        i += 1;
        continue;
      }
      if (char === "\u0003") {
        if (this.debugInput) {
          appendFileSync("/tmp/poltergeist-panel-input.log", "[PanelInputDebug] exit via Ctrl+C\n");
        }
        this.dispose();
        return;
      }
      if (char === "\x1b" && input[i + 1] === "[") {
        const code = input[i + 2];
        if (code === "A") {
          this.moveSelection(-1);
          i += 3;
          continue;
        }
        if (code === "B") {
          this.moveSelection(1);
          i += 3;
          continue;
        }
        if (code === "C") {
          this.flipLogModeOrSummary("next");
          i += 3;
          continue;
        }
        if (code === "D") {
          this.flipLogModeOrSummary("prev");
          i += 3;
          continue;
        }
      }

      i += 1;
    }
  }

  private setLogViewMode(mode: "all" | "tests"): void {
    if (this.logViewMode === mode) return;
    this.logViewMode = mode;
    this.updateView();
    this.queueLogRefresh();
    this.updateLogPolling();
  }

  private moveSelection(delta: number): void {
    const ordered = this.getRows();
    const maxIndex = this.maxRowIndex(ordered);
    if (maxIndex === 0 && this.selectedRowIndex === 0) {
      return;
    }
    // Remember that the user moved manually so auto-selection (preferredIndex) won't override them.
    this.userNavigated = true;
    const nextIndex = Math.min(Math.max(this.selectedRowIndex + delta, 0), maxIndex);
    if (nextIndex === this.selectedRowIndex) {
      return;
    }
    this.selectedRowIndex = nextIndex;
    this.logViewMode = "all";
    this.logChannelLabel = getSelectedChannel(
      this.logChannelIndex,
      ordered[this.selectedRowIndex]?.target,
    );
    this.updateView();
    this.queueLogRefresh();
    this.updateLogPolling();
  }

  private maxRowIndex(rows: TargetRow[]): number {
    const total =
      rows.length + (hasSummaryRow(this.snapshot) ? 1 : 0) + getRowSummaries(this.snapshot).length;
    return Math.max(0, total - 1);
  }

  private getCurrentRowTarget(): TargetPanelEntry | undefined {
    return this.getRows()[this.selectedRowIndex]?.target;
  }

  private shouldAttachBannerToSelected(
    targets: string[] | undefined,
    entry: TargetPanelEntry | undefined,
  ): boolean {
    if (!entry) return false;
    if (!targets || targets.length === 0) return true;
    return targets.includes(entry.name);
  }

  private getRows(): TargetRow[] {
    const version = this.snapshot.lastUpdated ?? Number.NaN;
    if (this.cachedRowsVersion === version) {
      return this.cachedRows;
    }
    const rows = buildTargetRows(this.snapshot.targets);
    this.cachedRowsVersion = version;
    this.cachedRows = rows;
    return rows;
  }

  private updateView(): void {
    const width = this.terminal.columns || 80;
    const height = this.terminal.rows || 24;
    const entry = this.getCurrentRowTarget();
    const shouldShowLogs = Boolean(entry);
    const rows = this.getRows();
    const now = Date.now();
    if (this.scriptBanner && this.scriptBanner.expires <= now) this.scriptBanner = undefined;
    const banner = this.scriptBanner;
    const onLogs = banner && this.shouldAttachBannerToSelected(banner.targets, entry);

    const viewState = buildPanelViewState({
      snapshot: this.snapshot,
      rows,
      selectedRowIndex: this.selectedRowIndex,
      logLines: this.logLines,
      scriptBanner: banner && !onLogs ? formatBannerWithCountdown(banner, now) : undefined,
      logViewMode: this.logViewMode,
      summaryMode: this.summaryMode,
      logChannelLabel: this.logChannelLabel,
      logBanner: onLogs ? banner.text : undefined,
      width,
      height,
      shouldShowLogs,
      logOverheadLines: LOG_OVERHEAD_LINES,
    });

    const fittedViewState = this.clampToViewport(viewState, width, height);
    // Keep local state in sync with any clamped log lines so later renders don't overflow again.
    if (fittedViewState.logLines !== this.logLines) {
      this.logLines = fittedViewState.logLines;
    }
    this.summaryMode = fittedViewState.summaryMode;
    const headerText = formatHeader(fittedViewState.snapshot, fittedViewState.width);
    const rowsChanged = this.cachedRowsVersion !== fittedViewState.snapshot.lastUpdated;
    if (headerText !== this.lastHeaderText || rowsChanged) {
      // Force a full repaint from the top to avoid stacked frames when the header changes.
      this.terminal.clearScreen();
      this.invalidateTuiCache(true);
      this.lastHeaderText = headerText;
    }
    this.view.update(fittedViewState);
    if (this.started) {
      this.tui.requestRender();
    }
  }

  // TuiMainScreen diffs against the previous frame. Header repaints also reset the cursor.
  private invalidateTuiCache(resetCursor = false): void {
    Object.assign(this.tui, {
      previousWidth: -1,
      previousLines: [],
      ...(resetCursor && { cursorRow: 0 }),
    });
  }

  private queueLogRefresh(): void {
    if (this.pendingLogRefresh) {
      return;
    }
    this.pendingLogRefresh = (async () => {
      try {
        await this.refreshLogs();
      } finally {
        this.pendingLogRefresh = undefined;
      }
    })();
  }

  private async refreshLogs(): Promise<void> {
    const entry = this.getCurrentRowTarget();
    if (!entry) {
      this.logLines = [];
      this.logChannelLabel = DEFAULT_LOG_CHANNEL;
      this.updateView();
      return;
    }
    try {
      const channel = getSelectedChannel(this.logChannelIndex, entry);
      const lines = await this.controller.getLogLines(entry.name, channel, LOG_FETCH_LIMIT);
      this.logChannelLabel = channel;
      this.logLines = this.logViewMode === "tests" ? filterTestLogs(lines) : lines;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logLines = [`Failed to read log: ${message}`];
      this.logChannelLabel = DEFAULT_LOG_CHANNEL;
      this.logger.warn(`[Panel] Failed to read logs for ${entry.name}: ${message}`);
    }
    this.updateView();
  }

  private updateLogPolling(): void {
    const entry = this.getCurrentRowTarget();
    const active =
      entry?.status.lastBuild?.status === "building" || entry?.status.status === "building";
    if (active && !this.logTimer) {
      this.lastActiveLogPoll = Date.now();
      if (this.logBackoff) {
        clearTimeout(this.logBackoff);
        this.logBackoff = undefined;
      }
      this.logTimer = setInterval(() => {
        this.queueLogRefresh();
      }, 1000);
      return;
    }
    if (!active && this.logTimer) {
      clearInterval(this.logTimer);
      this.logTimer = undefined;
    }
    if (!active && !this.logTimer && !this.logBackoff) {
      const sinceActive = Date.now() - this.lastActiveLogPoll;
      const delay = sinceActive < 5000 ? 5000 : 0;
      if (delay > 0) {
        this.logBackoff = setTimeout(() => {
          this.logBackoff = undefined;
          this.queueLogRefresh();
        }, delay);
      }
    }
  }

  private flipLogModeOrSummary(direction: "next" | "prev"): void {
    const rows = buildTargetRows(this.snapshot.targets);
    const summaryIndex = hasSummaryRow(this.snapshot) ? rows.length : null;
    const viewingSummary = summaryIndex !== null && this.selectedRowIndex === summaryIndex;
    if (viewingSummary) {
      const modes = getSummaryModes(this.snapshot);
      if (modes.length === 0) {
        return;
      }
      const currentIdx = modes.findIndex((mode) => mode.key === this.summaryMode);
      const safeIdx = currentIdx === -1 ? 0 : currentIdx;
      const nextIdx =
        direction === "next"
          ? (safeIdx + 1) % modes.length
          : (safeIdx - 1 + modes.length) % modes.length;
      this.summaryMode = modes[nextIdx]?.key ?? modes[0].key;
      this.lastManualSummaryMode = this.summaryMode;
      this.updateView();
      return;
    }

    // Toggle logs when not on summary.
    const entry = this.getCurrentRowTarget();
    if (!entry) {
      return;
    }

    const channels = getLogChannels(entry);
    if (channels.length > 1) {
      const currentIdx = this.logChannelIndex.get(entry.name) ?? 0;
      const nextIdx = cycleChannelIndex(channels, currentIdx, direction);
      this.logChannelIndex.set(entry.name, nextIdx);
      this.logChannelLabel = channels[nextIdx];
      this.updateView();
    } else {
      // Single channel: keep legacy build/test filtering behaviour for users that expect it.
      const nextView = this.logViewMode === "all" ? "tests" : "all";
      this.logViewMode = nextView;
      this.updateView();
    }
    this.queueLogRefresh();
    this.updateLogPolling();
  }

  /**
   * Defensive viewport clamping: if the rendered view would exceed the terminal height
   * (causing scroll that pushes the header off-screen even in alt-buffer mode),
   * trim log lines until it fits. This keeps the header pinned and prevents duplicate
   * sections from appearing when the terminal scrolls.
   */
  private clampToViewport(
    viewState: PanelViewState,
    width: number,
    height: number,
  ): PanelViewState {
    // Fast path: render once; if it fits, keep as-is.
    this.view.update(viewState);
    let lines = this.view.render(width);
    if (lines.length <= height) {
      return viewState;
    }

    // If we overflow, progressively trim logs (the only expandable section)
    // until the rendered output fits in the viewport.
    let trimmedLogs = viewState.logLines;
    let logLimit = viewState.logLimit;
    const maxIterations = 3;
    for (let i = 0; i < maxIterations && lines.length > height && trimmedLogs.length > 0; i += 1) {
      const excess = lines.length - height;
      const targetLength = Math.max(0, trimmedLogs.length - excess - 1); // leave a small buffer
      trimmedLogs = trimmedLogs.slice(-targetLength);
      logLimit = Math.min(logLimit, trimmedLogs.length);

      const nextState: PanelViewState = {
        ...viewState,
        logLines: trimmedLogs,
        logLimit,
      };
      this.view.update(nextState);
      lines = this.view.render(width);
      if (lines.length <= height) {
        return nextState;
      }
    }

    // If trimming didn't help (e.g., no logs to trim), return the current best effort.
    return {
      ...viewState,
      logLines: trimmedLogs,
      logLimit,
    };
  }
}

function getPanelMarkdownTheme(): MarkdownTheme {
  return {
    heading: colors.header,
    link: colors.accent,
    linkUrl: colors.muted,
    code: colors.accent,
    codeBlock: colors.muted,
    codeBlockBorder: colors.line,
    quote: colors.muted,
    quoteBorder: colors.line,
    hr: colors.line,
    listBullet: colors.accent,
    bold: colors.header,
    italic: colors.muted,
    strikethrough: colors.muted,
    underline: colors.accent,
  };
}

function formatBannerWithCountdown(
  banner: { text: string; expires: number; durationMs: number },
  now: number,
): string {
  const remainingMs = Math.max(0, banner.expires - now);
  const remainingSec = Math.ceil(remainingMs / 1000);
  const fraction = Math.max(0, Math.min(1, remainingMs / banner.durationMs));
  const fading = fraction < 0.4;
  const base = banner.text;
  const display = fading ? colors.muted(`${base} (fading)`) : base;
  return `${display} (${remainingSec}s)`;
}
