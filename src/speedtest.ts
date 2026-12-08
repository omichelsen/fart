/** Speed measurement: M-Lab NDT7 primary, Cloudflare fallback.
 *
 * NDT7 (official @m-lab/ndt7 client, 0.1.5): the library discovers a
 * server through M-Lab Locate and runs a ~10 s download test followed
 * by a ~10 s upload test over WebSocket, in web workers. We do the
 * Locate call ourselves so we can (a) pass GPS coordinates and
 * (b) learn the server's city for the history location label, then
 * pass the hostname as `config.server` so the library skips its own
 * Locate call.
 *
 * The catch: Locate's URLs carry an `access_token` query parameter
 * and M-Lab's servers reject connections without it. Passing only
 * the hostname makes the library build tokenless URLs, every NDT7
 * connection is refused, and the app silently falls back to
 * Cloudflare (that was the bug until 2026-12-08). So the query
 * parameters from Locate's download URL go through `config.metadata`
 * — the library puts metadata on the measurement URLs as the query
 * string, which reconstructs Locate's URL. The token lives ~60 s,
 * so Locate is called fresh for every test run; caching it (as an
 * earlier version did, to dodge Locate rate-limiting) hands out
 * expired tokens.
 *
 * Throughput is taken from the server-side measurement
 * (AppInfo.NumBytes / ElapsedTime) when present; the client-side
 * MeanClientMbps is the fallback. Units differ per source — the
 * server's ElapsedTime is microseconds, the client's is seconds —
 * see serverCumulativeMbps/clientCumulativeMbps. Live speed during a
 * test is the bytes gained between consecutive samples, so the gauge
 * moves up and down in real time. Latency is the smallest server
 * TCPInfo MinRTT seen (microseconds, per the ndt7 spec).
 *
 * Cloudflare fallback (undocumented public endpoints, plan B only):
 * timed downloads from /__down and uploads to /__up, plus
 * /cdn-cgi/trace for the datacenter code. Used only when NDT7 fails.
 */

import ndt7, {
	type Ndt7Callbacks,
	type Ndt7CompleteEvent,
	type Ndt7MeasurementData,
	type Ndt7MeasurementEvent,
} from '@m-lab/ndt7'
import type { Coordinates } from './location'

export type Engine = 'ndt7' | 'cloudflare'
export type TestPhase = 'locating' | 'download' | 'upload'

export interface SpeedResult {
	downloadMbps: number
	uploadMbps: number
	latencyMs: number | null
	serverLabel: string
	locationLabel: string
	/** 'device' = reverse-geocoded from the device GPS (see geocode.ts);
	 * 'server' = the nearest test server's city — the fallback, shown
	 * honestly as such in the UI. */
	locationKind: 'device' | 'server'
	engine: Engine
	date: string
}

export interface TestProgress {
	phase: TestPhase
	/** Live throughput in the current phase, Mbps, or null if unknown. */
	currentMbps: number | null
	downloadMbps: number | null
	uploadMbps: number | null
}

export interface SpeedTestDeps {
	fetchImpl?: typeof fetch
	ndt7Client?: typeof ndt7
	/** Clock for the Cloudflare fallback timings (performance.now). */
	now?: () => number
}

const LOCATE_URL = 'https://locate.measurementlab.net/v2/nearest/ndt/ndt7'
const CLIENT_NAME = 'fart'
const CLIENT_VERSION = '0.1.0'

interface LocatedServer {
	hostname: string
	city: string
	country: string
	/** Query parameters from Locate's download URL — the access_token
	 * the server requires, plus index/locate_version/metro_rank. */
	queryParams: Record<string, string>
}

interface LocateResponse {
	results?: Array<{
		machine?: string
		location?: { city?: string; country?: string }
		urls?: Record<string, string>
	}>
}

async function discoverServer(
	fetchImpl: typeof fetch,
	coords: Coordinates | null
): Promise<LocatedServer> {
	const url = new URL(LOCATE_URL)
	url.searchParams.set('client_name', CLIENT_NAME)
	url.searchParams.set('client_version', CLIENT_VERSION)
	if (coords) {
		url.searchParams.set('latitude', String(coords.latitude))
		url.searchParams.set('longitude', String(coords.longitude))
	}
	const response = await fetchImpl(url.toString())
	if (!response.ok) {
		throw new Error(`M-Lab Locate failed: HTTP ${response.status}`)
	}
	const body = (await response.json()) as LocateResponse
	const first = body.results?.[0]
	const downloadUrl = first?.urls?.['wss:///ndt/v7/download']
	if (!first || !downloadUrl) {
		throw new Error('M-Lab Locate returned no server')
	}
	const parsed = new URL(downloadUrl)
	return {
		hostname: parsed.hostname,
		city: first.location?.city ?? 'Unknown',
		country: first.location?.country ?? '',
		queryParams: Object.fromEntries(parsed.searchParams),
	}
}

/** Throughput, per source — the two sides disagree on units, and that
 * disagreement is what used to freeze the needle.
 *
 * Server measurements come from ndt-server: AppInfo.ElapsedTime is in
 * microseconds (M-Lab spec / BigQuery schema: "the duration of the
 * measurement as measured by the M-Lab server in microseconds"), so
 * Mbps is bytes*8/elapsed — bits per microsecond is already
 * megabits per second. The old code divided by 1e6 as well, which
 * made every server-side value ~0 and, because the server value was
 * preferred, masked the correct client measurements arriving 4x/s.
 *
 * The JS client's own measurements (from the download/upload workers)
 * use ElapsedTime in seconds and report MeanClientMbps directly. */

function serverCumulativeMbps(
	data: Ndt7MeasurementData | undefined
): number | null {
	const appInfo = data?.AppInfo
	if (
		appInfo &&
		typeof appInfo.NumBytes === 'number' &&
		typeof appInfo.ElapsedTime === 'number' &&
		appInfo.ElapsedTime > 0
	) {
		return (appInfo.NumBytes * 8) / appInfo.ElapsedTime
	}
	return null
}

function clientCumulativeMbps(
	data: Ndt7MeasurementData | undefined
): number | null {
	if (typeof data?.MeanClientMbps === 'number') {
		return data.MeanClientMbps
	}
	const appInfo = data?.AppInfo
	if (
		appInfo &&
		typeof appInfo.NumBytes === 'number' &&
		typeof appInfo.ElapsedTime === 'number' &&
		appInfo.ElapsedTime > 0
	) {
		return (appInfo.NumBytes * 8) / appInfo.ElapsedTime / 1e6
	}
	if (
		typeof data?.NumBytes === 'number' &&
		typeof data?.ElapsedTime === 'number' &&
		data.ElapsedTime > 0
	) {
		return (data.NumBytes * 8) / data.ElapsedTime / 1e6
	}
	return null
}

function cumulativeMbps(
	source: 'server' | 'client',
	data: Ndt7MeasurementData | undefined
): number | null {
	return source === 'server'
		? serverCumulativeMbps(data)
		: clientCumulativeMbps(data)
}

interface ThroughputSample {
	bytes: number
	/** Elapsed time since the subtest started, microseconds. */
	elapsedUs: number
}

function sampleFor(
	source: 'server' | 'client',
	data: Ndt7MeasurementData | undefined
): ThroughputSample | null {
	const appInfo = data?.AppInfo
	if (
		appInfo &&
		typeof appInfo.NumBytes === 'number' &&
		typeof appInfo.ElapsedTime === 'number' &&
		appInfo.ElapsedTime > 0
	) {
		return {
			bytes: appInfo.NumBytes,
			elapsedUs:
				source === 'server' ? appInfo.ElapsedTime : appInfo.ElapsedTime * 1e6,
		}
	}
	if (
		source === 'client' &&
		typeof data?.NumBytes === 'number' &&
		typeof data?.ElapsedTime === 'number' &&
		data.ElapsedTime > 0
	) {
		return { bytes: data.NumBytes, elapsedUs: data.ElapsedTime * 1e6 }
	}
	return null
}

/** Live speed: bytes gained since the previous sample over the time
 * between samples. This is real throughput over a real interval, so
 * the needle moves up and down during the test instead of sitting on
 * the running average. Falls back to the cumulative average for the
 * first sample (or when a sample carries no byte counter). */
function liveMbps(
	source: 'server' | 'client',
	data: Ndt7MeasurementData | undefined,
	prev: ThroughputSample | null
): { mbps: number; sample: ThroughputSample | null } | null {
	const sample = sampleFor(source, data)
	if (sample) {
		if (
			prev &&
			sample.elapsedUs > prev.elapsedUs &&
			sample.bytes > prev.bytes
		) {
			return {
				mbps:
					((sample.bytes - prev.bytes) * 8) /
					(sample.elapsedUs - prev.elapsedUs),
				sample,
			}
		}
		return { mbps: (sample.bytes * 8) / sample.elapsedUs, sample }
	}
	const cumulative = cumulativeMbps(source, data)
	return cumulative === null ? null : { mbps: cumulative, sample: null }
}

interface DirectionState {
	server: Ndt7MeasurementData | undefined
	client: Ndt7MeasurementData | undefined
	lastLive: number | null
	lastSample: ThroughputSample | null
}

function emptyDirection(): DirectionState {
	return {
		server: undefined,
		client: undefined,
		lastLive: null,
		lastSample: null,
	}
}

async function runNdt7(
	coords: Coordinates | null,
	onProgress: (progress: TestProgress) => void,
	deps: SpeedTestDeps
): Promise<SpeedResult> {
	const fetchImpl = deps.fetchImpl ?? fetch
	const client = deps.ndt7Client ?? ndt7
	onProgress({
		phase: 'locating',
		currentMbps: null,
		downloadMbps: null,
		uploadMbps: null,
	})
	const server = await discoverServer(fetchImpl, coords)

	const download = emptyDirection()
	const upload = emptyDirection()
	let minRttUs: number | null = null
	let downloadMbps: number | null = null

	const noteRtt = (data: Ndt7MeasurementData | undefined) => {
		const rtt = data?.TCPInfo?.MinRTT
		if (typeof rtt === 'number' && (minRttUs === null || rtt < minRttUs)) {
			minRttUs = rtt
		}
	}
	const noteMeasurement = (
		state: DirectionState,
		event: Ndt7MeasurementEvent
	) => {
		if (event.Source === 'server') {
			state.server = event.Data
		} else {
			state.client = event.Data
		}
		noteRtt(event.Data)
		const live = liveMbps(event.Source, event.Data, state.lastSample)
		if (live !== null) {
			state.lastLive = live.mbps
			if (live.sample) {
				state.lastSample = live.sample
			}
		}
	}

	const callbacks: Ndt7Callbacks = {
		error: (message) => {
			throw new Error(`NDT7 error: ${message}`)
		},
		downloadMeasurement: (event) => {
			noteMeasurement(download, event)
			onProgress({
				phase: 'download',
				currentMbps: download.lastLive,
				downloadMbps: download.lastLive,
				uploadMbps: null,
			})
		},
		downloadComplete: (event: Ndt7CompleteEvent) => {
			download.server = event.LastServerMeasurement ?? download.server
			download.client = event.LastClientMeasurement ?? download.client
			noteRtt(event.LastServerMeasurement)
			downloadMbps =
				cumulativeMbps('server', event.LastServerMeasurement) ??
				cumulativeMbps('client', event.LastClientMeasurement) ??
				download.lastLive
		},
		uploadMeasurement: (event) => {
			noteMeasurement(upload, event)
			onProgress({
				phase: 'upload',
				currentMbps: upload.lastLive,
				downloadMbps,
				uploadMbps: upload.lastLive,
			})
		},
		uploadComplete: (event: Ndt7CompleteEvent) => {
			upload.server = event.LastServerMeasurement ?? upload.server
			upload.client = event.LastClientMeasurement ?? upload.client
			noteRtt(event.LastServerMeasurement)
		},
	}

	const returnCode = await client.test(
		{
			server: server.hostname,
			// The Locate query parameters (access_token above all) ride
			// along as metadata — the library puts metadata on the
			// measurement URLs, and the server rejects tokenless
			// connections. See the header comment.
			metadata: {
				client_name: CLIENT_NAME,
				client_version: CLIENT_VERSION,
				...server.queryParams,
			},
			userAcceptedDataPolicy: true,
			downloadworkerfile: '/ndt7-download-worker.js',
			uploadworkerfile: '/ndt7-upload-worker.js',
		},
		callbacks
	)
	const finalDownload =
		downloadMbps ??
		cumulativeMbps('server', download.server) ??
		cumulativeMbps('client', download.client)
	const finalUpload =
		cumulativeMbps('server', upload.server) ??
		cumulativeMbps('client', upload.client)
	if (returnCode !== 0 || finalDownload === null || finalUpload === null) {
		throw new Error('NDT7 test did not complete')
	}
	const locationLabel = server.country
		? `${server.city}, ${server.country}`
		: server.city
	return {
		downloadMbps: finalDownload,
		uploadMbps: finalUpload,
		latencyMs: minRttUs === null ? null : minRttUs / 1000,
		serverLabel: `M-Lab ${locationLabel} (${server.hostname})`,
		locationLabel,
		locationKind: 'server',
		engine: 'ndt7',
		date: new Date().toISOString(),
	}
}

/* ---- Cloudflare fallback ---- */

const CF_BASE = 'https://speed.cloudflare.com'

function parseTrace(text: string): { loc: string } {
	const loc = /^loc=(.+)$/m.exec(text)?.[1]?.trim() ?? ''
	return { loc }
}

async function cfLatencyMs(
	fetchImpl: typeof fetch,
	now: () => number
): Promise<number | null> {
	const samples: number[] = []
	for (let i = 0; i < 3; i++) {
		const start = now()
		try {
			const response = await fetchImpl(`${CF_BASE}/__down?bytes=1000`)
			await response.arrayBuffer()
			samples.push(now() - start)
		} catch {
			// A failed sample just doesn't count.
		}
	}
	if (samples.length === 0) {
		return null
	}
	samples.sort((a, b) => a - b)
	return samples[Math.floor(samples.length / 2)]
}

/** Live progress at most this often — the gauge re-renders per report,
 * so chunk arrivals faster than this are coalesced. */
const CF_PROGRESS_MIN_MS = 100

interface CfTransfer {
	bytesTransferred: number
	elapsedMs: number
}

/** One download: stream the body chunk by chunk and report live
 * throughput as the bytes arrive, so the needle moves during the
 * download instead of freezing until the whole body is buffered.
 * Falls back to a single buffered read when the response has no
 * stream (older browsers). */
async function cfDownloadOnce(
	fetchImpl: typeof fetch,
	now: () => number,
	bytes: number,
	onProgress: (progress: TestProgress) => void
): Promise<CfTransfer> {
	const response = await fetchImpl(`${CF_BASE}/__down?bytes=${bytes}`)
	const start = now()
	let lastReport = start
	const report = (received: number, at: number) => {
		const elapsedMs = at - start
		if (elapsedMs <= 0) {
			return
		}
		const currentMbps = (received * 8) / (elapsedMs / 1000) / 1e6
		onProgress({
			phase: 'download',
			currentMbps,
			downloadMbps: currentMbps,
			uploadMbps: null,
		})
	}
	const reader = response.body?.getReader?.()
	if (!reader) {
		const buf = await response.arrayBuffer()
		return { bytesTransferred: buf.byteLength, elapsedMs: now() - start }
	}
	let received = 0
	for (;;) {
		const { done, value } = await reader.read()
		if (done) {
			break
		}
		received += value.byteLength
		const at = now()
		if (at - lastReport >= CF_PROGRESS_MIN_MS) {
			lastReport = at
			report(received, at)
		}
	}
	return { bytesTransferred: received, elapsedMs: now() - start }
}

async function cfDownloadMbps(
	fetchImpl: typeof fetch,
	now: () => number,
	onProgress: (progress: TestProgress) => void
): Promise<number> {
	// A sub-second download says nothing about the link; go bigger.
	for (const bytes of [25_000_000, 100_000_000]) {
		const { bytesTransferred, elapsedMs } = await cfDownloadOnce(
			fetchImpl,
			now,
			bytes,
			onProgress
		)
		if (elapsedMs >= 1500 || bytes === 100_000_000) {
			return (bytesTransferred * 8) / (elapsedMs / 1000) / 1e6
		}
	}
	throw new Error('unreachable')
}

/** Upload in chunks and report live throughput after each one.
 * fetch has no upload-progress events, so the chunks themselves are
 * the progress signal: each finished chunk is a real measurement of
 * real bytes over real time, never an animated guess. Same sizing as
 * before — 10 MB, escalated to 25 MB total when the link is fast. */
async function cfUploadMbps(
	fetchImpl: typeof fetch,
	now: () => number,
	onProgress: (progress: TestProgress) => void
): Promise<number> {
	const start = now()
	let sent = 0
	let lastAt = start
	const postChunk = async (bytes: number) => {
		const response = await fetchImpl(`${CF_BASE}/__up`, {
			method: 'POST',
			body: new Uint8Array(bytes) as unknown as BodyInit,
		})
		await response.arrayBuffer()
		sent += bytes
		lastAt = now()
		const elapsedMs = lastAt - start
		if (elapsedMs > 0) {
			const currentMbps = (sent * 8) / (elapsedMs / 1000) / 1e6
			onProgress({
				phase: 'upload',
				currentMbps,
				downloadMbps: null,
				uploadMbps: currentMbps,
			})
		}
	}
	for (let i = 0; i < 5; i++) {
		await postChunk(2_000_000)
	}
	if (lastAt - start < 1500) {
		for (let i = 0; i < 3; i++) {
			await postChunk(5_000_000)
		}
	}
	return (sent * 8) / ((lastAt - start) / 1000) / 1e6
}

async function runCloudflare(
	onProgress: (progress: TestProgress) => void,
	deps: SpeedTestDeps
): Promise<SpeedResult> {
	const fetchImpl = deps.fetchImpl ?? fetch
	const now = deps.now ?? (() => performance.now())
	onProgress({
		phase: 'locating',
		currentMbps: null,
		downloadMbps: null,
		uploadMbps: null,
	})
	let datacenter = ''
	try {
		const trace = await fetchImpl(`${CF_BASE}/cdn-cgi/trace`)
		datacenter = parseTrace(await trace.text()).loc
	} catch {
		// No datacenter label; the test still runs.
	}
	const latencyMs = await cfLatencyMs(fetchImpl, now)
	const downloadMbps = await cfDownloadMbps(fetchImpl, now, onProgress)
	const uploadMbps = await cfUploadMbps(fetchImpl, now, onProgress)
	const locationLabel = datacenter ? `Cloudflare ${datacenter}` : 'Cloudflare'
	return {
		downloadMbps,
		uploadMbps,
		latencyMs,
		serverLabel: locationLabel,
		locationLabel,
		locationKind: 'server',
		engine: 'cloudflare',
		date: new Date().toISOString(),
	}
}

/** Run a full test: NDT7 first, Cloudflare if NDT7 fails outright. */
export async function runSpeedTest(
	coords: Coordinates | null,
	onProgress: (progress: TestProgress) => void,
	deps: SpeedTestDeps = {}
): Promise<SpeedResult> {
	try {
		return await runNdt7(coords, onProgress, deps)
	} catch (ndt7Error) {
		// The fallback is plan B, not a silent swap: the result says
		// which engine ran it, and the caller still sees the NDT7
		// failure in the console for debugging.
		console.warn('NDT7 failed, falling back to Cloudflare', ndt7Error)
		return await runCloudflare(onProgress, deps)
	}
}
