import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/preact'
import { h } from 'preact'
import { App } from './app'
import { getPosition } from './location'
import { reverseGeocode } from './geocode'
import { clearHistory, listRuns, type RunRecord } from './history'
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

describe('starting a test', () => {
	it('shows no disclaimer; tapping the gauge starts the test', async () => {
		render(<App />)
		expect(screen.queryByText(/M-Lab publishes/i)).toBeNull()
		fireEvent.click(screen.getByRole('button', { name: /start speed test/i }))
		await waitFor(() => {
			expect(screen.getByText('Download')).toBeInTheDocument()
		})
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

describe('clear history confirmation', () => {
	const savedRun: RunRecord = {
		...fakeResult,
		id: 'run-1',
	}

	beforeEach(() => {
		vi.mocked(listRuns).mockResolvedValue([savedRun])
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it('arms on the first tap and only clears on the second', async () => {
		render(<App />)
		const button = await screen.findByRole('button', {
			name: /clear history/i,
		})
		fireEvent.click(button)
		expect(
			screen.getByRole('button', { name: /tap again to clear/i })
		).toBeInTheDocument()
		expect(clearHistory).not.toHaveBeenCalled()
		fireEvent.click(screen.getByRole('button', { name: /tap again to clear/i }))
		await waitFor(() => {
			expect(clearHistory).toHaveBeenCalledTimes(1)
		})
		expect(screen.queryByRole('button', { name: /clear history/i })).toBeNull()
	})

	it('disarms when tapping elsewhere', async () => {
		render(<App />)
		const button = await screen.findByRole('button', {
			name: /clear history/i,
		})
		fireEvent.click(button)
		expect(
			screen.getByRole('button', { name: /tap again to clear/i })
		).toBeInTheDocument()
		fireEvent.pointerDown(document.body)
		expect(
			screen.getByRole('button', { name: /clear history/i })
		).toBeInTheDocument()
		expect(clearHistory).not.toHaveBeenCalled()
	})

	it('disarms by itself after a few seconds', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true })
		render(<App />)
		const button = await screen.findByRole('button', {
			name: /clear history/i,
		})
		fireEvent.click(button)
		expect(
			screen.getByRole('button', { name: /tap again to clear/i })
		).toBeInTheDocument()
		act(() => {
			vi.advanceTimersByTime(5000)
		})
		expect(
			screen.getByRole('button', { name: /clear history/i })
		).toBeInTheDocument()
		expect(clearHistory).not.toHaveBeenCalled()
	})
})

describe('history pager', () => {
	it('renders two pages with dots, and dots and buttons jump between them', async () => {
		const { container } = render(<App />)
		const pager = container.querySelector('.pager') as HTMLElement
		expect(container.querySelectorAll('.pager-page')).toHaveLength(2)
		Object.defineProperty(pager, 'clientHeight', {
			value: 800,
			configurable: true,
		})
		pager.scrollTo = vi.fn()
		fireEvent.click(screen.getByRole('button', { name: 'History page' }))
		expect(pager.scrollTo).toHaveBeenCalledWith({
			top: 800,
			behavior: 'smooth',
		})
		fireEvent.click(screen.getByRole('button', { name: 'History ↓' }))
		expect(pager.scrollTo).toHaveBeenCalledTimes(2)
	})

	it('marks the history dot active after scrolling to page 2', async () => {
		const { container } = render(<App />)
		const pager = container.querySelector('.pager') as HTMLElement
		Object.defineProperty(pager, 'clientHeight', {
			value: 800,
			configurable: true,
		})
		Object.defineProperty(pager, 'scrollTop', {
			value: 800,
			configurable: true,
		})
		fireEvent.scroll(pager)
		expect(
			screen.getByRole('button', { name: 'History page' })
		).toHaveAttribute('aria-current', 'true')
		expect(
			screen.getByRole('button', { name: 'Speed test page' })
		).toHaveAttribute('aria-current', 'false')
	})
})

describe('offline state', () => {
	const setOnLine = (value: boolean) => {
		Object.defineProperty(window.navigator, 'onLine', {
			value,
			configurable: true,
		})
	}

	afterEach(() => {
		setOnLine(true)
	})

	it('says there is no connection to test, and recovers when back online', async () => {
		setOnLine(false)
		render(<App />)
		expect(
			screen.getByText("You're offline — no connection to test")
		).toBeInTheDocument()
		expect(screen.getByRole('button', { name: /offline/i })).toBeDisabled()
		expect(screen.queryByRole('alert')).toBeNull()

		setOnLine(true)
		await act(async () => {
			window.dispatchEvent(new Event('online'))
		})
		expect(screen.getByText('Tap to start')).toBeInTheDocument()
		expect(
			screen.getByRole('button', { name: /start speed test/i })
		).toBeEnabled()
	})
})
