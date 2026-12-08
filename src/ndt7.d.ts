// Types for the untyped @m-lab/ndt7 package (0.1.5, verified from its
// published README and src/ndt7.js). The library is CommonJS and runs
// its tests in classic web workers loaded by URL.
declare module '@m-lab/ndt7' {
	export interface Ndt7MeasurementData {
		ElapsedTime?: number
		NumBytes?: number
		MeanClientMbps?: number
		AppInfo?: {
			NumBytes?: number
			ElapsedTime?: number
		}
		TCPInfo?: {
			MinRTT?: number
			RTT?: number
		}
		BBRInfo?: Record<string, unknown>
	}

	export interface Ndt7MeasurementEvent {
		Source: 'client' | 'server'
		Data: Ndt7MeasurementData
	}

	export interface Ndt7CompleteEvent {
		LastClientMeasurement?: Ndt7MeasurementData
		LastServerMeasurement?: Ndt7MeasurementData
	}

	export interface Ndt7Config {
		server?: string
		protocol?: 'wss' | 'ws'
		metadata?: Record<string, string>
		loadbalancer?: string
		userAcceptedDataPolicy?: boolean
		mlabDataPolicyInapplicable?: boolean
		downloadworkerfile?: string
		uploadworkerfile?: string
	}

	export interface Ndt7Callbacks {
		error?: (message: string) => void
		serverDiscovery?: (event: { loadbalancer: URL }) => void
		serverChosen?: (server: unknown) => void
		downloadStart?: (event: unknown) => void
		downloadMeasurement?: (event: Ndt7MeasurementEvent) => void
		downloadComplete?: (event: Ndt7CompleteEvent) => void
		uploadStart?: (event: unknown) => void
		uploadMeasurement?: (event: Ndt7MeasurementEvent) => void
		uploadComplete?: (event: Ndt7CompleteEvent) => void
	}

	const ndt7: {
		discoverServerURLs: (
			config: Ndt7Config,
			userCallbacks?: Ndt7Callbacks
		) => Promise<Record<string, string>>
		downloadTest: (
			config: Ndt7Config,
			userCallbacks: Ndt7Callbacks,
			urlPromise: Promise<Record<string, string>>
		) => Promise<number>
		uploadTest: (
			config: Ndt7Config,
			userCallbacks: Ndt7Callbacks,
			urlPromise: Promise<Record<string, string>>
		) => Promise<number>
		test: (config: Ndt7Config, userCallbacks?: Ndt7Callbacks) => Promise<number>
	}

	export default ndt7
}
