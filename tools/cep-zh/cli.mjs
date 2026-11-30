#!/usr/bin/env node
// cep-zh: Adobe CEP universal injection localizer (research prototype).
//
//   node cli.mjs scan     [--hosts AEFT,PPRO] [--only flow] [--json]
//   node cli.mjs enable   [--hosts ...] [--only ...] [--start 39300] [--dry-run] [--elevate] [--no-fetch-rules]
//   node cli.mjs baseline  record current extension paths for new-plugin detection
//   node cli.mjs disable  [--bundle <bundleId>] [--only <bundleId>]
//   node cli.mjs rules    [--fetch] [--url <url>] [--json]
//   node cli.mjs status
//   node cli.mjs agent    [--once] [--catalog] [--verbose]
//   node cli.mjs catalog  [--all | --port 39210]
//
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

import {
  scanExtensions, extensionsForHosts, detectInstalledHosts, filterTargets, describeHosts,
} from './lib/scan.mjs';
import {
  allocatePorts, applyAllocationsToState, groupByBundle, loadState, saveState,
  STATE_PATH, DEFAULT_START_PORT,
} from './lib/ports.mjs';
import {
  readDebugFile, mergeDebugEntries, writeDebugFile, debugPathFor, hashText, restoreDebugFile, serializeDebug,
  BACKUP_SUFFIX,
} from './lib/debugfile.mjs';
import { canWriteDir } from './lib/net.mjs';
import { discoverLivePanels, buildPortIndex, resolveLiveTarget } from './lib/live.mjs';
import { listTargets, connect, evaluate } from './lib/cdp.mjs';
import { EXTRACT_EXPR, mergeCatalog, saveCatalog, catalogPathFor } from './lib/catalog.mjs';
import { writeDebugBaseline } from './lib/baseline.mjs';
import {
  effectiveSkip, readControlSkip, readRulesCache, fetchRemoteRules, rulesAgeMs, skipRuleSummary,
  REMOTE_RULES_URLS,
} from './lib/rules.mjs';

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_DIR = path.join(TOOL_DIR, 'catalog');
const AGENT_PATH = path.join(TOOL_DIR, 'agent.mjs');
const ELEVATE_NAME = 'CEP汉化修复工具.exe';
const ELEVATE_ASCII = 'cepzh-elevate.exe';

function findElevateHelper() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'CEP-ZH', 'agent', 'bin', ELEVATE_NAME),
    path.join(process.env.LOCALAPPDATA || '', 'CEP-ZH', 'agent', 'bin', ELEVATE_ASCII),
    path.join(TOOL_DIR, '..', 'elevate', 'dist', ELEVATE_NAME),
    path.join(TOOL_DIR, '..', 'elevate', 'dist', ELEVATE_ASCII),
    path.join(TOOL_DIR, '..', '..', 'tools', 'elevate', 'dist', ELEVATE_NAME),
    path.join(TOOL_DIR, '..', '..', 'tools', 'elevate', 'dist', ELEVATE_ASCII),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || '';
}

const splitList = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);

function parse(command, argv, options) {
  return parseArgs({ args: argv, options, allowPositionals: true, strict: false }).values;
}

function hostsFor(values, scan) {
  const explicit = splitList(values.hosts);
  if (explicit.length) return explicit;
  if (values['all-hosts']) {
    return [...new Set(scan.bundles.flatMap((b) => b.hosts.map((h) => h.name)))];
  }
  return detectInstalledHosts();
}

/** A .debug written (or merged) by CEP-ZH carries this marker. */
function isCepZhDebug(file) {
  try { return fs.readFileSync(file, 'utf8').includes('generated/merged by cep-zh'); } catch { return false; }
}

/**
 * Remove debug files that belong to (newly) skipped plugins. Only files CEP-ZH
 * created/merged are touched: a developer's own .debug is restored from the
 * one-time backup when possible, otherwise left alone.
 */
function cleanupSkippedDebug(scan, skipMap, state) {
  const skipped = new Set([...skipMap.keys()].map(String));
  if (!skipped.size) return { restored: 0, removed: 0, kept: 0 };
  let restored = 0;
  let removed = 0;
  let kept = 0;
  const files = state.files || (state.files = {});

  for (const [file, meta] of Object.entries(files)) {
    if (!skipped.has(String(meta.bundleId || ''))) continue;
    if (!fs.existsSync(file)) { delete files[file]; continue; }
    try {
      const current = fs.readFileSync(file, 'utf8');
      if (meta.hash && hashText(current) !== meta.hash) {
        console.log(`skip (file changed by someone else): ${file}`);
        kept++;
        continue;
      }
      const res = restoreDebugFile(meta.basePath, meta);
      if (res.restored === 'backup') restored++;
      else if (res.restored === 'deleted') removed++;
      delete files[file];
    } catch (err) {
      console.log(`skip (${err.message}): ${file}`);
      kept++;
    }
  }

  // Files whose state entry was lost (older versions) but still carry the marker.
  for (const bundle of scan.bundles) {
    if (!skipped.has(String(bundle.bundleId || ''))) continue;
    const file = debugPathFor(bundle.basePath);
    if (files[file] || !fs.existsSync(file) || !isCepZhDebug(file)) continue;
    const backup = file + BACKUP_SUFFIX;
    try {
      if (fs.existsSync(backup)) {
        fs.copyFileSync(backup, file);
        restored++;
      } else {
        fs.unlinkSync(file);
        removed++;
      }
    } catch (err) {
      console.log(`skip (${err.message}): ${file}`);
      kept++;
    }
  }

  if (restored || removed) saveState(state);
  return { restored, removed, kept };
}

/** Fetch remote rules when the cache is missing/stale; never fail the command. */
async function maybeFetchRules(values) {
  if (values['no-fetch-rules']) return null;
  const cache = readRulesCache();
  if (rulesAgeMs(cache) < 6 * 60 * 60 * 1000) return null;
  const custom = splitList(values['rules-url']);
  const res = await fetchRemoteRules({
    urls: custom.length ? custom : REMOTE_RULES_URLS,
    timeoutMs: Number(values['rules-timeout']) || 6000,
    totalTimeoutMs: 10000,
  });
  if (res.ok) console.log(`rules: fetched ${res.remote.length} plugin(s) from ${res.url}`);
  else console.log(`rules: using cached/builtin rules (${res.error})`);
  return res;
}


function cmdScan(argv) {
  const values = parse('scan', argv, {
    hosts: { type: 'string' }, 'all-hosts': { type: 'boolean', default: false },
    only: { type: 'string' }, json: { type: 'boolean', default: false },
    'no-app-roots': { type: 'boolean', default: false },
  });
  const scan = scanExtensions({ appRoots: !values['no-app-roots'] });
  const hosts = hostsFor(values, scan);
  const targets = filterTargets(extensionsForHosts(scan, hosts), { only: splitList(values.only) });

  if (values.json) {
    const byBundle = new Map();
    for (const t of targets) {
      if (!byBundle.has(t.bundle.basePath)) byBundle.set(t.bundle.basePath, { bundle: t.bundle, exts: [] });
      byBundle.get(t.bundle.basePath).exts.push(t);
    }
    const out = [...byBundle.values()].map(({ bundle, exts }) => ({
      bundleId: bundle.bundleId,
      bundleVersion: bundle.bundleVersion,
      basePath: bundle.basePath,
      hosts: bundle.hosts.map((h) => h.name),
      writable: canWriteDir(bundle.basePath),
      hasDebugFile: bundle.hasDebugFile,
      debug: bundle.debug,
      extensions: exts.map((t) => ({
        id: t.ext.id, hosts: t.hosts, mainPath: t.ext.mainPath, menu: t.ext.menu, type: t.ext.type,
      })),
    }));
    console.log(JSON.stringify({ hosts, bundles: out, errors: scan.errors }, null, 2));
    return 0;
  }

  console.log(`hosts: ${hosts.join(', ')}   bundles: ${new Set(targets.map((t) => t.bundle.basePath)).size}   extension targets: ${targets.length}`);
  console.log(['BUNDLE', 'VER', 'HOSTS', 'EXTS', 'DEBUG', 'W', 'PATH'].join('\t'));
  const seen = new Set();
  for (const t of targets) {
    if (seen.has(t.bundle.basePath)) continue;
    seen.add(t.bundle.basePath);
    const b = t.bundle;
    const dbg = Object.keys(b.debug).length ? Object.keys(b.debug).map((id) => Object.keys(b.debug[id]).map((h) => h + ':' + b.debug[id][h]).join('/')).join(',') : '-';
    console.log([b.bundleId, b.bundleVersion || '', describeHosts(b), b.extensions.length, dbg, canWriteDir(b.basePath) ? 'y' : 'N', b.basePath].join('\t'));
  }
  if (scan.errors.length) {
    console.log(`\nerrors: ${scan.errors.length} (first 5)`);
    for (const e of scan.errors.slice(0, 5)) console.log('  ', e.manifestPath, '-', e.error);
  }
  return 0;
}

function cmdBaseline() {
  const scan = scanExtensions();
  const root = process.env.APPDATA ? path.join(process.env.APPDATA, 'CEP-ZH') : TOOL_DIR;
  const file = path.join(root, 'debug-baseline.json');
  try {
    const entries = writeDebugBaseline(file, scan);
    const withDebug = [...entries.values()].filter((v) => v.hasDebug).length;
    console.log(`baseline: ${entries.size} extensions (${withDebug} with .debug) -> ${file}`);
    return 0;
  } catch (err) {
    console.error('baseline failed:', err.message);
    return 1;
  }
}

async function cmdEnable(argv) {
  const values = parse('enable', argv, {
    hosts: { type: 'string' }, 'all-hosts': { type: 'boolean', default: false },
    only: { type: 'string' }, start: { type: 'string' }, 'dry-run': { type: 'boolean', default: false },
    elevate: { type: 'boolean', default: false },
    'no-fetch-rules': { type: 'boolean', default: false },
    'rules-url': { type: 'string' }, 'rules-timeout': { type: 'string' },
  });
  const scan = scanExtensions();
  const hosts = hostsFor(values, scan);
  const state = loadState();
  await maybeFetchRules(values);
  const cache = readRulesCache();
  const skipMap = effectiveSkip({ userSkip: readControlSkip(), cache });

  let targets = filterTargets(extensionsForHosts(scan, hosts), { only: splitList(values.only) });
  if (!targets.length) {
    console.log('no matching CEP extension found for hosts', hosts.join(','));
    return 1;
  }
  const ruleSkipped = targets.filter((t) => skipMap.has(String(t.bundle.bundleId || '')));
  if (ruleSkipped.length) {
    const ids = [...new Set(ruleSkipped.map((t) => String(t.bundle.bundleId || '')))];
    console.log(`rules: skip ${ids.length} plugin(s): ${ids.join(', ')}`);
    targets = targets.filter((t) => !skipMap.has(String(t.bundle.bundleId || '')));
  }
  const cleanup = cleanupSkippedDebug(scan, skipMap, state);
  if (cleanup.restored || cleanup.removed) {
    console.log(`rules: cleaned ${cleanup.removed} generated .debug / restored ${cleanup.restored} backup(s)`);
  }
  if (!targets.length) {
    if (!values['dry-run']) saveState(state);
    console.log('all matching plugins are excluded by the skip rules');
    return 0;
  }

  state.startPort = Number(values.start || state.startPort || DEFAULT_START_PORT);
  // Reserve every port already declared anywhere (including hosts not in this run),
  // so two Adobe apps never fight over the same loopback debug port.
  const reserved = new Set();
  for (const b of scan.bundles) {
    for (const hosts of Object.values(b.debug || {})) {
      for (const p of Object.values(hosts)) if (Number.isInteger(p)) reserved.add(p);
    }
  }
  for (const hosts of Object.values(state.ports || {})) {
    for (const p of Object.values(hosts)) if (Number.isInteger(p)) reserved.add(p);
  }
  const { allocations, warnings } = await allocatePorts(targets, {
    state, startPort: state.startPort, reserved: [...reserved],
  });
  for (const w of warnings) console.log('warning:', w);

  const groups = groupByBundle(allocations);
  const written = [];
  const unchanged = [];
  const skipped = [];
  const failed = [];
  const elevatedTargets = [];

  for (const { bundle, additions } of groups) {
    const existing = readDebugFile(bundle.basePath);
    const merged = mergeDebugEntries(existing, additions);
    const debugPath = debugPathFor(bundle.basePath);
    if (!merged.changed && bundle.hasDebugFile) {
      unchanged.push({ bundle, additions });
      continue;
    }
    if (!canWriteDir(bundle.basePath)) {
      if (values.elevate && process.platform === 'win32' && !values['dry-run']) {
        elevatedTargets.push({ bundle, additions, debugPath, entries: merged.entries });
      } else {
        skipped.push({ bundle, additions, reason: 'read-only' });
      }
      continue;
    }
    if (values['dry-run']) {
      written.push({ bundle, additions, dryRun: true });
      continue;
    }
    try {
      const prev = state.files?.[debugPath];
      const res = writeDebugFile(bundle.basePath, merged.entries, prev);
      state.files = state.files || {};
      state.files[debugPath] = {
        basePath: bundle.basePath,
        bundleId: bundle.bundleId,
        backup: res.backup,
        created: !bundle.hasDebugFile && !prev,
        hash: res.hash,
        extensionIds: [...new Set(additions.map((a) => a.id))],
        hosts: [...new Set(additions.flatMap((a) => Object.keys(a.hosts)))],
        updatedAt: new Date().toISOString(),
      };
      written.push({ bundle, additions, res });
    } catch (err) {
      failed.push({ bundle, error: err.message });
    }
  }

  if (elevatedTargets.length) {
    const helper = findElevateHelper();
    if (!helper) {
      for (const t of elevatedTargets) failed.push({ bundle: t.bundle, error: `未找到 ${ELEVATE_NAME}` });
    } else {
      const stageBase = path.join(os.tmpdir(), 'CEP-ZH');
      fs.mkdirSync(stageBase, { recursive: true });
      const jobDir = fs.mkdtempSync(path.join(stageBase, 'elevate-'));
      const jobPath = path.join(jobDir, 'job.txt');
      const resultPath = path.join(jobDir, 'result.txt');
      const items = [];
      const jobLines = ['CEPZH-ELEVATE 1'];
      try {
        elevatedTargets.forEach((t, i) => {
          const source = path.join(jobDir, `stage-${i}.debug`);
          fs.writeFileSync(source, serializeDebug(t.entries));
          const backup = t.debugPath + '.cep-zh.bak';
          jobLines.push([t.debugPath, source, backup].join('\t'));
          items.push({ ...t, source, backup });
        });
        fs.writeFileSync(jobPath, jobLines.join('\n') + '\n');
        const run = spawnSync(helper, ['--job', jobPath, '--result', resultPath], {
          stdio: 'inherit', windowsHide: true,
        });
        const results = new Map();
        try {
          const lines = fs.readFileSync(resultPath, 'utf8').split(/\r?\n/);
          for (const line of lines) {
            const cols = line.split('\t');
            if (cols.length >= 5 && cols[0]) {
              results.set(cols[0].toLowerCase(), {
                ok: cols[1] === '1', created: cols[2] === '1', backup: cols[3], error: cols[4],
              });
            }
          }
        } catch {}
        for (const item of items) {
          const r = results.get(item.debugPath.toLowerCase());
          if (r && r.ok) {
            let hash = '';
            try { hash = hashText(fs.readFileSync(item.debugPath, 'utf8')); } catch {}
            state.files = state.files || {};
            state.files[item.debugPath] = {
              basePath: item.bundle.basePath,
              bundleId: item.bundle.bundleId,
              backup: r.backup || item.backup,
              created: r.created,
              hash,
              extensionIds: [...new Set(item.additions.map((a) => a.id))],
              hosts: [...new Set(item.additions.flatMap((a) => Object.keys(a.hosts)))],
              updatedAt: new Date().toISOString(),
            };
            written.push({ bundle: item.bundle, additions: item.additions, res: { backup: r.backup, created: r.created, hash } });
          } else {
            failed.push({
              bundle: item.bundle,
              error: (r && r.error) || `提权写入失败（exit ${run.status == null ? '?' : run.status}）`,
            });
          }
        }
      } finally {
        try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch {}
      }
    }
  }

  if (!values['dry-run']) {
    applyAllocationsToState(state, allocations);
    saveState(state);
  }

  const portCount = new Set(allocations.map((a) => a.port)).size;
  console.log(`\n${values['dry-run'] ? '[dry-run] ' : ''}allocated ${portCount} ports for ${allocations.length} extension/host pairs`);
  if (written.length) {
    console.log(`\n${values['dry-run'] ? 'would write' : 'written'}: ${written.length} .debug files`);
    for (const w of written.slice(0, 12)) {
      const ports = w.additions.map((a) => Object.entries(a.hosts).map(([h, p]) => h + ':' + p).join('/')).join(' ');
      console.log(`  ${w.bundle.bundleId}  ${w.bundle.basePath}  ${ports}`);
    }
    if (written.length > 12) console.log(`  ... and ${written.length - 12} more`);
  }
  if (unchanged.length) console.log(`unchanged (developer .debug already covers these): ${unchanged.length}`);
  if (skipped.length) {
    console.log(`\nskipped (need administrator to write): ${skipped.length}`);
    for (const s of skipped.slice(0, 12)) console.log(`  ${s.bundle.bundleId}  ${s.bundle.basePath}`);
    if (skipped.length > 12) console.log(`  ... and ${skipped.length - 12} more`);
  }
  if (failed.length) {
    console.log(`\nfailed: ${failed.length}`);
    for (const f of failed) console.log(`  ${f.bundle.basePath}: ${f.error}`);
  }
  if (skipped.length) return 3;
  return failed.length ? 4 : 0;
}

function cmdDisable(argv) {
  const values = parse('disable', argv, {
    bundle: { type: 'string' }, only: { type: 'string' },
  });
  const filter = new Set(splitList(values.bundle || values.only));

  // Targeted skip (manager uncheck / Agent) also has to remove a marker .debug
  // whose state entry is missing (older versions, or the file was re-created).
  if (filter.size) {
    const scan = scanExtensions();
    const state = loadState();
    const skipMap = new Map([...filter].map((id) => [id, { bundleId: id }]));
    const res = cleanupSkippedDebug(scan, skipMap, state);
    console.log(`restored ${res.restored} backups, deleted ${res.removed} generated .debug files, skipped ${res.kept}`);
    console.log('Restart Adobe applications so CEP stops opening debug ports.');
    return 0;
  }

  const state = loadState();
  const files = state.files || {};
  let restored = 0, removed = 0, skipped = 0;
  for (const [file, meta] of Object.entries(files)) {
    const bundleId = String(meta.bundleId || '');
    if (filter.size && !filter.has(bundleId)) continue;
    if (!fs.existsSync(file)) { delete state.files[file]; continue; }
    try {
      const current = fs.readFileSync(file, 'utf8');
      if (meta.hash && hashText(current) !== meta.hash) {
        console.log(`skip (file changed by someone else): ${file}`);
        skipped++;
        continue;
      }
      const res = restoreDebugFile(meta.basePath, meta);
      if (res.restored === 'backup') restored++;
      else if (res.restored === 'deleted') removed++;
      delete state.files[file];
    } catch (err) {
      console.log(`skip (${err.message}): ${file}`);
      skipped++;
    }
  }
  saveState(state);
  console.log(`restored ${restored} backups, deleted ${removed} generated .debug files, skipped ${skipped}`);
  console.log('Restart Adobe applications so CEP stops opening debug ports.');
  return 0;
}

async function cmdRules(argv) {
  const values = parse('rules', argv, {
    fetch: { type: 'boolean', default: false }, print: { type: 'boolean', default: false },
    json: { type: 'boolean', default: false }, url: { type: 'string' },
    timeout: { type: 'string' },
  });
  let fetched = null;
  if (values.fetch) {
    const urls = splitList(values.url);
    fetched = await fetchRemoteRules({
      urls: urls.length ? urls : REMOTE_RULES_URLS,
      timeoutMs: Number(values.timeout) || 8000,
    });
    if (!fetched.ok) {
      console.error('rules fetch failed:', fetched.error);
      if (!values.json) return 1;
    }
  }
  const cache = readRulesCache();
  const summary = skipRuleSummary({ cache });
  if (values.json) {
    console.log(JSON.stringify({ fetched, ...summary }, null, 2));
  } else {
    console.log(`rules: builtin=${summary.builtin.length} remote=${summary.remote.length} effective=${summary.entries.length}`);
    console.log(`cache: ${cache.fetchedAt || '(never)'}  source: ${cache.source || '(builtin only)'}`);
    for (const e of summary.entries) {
      console.log(`  ${e.bundleId}  [${e.source}${e.locked ? ', locked' : ''}]${e.reason ? '  ' + e.reason : ''}`);
    }
    if (fetched && fetched.ok) console.log(`fetched: ${fetched.url} -> ${fetched.remote.length} plugin(s)`);
  }
  return fetched && !fetched.ok && !cache.remote.length ? 1 : 0;
}


async function cmdStatus(argv) {
  const values = parse('status', argv, { json: { type: 'boolean', default: false } });
  const scan = scanExtensions();
  const state = loadState();
  const live = await discoverLivePanels();
  const portIndex = buildPortIndex(scan);
  const rows = live.map((l) => {
    const resolved = resolveLiveTarget(scan, portIndex, l);
    return {
      port: l.port,
      pid: l.pid,
      extId: resolved?.extId || '',
      bundleId: resolved?.bundle?.bundleId || '',
      title: l.page?.title || '',
      url: l.page?.url || '',
    };
  });
  if (values.json) {
    console.log(JSON.stringify({
      enabledFiles: Object.keys(state.files || {}).length,
      ports: Object.keys(state.ports || {}).length,
      bundles: scan.bundles.length,
      extensionIds: scan.byExtId.size,
      live: rows,
    }, null, 2));
    return 0;
  }
  console.log(`bundles: ${scan.bundles.length}   extension ids: ${scan.byExtId.size}   enabled .debug files: ${Object.keys(state.files || {}).length}`);
  console.log(`live panels (${rows.length}):`);
  console.log(['PORT', 'EXT', 'BUNDLE', 'TITLE'].join('\t'));
  for (const r of rows) console.log([r.port, r.extId, r.bundleId, r.title].join('\t'));
  if (!rows.length) console.log('  (none - start an Adobe app and open a CEP panel)');
  return 0;
}

async function cmdCatalog(argv) {
  const values = parse('catalog', argv, { port: { type: 'string' }, all: { type: 'boolean', default: false }, verbose: { type: 'boolean', default: false } });
  const scan = scanExtensions();
  const portIndex = buildPortIndex(scan);
  let items;
  if (values.port) {
    items = [{ port: Number(values.port), page: null }];
  } else {
    items = await discoverLivePanels();
  }
  if (!items.length) {
    console.log('no live CEP panel found');
    return 1;
  }
  let saved = 0;
  for (const item of items) {
    try {
      const targets = item.page ? [item.page] : await listTargets(item.port);
      const page = targets.find((t) => t.type === 'page');
      if (!page) continue;
      const resolved = resolveLiveTarget(scan, portIndex, { port: item.port, page });
      const client = await connect(page.webSocketDebuggerUrl);
      // Temporarily restore original English text before extracting the catalog.
      await evaluate(client, 'window.__CEP_ZH__ && window.__CEP_ZH__.off ? (window.__CEP_ZH__.off(), true) : false').catch(() => {});
      const raw = await evaluate(client, EXTRACT_EXPR);
      await evaluate(client, 'window.__CEP_ZH__ && window.__CEP_ZH__.enable ? (window.__CEP_ZH__.enable(), true) : false').catch(() => {});
      client.close();
      if (!raw) continue;
      const extracted = JSON.parse(raw);
      const key = resolved?.bundle?.bundleId || resolved?.extId || 'port_' + item.port;
      const file = catalogPathFor(CATALOG_DIR, key);
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      const merged = mergeCatalog(existing, extracted, { bundleId: resolved?.bundle?.bundleId, extId: resolved?.extId });
      const out = saveCatalog(CATALOG_DIR, key, merged);
      saved++;
      console.log(`:${item.port}  ${key}  ${Object.keys(merged.strings).length} strings / ${Object.keys(merged.attrs).length} attrs  -> ${path.relative(TOOL_DIR, out)}`);
    } catch (err) {
      console.log(`:${item.port}  failed: ${err.message}`);
    }
  }
  return saved ? 0 : 1;
}

function spawnAgent(argv) {
  const r = spawnSync(process.execPath, [AGENT_PATH, ...argv], { stdio: 'inherit' });
  return r.status ?? 1;
}

function help() {
  console.log(`cep-zh - Adobe CEP universal injection localizer

Usage:
  node cli.mjs scan     [--hosts AEFT,PPRO] [--only flow] [--json]
  node cli.mjs enable   [--hosts ...] [--only ...] [--start 39300] [--dry-run] [--elevate] [--no-fetch-rules]
  node cli.mjs disable  [--bundle <bundleId>]
  node cli.mjs rules    [--fetch] [--url <url>] [--json]
  node cli.mjs status   [--json]
  node cli.mjs agent    [--once] [--catalog] [--verbose] [--interval 2000]
  node cli.mjs catalog  [--all | --port 39210]

How it works:
  1. enable writes a per-extension ".debug" file (official CEP remote-debugging
     config) into each extension folder, allocating one localhost port per
     extension / host pair. Plugins in the skip rules (builtin + remote +
     control.json skipPlugins) are never written and their generated .debug is
     removed.
  2. Restart the Adobe application.
  3. agent watches CEPHtmlEngine.exe's localhost DevTools ports, attaches over
     CDP and injects runtime/runtime.js plus a dictionary into every panel.
  4. Put translations in dict/global.json or dict/extensions/<bundleId>.json
     as {"strings": {"English": "涓枃"}}. The agent hot-reloads the dictionary.

Admin: extension folders under "C:\\Program Files*" are read-only for normal
users. Run enable from an elevated prompt (or add --elevate) to cover them;
%APPDATA%\\Adobe\\CEP\\extensions is writable without admin.

State: ${STATE_PATH}
`);
}

const command = process.argv[2] || 'help';
const rest = process.argv.slice(3);

let code = 0;
switch (command) {
  case 'scan': code = cmdScan(rest); break;
  case 'enable': code = await cmdEnable(rest); break;
  case 'baseline': code = cmdBaseline(); break;
  case 'disable': code = cmdDisable(rest); break;
  case 'rules': code = await cmdRules(rest); break;
  case 'status': code = await cmdStatus(rest); break;
  case 'catalog': code = await cmdCatalog(rest); break;
  case 'agent': code = spawnAgent(rest); break;
  case 'inject': code = spawnAgent(['--once', ...rest]); break;
  case 'help': case '--help': case '-h': help(); break;
  default:
    console.error('unknown command:', command);
    help();
    code = 2;
}
process.exit(code);

