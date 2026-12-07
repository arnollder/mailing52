#!/usr/bin/env node
/**
 * Деплой с SSH mux + ретраями (на проде :22 иногда отказывает mid-flight).
 */
import { spawnSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOST = process.env.DEPLOY_HOST || 'root@88.218.171.254'
const ctrlDir = mkdtempSync(join(tmpdir(), 'm52-ssh-'))
const ctrlPath = join(ctrlDir, 'mux.sock')

const SSH_BASE = [
  '-o', 'BatchMode=yes',
  '-o', 'ConnectTimeout=20',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ServerAliveInterval=5',
  '-o', 'ServerAliveCountMax=3',
  '-o', `ControlPath=${ctrlPath}`,
  '-o', 'ControlMaster=auto',
  '-o', 'ControlPersist=180'
]

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function ssh(cmd, { timeout = 20_000 } = {}) {
  return spawnSync('ssh', [...SSH_BASE, HOST, cmd], {
    encoding: 'utf8',
    timeout
  })
}

function openMux() {
  const child = spawn(
    'ssh',
    [...SSH_BASE, '-o', 'ControlMaster=yes', '-N', HOST],
    { stdio: 'ignore', detached: true }
  )
  child.unref()
  return child
}

function waitSsh(tries = 40) {
  for (let i = 1; i <= tries; i++) {
    const r = ssh('echo ok', { timeout: 15_000 })
    console.log(`ssh try ${i} status ${r.status}`)
    if (r.status === 0) return true
    sleep(4000)
  }
  return false
}

function deployOnce() {
  // SKIP_BUILD только если явно задан снаружи; иначе deploy.sh сам соберёт
  const env = {
    ...process.env,
    M52_SSH_CONTROL: ctrlPath
  }
  return spawnSync('bash', ['deploy/deploy.sh'], {
    env,
    stdio: 'inherit'
  })
}

function cleanup() {
  spawnSync('ssh', [...SSH_BASE, '-O', 'exit', HOST], { encoding: 'utf8' })
  try { rmSync(ctrlDir, { recursive: true, force: true }) } catch { /* ignore */ }
}

let muxChild = null
try {
  if (!waitSsh(40)) {
    console.error('ssh still down')
    process.exit(1)
  }
  muxChild = openMux()
  sleep(1000)

  let last = 1
  for (let attempt = 1; attempt <= 8; attempt++) {
    console.log(`==> deploy attempt ${attempt}`)
    if (!waitSsh(12)) {
      console.error('ssh lost before attempt')
      sleep(5000)
      continue
    }
    const r = deployOnce()
    last = r.status ?? 1
    if (last === 0) {
      console.log('Deploy OK (runner)')
      process.exit(0)
    }
    console.warn(`deploy failed status=${last}, retry…`)
    sleep(6000)
  }
  process.exit(last || 1)
} finally {
  cleanup()
  if (muxChild?.pid) {
    try { process.kill(muxChild.pid, 'SIGTERM') } catch { /* ignore */ }
  }
}
