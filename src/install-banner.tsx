/** Banner prompting to install Fart to the home screen, the same
 * idea as regex-mobile's Install dialog: show on mobile web when
 * the app isn't installed yet, dismissible, and the dismissal is
 * remembered. Android/Chrome get a real Install button from the
 * captured `beforeinstallprompt` event; iOS has no such event, so
 * it gets Share-sheet instructions instead. Desktop only sees the
 * banner if the browser actually offers installation. */

import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'

const DISMISSED_KEY = 'fart-install-dismissed'

interface InstallEvent extends Event {
	prompt: () => void
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** Running as an installed app rather than in a browser tab. */
export function isStandalone(): boolean {
	return (
		(typeof window.matchMedia === 'function' &&
			window.matchMedia('(display-mode: standalone)').matches) ||
		// iOS Safari's own flag, predating display-mode support.
		(navigator as { standalone?: boolean }).standalone === true
	)
}

export function isIOS(): boolean {
	return (
		/iPhone|iPad|iPod/.test(navigator.userAgent) ||
		// iPadOS reports a desktop Mac user agent; touch gives it away.
		(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
	)
}

function wasDismissed(): boolean {
	try {
		return window.localStorage.getItem(DISMISSED_KEY) === '1'
	} catch {
		return false
	}
}

function rememberDismissal() {
	try {
		window.localStorage.setItem(DISMISSED_KEY, '1')
	} catch {
		// Private mode etc. — the banner just comes back next visit.
	}
}

export function InstallBanner({ hidden = false }: { hidden?: boolean }) {
	const [dismissed, setDismissed] = useState(wasDismissed)
	const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null)

	useEffect(() => {
		const capturePrompt = (event: Event) => {
			event.preventDefault()
			setInstallEvent(event as InstallEvent)
		}
		const onInstalled = () => {
			rememberDismissal()
			setDismissed(true)
		}
		window.addEventListener('beforeinstallprompt', capturePrompt)
		window.addEventListener('appinstalled', onInstalled)
		return () => {
			window.removeEventListener('beforeinstallprompt', capturePrompt)
			window.removeEventListener('appinstalled', onInstalled)
		}
	}, [])

	if (dismissed || isStandalone()) {
		return null
	}
	const ios = isIOS()
	if (!installEvent && !ios) {
		// No install on offer here (desktop, or Android before the
		// browser decides the app is installable) — say nothing.
		return null
	}

	const dismiss = () => {
		rememberDismissal()
		setDismissed(true)
	}

	const install = async () => {
		if (!installEvent) {
			return
		}
		installEvent.prompt()
		const choice = await installEvent.userChoice
		setInstallEvent(null)
		if (choice.outcome === 'accepted') {
			rememberDismissal()
			setDismissed(true)
		}
	}

	return (
		<div
			class={hidden ? 'install-banner install-banner-hidden' : 'install-banner'}
			role="region"
			aria-label="Install Fart"
		>
			<img
				class="install-icon"
				src="/icons/icon-192.png"
				alt=""
				width="40"
				height="40"
			/>
			<div class="install-text">
				<strong>Install Fart</strong>
				<span>
					{ios
						? 'Tap Share, then “Add to Home Screen”.'
						: 'Add it to your home screen for one-tap speed tests.'}
				</span>
			</div>
			{installEvent && (
				<button type="button" class="button install-button" onClick={install}>
					Install
				</button>
			)}
			<button
				type="button"
				class="install-dismiss"
				aria-label="Dismiss install banner"
				onClick={dismiss}
			>
				×
			</button>
		</div>
	)
}
