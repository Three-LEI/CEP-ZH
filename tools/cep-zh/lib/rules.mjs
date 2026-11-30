// Remote / local "do not localize" rules for CEP-ZH.
//
// A plugin listed here is never injected: its ".debug" file is removed and the
// Agent does not attach to its panels. This exists for panels that treat a
// ".debug" file as tampering (for example 玄如意 exits when it sees one).
//
// Rules are shipped in three layers:
//   builtin  - compiled into this file, always active, cannot be overridden
//   remote   - fetched from the repository (rules/skip-plugins.json), cached
//   user     - control.json skipPlugins, toggled from the manager's filter view
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

export const RULES_VERSION = 1;
const USER_ROOT = process.env.APPDATA ? path.join(process.env.APPDATA, 'CEP-ZH') : '';
export const RULES_PATH = USER_ROOT ? path.join(USER_ROOT, 'skip-rules.json') : 'skip-rules.json';
export const CONTROL_PATH = USER_ROOT ? path.join(USER_ROOT, 'control.json') : 'control.json';

const RULES_BRANCH = 'main';
const RULES_RAW = `https://raw.githubusercontent.com/Three-LEI/CEP-ZH/${RULES_BRANCH}/rules/skip-plugins.json`;
const RULES_GITHUB = `https://github.com/Three-LEI/CEP-ZH/raw/${RULES_BRANCH}/rules/skip-plugins.json`;

export const REMOTE_RULES_URLS = [
  RULES_RAW,
  `https://gh-proxy.com/${RULES_RAW}`,
  `https://ghfast.top/${RULES_RAW}`,
  `https://v4.gh-proxy.org/${RULES_RAW}`,
  RULES_GITHUB,
  `https://gh-proxy.com/${RULES_GITHUB}`,
];

/** Rules that must survive even when the user is offline or the remote file is unreachable. */
export const BUILTIN_SKIP = [
  {
    bundleId: 'com.loyoi.xuanruyi',
    reason: '玄如意启动时会检测自身目录下的 .debug，检测到就主动退出；不能写入调试端口。',
  },
];

function normalizeEntry(raw, source) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const bundleId = raw.trim();
    return bundleId ? { bundleId, reason: '', source } : null;
  }
  const bundleId = String(raw.bundleId || raw.id || raw.plugin || '').trim();
  if (!bundleId) return null;
  return {
    bundleId,
    reason: String(raw.reason || raw.note || raw.description || '').trim(),
    source,
  };
}

export function normalizeSkipList(list, source) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const entry = normalizeEntry(raw, source);
    if (!entry) continue;
    if (seen.has(entry.bundleId)) continue;
    seen.add(entry.bundleId);
    out.push(entry);
  }
  return out;
}

export function readRulesCache() {
  let remote = [];
  let fetchedAt = '';
  let source = '';
  try {
    const raw = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8').replace(/^\uFEFF/, ''));
    remote = normalizeSkipList(raw.remote || raw.skip || [], 'remote');
    fetchedAt = String(raw.fetchedAt || '');
    source = String(raw.source || '');
  } catch {}
  return {
    version: RULES_VERSION,
    fetchedAt,
    source,
    builtin: normalizeSkipList(BUILTIN_SKIP, 'builtin'),
    remote,
  };
}

export function writeRulesCache({ fetchedAt, source, remote }) {
  const data = {
    version: RULES_VERSION,
    fetchedAt: fetchedAt || new Date().toISOString(),
    source: source || '',
    remote: normalizeSkipList(remote || [], 'remote'),
  };
  try {
    fs.mkdirSync(path.dirname(RULES_PATH), { recursive: true });
    fs.writeFileSync(RULES_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch {}
  return data;
}

export function readControlSkip() {
  try {
    const c = JSON.parse(fs.readFileSync(CONTROL_PATH, 'utf8').replace(/^\uFEFF/, ''));
    return Array.isArray(c.skipPlugins) ? c.skipPlugins.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** Effective map: builtin/remote are locked, user entries can be toggled. */
export function effectiveSkip({ userSkip, cache } = {}) {
  const rules = cache || readRulesCache();
  const map = new Map();
  for (const e of rules.builtin) {
    map.set(e.bundleId, { ...e, locked: true });
  }
  for (const e of rules.remote) {
    if (map.has(e.bundleId)) continue;
    map.set(e.bundleId, { ...e, locked: true });
  }
  const users = Array.isArray(userSkip) ? userSkip : readControlSkip();
  for (const id of users) {
    if (map.has(id)) continue;
    map.set(id, { bundleId: id, reason: '用户选择不汉化', source: 'user', locked: false });
  }
  return map;
}

export function skipRuleSummary({ userSkip, cache } = {}) {
  const rules = cache || readRulesCache();
  const map = effectiveSkip({ userSkip, cache: rules });
  return {
    version: rules.version,
    fetchedAt: rules.fetchedAt || '',
    source: rules.source || '',
    builtin: rules.builtin,
    remote: rules.remote,
    entries: [...map.values()],
  };
}

function requestOnce(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.get(
      parsed,
      {
        headers: {
          'User-Agent': 'CEP-ZH-rules/1.0',
          Accept: 'application/json,*/*',
        },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          resolve({ redirect: new URL(res.headers.location, url).href });
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ body }));
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    // req.setTimeout only covers socket inactivity after connect; DNS/connect
    // stalls need a hard deadline too, otherwise a blocked mirror can hold the
    // whole rule refresh for tens of seconds.
    const hardTimer = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs);
    req.on('close', () => clearTimeout(hardTimer));
  });
}

async function fetchText(url, timeoutMs, depth = 0) {
  if (url.startsWith('file:')) return fs.readFileSync(fileURLToPath(url), 'utf8');
  const r = await requestOnce(url, timeoutMs);
  if (r.redirect) {
    if (depth >= 3) throw new Error('too many redirects');
    return fetchText(r.redirect, timeoutMs, depth + 1);
  }
  return r.body;
}

/**
 * Fetch rules from the repository. `CEPZH_RULES_URL` overrides the URL list
 * (used by local tests).
 */
export async function fetchRemoteRules({ urls, timeoutMs = 8000, totalTimeoutMs = 15000, save = true } = {}) {
  const envUrl = String(process.env.CEPZH_RULES_URL || '').trim();
  const list = envUrl ? [envUrl] : (Array.isArray(urls) && urls.length ? urls : REMOTE_RULES_URLS);
  const startedAt = Date.now();
  let lastError = '';
  for (const url of list) {
    const remaining = totalTimeoutMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      lastError = lastError || 'rules fetch deadline exceeded';
      break;
    }
    try {
      const text = await fetchText(url, Math.min(timeoutMs, remaining));
      const json = JSON.parse(text.replace(/^\uFEFF/, ''));
      const rawList = Array.isArray(json) ? json : (json.skip || json.plugins || json.bundleIds || []);
      if (!Array.isArray(rawList)) throw new Error('rules JSON has no "skip" array');
      const remote = normalizeSkipList(rawList, 'remote');
      const fetchedAt = new Date().toISOString();
      if (save) writeRulesCache({ fetchedAt, source: url, remote });
      return { ok: true, url, fetchedAt, remote, raw: json };
    } catch (err) {
      lastError = `${url}: ${err.message}`;
    }
  }
  return { ok: false, error: lastError || 'no rules URL' };
}

export function rulesAgeMs(cache) {
  const t = Date.parse((cache || readRulesCache()).fetchedAt || '');
  return Number.isFinite(t) ? Date.now() - t : Infinity;
}
