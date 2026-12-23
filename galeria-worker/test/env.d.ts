/// <reference types="@cloudflare/vitest-plugin/types" />

declare module "*?raw" {
  const content: string;
  export default content;
}

declare module "cloudflare:test" {
  export const env: Env;
  export const SELF: Fetcher;
}
