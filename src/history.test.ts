import { formatMbps, formatMs } from './format'
import { groupRuns, type RunRecord } from './history'

function run(overrides: Partial<RunRecord> & { date: string }): RunRecord {
	return {
		id: 'r1',
		downloadMbps: 100,
		uploadMbps: 20,
		latencyMs: 12,
		serverLabel: 'M-Lab Seattle, US (ndt.example)',
		locationLabel: 'Seattle, US',
		locationKind: 'server',
		engine: 'ndt7',
		date: '2026-12-08T10:00:00.000Z',
		...overrides,
	}
}

describe('formatMbps', () => {
	it('shows one decimal below 100 Mbps', () => {
		expect(formatMbps(42.34)).toBe('42.3')
	})

	it('rounds to whole Mbps at 100 and above', () => {
		expect(formatMbps(123.6)).toBe('124')
	})

	it('shows a dash for missing values', () => {
		expect(formatMbps(null)).toBe('—')
		expect(formatMbps(undefined)).toBe('—')
	})
})

describe('formatMs', () => {
	it('rounds latency to whole milliseconds', () => {
		expect(formatMs(12.4)).toBe('12 ms')
	})

	it('shows a dash for missing values', () => {
		expect(formatMs(null)).toBe('—')
	})
})

describe('groupRuns', () => {
	it('returns no groups for no runs', () => {
		expect(groupRuns([])).toEqual([])
	})

	it('groups by location with peak and average per location', () => {
		const runs = [
			run({
				id: 'a',
				locationLabel: 'Seattle, US',
				downloadMbps: 100,
				uploadMbps: 20,
			}),
			run({
				id: 'b',
				locationLabel: 'Seattle, US',
				downloadMbps: 50,
				uploadMbps: 10,
				date: '2026-12-08T11:00:00.000Z',
			}),
			run({
				id: 'c',
				locationLabel: 'Portland, US',
				downloadMbps: 200,
				uploadMbps: 40,
				date: '2026-12-07T10:00:00.000Z',
			}),
		]
		const groups = groupRuns(runs)
		expect(groups).toHaveLength(2)
		const seattle = groups.find((g) => g.locationLabel === 'Seattle, US')
		expect(seattle?.peakDownloadMbps).toBe(100)
		expect(seattle?.peakUploadMbps).toBe(20)
		expect(seattle?.avgDownloadMbps).toBe(75)
		expect(seattle?.avgUploadMbps).toBe(15)
		expect(seattle?.runs.map((r) => r.id)).toEqual(['b', 'a'])
		const portland = groups.find((g) => g.locationLabel === 'Portland, US')
		expect(portland?.peakDownloadMbps).toBe(200)
		expect(portland?.avgDownloadMbps).toBe(200)
	})

	it('orders groups by their newest run first', () => {
		const runs = [
			run({
				id: 'old',
				locationLabel: 'Portland, US',
				date: '2026-12-01T10:00:00.000Z',
			}),
			run({
				id: 'new',
				locationLabel: 'Seattle, US',
				date: '2026-12-08T10:00:00.000Z',
			}),
		]
		expect(groupRuns(runs).map((g) => g.locationLabel)).toEqual([
			'Seattle, US',
			'Portland, US',
		])
	})
})
