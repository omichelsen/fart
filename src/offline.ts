// Service worker registration with update polling, the same setup
// as regex-mobile's src/services/offline.ts. vite-plugin-pwa is
// configured with `injectRegister: false`, so this module owns
// registration; `registerType: 'autoUpdate'` only makes the
// generated worker skipWaiting/claim clients.
export const init = () => {
	if ('serviceWorker' in navigator) {
		// Register immediately if the window load event already
		// fired, so a fast (cached) load can't miss registration.
		if (document.readyState === 'complete') {
			registerWorker()
		} else {
			window.addEventListener('load', registerWorker)
		}
	}
}

const registerWorker = () => {
	let newWorker: ServiceWorker | null
	navigator.serviceWorker
		.register('/sw.js')
		.then((registration) => {
			// The browser only checks for a new service worker on a
			// full page navigation and on its own every 24 hours, so
			// a deployed build would sit undetected while the page
			// stays open (or installed on the home screen) and
			// `updatefound` below would never fire. Poll hourly, and
			// check again whenever the tab becomes visible — coming
			// back to the app is when a fresh build should land.
			const checkForUpdate = () => {
				registration.update().catch((e) => {
					console.error('SW update check failed: ', e)
				})
			}
			window.setInterval(checkForUpdate, 60 * 60 * 1000)
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState === 'visible') {
					checkForUpdate()
				}
			})

			registration.addEventListener('updatefound', () => {
				newWorker = registration.installing
				newWorker?.addEventListener('statechange', () => {
					// Only reload when an old worker was controlling
					// the page; the first install has nothing to
					// refresh away from.
					if (
						newWorker?.state === 'installed' &&
						navigator.serviceWorker.controller
					) {
						window.location.reload()
					}
				})
			})
		})
		.catch((registrationError) => {
			console.error('SW registration failed: ', registrationError)
		})
}
