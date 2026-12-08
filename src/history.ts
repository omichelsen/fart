/** Local history: runs live in IndexedDB on the device, nothing is
 * uploaded anywhere. Plain IndexedDB, no wrapper dependency: the
 * store is one object store with a handful of calls, and a dependency
 * would buy nothing here. The grouping/statistics are pure functions
 * so they are testable without a database. */

import type { SpeedResult } from './speedtest'

export interface RunRecord extends SpeedResult {
	id: string
}

export interface LocationGroup {
	locationLabel: string
	runs: RunRecord[]
	peakDownloadMbps: number
	peakUploadMbps: number
	avgDownloadMbps: number
	avgUploadMbps: number
}

const DB_NAME = 'fart'
const STORE_NAME = 'runs'
const DB_VERSION = 1

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION)
		request.onupgradeneeded = () => {
			if (!request.result.objectStoreNames.contains(STORE_NAME)) {
				request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
			}
		}
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result)
		request.onerror = () => reject(request.error)
	})
}

export function newRunId(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
		return crypto.randomUUID()
	}
	return `${Date.now()}-${Math.floor(Math.random() * 1e9)}`
}

export async function saveRun(result: SpeedResult): Promise<RunRecord> {
	const record: RunRecord = { ...result, id: newRunId() }
	const db = await openDb()
	try {
		const tx = db.transaction(STORE_NAME, 'readwrite')
		await requestToPromise(tx.objectStore(STORE_NAME).add(record))
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve()
			tx.onerror = () => reject(tx.error)
		})
	} finally {
		db.close()
	}
	return record
}

export async function listRuns(): Promise<RunRecord[]> {
	const db = await openDb()
	try {
		const runs = await requestToPromise(
			db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll()
		)
		return (runs as RunRecord[]).sort((a, b) => (a.date < b.date ? 1 : -1))
	} finally {
		db.close()
	}
}

export async function clearHistory(): Promise<void> {
	const db = await openDb()
	try {
		const tx = db.transaction(STORE_NAME, 'readwrite')
		await requestToPromise(tx.objectStore(STORE_NAME).clear())
	} finally {
		db.close()
	}
}

/** Group runs by location label, newest group first, with peak and
 * average download/upload per location. */
export function groupRuns(runs: RunRecord[]): LocationGroup[] {
	const byLocation = new Map<string, RunRecord[]>()
	for (const run of runs) {
		const list = byLocation.get(run.locationLabel) ?? []
		list.push(run)
		byLocation.set(run.locationLabel, list)
	}
	const groups: LocationGroup[] = []
	for (const [locationLabel, groupRuns] of byLocation) {
		const sorted = [...groupRuns].sort((a, b) => (a.date < b.date ? 1 : -1))
		groups.push({
			locationLabel,
			runs: sorted,
			peakDownloadMbps: Math.max(...sorted.map((r) => r.downloadMbps)),
			peakUploadMbps: Math.max(...sorted.map((r) => r.uploadMbps)),
			avgDownloadMbps:
				sorted.reduce((sum, r) => sum + r.downloadMbps, 0) / sorted.length,
			avgUploadMbps:
				sorted.reduce((sum, r) => sum + r.uploadMbps, 0) / sorted.length,
		})
	}
	groups.sort((a, b) => (a.runs[0].date < b.runs[0].date ? 1 : -1))
	return groups
}
