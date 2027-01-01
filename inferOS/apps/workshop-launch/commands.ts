import { join } from 'node:path'
import { originOf } from './ports.ts'
import type { RunRecord } from './registry.ts'

/**
 * Only these reach the server. Account tokens and settings in the caller's shell, such as AI Gateway
 * keys or another instance's address, stay out.
 */
const PASSED_ON = ['PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TMPDIR', 'SHELL', 'PNPM_HOME', 'COREPACK_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
  // Where pnpm notes which lockfiles passed its checks. run-local installs again, and would ask the registry without it.
  'pnpm_config_cache_dir'] as const

/** What to run for each mode: upstream's own scripts, as its local-instances guide describes them. */
export function serverCommands(run: Pick<RunRecord, 'worktree' | 'mode' | 'ports'>, runFolder: string): { name: string; argv: string[]; env: NodeJS.ProcessEnv }[] {
  const inherited = Object.fromEntries(PASSED_ON.flatMap((name) => process.env[name] === undefined ? [] : [[name, process.env[name]]]))
  const env = {
    ...inherited,
    // The route generator's default scratch folder is inside the checkout.
    TSR_TMP_DIR: join(runFolder, 'router-tmp'),
    // Several built Workshops can exhaust Linux's per-user inotify allowance. Opt in per launch.
    ...(run.mode === 'built' && process.env['INFEROS_WORKSHOP_POLLING'] === '1'
      ? { CHOKIDAR_USEPOLLING: 'true', CHOKIDAR_INTERVAL: '3000' } : {}),
    PUBLIC_BASE_URL: originOf(run.ports.workshop),
    CFOS_API_URL: originOf(run.ports.backend),
    // Wrangler finds other local Workers by name through this folder, and every worktree uses the same names.
    WRANGLER_REGISTRY_PATH: join(runFolder, 'registry'),
    WRANGLER_LOG_PATH: join(runFolder, 'wrangler-logs'),
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_HIDE_BANNER: 'true',
    CLOUDFLARE_CF_FETCH_ENABLED: 'false',
    // Wrangler keeps its login here, which a local run does not need.
    XDG_CONFIG_HOME: join(runFolder, 'config'),
    // run-local runs a plain `pnpm install`, which could otherwise rewrite the lockfile.
    pnpm_config_frozen_lockfile: 'true',
  }
  const { workshop, backend } = run.ports
  if (run.mode === 'built') {
    return [{ name: 'server', argv: [process.execPath, join(run.worktree, 'scripts/run-local.ts'), '--port', String(backend)], env }]
  }
  // Only here: a built page finds its backend by its own origin, and this would also miss the build cache.
  const hot = { ...env, VITE_BACKEND_HOST: `localhost:${backend}` }
  return [
    { name: 'server', argv: [process.execPath, join(run.worktree, 'scripts/run-dev-server.ts'), '--port', String(backend)], env: hot },
    // Upstream's Vite settings listen on every address, so `--host` narrows that to loopback.
    {
      name: 'client',
      argv: ['pnpm', '--filter', '@gadgets/workshop-frontend', 'exec', 'vite', '--host', 'localhost', '--port', String(workshop), '--strictPort'],
      env: hot,
    },
  ]
}
