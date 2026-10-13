/// <reference types="vite/client" />

declare const __BUILD_ID__: string;
/** Short git commit of this build (Vercel provides it), or 'dev'. */
declare const __BUILD_COMMIT__: string;

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
}
