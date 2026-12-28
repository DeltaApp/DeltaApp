/** The servers of this build, space separated, or `self` (env DELTA_SERVERS); see lib/api/host.ts. */
declare const __DELTA_SERVERS__: string;
declare const __DELTA_E2E__: boolean;
/** docs/openapi.yaml as the /docs page shows it (see vite.config.ts) */
declare module 'virtual:api-reference' {
  const reference: import('../../routes/docs/reference').Reference;
  export default reference;
}
