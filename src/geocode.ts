/** Device location for history: reverse-geocode GPS coordinates to a
 * city/town name, so runs at home (Mercer Island) group apart from
 * runs at work (Bellevue) even though both hit the same Seattle-area
 * test server.
 *
 * Provider: OpenStreetMap Nominatim, no key. Its usage policy asks
 * for at most 1 request/second, no bulk geocoding, and an identifying
 * Referer/User-Agent — the browser sends its Origin with every
 * request, and we make at most one request per test run, cached per
 * ~1 km grid cell. Best-effort only: a 5 s timeout, any failure
 * resolves to null, and the test never waits on it (see app.tsx —
 * the lookup runs in parallel with the test and the server-city
 * label is the fallback). */

import type { Coordinates } from './location'

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/reverse'
const TIMEOUT_MS = 5000

interface NominatimResponse {
	address?: {
		city?: string
		town?: string
		village?: string
		municipality?: string
		county?: string
	}
}

/** In-memory cache, keyed by coordinates rounded to ~1 km. */
const cache = new Map<string, string | null>()

/** Test-only: drop the cache. */
export function clearGeocodeCache(): void {
	cache.clear()
}

function placeName(address: NominatimResponse['address']): string | null {
	if (!address) {
		return null
	}
	return (
		address.city ??
		address.town ??
		address.village ??
		address.municipality ??
		address.county ??
		null
	)
}

/** City/town name for the coordinates, or null when unknown. Never
 * throws and never blocks the caller for long. */
export async function reverseGeocode(
	coords: Coordinates,
	fetchImpl: typeof fetch = fetch
): Promise<string | null> {
	const key = `${coords.latitude.toFixed(2)},${coords.longitude.toFixed(2)}`
	const cached = cache.get(key)
	if (cached !== undefined) {
		return cached
	}
	let result: string | null = null
	try {
		const url = new URL(NOMINATIM_URL)
		url.searchParams.set('format', 'jsonv2')
		url.searchParams.set('lat', String(coords.latitude))
		url.searchParams.set('lon', String(coords.longitude))
		url.searchParams.set('zoom', '10')
		const response = await fetchImpl(url.toString(), {
			signal: AbortSignal.timeout(TIMEOUT_MS),
		})
		if (response.ok) {
			const body = (await response.json()) as NominatimResponse
			result = placeName(body.address)
		}
	} catch {
		// Offline, denied, timed out — the caller falls back to the
		// server-city label.
		result = null
	}
	cache.set(key, result)
	return result
}
