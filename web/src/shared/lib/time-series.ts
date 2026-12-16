/**
 * 열(column) 단위로 쌓는 시계열. uPlot 이 그대로 받는 형태([x, y1, y2 …])라
 * 새 점이 와도 배열을 복사하지 않습니다. 몇 시간짜리 1초 데이터(수만 점)도 가볍습니다.
 */
export class TimeSeries<K extends string> {
  readonly x: number[] = []
  readonly cols: Record<K, number[]>
  /** 값이 바뀔 때마다 증가. 화면은 이 숫자만 보고 다시 그릴지 정합니다. */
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
    // 재접속 등으로 같은 시점이 다시 오면 덮어씁니다.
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

  /** uPlot 데이터: [x, ...선택한 열] */
  aligned(keys: readonly K[]): number[][] {
    return [this.x, ...keys.map((k) => this.cols[k])]
  }
}
