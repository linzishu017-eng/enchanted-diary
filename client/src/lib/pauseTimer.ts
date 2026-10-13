export interface PauseTimerOptions {
  /** Read each time the timer is armed, so a changed setting applies to the next pause. */
  delayMs(): number;
  enabled(): boolean;
  /** True while a pen or finger is on the page; the timer then never fires. */
  isWriting(): boolean;
  onFire(): void;
  /** Called with true when a countdown starts and false when it ends, fires or is cancelled. */
  onPendingChange?(pending: boolean): void;
}

/**
 * Pause-to-submit: armed when a stroke ends, cancelled when the next one starts. Only the most
 * recent countdown can fire, so resuming writing always restarts the wait from zero.
 */
export function createPauseTimer(options: PauseTimerOptions) {
  let handle: ReturnType<typeof setTimeout> | undefined;

  const settle = () => {
    if (handle === undefined) return;
    clearTimeout(handle);
    handle = undefined;
    options.onPendingChange?.(false);
  };

  return {
    arm() {
      settle();
      if (!options.enabled()) return;
      const timer = setTimeout(() => {
        if (handle !== timer) return;
        handle = undefined;
        options.onPendingChange?.(false);
        if (options.isWriting()) return;
        options.onFire();
      }, options.delayMs());
      handle = timer;
      options.onPendingChange?.(true);
    },
    cancel: settle,
    get pending() {
      return handle !== undefined;
    },
  };
}
