/** Runs async jobs with a bounded concurrency; the rest wait in FIFO order. */
export class TaskQueue {
  private running = 0
  private readonly waiting: (() => void)[] = []

  private limit: number

  constructor(concurrency: number) {
    this.limit = concurrency
  }

  /** The most jobs that run at the same time. */
  get concurrency(): number {
    return this.limit
  }

  get pending(): number {
    return this.waiting.length
  }

  get active(): number {
    return this.running
  }

  /**
   * Changes the limit. A higher limit starts waiting jobs at once; a lower one lets the running jobs finish
   * and starts no new job until fewer than `concurrency` are running.
   */
  setConcurrency(concurrency: number): void {
    this.limit = concurrency
    this.drain()
  }

  add<T>(job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = (): void => {
        this.running++
        job()
          .then(resolve, reject)
          .finally(() => {
            this.running--
            this.drain()
          })
      }
      if (this.running < this.limit) {
        run()
      } else {
        this.waiting.push(run)
      }
    })
  }

  private drain(): void {
    while (this.running < this.limit && this.waiting.length) this.waiting.shift()?.()
  }
}
