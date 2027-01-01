/** The public interface. A provider needs `HostClientAdapter` and its types, and nothing from the bridge. */
export { type Access, type ApprovalRequest, createAccess, type Peer } from './access.ts'
export { type ClientEvent, clientEvent, type ClientRequest, type ClientRun, type HostClientAdapter } from './adapter.ts'
export { createHostBridge, type HostBridge, type HostBridgeOptions, type HostConnection, type Problem, type Schedule } from './bridge.ts'
export * from './protocol.ts'
export { createScriptedClient, type ScriptedClientOptions, type ScriptStep } from './scripted-client.ts'
export { createWorkshopRun, type ProductTools, type RunResult, type WorkshopRun, type WorkshopRunOptions } from './workshop-run.ts'
