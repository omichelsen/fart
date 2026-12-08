/** Small number/date formatting helpers for the UI. */

export function formatMbps(value: number | null | undefined): string {
	if (value === null || value === undefined || Number.isNaN(value)) {
		return '—'
	}
	if (value >= 100) {
		return String(Math.round(value))
	}
	return value.toFixed(1)
}

export function formatMs(value: number | null | undefined): string {
	if (value === null || value === undefined || Number.isNaN(value)) {
		return '—'
	}
	return `${Math.round(value)} ms`
}

export function formatRunDate(isoDate: string): string {
	const date = new Date(isoDate)
	if (Number.isNaN(date.getTime())) {
		return isoDate
	}
	return date.toLocaleString(undefined, {
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
	})
}
