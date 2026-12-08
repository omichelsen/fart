import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { h } from 'preact'
import { App } from './app'
import { hasConsented } from './consent'
import { getPosition } from './location'
import { reverseGeocode } from './geocode'
import type { SpeedResult } from './speedtest'

vi.mock('./history', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./history')>()
	return {
		...actual,
		listRuns: vi.fn(async () => []),
		saveRun: vi.fn(async (result: SpeedResult) => ({ ...result, id: 'run-1' })),
		clearHistory: vi.fn(async () => {}),
	}
})

vi.mock('./location', () => ({
	getPosition: vi.fn(async () => null),
}))

vi.mock('./geocode', () => ({
	reverseGeocode: vi.fn(async () => null),
}))

const fakeResult: SpeedResult = {
	downloadMbps: 100,
	uploadMbps: 20,
	latencyMs: 12,
	serverLabel: 'M-Lab Seattle, US (ndt.example)',
	locationLabel: 'Seattle, US',
	locationKind: 'server',
	engine: 'ndt7',
	date: '2026-12-08T10:00:00.000Z',
}

vi.mock('./speedtest', () => ({
	// A fresh copy per call: App overwrites the location fields.
	runSpeedTest: vi.fn(async () => ({ ...fakeResult })),
}))

beforeEach(() => {
	window.localStorage.clear()
	vi.clearAllMocks()
})

describe('consent note', () => {
	it('shows a one-line note and no disclaimer box or button', () => {
		render(<App />)
		expect(
			screen.getByText(/M-Lab publishes every test result/i)
		).toBeInTheDocument()
		expect(screen.queryByRole('button', { name: /understand/i })).toBeNull()
		expect(screen.queryByLabelText(/privacy notice/i)).toBeNull()
	})

	it('tapping the gauge acknowledges and starts the test', async () => {
		expect(hasConsented()).toBe(false)
		render(<App />)
		fireEvent.click(screen.getByRole('button', { name: /start speed test/i }))
		await waitFor(() => {
			expect(screen.getByText('Download')).toBeInTheDocument()
		})
		expect(hasConsented()).toBe(true)
		// The "tap the gauge" hint is gone once acknowledged.
		expect(screen.queryByText(/tap the gauge to acknowledge/i)).toBeNull()
	})
})

describe('history location', () => {
	it('groups the run under the GPS city when geocoding succeeds', async () => {
		vi.mocked(getPosition).mockResolvedValue({
			latitude: 47.57,
			longitude: -122.22,
		})
		vi.mocked(reverseGeocode).mockResolvedValue('Mercer Island')
		render(<App />)
		fireEvent.click(screen.getByRole('button', { name: /start speed test/i }))
		await waitFor(() => {
			expect(
				screen.getByRole('heading', { name: 'Mercer Island' })
			).toBeInTheDocument()
		})
		// No "nearest server" qualifier on a device location.
		expect(screen.queryByText(/nearest server/i)).toBeNull()
	})

	it('falls back to the server city when geocoding fails', async () => {
		vi.mocked(getPosition).mockResolvedValue({
			latitude: 47.57,
			longitude: -122.22,
		})
		vi.mocked(reverseGeocode).mockResolvedValue(null)
		render(<App />)
		fireEvent.click(screen.getByRole('button', { name: /start speed test/i }))
		await waitFor(() => {
			expect(
				screen.getByRole('heading', { name: 'Seattle, US' })
			).toBeInTheDocument()
		})
		expect(screen.getByText(/nearest server/i)).toBeInTheDocument()
	})
})
