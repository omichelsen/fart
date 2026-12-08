import omichelsen from 'eslint-config-omichelsen'

export default [
	{
		ignores: ['coverage/**', 'dist/**'],
	},
	...omichelsen,
	{
		// Classic JSX runtime (jsxFactory 'h'): the factory identifiers
		// are referenced by the compiler, not by the source, so the
		// unused-vars rule would flag every component's import.
		files: ['**/*.tsx'],
		rules: {
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ varsIgnorePattern: '^(h|Fragment)$' },
			],
		},
	},
	{
		// Vitest assertions are bare expression statements
		// (`expect(x).toBe(y)`), which the unused-expressions rule flags.
		files: ['**/*.test.{ts,tsx}'],
		rules: {
			'@typescript-eslint/no-unused-expressions': 0,
		},
	},
]
