export {
  buildProject,
  type BuildProjectOptions,
  type BuildProjectResult,
  type FrankenKitBuildOutput,
} from './build.js';
export {
  CLIENT_ONLY_ID,
  RESOLVED_CLIENT_ONLY_ID,
  RESOLVED_SERVER_ONLY_ID,
  SERVER_ONLY_ID,
  createBoundaryPlugin,
  isClientOnlyFile,
  isServerOnlyFile,
} from './boundary.js';
export {
  FRANKENKIT_CONFIG_FILES,
  VITE_CONFIG_FILES,
  assertSafeOutDir,
  findConfigFile,
  loadFrankenKitConfig,
  type LoadFrankenKitConfigOptions,
  type LoadedFrankenKitConfig,
} from './config.js';
export {
  collectDevCssForFiles,
  createDevSsrMiddleware,
  type DevSsrMiddlewareOptions,
} from './dev-ssr.js';
export {
  computeBundleDiagnostics,
  formatBundleDiagnostics,
  type BundleByteSizes,
  type FrankenKitBundleDiagnostics,
  type ComputeBundleDiagnosticsOptions,
  type DiagnosticsAssetInfo,
  type DiagnosticsAssetKind,
  type DiagnosticsDuplicatePackage,
  type DiagnosticsEntryInfo,
  type DiagnosticsOtherAssetInfo,
  type DiagnosticsPackageAttribution,
  type DiagnosticsPayloadMetric,
  type DiagnosticsRouteInfo,
  type DiagnosticsRuntimeMetadata,
  type DiagnosticsSharedAsset,
  type DiagnosticsSharedPayloadMetric,
  type DiagnosticsSpecialModuleInfo,
  type DiagnosticsUnknownModule,
  type RouteChunkMappingStatus,
  type RouteEntryAssociation,
} from './diagnostics.js';
export {
  startDevServer,
  type FrankenKitDevServer,
  type StartDevServerOptions,
} from './dev-server.js';
export {
  buildClientAssetManifest,
  resolveAssetUrl,
  type BuildClientAssetManifestOptions,
} from './manifest.js';
export { frankenkit, type FrankenKitVitePluginOptions } from './plugin.js';
export {
  stripClientRouteModule,
  type AstNode,
  type RemovalRange,
  type StripRouteModuleResult,
} from './route-strip.js';
export {
  EMPTY_ROUTE_MANIFEST,
  RESOLVED_VIRTUAL_ROUTES_ID,
  RESOLVED_VIRTUAL_SERVER_ROUTES_ID,
  VIRTUAL_ROUTES_ID,
  VIRTUAL_SERVER_ROUTES_ID,
  generateVirtualRoutesModule,
  generateVirtualServerRoutesModule,
} from './virtual-routes.js';
export {
  RESOLVED_VIRTUAL_CLIENT_MANIFEST_ID,
  RESOLVED_VIRTUAL_SERVER_ENTRY_ID,
  VIRTUAL_CLIENT_MANIFEST_ID,
  VIRTUAL_SERVER_ENTRY_ID,
  generateVirtualClientManifestModule,
  generateVirtualServerEntryModule,
} from './virtual-ssr.js';
