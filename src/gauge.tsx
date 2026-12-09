/** The speed gauge — an SVG arc like speedtest.net's car gauge — and
 * the big button that starts a test. The whole gauge is the button.
 *
 * Scale: the tick values (0, 5, 10, 50, 100, 250, 500, 750, 1k) are
 * spaced evenly around the dial, 30° apart, and the needle angle
 * interpolates linearly between neighbouring ticks — so the needle
 * always points exactly at its label. A pure log scale bunched the
 * high ticks together (500/750/1k within ~24°) and the low ones
 * behind the centre number. The mapping is a pure function
 * (gaugeAngle) so it stays unit-testable.
 */

import { Fragment, h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { formatMbps } from './format'
import type { TestPhase } from './speedtest'

export const GAUGE_MAX_MBPS = 1000
/** Arc start/end in degrees, 0° = 3 o'clock, clockwise. 240° sweep. */
export const ARC_START = 150
export const ARC_SWEEP = 240

/** Tick marks on the dial, evenly spaced around the arc. */
export const GAUGE_TICKS = [0, 5, 10, 50, 100, 250, 500, 750, 1000]

/** Needle angle for a throughput, in degrees: linear interpolation
 * between neighbouring evenly-spaced ticks. */
export function gaugeAngle(mbps: number, max = GAUGE_MAX_MBPS): number {
	const clamped = Math.max(0, Math.min(mbps, max))
	const step = ARC_SWEEP / (GAUGE_TICKS.length - 1)
	for (let i = 0; i < GAUGE_TICKS.length - 1; i++) {
		const lo = GAUGE_TICKS[i]
		const hi = GAUGE_TICKS[i + 1]
		if (clamped <= hi) {
			return ARC_START + (i + (clamped - lo) / (hi - lo)) * step
		}
	}
	return ARC_START + ARC_SWEEP
}

export function gaugeTickLabel(value: number): string {
	return value >= 1000 ? '1k' : String(value)
}

function polar(cx: number, cy: number, radius: number, angleDeg: number) {
	const angle = (angleDeg * Math.PI) / 180
	return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
}

function arcPath(
	cx: number,
	cy: number,
	radius: number,
	startDeg: number,
	endDeg: number
): string {
	const start = polar(cx, cy, radius, startDeg)
	const end = polar(cx, cy, radius, endDeg)
	const largeArc = endDeg - startDeg > 180 ? 1 : 0
	return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y}`
}

/** One frame of needle smoothing: exponential approach to the
 * target, so irregular measurement samples become a smooth sweep
 * instead of a jagged jump per sample. Frame-rate independent. */
export function smoothStep(
	current: number,
	target: number,
	dtMs: number,
	tauMs = 250
): number {
	return current + (target - current) * (1 - Math.exp(-dtMs / tauMs))
}

const PHASE_LABEL: Record<TestPhase, string> = {
	locating: 'Finding a server…',
	download: 'Download',
	upload: 'Upload',
}

interface GaugeProps {
	valueMbps: number | null
	phase: TestPhase | null
	running: boolean
	/** No connection: the dial dims, the button disables, and the
	 * readout says there is nothing to test. */
	offline?: boolean
	onStart: () => void
}

export function Gauge({
	valueMbps,
	phase,
	running,
	offline = false,
	onStart,
}: GaugeProps) {
	const cx = 160
	const cy = 160
	const radius = 120

	// The needle (and arc, number, tick highlighting) shows a smoothed
	// value that eases toward each measurement sample, so the sweep
	// is smooth even though samples arrive irregularly.
	const [displayed, setDisplayed] = useState<number | null>(valueMbps)
	const displayedRef = useRef(displayed)
	const targetRef = useRef(valueMbps)
	const rafRef = useRef<number | null>(null)

	useEffect(() => {
		targetRef.current = valueMbps
		if (valueMbps === null) {
			displayedRef.current = null
			setDisplayed(null)
			return
		}
		const reducedMotion =
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(prefers-reduced-motion: reduce)').matches
		if (reducedMotion) {
			displayedRef.current = valueMbps
			setDisplayed(valueMbps)
			return
		}
		if (displayedRef.current === null) {
			displayedRef.current = 0
			setDisplayed(0)
		}
		if (rafRef.current !== null) return
		let last = performance.now()
		const tick = (now: number) => {
			const dt = now - last
			last = now
			const target = targetRef.current
			const current = displayedRef.current
			if (target === null || current === null) {
				rafRef.current = null
				return
			}
			const next = smoothStep(current, target, dt)
			if (Math.abs(target - next) < 0.05) {
				displayedRef.current = target
				setDisplayed(target)
				rafRef.current = null
				return
			}
			displayedRef.current = next
			setDisplayed(next)
			rafRef.current = requestAnimationFrame(tick)
		}
		rafRef.current = requestAnimationFrame(tick)
	}, [valueMbps])

	useEffect(
		() => () => {
			if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
		},
		[]
	)

	const angle = displayed === null ? ARC_START : gaugeAngle(displayed)
	// The needle stops short of the tick labels (at radius - 32) so
	// its tip never crosses the number it's pointing at.
	const needle = polar(cx, cy, radius - 46, angle)
	const shownValue = displayed === null ? '—' : formatMbps(displayed)

	return (
		<Fragment>
			<button
				type="button"
				class={offline ? 'gauge-button gauge-offline' : 'gauge-button'}
				onClick={onStart}
				disabled={running || offline}
				aria-label={
					offline
						? 'Offline — no connection to test'
						: running
							? 'Speed test running'
							: 'Start speed test — tap the gauge'
				}
			>
				<svg
					class="gauge"
					viewBox="0 0 320 320"
					role="img"
					aria-label={
						valueMbps === null
							? 'Speed gauge, no test yet'
							: `Speed gauge, ${formatMbps(valueMbps)} megabits per second`
					}
				>
					<defs>
						<linearGradient
							id="gauge-gradient-download"
							gradientUnits="userSpaceOnUse"
							x1="56"
							y1="220"
							x2="264"
							y2="220"
						>
							<stop offset="0%" stop-color="#38bdf8" />
							<stop offset="50%" stop-color="#2dd4bf" />
							<stop offset="100%" stop-color="#4ade80" />
						</linearGradient>
						<linearGradient
							id="gauge-gradient-upload"
							gradientUnits="userSpaceOnUse"
							x1="56"
							y1="220"
							x2="264"
							y2="220"
						>
							<stop offset="0%" stop-color="#f59e0b" />
							<stop offset="50%" stop-color="#f97316" />
							<stop offset="100%" stop-color="#ef4444" />
						</linearGradient>
					</defs>
					<path
						d={arcPath(cx, cy, radius, ARC_START, ARC_START + ARC_SWEEP)}
						class="gauge-track"
						fill="none"
					/>
					{GAUGE_TICKS.map((tick) => {
						const pos = polar(cx, cy, radius - 32, gaugeAngle(tick))
						const passed = displayed !== null && tick <= displayed
						return (
							<text
								key={tick}
								x={pos.x}
								y={pos.y}
								text-anchor="middle"
								dominant-baseline="central"
								class={passed ? 'gauge-tick gauge-tick-passed' : 'gauge-tick'}
							>
								{gaugeTickLabel(tick)}
							</text>
						)
					})}
					{displayed !== null && (
						<path
							d={arcPath(cx, cy, radius, ARC_START, angle)}
							class="gauge-value"
							stroke={
								phase === 'upload'
									? 'url(#gauge-gradient-upload)'
									: 'url(#gauge-gradient-download)'
							}
							fill="none"
						/>
					)}
					<line
						x1={cx}
						y1={cy}
						x2={needle.x}
						y2={needle.y}
						class="gauge-needle"
					/>
					<circle cx={cx} cy={cy} r="10" class="gauge-hub" />
				</svg>
			</button>
			{/* The readout lives below the dial, not in its centre —
			 * the needle sweeping across the number made it hard to
			 * read, and there is plenty of empty space under the
			 * gauge. */}
			<div class="readout">
				<div>
					<span
						class={
							displayed === null
								? 'readout-number readout-idle'
								: 'readout-number'
						}
					>
						{shownValue}
					</span>
					<span class="readout-unit">Mbps</span>
				</div>
				<div class="readout-phase">
					{offline
						? "You're offline — no connection to test"
						: running && phase
							? PHASE_LABEL[phase]
							: 'Tap to start'}
				</div>
			</div>
		</Fragment>
	)
}
