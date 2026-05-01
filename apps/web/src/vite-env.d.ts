/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** Optional FUB web app origin for “Open in FUB” links (default: single-tenant production host). */
  readonly VITE_FUB_APP_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
