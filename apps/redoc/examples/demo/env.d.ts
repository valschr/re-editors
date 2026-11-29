// Vite replaces import.meta.env.VITE_* at build time (set VITE_REPO_URL for the header link).
interface ImportMeta {
  readonly env: Readonly<Record<string, string | undefined>>;
}
