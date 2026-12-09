import { act, fireEvent, render, screen } from '@testing-library/preact'
import { h } from 'preact'
import { InstallBanner } from './install-banner'

const IPHONE_UA =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15'
const DESKTOP_UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140'

const setUserAgent = (ua: string) => {
	Object.defineProperty(window.navigator, 'userAgent', {
		value: ua,
		configurable: true,
	})
}

const setStandalone = (standalone: boolean) => {
	window.matchMedia = vi.fn().mockReturnValue({ matches: standalone })
}

beforeEach(() => {
	window.localStorage.clear()
	setUserAgent(DESKTOP_UA)
	setStandalone(false)
})

describe('InstallBanner', () => {
	it('shows Share-sheet instructions on iOS and remembers dismissal', () => {
		setUserAgent(IPHONE_UA)
		const { unmount } = render(<InstallBanner />)
		expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument()

		fireEvent.click(
			screen.getByRole('button', { name: /dismiss install banner/i })
		)
		expect(screen.queryByText(/Add to Home Screen/)).toBeNull()
		unmount()

		// Still gone on the next visit.
		render(<InstallBanner />)
		expect(screen.queryByText(/Add to Home Screen/)).toBeNull()
	})

	it('stays hidden when already installed', () => {
		setUserAgent(IPHONE_UA)
		setStandalone(true)
		render(<InstallBanner />)
		expect(screen.queryByText(/Install Fart/)).toBeNull()
	})

	it('stays hidden on desktop with no install on offer', () => {
		render(<InstallBanner />)
		expect(screen.queryByText(/Install Fart/)).toBeNull()
	})

	it('offers a real Install button when the browser prompts', async () => {
		render(<InstallBanner />)
		const prompt = vi.fn()
		const event = new Event('beforeinstallprompt') as Event & {
			prompt: () => void
			userChoice: Promise<{ outcome: string }>
		}
		event.prompt = prompt
		event.userChoice = Promise.resolve({ outcome: 'accepted' })
		await act(async () => {
			window.dispatchEvent(event)
		})

		fireEvent.click(screen.getByRole('button', { name: 'Install' }))
		expect(prompt).toHaveBeenCalledTimes(1)
		// Accepted: banner goes away and stays away.
		await act(async () => {})
		expect(screen.queryByText(/Install Fart/)).toBeNull()
	})
})
