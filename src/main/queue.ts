/** Runs async jobs with a bounded concurrency; the rest wait in FIFO order. */
export class TaskQueue {
  private running = 0
  private readonly waiting: (() => void)[] = []

  private readonly concurrency: number

  constructor(concurrency: number) {
    this.concurrency = concurrency
  }

  get pending(): number {
    return this.waiting.length
  }

  get active(): number {
    return this.running
  }

  add<T>(job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = (): void => {
        this.running++
        job()
          .then(resolve, reject)
          .finally(() => {
            this.running--
            this.waiting.shift()?.()
          })
      }
      if (this.running < this.concurrency) {
        run()
      } else {
        this.waiting.push(run)
      }
    })
  }
}
