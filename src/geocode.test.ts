import { clearGeocodeCache, reverseGeocode } from './geocode'

const fetchJson = (address: Record<string, string>) =>
	({
		ok: true,
		status: 200,
		json: async () => ({ address }),
	}) as unknown as Response

beforeEach(() => {
	clearGeocodeCache()
})

describe('reverseGeocode', () => {
	it('returns the city name for coordinates', async () => {
		const fetchImpl = vi.fn(async () =>
			fetchJson({ city: 'Mercer Island', county: 'King County' })
		) as unknown as typeof fetch
		const name = await reverseGeocode(
			{ latitude: 47.57, longitude: -122.22 },
			fetchImpl
		)
		expect(name).toBe('Mercer Island')
		const url = String(fetchImpl.mock.calls[0][0])
		expect(url).toContain('lat=47.57')
		expect(url).toContain('lon=-122.22')
		expect(url).toContain('zoom=10')
	})

	it('falls back to town, then village, then county', async () => {
		const fetchImpl = vi.fn(async () =>
			fetchJson({ town: 'Medina' })
		) as unknown as typeof fetch
		expect(
			await reverseGeocode({ latitude: 47.6, longitude: -122.2 }, fetchImpl)
		).toBe('Medina')
	})

	it('returns null when the lookup fails or the response has no place', async () => {
		const failingFetch = vi.fn(async () => {
			throw new Error('offline')
		}) as unknown as typeof fetch
		expect(
			await reverseGeocode({ latitude: 47.6, longitude: -122.2 }, failingFetch)
		).toBeNull()

		const emptyFetch = vi.fn(async () =>
			fetchJson({})
		) as unknown as typeof fetch
		expect(
			await reverseGeocode({ latitude: 47.6, longitude: -122.2 }, emptyFetch)
		).toBeNull()

		const badStatusFetch = vi.fn(async () => ({
			ok: false,
			status: 429,
			json: async () => ({}),
		})) as unknown as typeof fetch
		expect(
			await reverseGeocode(
				{ latitude: 47.6, longitude: -122.2 },
				badStatusFetch
			)
		).toBeNull()
	})

	it('caches lookups for nearby coordinates', async () => {
		const fetchImpl = vi.fn(async () =>
			fetchJson({ city: 'Bellevue' })
		) as unknown as typeof fetch
		await reverseGeocode({ latitude: 47.611, longitude: -122.201 }, fetchImpl)
		await reverseGeocode({ latitude: 47.614, longitude: -122.204 }, fetchImpl)
		expect(fetchImpl).toHaveBeenCalledTimes(1)
	})
})
