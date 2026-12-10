import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'
import { viteStaticCopy } from 'vite-plugin-static-copy'

// @m-lab/ndt7 runs its download/upload tests in classic web workers
// loaded by URL (new Worker(filename)), so the worker scripts must be
// served as plain files from the site root. Copy them out of the
// installed package at build time; the speed-test code passes their
// absolute paths as config.downloadworkerfile / uploadworkerfile.
const ndt7Workers = ['ndt7-download-worker.js', 'ndt7-upload-worker.js'].map(
	(file) => ({
		src: `node_modules/@m-lab/ndt7/src/${file}`,
		dest: '.',
		// Strip the node_modules/... base path so the workers land at
		// the site root, where `new Worker('/ndt7-...-worker.js')`
		// expects them.
		rename: { stripBase: true },
	})
)

export default defineConfig({
	plugins: [
		VitePWA({
			// src/offline.ts registers the worker itself (with update
			// polling on tab-visible, like regex-mobile).
			injectRegister: false,
			manifestFilename: 'manifest.webmanifest',
			manifest: {
				name: 'Fart — internet speed test',
				short_name: 'Fart',
				description:
					'Fast, no-login internet speed test. M-Lab NDT7 primary, Cloudflare fallback.',
				lang: 'en-US',
				start_url: '/',
				scope: '/',
				display: 'standalone',
				orientation: 'portrait',
				background_color: '#0b0f14',
				theme_color: '#0b0f14',
				icons: [
					{
						src: '/icons/icon-192.png',
						sizes: '192x192',
						type: 'image/png',
					},
					{
						src: '/icons/icon-512.png',
						sizes: '512x512',
						type: 'image/png',
					},
					{
						src: '/icons/icon-512-maskable.png',
						sizes: '512x512',
						type: 'image/png',
						purpose: 'any maskable',
					},
				],
			},
			// A new version takes over as soon as it is downloaded; the
			// app is a single screen with no unsaved state to lose.
			registerType: 'autoUpdate',
			workbox: {
				cleanupOutdatedCaches: true,
				clientsClaim: true,
				globPatterns: ['**/*.{html,js,css,png,webmanifest}'],
				// iOS fetches the launch image at install time; the
				// dozen splash PNGs don't belong in the precache.
				globIgnores: ['splash/**'],
				navigateFallback: '/index.html',
				skipWaiting: true,
			},
		}),
		viteStaticCopy({ targets: ndt7Workers }),
	],
	resolve: {
		alias: {
			react: 'preact/compat',
			'react-dom': 'preact/compat',
		},
	},
	// The JSX factory is Preact's `h` (classic runtime). This must be
	// set on `oxc`, not `esbuild`: Vite 8 transforms with oxc and
	// ignores the esbuild jsx options. Same setup as Kuranz.
	oxc: {
		jsx: {
			runtime: 'classic',
			pragma: 'h',
			pragmaFrag: 'Fragment',
			development: false,
		},
	},
	server: {
		port: 8080,
	},
	test: {
		// describe/it/expect/vi are global, like Kuranz and regex-mobile.
		globals: true,
		server: {
			deps: {
				inline: ['react', 'react-dom'],
			},
		},
		projects: [
			{
				test: {
					name: 'unit',
					environment: 'node',
					include: ['src/**/*.test.ts'],
					setupFiles: ['./test/setup.ts'],
				},
			},
			{
				test: {
					name: 'components',
					environment: 'jsdom',
					include: ['src/**/*.test.tsx'],
					setupFiles: ['./test/setup-dom.ts'],
				},
			},
		],
		coverage: {
			provider: 'v8',
			enabled: true,
			include: ['src/**/*.{ts,tsx}'],
			exclude: ['src/**/*.test.{ts,tsx}', 'src/ndt7.d.ts'],
			reporter: ['text', 'lcov'],
		},
	},
	build: {
		outDir: 'dist',
		emptyOutDir: true,
		target: 'es2020',
		sourcemap: true,
		minify: 'esbuild',
	},
})
