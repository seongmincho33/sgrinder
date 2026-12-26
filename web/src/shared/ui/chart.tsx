import { useEffect, useLayoutEffect, useRef } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { tx } from '@/shared/i18n'
import { registerChart } from '@/shared/screen'

export interface ChartSeries {
  label: string
  /** CSS 변수 이름(--series-1) 또는 색 값 */
  color: string
  dash?: number[]
  fill?: boolean
}

export interface TimeSeriesChartProps {
  /** [x, y1, y2 …]. 같은 배열에 값을 덧붙여도 됩니다. */
  data: number[][]
  /** data 가 바뀌었음을 알리는 숫자. 바뀔 때만 다시 그립니다. */
  version: number
  series: ChartSeries[]
  height?: number
  /** y 축 값 표기 */
  formatY?: (v: number) => string
  /** x 값(경과 초) 표기 */
  formatX?: (v: number) => string
  /** 같은 키를 쓰는 차트끼리 커서가 함께 움직입니다. */
  syncKey?: string
  yMin?: number
  /** 개수처럼 정수만 의미 있는 값이면 눈금도 정수로 */
  integer?: boolean
  /** AI 도우미가 구간을 짚을 때 쓰는 이름 (shared/screen) */
  'data-ui'?: string
}

const INT_INCRS = Array.from({ length: 30 }, (_, i) => [1, 2, 5].map((m) => m * 10 ** Math.floor(i / 3)))
  .flat()
  .filter((v, i, a) => a.indexOf(v) === i)

/** x 축은 경과 초. 시계 표기(0:05, 1:00)에 맞는 간격만 써서 같은 라벨이 겹치지 않게 함 */
const CLOCK_INCRS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400]

const cssVar = (el: Element, v: string) =>
  v.startsWith('--') ? getComputedStyle(el).getPropertyValue(v).trim() || '#888' : v

/**
 * uPlot(캔버스) 래퍼. React 렌더링과 분리해서, 새 데이터는 requestAnimationFrame 에
 * 한 번만 setData 합니다. 그래서 초당 몇 번 갱신이 오든 프레임당 한 번만 그립니다.
 */
export function TimeSeriesChart({
  data,
  version,
  series,
  height = 220,
  formatY = (v) => String(v),
  formatX = (v) => String(v),
  syncKey,
  yMin = 0,
  integer,
  'data-ui': ui,
}: TimeSeriesChartProps) {
  const host = useRef<HTMLDivElement>(null)
  const plot = useRef<uPlot | null>(null)
  const latest = useRef({ data, formatY, formatX })
  useLayoutEffect(() => {
    latest.current = { data, formatY, formatX }
  })
  const zoomed = useRef(false)
  const seriesKey = JSON.stringify(series)

  // 차트 생성: 시리즈 구성이나 테마가 바뀔 때만
  useEffect(() => {
    const el = host.current
    if (!el) return
    let u: uPlot | null = null

    const build = () => {
      u?.destroy()
      const axisColor = cssVar(el, '--text-2')
      const grid = cssVar(el, '--grid')
      const axis = {
        stroke: axisColor,
        grid: { stroke: grid, width: 1 },
        ticks: { stroke: grid, width: 1, size: 4 },
        font: '11px system-ui, sans-serif',
      }
      const opts: uPlot.Options = {
        width: Math.max(100, el.clientWidth),
        height,
        legend: { live: true },
        hooks: {
          setScale: [
            (u, key) => {
              if (key !== 'x') return
              const xs = u.data[0]
              const { min, max } = u.scales.x
              zoomed.current =
                xs.length > 1 && min != null && max != null && (min > xs[0] || max < xs[xs.length - 1])
            },
          ],
        },
        cursor: {
          sync: syncKey ? { key: syncKey } : undefined,
          points: { size: 8 },
          drag: { x: true, y: false },
        },
        scales: {
          x: { time: false },
          y: { range: (_u, _min, max) => [yMin, max > yMin ? max * 1.1 : yMin + 1] },
        },
        axes: [
          { ...axis, incrs: CLOCK_INCRS, space: 56, values: (_u, ticks) => ticks.map((t) => latest.current.formatX(t)) },
          { ...axis, size: (_u: uPlot, values: string[]) => 16 + 6.5 * Math.max(4, ...(values ?? []).map((v) => v.length)), incrs: integer ? INT_INCRS : undefined, values: (_u, ticks) => ticks.map((t) => latest.current.formatY(t)) },
        ],
        series: [
          { label: tx('common.elapsed'), value: (_u, v) => (v == null ? '-' : latest.current.formatX(v)) },
          ...series.map((s) => {
            const c = cssVar(el, s.color)
            return {
              label: s.label,
              stroke: c,
              width: 2,
              dash: s.dash,
              fill: s.fill ? `color-mix(in oklab, ${c} 14%, transparent)` : undefined,
              points: { show: false },
              spanGaps: true,
              value: (_u: uPlot, v: number | null) => (v == null ? '-' : latest.current.formatY(v)),
            }
          }),
        ],
      }
      u = new uPlot(opts, latest.current.data as uPlot.AlignedData, el)
      plot.current = u
    }
    build()
    registerChart(el, {
      series: series.map((s) => s.label),
      data: () => latest.current.data,
      formatX: (v) => latest.current.formatX(v),
      formatY: (v) => latest.current.formatY(v),
      reveal: (from, to) => {
        const { min, max } = u!.scales.x
        const xs = latest.current.data[0]
        if (min != null && max != null && (from < min || to > max)) u!.setScale('x', { min: xs[0], max: xs[xs.length - 1] })
      },
      rect: (from, to) => {
        if (!u) return null
        const o = u.over.getBoundingClientRect()
        const at = (v: number) => Math.max(0, Math.min(o.width, u!.valToPos(v, 'x')))
        const [a, b] = [at(from), at(to)]
        // 한 점이면 눈에 보일 만큼은 넓게
        const pad = Math.max(0, (12 - (b - a)) / 2)
        return { left: o.left + a - pad, top: o.top, width: b - a + pad * 2, height: o.height }
      },
    })

    const ro = new ResizeObserver(() => {
      if (u && el.clientWidth > 0 && Math.abs(u.width - el.clientWidth) > 1) {
        u.setSize({ width: el.clientWidth, height })
      }
    })
    ro.observe(el)
    const mq = matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', build)
    return () => {
      ro.disconnect()
      mq.removeEventListener('change', build)
      u?.destroy()
      plot.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesKey, height, syncKey, yMin, integer])

  // 데이터 갱신: 프레임당 최대 한 번
  const raf = useRef(0)
  useEffect(() => {
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => {
      const u = plot.current
      if (!u) return
      // 사용자가 드래그로 확대해 둔 상태면 범위를 유지 (더블클릭하면 전체 보기로 돌아감)
      u.setData(latest.current.data as uPlot.AlignedData, !zoomed.current)
      // 마우스가 차트 밖이면 범례에 마지막 값을 보여줌
      const n = latest.current.data[0]?.length ?? 0
      if (n > 0 && (u.cursor.left == null || u.cursor.left < 0)) u.setLegend({ idx: n - 1 })
    })
    return () => cancelAnimationFrame(raf.current)
  }, [version, data])

  return <div ref={host} className="chart" data-ui={ui} />
}
