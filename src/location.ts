/** Optional GPS position for the M-Lab Locate service. Geolocation is
 * best-effort and never blocks a test: denial, absence or a timeout
 * all resolve to null and Locate falls back to IP-based selection. */

export interface Coordinates {
	latitude: number
	longitude: number
}

export function getPosition(timeoutMs = 5000): Promise<Coordinates | null> {
	return new Promise((resolve) => {
		if (
			typeof navigator === 'undefined' ||
			!navigator.geolocation ||
			typeof navigator.geolocation.getCurrentPosition !== 'function'
		) {
			resolve(null)
			return
		}
		let settled = false
		const done = (value: Coordinates | null) => {
			if (!settled) {
				settled = true
				resolve(value)
			}
		}
		const timer = setTimeout(() => done(null), timeoutMs)
		navigator.geolocation.getCurrentPosition(
			(position) => {
				clearTimeout(timer)
				done({
					latitude: position.coords.latitude,
					longitude: position.coords.longitude,
				})
			},
			() => {
				clearTimeout(timer)
				done(null)
			},
			{ timeout: timeoutMs, maximumAge: 10 * 60 * 1000 }
		)
	})
}
