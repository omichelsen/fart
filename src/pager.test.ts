import { pageIndexFromScroll, pageOffset } from './pager'

describe('pageIndexFromScroll', () => {
	it('is 0 at the top', () => {
		expect(pageIndexFromScroll(0, 800, 2)).toBe(0)
	})

	it('rounds to the nearest page', () => {
		expect(pageIndexFromScroll(300, 800, 2)).toBe(0)
		expect(pageIndexFromScroll(400, 800, 2)).toBe(1)
		expect(pageIndexFromScroll(799, 800, 2)).toBe(1)
	})

	it('clamps to the first and last page', () => {
		expect(pageIndexFromScroll(-50, 800, 2)).toBe(0)
		expect(pageIndexFromScroll(2000, 800, 2)).toBe(1)
		expect(pageIndexFromScroll(2000, 800, 3)).toBe(2)
	})

	it('is 0 without a measurable viewport or a second page', () => {
		expect(pageIndexFromScroll(500, 0, 2)).toBe(0)
		expect(pageIndexFromScroll(500, 800, 1)).toBe(0)
	})
})

describe('pageOffset', () => {
	it('is the page start in pixels', () => {
		expect(pageOffset(0, 800)).toBe(0)
		expect(pageOffset(1, 800)).toBe(800)
		expect(pageOffset(-1, 800)).toBe(0)
	})
})
