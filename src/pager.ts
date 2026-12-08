/** Two-page snap pager, the Banetid pattern (see AGENTS.md): a
 * scroll container with mandatory snap, one viewport per page. The
 * page index is derived from the scroll position, and jumps scroll
 * smoothly to the page start. Pure functions so they are testable
 * without a browser or touch hardware. */

/** Which page the pager is showing, from its scroll position. */
export function pageIndexFromScroll(
	scrollTop: number,
	clientHeight: number,
	pageCount: number
): number {
	if (clientHeight <= 0 || pageCount <= 1) {
		return 0
	}
	const index = Math.round(scrollTop / clientHeight)
	return Math.min(pageCount - 1, Math.max(0, index))
}

/** Scroll offset of a page start. */
export function pageOffset(index: number, clientHeight: number): number {
	return Math.max(0, index) * clientHeight
}
