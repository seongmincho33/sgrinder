import { useEffect, useLayoutEffect, useRef } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { tx } from '@/shared/i18n'
import { registerChart } from '@/shared/screen'

export interface ChartSeries {
  label: string
  /** Name of a CSS variable (--series-1) or a color */
  color: string
  dash?: number[]
  fill?: boolean
}

export interface TimeSeriesChartProps {
  /** [x, y1, y2 …]. Values may be appended to the same array. */
  data: number[][]
  /** Number that tells that data changed. The chart redraws only when it changes. */
  version: number
  series: ChartSeries[]
  height?: number
  /** Format of y values */
  formatY?: (v: number) => string
  /** Format of x values (elapsed seconds) */
  formatX?: (v: number) => string
  /** Charts with the same key move their cursors together. */
  syncKey?: string
  yMin?: number
  /** Whole-number ticks, for values such as counts */
  integer?: boolean
  /** Name the AI assistant uses to point at a stretch (shared/screen) */
  'data-ui'?: string
}

const INT_INCRS = Array.from({ length: 30 }, (_, i) => [1, 2, 5].map((m) => m * 10 ** Math.floor(i / 3)))
  .flat()
  .filter((v, i, a) => a.indexOf(v) === i)

/** The x axis is elapsed seconds. Use only steps that suit clock labels (0:05, 1:00), so that no label repeats */
const CLOCK_INCRS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400]

const cssVar = (el: Element, v: string) =>
  v.startsWith('--') ? getComputedStyle(el).getPropertyValue(v).trim() || '#888' : v

/**
 * Wrapper for uPlot (canvas). Kept apart from React rendering: new data calls setData only once per
 * requestAnimationFrame. However many updates arrive per second, it draws once per frame.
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

  // Create the chart: only when the series or the theme change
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
        // Wide enough to be seen when there is only one point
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

  // Update the data: at most once per frame
  const raf = useRef(0)
  useEffect(() => {
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => {
      const u = plot.current
      if (!u) return
      // Keep the range if the user zoomed in by dragging (a double click goes back to the full view)
      u.setData(latest.current.data as uPlot.AlignedData, !zoomed.current)
      // Show the last value in the legend while the mouse is outside the chart
      const n = latest.current.data[0]?.length ?? 0
      if (n > 0 && (u.cursor.left == null || u.cursor.left < 0)) u.setLegend({ idx: n - 1 })
    })
    return () => cancelAnimationFrame(raf.current)
  }, [version, data])

  return <div ref={host} className="chart" data-ui={ui} />
}
