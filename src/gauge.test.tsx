import { fireEvent, render, screen } from '@testing-library/preact'
import { h } from 'preact'
import { ARC_START, ARC_SWEEP, Gauge, gaugeAngle } from './gauge'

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

	it('puts 100 Mbps past the halfway mark on the log scale', () => {
		// log10(101)/log10(1001) ≈ 0.668 of the sweep.
		expect(gaugeAngle(100)).toBeGreaterThan(ARC_START + ARC_SWEEP / 2)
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
	})

	it('invites a tap when idle with no value', () => {
		render(
			<Gauge valueMbps={null} phase={null} running={false} onStart={() => {}} />
		)
		expect(screen.getByText('Tap to start')).toBeInTheDocument()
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
