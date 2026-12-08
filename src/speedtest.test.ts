import { runSpeedTest, type SpeedResult } from './speedtest'

const LOCATE_BODY = {
	results: [
		{
			machine: 'ndt-sea01',
			location: { city: 'Seattle', country: 'US' },
			urls: {
				'wss:///ndt/v7/download':
					'wss://ndt-sea01.example:443/ndt/v7/download?access_token=test-token&index=0&locate_version=v2&metro_rank=0',
				'wss:///ndt/v7/upload':
					'wss://ndt-sea01.example:443/ndt/v7/upload?access_token=test-token&index=0&locate_version=v2&metro_rank=0',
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

/** A fake ndt7 client that reports server-side measurements.
 * Server AppInfo ElapsedTime is in microseconds (M-Lab spec), so a
 * 10 s measurement at `mbps` carries NumBytes = mbps*1e6*10/8. */
function serverMeasurementClient(downloadMbps: number, uploadMbps: number) {
	const serverData = (mbps: number) => ({
		AppInfo: { NumBytes: (mbps * 1e6 * 10) / 8, ElapsedTime: 10_000_000 },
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
		// The server hostname is passed through, with the data policy
		// accepted, so the library skips its own Locate call. The
		// access_token from Locate's URL must ride along in metadata —
		// M-Lab servers reject tokenless connections.
		const config = client.test.mock.calls[0][0] as Record<string, unknown>
		expect(config.server).toBe('ndt-sea01.example')
		expect(config.userAcceptedDataPolicy).toBe(true)
		expect(config.metadata).toMatchObject({ access_token: 'test-token' })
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

	it('calls Locate fresh for every run — its access_token lives ~60 s', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		const deps = {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: serverMeasurementClient(100, 25) as never,
		}
		await runSpeedTest(null, noopProgress, deps)
		await runSpeedTest(null, noopProgress, deps)
		expect(fetchImpl).toHaveBeenCalledTimes(2)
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

	it('streams live download speed that moves up and down during the test', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		// Server samples (cumulative bytes, elapsed µs): 12.5 MB @ 2 s,
		// 50 MB @ 4 s, 62.5 MB @ 6 s — interval speeds 50, 150, 50 Mbps.
		const sample = (bytes: number, elapsedUs: number) => ({
			AppInfo: { NumBytes: bytes, ElapsedTime: elapsedUs },
			TCPInfo: { MinRTT: 12000 },
		})
		const progress: number[] = []
		const onProgress = (p: { phase: string; currentMbps: number | null }) => {
			if (p.phase === 'download' && p.currentMbps !== null) {
				progress.push(p.currentMbps)
			}
		}
		const client = {
			test: vi.fn(
				async (
					_config: unknown,
					callbacks: Record<string, (e: never) => void>
				) => {
					callbacks.downloadMeasurement({
						Source: 'server',
						Data: sample(12_500_000, 2_000_000),
					})
					callbacks.downloadMeasurement({
						Source: 'server',
						Data: sample(50_000_000, 4_000_000),
					})
					callbacks.downloadMeasurement({
						Source: 'server',
						Data: sample(62_500_000, 6_000_000),
					})
					callbacks.downloadComplete({
						LastServerMeasurement: sample(125_000_000, 10_000_000),
					})
					callbacks.uploadMeasurement({
						Source: 'server',
						Data: sample(31_250_000, 10_000_000),
					})
					callbacks.uploadComplete({
						LastServerMeasurement: sample(31_250_000, 10_000_000),
					})
					return 0
				}
			),
		}
		const result = await runSpeedTest(null, onProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: client as never,
		})
		expect(progress).toHaveLength(3)
		expect(progress[0]).toBeCloseTo(50)
		expect(progress[1]).toBeCloseTo(150)
		expect(progress[2]).toBeCloseTo(50)
		// Final values are the cumulative averages, not the last interval.
		expect(result.downloadMbps).toBeCloseTo(100)
		expect(result.uploadMbps).toBeCloseTo(25)
	})

	it('reads server ElapsedTime as microseconds, not seconds', async () => {
		const fetchImpl = vi.fn(async () =>
			locateResponse()
		) as unknown as FetchStub
		// 100 Mbps for 10 s = 125 MB; ElapsedTime 10_000_000 µs.
		const client = serverMeasurementClient(100, 25)
		const result = await runSpeedTest(null, noopProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: client as never,
		})
		expect(result.downloadMbps).toBeCloseTo(100)
		expect(result.uploadMbps).toBeCloseTo(25)
	})
})

describe('runSpeedTest Cloudflare fallback', () => {
	it('streams live progress and measures with Cloudflare when NDT7 fails', async () => {
		let clock = 0
		const now = () => {
			clock += 500
			return clock
		}
		/** A streaming body that yields the given chunk sizes in order. */
		const streamingBody = (sizes: number[]) => {
			let index = 0
			return {
				getReader: () => ({
					read: async () => {
						if (index >= sizes.length) {
							return { done: true, value: undefined }
						}
						return {
							done: false,
							value: new Uint8Array(sizes[index++]),
						}
					},
				}),
			}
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
					body: streamingBody([2_000_000, 8_000_000, 5_000_000, 10_000_000]),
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
		const downloadProgress: number[] = []
		const uploadProgress: number[] = []
		const onProgress = (p: { phase: string; currentMbps: number | null }) => {
			if (p.phase === 'download' && p.currentMbps !== null) {
				downloadProgress.push(p.currentMbps)
			}
			if (p.phase === 'upload' && p.currentMbps !== null) {
				uploadProgress.push(p.currentMbps)
			}
		}
		const result = await runSpeedTest(null, onProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: failingClient as never,
			now,
		})
		expect(result.engine).toBe('cloudflare')
		// 25 MB in 2.5 s = 80 Mbps down; 10 MB in 2.5 s = 32 Mbps up.
		expect(result.downloadMbps).toBeCloseTo(80)
		expect(result.uploadMbps).toBeCloseTo(32)
		expect(result.locationLabel).toBe('Cloudflare SFO')
		// Live download speed reported per chunk, moving as chunks land:
		// 2 MB/0.5 s, 10 MB/1 s, 15 MB/1.5 s, 25 MB/2 s.
		expect(downloadProgress).toHaveLength(4)
		expect(downloadProgress[0]).toBeCloseTo(32)
		expect(downloadProgress[1]).toBeCloseTo(80)
		expect(downloadProgress[3]).toBeCloseTo(100)
		expect(new Set(downloadProgress).size).toBeGreaterThan(1)
		// One live report per upload chunk.
		expect(uploadProgress).toHaveLength(5)
		expect(uploadProgress.every((v) => v > 0)).toBe(true)
	})

	it('still measures when the response cannot stream', async () => {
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
		const downloadProgress: number[] = []
		const onProgress = (p: { phase: string; currentMbps: number | null }) => {
			if (p.phase === 'download' && p.currentMbps !== null) {
				downloadProgress.push(p.currentMbps)
			}
		}
		const result = await runSpeedTest(null, onProgress, {
			fetchImpl: fetchImpl as unknown as typeof fetch,
			ndt7Client: failingClient as never,
			now,
		})
		expect(result.engine).toBe('cloudflare')
		expect(result.downloadMbps).toBeCloseTo(100)
		// No live download reports without a stream — only the final.
		expect(downloadProgress).toHaveLength(0)
	})
})
