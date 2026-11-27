/**
 * One script engine per device. Held from the moment a run is accepted until it finishes,
 * including time spent waiting for a queue slot, so a task and a script-editor test cannot
 * both start an engine on the same device.
 */
export class DeviceRuns {
  private readonly held = new Set<string>()

  /** Returns false when this device already has a run. */
  claim(serial: string): boolean {
    if (this.held.has(serial)) return false
    this.held.add(serial)
    return true
  }

  release(serial: string): void {
    this.held.delete(serial)
  }
}
