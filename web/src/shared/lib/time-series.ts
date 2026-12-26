/**
 * Time series stored by column. It is in the form uPlot takes ([x, y1, y2 …]),
 * so arrays are not copied when a new point arrives. Hours of one-second data (tens of thousands of points) stay light.
 */
export class TimeSeries<K extends string> {
  readonly x: number[] = []
  readonly cols: Record<K, number[]>
  /** Goes up whenever a value changes. Screens look only at this number to decide whether to redraw. */
  version = 0
  private readonly keys: readonly K[]

  constructor(keys: readonly K[]) {
    this.keys = keys
    this.cols = Object.fromEntries(keys.map((k) => [k, [] as number[]])) as Record<K, number[]>
  }

  get length() {
    return this.x.length
  }

  push(x: number, row: Record<K, number>) {
    // If the same moment arrives again, after a reconnect for example, overwrite it.
    const last = this.x.length - 1
    if (last >= 0 && x <= this.x[last]) {
      const i = this.x.lastIndexOf(x)
      if (i >= 0) {
        for (const k of this.keys) this.cols[k][i] = row[k]
        this.version++
        return
      }
    }
    this.x.push(x)
    for (const k of this.keys) this.cols[k].push(row[k])
    this.version++
  }

  reset() {
    this.x.length = 0
    for (const k of this.keys) this.cols[k].length = 0
    this.version++
  }

  /** uPlot data: [x, ...chosen columns] */
  aligned(keys: readonly K[]): number[][] {
    return [this.x, ...keys.map((k) => this.cols[k])]
  }
}
