import { fireEvent, render, screen } from '@testing-library/preact'
import { h } from 'preact'
import { ARC_START, ARC_SWEEP, Gauge, gaugeAngle, smoothStep } from './gauge'

describe('gaugeAngle', () => {
	it('starts at the arc start for 0 Mbps', () => {
		expect(gaugeAngle(0)).toBe(ARC_START)
	})

	it('ends at the arc end for the gauge maximum', () => {
		expect(gaugeAngle(1000)).toBeCloseTo(ARC_START + ARC_SWEEP)
	})

	it('clamps above the maximum', () => {
		expect(gaugeAngle(5000)).toBeCloseTo(ARC_START + ARC_SWEEP)
	})

	it('puts each tick 30° apart, evenly around the dial', () => {
		// 100 Mbps is the 5th tick (index 4 of 8 steps) — exactly halfway.
		expect(gaugeAngle(100)).toBeCloseTo(ARC_START + ARC_SWEEP / 2)
		expect(gaugeAngle(50)).toBeCloseTo(ARC_START + 3 * (ARC_SWEEP / 8))
		expect(gaugeAngle(250)).toBeCloseTo(ARC_START + 5 * (ARC_SWEEP / 8))
	})

	it('interpolates between neighbouring ticks', () => {
		// 75 Mbps sits halfway between the 50 and 100 ticks.
		expect(gaugeAngle(75)).toBeCloseTo(ARC_START + 3.5 * (ARC_SWEEP / 8))
	})
})

describe('Gauge', () => {
	it('is the start button and calls onStart when tapped', () => {
		const onStart = vi.fn()
		render(
			<Gauge valueMbps={null} phase={null} running={false} onStart={onStart} />
		)
		const button = screen.getByRole('button', { name: /start speed test/i })
		expect(button).toBeInTheDocument()
		fireEvent.click(button)
		expect(onStart).toHaveBeenCalledTimes(1)
	})

	it('shows the measured value and disables while running', () => {
		const onStart = vi.fn()
		render(
			<Gauge
				valueMbps={42.3}
				phase="download"
				running={true}
				onStart={onStart}
			/>
		)
		expect(screen.getByRole('img')).toHaveAttribute(
			'aria-label',
			expect.stringContaining('42.3')
		)
		expect(screen.getByRole('button')).toBeDisabled()
		expect(screen.getByText('Download')).toBeInTheDocument()
		// The current speed reads out below the dial.
		expect(screen.getByText('42.3')).toBeInTheDocument()
		expect(screen.getByText('Mbps')).toBeInTheDocument()
	})

	it('invites a tap when idle with no value', () => {
		render(
			<Gauge valueMbps={null} phase={null} running={false} onStart={() => {}} />
		)
		expect(screen.getByText('Tap to start')).toBeInTheDocument()
	})

	it('shows a proper offline state instead of inviting a tap', () => {
		const onStart = vi.fn()
		render(
			<Gauge
				valueMbps={null}
				phase={null}
				running={false}
				offline
				onStart={onStart}
			/>
		)
		expect(
			screen.getByText("You're offline — no connection to test")
		).toBeInTheDocument()
		const button = screen.getByRole('button', { name: /offline/i })
		expect(button).toBeDisabled()
	})

	it('shows tick numbers around the dial, 1k at the top end', () => {
		const { container } = render(
			<Gauge valueMbps={null} phase={null} running={false} onStart={() => {}} />
		)
		for (const label of [
			'0',
			'5',
			'10',
			'50',
			'100',
			'250',
			'500',
			'750',
			'1k',
		]) {
			expect(container.textContent).toContain(label)
		}
	})

	it('colours the arc with a different gradient for upload than for download', () => {
		const { container: downContainer } = render(
			<Gauge
				valueMbps={42.3}
				phase="download"
				running={true}
				onStart={() => {}}
			/>
		)
		expect(
			downContainer.querySelector('.gauge-value')?.getAttribute('stroke')
		).toBe('url(#gauge-gradient-download)')
		const { container: upContainer } = render(
			<Gauge
				valueMbps={42.3}
				phase="upload"
				running={true}
				onStart={() => {}}
			/>
		)
		expect(
			upContainer.querySelector('.gauge-value')?.getAttribute('stroke')
		).toBe('url(#gauge-gradient-upload)')
	})
})

describe('smoothStep', () => {
	it('moves toward the target without overshooting', () => {
		const next = smoothStep(0, 100, 16)
		expect(next).toBeGreaterThan(0)
		expect(next).toBeLessThan(100)
	})

	it('moves further with a longer frame', () => {
		expect(smoothStep(0, 100, 100)).toBeGreaterThan(smoothStep(0, 100, 16))
	})

	it('does not move when no time passes', () => {
		expect(smoothStep(42, 100, 0)).toBe(42)
	})

	it('also eases downward', () => {
		const next = smoothStep(100, 20, 16)
		expect(next).toBeLessThan(100)
		expect(next).toBeGreaterThan(20)
	})
})
