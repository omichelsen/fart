import { clearLocateCache, runSpeedTest, type SpeedResult } from './speedtest'

const LOCATE_BODY = {
	results: [
		{
			machine: 'ndt-sea01',
			location: { city: 'Seattle', country: 'US' },
			urls: {
				'wss:///ndt/v7/download': 'wss://ndt-sea01.example:443/ndt/v7/download',
				'wss:///ndt/v7/upload': 'wss://ndt-sea01.example:443/ndt/v7/upload',
			},
		},
	],
}

type FetchStub = (url: string, init?: RequestInit) => Promise<unknown>

function locateResponse() {
	return {
		ok: true,
		status: 200,
		json: async () => LOCATE_BODY,
	}
}

/** A fake ndt7 client that reports server-side measurements. */
function serverMeasurementClient(downloadMbps: number, uploadMbps: number) {
	const serverData = (mbps: number) => ({
		AppInfo: { NumBytes: (mbps * 1e6 * 10) / 8, ElapsedTime: 10 },
		TCPInfo: { MinRTT: 12000 },
	})
	return {
		test: vi.fn(
			async (
				_config: unknown,
				callbacks: Record<string, (e: never) => void>
			) => {
				callbacks.downloadMeasurement({
					Source: 'server',
					Data: serverData(downloadMbps),
				})
				callbacks.downloadComplete({
					LastServerMeasurement: serverData(downloadMbps),
				})
				callbacks.uploadMeasurement({
					Source: 'server',
					Data: serverData(uploadMbps),
				})
				callbacks.uploadComplete({
					LastServerMeasurement: serverData(uploadMbps),
				})
				return 0
			}
		),
	}
}

function clientOnlyClient() {
	return {
		test: vi.fn(
			async (
				_config: unknown,
				callbacks: Record<string, (e: never) => void>
			) => {
				callbacks.downloadMeasurement({
					Source: 'client',
					Data: { MeanClientMbps: 55, ElapsedTime: 5, NumBytes: 1000 },
				})
				callbacks.downloadComplete({
					LastClientMeasurement: {
						MeanClientMbps: 55,
						ElapsedTime: 10,
						NumBytes: 1000,
					},
				})
				callbacks.uploadMeasurement({
					Source: 'client',
					Data: { MeanClientMbps: 11, ElapsedTime: 5, NumBytes: 1000 },
				})
				callbacks.uploadComplete({
					LastClientMeasurement: {
						MeanClientMbps: 11,
						ElapsedTime: 10,
						NumBytes: 1000,
					},
				})
				return 0
			}
		),
	}
}

const noopProgress = () => {}

beforeEach(() => {
	clearLocateCache()
	vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
	vi.restoreAllMocks()
})

describe('runSpeedTest with NDT7', () => {
	it('reports server-side throughput, latency and server city', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		const client = serverMeasurementClient(100, 25)
		const result: SpeedResult = await runSpeedTest(null, noopProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: client as never,
		})
		expect(result.engine).toBe('ndt7')
		expect(result.downloadMbps).toBeCloseTo(100)
		expect(result.uploadMbps).toBeCloseTo(25)
		expect(result.latencyMs).toBeCloseTo(12)
		expect(result.locationLabel).toBe('Seattle, US')
		expect(result.serverLabel).toContain('ndt-sea01.example')
		// The cached server hostname is passed through, with the data
		// policy accepted, so the library skips its own Locate call.
		const config = client.test.mock.calls[0][0] as Record<string, unknown>
		expect(config.server).toBe('ndt-sea01.example')
		expect(config.userAcceptedDataPolicy).toBe(true)
	})

	it('falls back to client-side throughput when the server reports none', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		const result = await runSpeedTest(null, noopProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: clientOnlyClient() as never,
		})
		expect(result.downloadMbps).toBe(55)
		expect(result.uploadMbps).toBe(11)
	})

	it('caches the Locate result between runs', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		const deps = {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: serverMeasurementClient(100, 25) as never,
		}
		await runSpeedTest(null, noopProgress, deps)
		await runSpeedTest(null, noopProgress, deps)
		expect(fetchImpl).toHaveBeenCalledTimes(1)
	})

	it('passes GPS coordinates to Locate when available', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		await runSpeedTest({ latitude: 47.6, longitude: -122.3 }, noopProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: serverMeasurementClient(100, 25) as never,
		})
		const url = String(fetchImpl.mock.calls[0][0])
		expect(url).toContain('latitude=47.6')
		expect(url).toContain('longitude=-122.3')
	})
})

describe('runSpeedTest Cloudflare fallback', () => {
	it('measures with Cloudflare when NDT7 fails', async () => {
		let clock = 0
		const now = () => {
			clock += 2000
			return clock
		}
		const fetchImpl = vi.fn(async (url: string) => {
			if (url.includes('locate.measurementlab.net')) {
				return locateResponse()
			}
			if (url.includes('/cdn-cgi/trace')) {
				return { ok: true, text: async () => 'fl=1f\nloc=SFO\n' }
			}
			if (url.includes('__down?bytes=1000')) {
				return { ok: true, arrayBuffer: async () => new ArrayBuffer(1000) }
			}
			if (url.includes('__down?bytes=25000000')) {
				return {
					ok: true,
					arrayBuffer: async () => new ArrayBuffer(25_000_000),
				}
			}
			if (url.includes('__up')) {
				return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }
			}
			throw new Error(`unexpected URL ${url}`)
		}) as unknown as FetchStub
		const failingClient = {
			test: vi.fn(async () => {
				throw new Error('websocket failed')
			}),
		}
		const result = await runSpeedTest(null, noopProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: failingClient as never,
			now,
		})
		expect(result.engine).toBe('cloudflare')
		// 25 MB in 2 s = 100 Mbps; 10 MB up in 2 s = 40 Mbps.
		expect(result.downloadMbps).toBeCloseTo(100)
		expect(result.uploadMbps).toBeCloseTo(40)
		expect(result.locationLabel).toBe('Cloudflare SFO')
	})
})
