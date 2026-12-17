/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_AWS_REGION?: string
  readonly VITE_EVENTS_HTTP?: string
  readonly VITE_EVENTS_REALTIME?: string
  readonly VITE_EVENTS_API_KEY?: string
  readonly VITE_MAPS_API_KEY?: string
  readonly VITE_LOCAL_FEED?: string
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}
