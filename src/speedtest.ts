/** Speed measurement: M-Lab NDT7 primary, Cloudflare fallback.
 *
 * NDT7 (official @m-lab/ndt7 client, 0.1.5): the library discovers a
 * server through M-Lab Locate and runs a ~10 s download test followed
 * by a ~10 s upload test over WebSocket, in web workers. We do the
 * Locate call ourselves so we can (a) pass GPS coordinates, (b) cache
 * the result for a few minutes — the standard Locate endpoint is
 * rate-limited and answers 429s when hammered — and (c) learn the
 * server's city for the history location label. With a cached server
 * we pass its hostname as `config.server`, which makes the library
 * skip its own Locate call.
 *
 * Throughput is taken from the server-side measurement
 * (AppInfo.NumBytes / ElapsedTime) when present; the client-side
 * MeanClientMbps is the fallback. Latency is the smallest server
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
const LOCATE_TTL_MS = 5 * 60 * 1000
const CLIENT_NAME = 'fart'
const CLIENT_VERSION = '0.1.0'

interface LocatedServer {
	hostname: string
	city: string
	country: string
}

let locateCache: { at: number; server: LocatedServer } | null = null

/** Test-only: drop the cached Locate result. */
export function clearLocateCache(): void {
	locateCache = null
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
	const now = Date.now()
	if (locateCache && now - locateCache.at < LOCATE_TTL_MS) {
		return locateCache.server
	}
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
	const server: LocatedServer = {
		hostname: new URL(downloadUrl).hostname,
		city: first.location?.city ?? 'Unknown',
		country: first.location?.country ?? '',
	}
	locateCache = { at: now, server }
	return server
}

function serverThroughputMbps(
	data: Ndt7MeasurementData | undefined
): number | null {
	const appInfo = data?.AppInfo
	if (
		appInfo &&
		typeof appInfo.NumBytes === 'number' &&
		typeof appInfo.ElapsedTime === 'number' &&
		appInfo.ElapsedTime > 0
	) {
		return (appInfo.NumBytes * 8) / appInfo.ElapsedTime / 1e6
	}
	return null
}

function clientThroughputMbps(
	data: Ndt7MeasurementData | undefined
): number | null {
	return typeof data?.MeanClientMbps === 'number' ? data.MeanClientMbps : null
}

function bestThroughputMbps(
	data: Ndt7MeasurementData | undefined
): number | null {
	return serverThroughputMbps(data) ?? clientThroughputMbps(data)
}

interface DirectionState {
	server: Ndt7MeasurementData | undefined
	client: Ndt7MeasurementData | undefined
	lastLive: number | null
}

function emptyDirection(): DirectionState {
	return { server: undefined, client: undefined, lastLive: null }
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
		const live = bestThroughputMbps(event.Data)
		if (live !== null) {
			state.lastLive = live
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
				bestThroughputMbps(event.LastServerMeasurement) ??
				bestThroughputMbps(event.LastClientMeasurement) ??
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
			metadata: { client_name: CLIENT_NAME, client_version: CLIENT_VERSION },
			userAcceptedDataPolicy: true,
			downloadworkerfile: '/ndt7-download-worker.js',
			uploadworkerfile: '/ndt7-upload-worker.js',
		},
		callbacks
	)
	const finalDownload =
		downloadMbps ??
		bestThroughputMbps(download.server) ??
		bestThroughputMbps(download.client)
	const finalUpload =
		bestThroughputMbps(upload.server) ?? bestThroughputMbps(upload.client)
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

async function cfDownloadMbps(
	fetchImpl: typeof fetch,
	now: () => number
): Promise<number> {
	let bytes = 25_000_000
	let start = now()
	let response = await fetchImpl(`${CF_BASE}/__down?bytes=${bytes}`)
	const first = await response.arrayBuffer()
	let elapsedMs = now() - start
	// A sub-second download says nothing about the link; go bigger.
	if (elapsedMs < 1500) {
		bytes = 100_000_000
		start = now()
		response = await fetchImpl(`${CF_BASE}/__down?bytes=${bytes}`)
		const second = await response.arrayBuffer()
		elapsedMs = now() - start
		return (second.byteLength * 8) / (elapsedMs / 1000) / 1e6
	}
	return (first.byteLength * 8) / (elapsedMs / 1000) / 1e6
}

async function cfUploadMbps(
	fetchImpl: typeof fetch,
	now: () => number
): Promise<number> {
	let bytes = 10_000_000
	let payload = new Uint8Array(bytes)
	let start = now()
	let response = await fetchImpl(`${CF_BASE}/__up`, {
		method: 'POST',
		body: payload as unknown as BodyInit,
	})
	await response.arrayBuffer()
	let elapsedMs = now() - start
	if (elapsedMs < 1500) {
		bytes = 25_000_000
		payload = new Uint8Array(bytes)
		start = now()
		response = await fetchImpl(`${CF_BASE}/__up`, {
			method: 'POST',
			body: payload as unknown as BodyInit,
		})
		await response.arrayBuffer()
		elapsedMs = now() - start
	}
	return (bytes * 8) / (elapsedMs / 1000) / 1e6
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
	onProgress({
		phase: 'download',
		currentMbps: null,
		downloadMbps: null,
		uploadMbps: null,
	})
	const downloadMbps = await cfDownloadMbps(fetchImpl, now)
	onProgress({
		phase: 'upload',
		currentMbps: downloadMbps,
		downloadMbps,
		uploadMbps: null,
	})
	const uploadMbps = await cfUploadMbps(fetchImpl, now)
	const locationLabel = datacenter ? `Cloudflare ${datacenter}` : 'Cloudflare'
	return {
		downloadMbps,
		uploadMbps,
		latencyMs,
		serverLabel: locationLabel,
		locationLabel,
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
