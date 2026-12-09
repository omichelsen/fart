import { init } from './offline'

// Minimal fakes for the browser pieces offline.ts touches: the
// service worker container, the registration, and the document's
// visibility events.
const setup = ({ controller = {} as object | null } = {}) => {
	const listeners: Record<string, () => void> = {}
	const workerListeners: Record<string, () => void> = {}
	const worker = {
		state: 'installing',
		addEventListener: vi.fn((type: string, fn: () => void) => {
			workerListeners[type] = fn
		}),
	}
	const registration = {
		installing: worker,
		update: vi.fn().mockResolvedValue(undefined),
		addEventListener: vi.fn((type: string, fn: () => void) => {
			listeners[type] = fn
		}),
	}
	const register = vi.fn().mockResolvedValue(registration)
	const reload = vi.fn()
	const documentListeners: Record<string, () => void> = {}
	const fakeDocument = {
		readyState: 'complete',
		visibilityState: 'visible',
		addEventListener: vi.fn((type: string, fn: () => void) => {
			documentListeners[type] = fn
		}),
	}

	vi.stubGlobal('navigator', {
		serviceWorker: { register, controller },
	})
	vi.stubGlobal('document', fakeDocument)
	vi.stubGlobal('window', {
		addEventListener: vi.fn(),
		setInterval: globalThis.setInterval,
		location: { reload },
	})

	return {
		registration,
		register,
		reload,
		worker,
		fakeDocument,
		fireVisibilityChange: () => documentListeners['visibilitychange'](),
		fireUpdateFound: () => listeners['updatefound'](),
		fireWorkerStateChange: () => workerListeners['statechange'](),
	}
}

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('offline init', () => {
	it('registers the service worker', async () => {
		const { register } = setup()
		init()
		await vi.waitFor(() => expect(register).toHaveBeenCalledWith('/sw.js'))
	})

	it('checks for an update when the tab becomes visible again', async () => {
		const { registration, fakeDocument, fireVisibilityChange } = setup()
		init()
		await vi.waitFor(() =>
			expect(registration.addEventListener).toHaveBeenCalled()
		)

		fakeDocument.visibilityState = 'hidden'
		fireVisibilityChange()
		expect(registration.update).not.toHaveBeenCalled()

		fakeDocument.visibilityState = 'visible'
		fireVisibilityChange()
		expect(registration.update).toHaveBeenCalledTimes(1)
	})

	it('checks for an update hourly while the page stays open', async () => {
		vi.useFakeTimers()
		const { registration } = setup()
		init()
		await vi.waitFor(() =>
			expect(registration.addEventListener).toHaveBeenCalled()
		)

		await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
		expect(registration.update).toHaveBeenCalledTimes(1)
	})

	it('reloads when a new worker installs over an old one', async () => {
		const {
			registration,
			reload,
			worker,
			fireUpdateFound,
			fireWorkerStateChange,
		} = setup()
		init()
		await vi.waitFor(() =>
			expect(registration.addEventListener).toHaveBeenCalled()
		)

		fireUpdateFound()
		worker.state = 'installed'
		fireWorkerStateChange()
		expect(reload).toHaveBeenCalledTimes(1)
	})

	it('does not reload on the first install', async () => {
		const {
			registration,
			reload,
			worker,
			fireUpdateFound,
			fireWorkerStateChange,
		} = setup({ controller: null })
		init()
		await vi.waitFor(() =>
			expect(registration.addEventListener).toHaveBeenCalled()
		)

		fireUpdateFound()
		worker.state = 'installed'
		fireWorkerStateChange()
		expect(reload).not.toHaveBeenCalled()
	})
})
