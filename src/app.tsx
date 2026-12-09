import { h } from 'preact'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { formatMbps, formatMs, formatRunDate } from './format'
import { Gauge } from './gauge'
import { InstallBanner } from './install-banner'
import { reverseGeocode } from './geocode'
import { pageIndexFromScroll, pageOffset } from './pager'
import {
	clearHistory,
	groupRuns,
	listRuns,
	saveRun,
	type RunRecord,
} from './history'
import { getPosition } from './location'
import {
	runSpeedTest,
	type SpeedResult,
	type TestPhase,
	type TestProgress,
} from './speedtest'

export function App() {
	const [running, setRunning] = useState(false)
	const [phase, setPhase] = useState<TestPhase | null>(null)
	const [liveMbps, setLiveMbps] = useState<number | null>(null)
	const [result, setResult] = useState<SpeedResult | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [runs, setRuns] = useState<RunRecord[]>([])
	const [historyFailed, setHistoryFailed] = useState(false)
	/** Offline is a state of its own, not an error: with no
	 * connection there is nothing to test, so the gauge disables
	 * and says so instead of failing with a fetch error. */
	const [online, setOnline] = useState(navigator.onLine)

	useEffect(() => {
		const goOnline = () => setOnline(true)
		const goOffline = () => setOnline(false)
		window.addEventListener('online', goOnline)
		window.addEventListener('offline', goOffline)
		return () => {
			window.removeEventListener('online', goOnline)
			window.removeEventListener('offline', goOffline)
		}
	}, [])
	/** Clear-history confirmation: first tap arms, second tap clears.
	 * Armed state expires on its own and when the user taps elsewhere,
	 * so a stray tap can never wipe history. No confirm() dialog. */
	const [clearArmed, setClearArmed] = useState(false)
	const clearArmTimerRef = useRef<number | null>(null)
	const clearButtonRef = useRef<HTMLButtonElement | null>(null)

	useEffect(() => {
		listRuns()
			.then(setRuns)
			.catch(() => setHistoryFailed(true))
	}, [])

	useEffect(() => {
		if (!clearArmed) {
			return
		}
		clearArmTimerRef.current = window.setTimeout(() => {
			setClearArmed(false)
		}, 4000)
		const disarmOnOutsideTap = (event: PointerEvent) => {
			if (
				clearButtonRef.current &&
				!clearButtonRef.current.contains(event.target as Node)
			) {
				setClearArmed(false)
			}
		}
		document.addEventListener('pointerdown', disarmOnOutsideTap)
		return () => {
			if (clearArmTimerRef.current !== null) {
				window.clearTimeout(clearArmTimerRef.current)
				clearArmTimerRef.current = null
			}
			document.removeEventListener('pointerdown', disarmOnOutsideTap)
		}
	}, [clearArmed])

	const startTest = useCallback(async () => {
		if (running || !navigator.onLine) {
			return
		}
		setRunning(true)
		setError(null)
		setResult(null)
		setLiveMbps(null)
		setPhase('locating')
		try {
			// GPS is optional and never blocks: a 5 s timeout or a
			// denial just means Locate picks a server by IP instead.
			const coords = await getPosition()
			// The city lookup runs in parallel with the ~20 s test and
			// never delays it: by the time the test finishes it has
			// either resolved or timed out (5 s, see geocode.ts).
			const deviceLabelPromise = coords
				? reverseGeocode(coords)
				: Promise.resolve(null)
			const onProgress = (progress: TestProgress) => {
				setPhase(progress.phase)
				setLiveMbps(progress.currentMbps)
			}
			const testResult = await runSpeedTest(coords, onProgress)
			const deviceLabel = await deviceLabelPromise
			if (deviceLabel) {
				testResult.locationLabel = deviceLabel
				testResult.locationKind = 'device'
			}
			setResult(testResult)
			setLiveMbps(testResult.downloadMbps)
			try {
				const record = await saveRun(testResult)
				setRuns((previous) => [record, ...previous])
			} catch {
				setHistoryFailed(true)
			}
		} catch (err) {
			// A dropped connection mid-test lands in the offline
			// state above; an error box on top of it would just
			// repeat the same news in worse words ("Load failed").
			if (navigator.onLine) {
				const message = err instanceof Error ? err.message : ''
				setError(
					/load failed|failed to fetch|network/i.test(message)
						? "Couldn't reach the test servers. Check your connection and try again."
						: message || 'The test failed. Check your connection and try again.'
				)
			}
		} finally {
			setRunning(false)
			setPhase(null)
		}
	}, [running])

	const handleClearHistory = useCallback(async () => {
		if (!clearArmed) {
			setClearArmed(true)
			return
		}
		setClearArmed(false)
		try {
			await clearHistory()
			setRuns([])
		} catch {
			setHistoryFailed(true)
		}
	}, [clearArmed])

	const groups = groupRuns(runs)

	/** Two-page pager, the Banetid pattern (see AGENTS.md): page 1 is
	 * the gauge, page 2 is history. Which page is showing is derived
	 * from the scroll position; jumps scroll smoothly to the page
	 * start. Touch scrolls natively; a mouse drag scrolls the pager
	 * directly (dragging from a button still taps it). */
	const [pagerPage, setPagerPage] = useState(0)
	const pagerRef = useRef<HTMLDivElement | null>(null)
	const dragRef = useRef<{
		pointerId: number
		startY: number
		startScrollTop: number
		moved: boolean
	} | null>(null)

	const onPagerScroll = useCallback(() => {
		const el = pagerRef.current
		if (!el) {
			return
		}
		setPagerPage((prev) => {
			const next = pageIndexFromScroll(el.scrollTop, el.clientHeight, 2)
			return prev === next ? prev : next
		})
	}, [])

	const goToPage = useCallback((index: number) => {
		const el = pagerRef.current
		if (!el) {
			return
		}
		el.scrollTo({ top: pageOffset(index, el.clientHeight), behavior: 'smooth' })
	}, [])

	const onPagerPointerDown = (event: PointerEvent) => {
		if (event.pointerType !== 'mouse' || event.button !== 0) {
			return
		}
		if (
			(event.target as HTMLElement).closest(
				'button, a, input, textarea, select'
			)
		) {
			return
		}
		const el = pagerRef.current
		if (!el) {
			return
		}
		dragRef.current = {
			pointerId: event.pointerId,
			startY: event.clientY,
			startScrollTop: el.scrollTop,
			moved: false,
		}
	}

	const onPagerPointerMove = (event: PointerEvent) => {
		const drag = dragRef.current
		const el = pagerRef.current
		if (!drag || !el || event.pointerId !== drag.pointerId) {
			return
		}
		const dy = event.clientY - drag.startY
		if (!drag.moved && Math.abs(dy) < 8) {
			return
		}
		drag.moved = true
		el.scrollTop = drag.startScrollTop - dy
	}

	const onPagerPointerEnd = (event: PointerEvent) => {
		if (dragRef.current?.pointerId === event.pointerId) {
			dragRef.current = null
		}
	}

	return (
		<main class="app">
			<InstallBanner hidden={pagerPage !== 0} />
			<div
				class="pager"
				ref={pagerRef}
				onScroll={onPagerScroll}
				onPointerDown={onPagerPointerDown}
				onPointerMove={onPagerPointerMove}
				onPointerUp={onPagerPointerEnd}
				onPointerCancel={onPagerPointerEnd}
			>
				<section class="pager-page pager-page-1" aria-label="Speed test">
					<div class="gauge-spacer" aria-hidden="true" />
					<Gauge
						valueMbps={result ? result.downloadMbps : liveMbps}
						phase={phase}
						running={running}
						offline={!online}
						onStart={startTest}
					/>

					<div class="gauge-below">
						{error && (
							<p class="error" role="alert">
								{error}
							</p>
						)}

						{result && (
							<section class="results" aria-label="Test result">
								<div class="metric">
									<div class="value">
										{formatMbps(result.downloadMbps)} <small>Mbps</small>
									</div>
									<div class="label">Download</div>
								</div>
								<div class="metric">
									<div class="value">
										{formatMbps(result.uploadMbps)} <small>Mbps</small>
									</div>
									<div class="label">Upload</div>
								</div>
								<div class="metric">
									<div class="value">{formatMs(result.latencyMs)}</div>
									<div class="label">Latency</div>
								</div>
								<p class="result-meta">
									{result.locationLabel}
									{result.locationKind === 'server' &&
										' (nearest server)'} ·{' '}
									{result.engine === 'ndt7'
										? 'measured with M-Lab NDT7'
										: 'measured with Cloudflare (M-Lab fallback)'}
								</p>
							</section>
						)}

						<button
							type="button"
							class="button button-ghost pager-next"
							onClick={() => goToPage(1)}
						>
							History ↓
						</button>
					</div>
				</section>

				<section class="pager-page pager-page-2 history" aria-label="History">
					<button
						type="button"
						class="button button-ghost pager-prev"
						onClick={() => goToPage(0)}
					>
						↑ Back to test
					</button>
					{historyFailed && (
						<p class="error" role="alert">
							History could not be loaded on this device.
						</p>
					)}
					{groups.length === 0 && !historyFailed && (
						<p class="history-empty">
							No tests yet — your runs will show up here.
						</p>
					)}
					{groups.map((group) => (
						<article class="history-group" key={group.locationLabel}>
							<h3>{group.locationLabel}</h3>
							<p class="history-stats">
								<span>
									Peak ↓{' '}
									<strong>{formatMbps(group.peakDownloadMbps)} Mbps</strong>
								</span>
								<span>
									Peak ↑{' '}
									<strong>{formatMbps(group.peakUploadMbps)} Mbps</strong>
								</span>
								<span>
									Avg ↓{' '}
									<strong>{formatMbps(group.avgDownloadMbps)} Mbps</strong>
								</span>
								<span>
									Avg ↑ <strong>{formatMbps(group.avgUploadMbps)} Mbps</strong>
								</span>
							</p>
							<ul>
								{group.runs.map((run) => (
									<li key={run.id}>
										<span class="run-date">{formatRunDate(run.date)}</span>
										<span class="run-speeds">
											↓ {formatMbps(run.downloadMbps)} · ↑{' '}
											{formatMbps(run.uploadMbps)} Mbps
										</span>
									</li>
								))}
							</ul>
						</article>
					))}
					{runs.length > 0 && (
						<button
							type="button"
							ref={clearButtonRef}
							class={`button button-ghost history-clear${clearArmed ? ' armed' : ''}`}
							onClick={handleClearHistory}
						>
							{clearArmed ? 'Tap again to clear' : 'Clear history'}
						</button>
					)}
				</section>
			</div>

			<div class="pager-dots" aria-label="Pages">
				{[0, 1].map((index) => (
					<button
						type="button"
						key={index}
						class={`pager-dot${pagerPage === index ? ' active' : ''}`}
						aria-label={index === 0 ? 'Speed test page' : 'History page'}
						aria-current={pagerPage === index}
						onClick={() => goToPage(index)}
					/>
				))}
			</div>
		</main>
	)
}
