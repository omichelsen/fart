/** One-time acknowledgement of M-Lab's open-data policy, kept in
 * localStorage. The test never starts until this is set. */

const CONSENT_KEY = 'fart:mlab-consent-v1'

export function hasConsented(): boolean {
	try {
		return window.localStorage.getItem(CONSENT_KEY) === 'yes'
	} catch {
		return false
	}
}

export function setConsented(): void {
	try {
		window.localStorage.setItem(CONSENT_KEY, 'yes')
	} catch {
		// Private mode etc: the consent just won't persist, the test
		// still runs this once because the in-memory state holds it.
	}
}
