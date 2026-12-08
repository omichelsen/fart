/** The speed gauge — an SVG arc like speedtest.net's car gauge — and
 * the big button that starts a test. The whole gauge is the button.
 *
 * Scale: logarithmic, so a 5 Mbps connection and a 500 Mbps one are
 * both readable on the same dial. The needle angle is a pure
 * function (gaugeAngle) so the mapping is unit-testable.
 */

import { h } from 'preact'
import { formatMbps } from './format'
import type { TestPhase } from './speedtest'

export const GAUGE_MAX_MBPS = 1000
/** Arc start/end in degrees, 0° = 3 o'clock, clockwise. 240° sweep. */
export const ARC_START = 150
export const ARC_SWEEP = 240

/** Needle angle for a throughput on the log scale, in degrees. */
export function gaugeAngle(mbps: number, max = GAUGE_MAX_MBPS): number {
	const clamped = Math.max(0, Math.min(mbps, max))
	const fraction = Math.log10(1 + clamped) / Math.log10(1 + max)
	return ARC_START + fraction * ARC_SWEEP
}

/** Tick marks on the dial, at log-scale positions like speedtest.net. */
export const GAUGE_TICKS = [0, 5, 10, 50, 100, 250, 500, 750, 1000]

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

const PHASE_LABEL: Record<TestPhase, string> = {
	locating: 'Finding a server…',
	download: 'Download',
	upload: 'Upload',
}

interface GaugeProps {
	valueMbps: number | null
	phase: TestPhase | null
	running: boolean
	onStart: () => void
}

export function Gauge({ valueMbps, phase, running, onStart }: GaugeProps) {
	const cx = 160
	const cy = 160
	const radius = 120
	const angle = valueMbps === null ? ARC_START : gaugeAngle(valueMbps)
	const needle = polar(cx, cy, radius - 28, angle)
	const shownValue = valueMbps === null ? '—' : formatMbps(valueMbps)

	return (
		<button
			type="button"
			class="gauge-button"
			onClick={onStart}
			disabled={running}
			aria-label={
				running ? 'Speed test running' : 'Start speed test — tap the gauge'
			}
		>
			<svg
				class="gauge"
				viewBox="0 0 320 320"
				role="img"
				aria-label={
					valueMbps === null
						? 'Speed gauge, no test yet'
						: `Speed gauge, ${shownValue} megabits per second`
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
					const pos = polar(cx, cy, radius - 38, gaugeAngle(tick))
					const passed = valueMbps !== null && tick <= valueMbps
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
				{valueMbps !== null && (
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
				<text x={cx} y={cy - 34} text-anchor="middle" class="gauge-number">
					{shownValue}
				</text>
				<text x={cx} y={cy - 12} text-anchor="middle" class="gauge-unit">
					Mbps
				</text>
				<text x={cx} y={cy + 62} text-anchor="middle" class="gauge-phase">
					{running && phase ? PHASE_LABEL[phase] : 'Tap to start'}
				</text>
			</svg>
		</button>
	)
}
