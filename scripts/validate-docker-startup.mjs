#!/usr/bin/env node
/**
 * Minimum-startup validation for the Docker Compose development flow.
 *
 * This script verifies that:
 *   1. A Docker-style `.env` file can be loaded and provides distinct secrets for
 *      treasury, SEP-10, escrow administration and dispute resolution.
 *   2. The API environment validation accepts those values (and rejects missing ones
 *      with a clear message that never leaks secret material).
 *   3. The API `/health` endpoint is reachable.
 *   4. The frontend `/senda-api/health` proxy endpoint is reachable.
 *
 * Usage:
 *   node scripts/validate-docker-startup.mjs
 *
 * Environment:
 *   DOCKER_ENV_FILE   Path to the Docker-style env file (default: .env.docker or .env)
 *   API_URL           Base URL of the API (default: http://localhost:4000)
 *   WEB_URL           Base URL of the frontend (default: http://localhost:3000)
 *   SKIP_HTTP_CHECKS  Set to "1" to only validate the env file / env validation
 *   HTTP_TIMEOUT_MS   Per-request timeout in milliseconds (default: 10000)
 *
 * The script works on Windows and Linux and exits non-zero on any failure.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');

const REQUIRED_SECRET_VARS = [
  'TREASURY_SECRET',
  'SEP10_SIGNING_SECRET',
  'ESCROW_ADMIN_SECRET',
  'ESCROW_DISPUTE_RESOLVER_SECRET',
];

const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
  console.error(`  ✗ ${message}`);
}

function ok(message) {
  console.log(`  ✓ ${message}`);
}

function info(message) {
  notes.push(message);
  console.log(`  • ${message}`);
}

/**
 * Minimal .env parser that supports comments, quoted values and `export` prefixes.
 * Returns a plain object of key/value pairs.
 */
function parseEnvFile(content) {
  const result = {};
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const withoutExport = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eqIndex = withoutExport.indexOf('=');
    if (eqIndex === -1) continue;

    const key = withoutExport.slice(0, eqIndex).trim();
    if (!key) continue;

    let value = withoutExport.slice(eqIndex + 1).trim();

    // Strip inline comments for unquoted values.
    if (!value.startsWith('"') && !value.startsWith("'")) {
      const commentIndex = value.indexOf(' #');
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    // Unquote values.
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    result[key] = value;
  }

  return result;
}

function resolveEnvFile() {
  const explicit = process.env.DOCKER_ENV_FILE;
  if (explicit) {
    const candidate = resolve(process.cwd(), explicit);
    if (!existsSync(candidate)) {
      throw new Error(`DOCKER_ENV_FILE points to a missing file: ${explicit}`);
    }
    return candidate;
  }

  const candidates = [
    resolve(REPO_ROOT, '.env.docker'),
    resolve(REPO_ROOT, '.env'),
    resolve(REPO_ROOT, 'docker.env'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(
    'No Docker env file found. Create .env.docker (or .env) at the repository root, ' +
      'or set DOCKER_ENV_FILE to its path.',
  );
}

function assertNoSecretLeak(message, secrets) {
  for (const [name, value] of Object.entries(secrets)) {
    if (!value || value.length < 4) continue;
    if (message.includes(value)) {
      fail(`Error message leaked the value of ${name}`);
      return false;
    }
  }
  return true;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    const body = await response.text();
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

async function checkEndpoint(label, url, timeoutMs) {
  try {
    const { status, body } = await fetchWithTimeout(url, timeoutMs);
    if (status >= 200 && status < 300) {
      ok(`${label} reachable (${status}) at ${url}`);
      return true;
    }
    fail(`${label} returned HTTP ${status} at ${url}${body ? `: ${body.slice(0, 200)}` : ''}`);
    return false;
  } catch (error) {
    const reason = error?.name === 'AbortError' ? `timed out after ${timeoutMs}ms` : error?.message;
    fail(`${label} unreachable at ${url}: ${reason}`);
    return false;
  }
}

/**
 * Loads the API env validation module if it is available and runs it against the
 * provided environment. Returns true when validation passes.
 */
async function runApiEnvValidation(env) {
  const envModulePath = resolve(REPO_ROOT, 'apps', 'api', 'src', 'config', 'env.ts');
  if (!existsSync(envModulePath)) {
    info('API env module not found; skipping direct env validation (HTTP checks still apply).');
    return true;
  }

  // The API env module is TypeScript. Prefer a compiled build if present, otherwise
  // fall back to a lightweight structural check of the required variables.
  const compiledCandidates = [
    resolve(REPO_ROOT, 'apps', 'api', 'dist', 'config', 'env.js'),
    resolve(REPO_ROOT, 'apps', 'api', 'dist', 'src', 'config', 'env.js'),
  ];

  const compiled = compiledCandidates.find((candidate) => existsSync(candidate));
  if (!compiled) {
    info('Compiled API env module not found; validating required variables structurally.');
    return validateRequiredVarsStructurally(env);
  }

  try {
    const moduleUrl = pathToFileURL(compiled).href;
    const imported = await import(moduleUrl);
    const validator =
      imported.validateEnv ||
      imported.parseEnv ||
      imported.loadEnv ||
      imported.default?.validateEnv ||
      imported.default?.parseEnv;

    if (typeof validator !== 'function') {
      info('No callable env validator exported; validating required variables structurally.');
      return validateRequiredVarsStructurally(env);
    }

    const previous = {};
    for (const [key, value] of Object.entries(env)) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }

    try {
      validator(env);
      ok('API environment validation passed with Docker-style secrets.');
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (assertNoSecretLeak(message, env)) {
        fail(`API environment validation failed: ${message}`);
      }
      return false;
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    fail(`Failed to load API env module: ${message}`);
    return false;
  }
}

function validateRequiredVarsStructurally(env) {
  let passed = true;
  for (const name of REQUIRED_SECRET_VARS) {
    const value = env[name];
    if (!value || value.trim().length < 8) {
      fail(`Required variable ${name} is missing or too short in the Docker env file.`);
      passed = false;
    }
  }

  if (passed) {
    ok('All required secret variables are present and non-trivial.');
  }
  return passed;
}

function validateDistinctSecrets(env) {
  const seen = new Map();
  let passed = true;

  for (const name of REQUIRED_SECRET_VARS) {
    const value = env[name];
    if (!value) continue;
    if (seen.has(value)) {
      fail(`${name} must be distinct from ${seen.get(value)}.`);
      passed = false;
    } else {
      seen.set(value, name);
    }
  }

  if (passed) {
    ok('Treasury, SEP-10, escrow admin and dispute resolver secrets are distinct.');
  }
  return passed;
}

function validateApiUrlConfig(env) {
  const apiUrl = env.API_URL;
  if (!apiUrl) {
    fail('API_URL is missing from the Docker env file; the frontend cannot reach the API.');
    return false;
  }

  if (env.NEXT_PUBLIC_API_URL && env.NEXT_PUBLIC_API_URL !== apiUrl) {
    info(
      'NEXT_PUBLIC_API_URL is set but differs from API_URL. The frontend reads API_URL; ' +
        'remove NEXT_PUBLIC_API_URL or align it with API_URL.',
    );
  }

  ok(`API_URL is configured (${apiUrl}).`);
  return true;
}

async function main() {
  console.log('Docker startup validation');
  console.log('==========================');

  let envFile;
  try {
    envFile = resolveEnvFile();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  console.log(`\n1. Loading Docker env file: ${envFile}`);
  let env;
  try {
    env = parseEnvFile(readFileSync(envFile, 'utf8'));
  } catch (error) {
    fail(`Unable to read env file: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }

  // Merge with process.env so host-provided values can override the file.
  const mergedEnv = { ...env };
  for (const name of [...REQUIRED_SECRET_VARS, 'API_URL', 'NEXT_PUBLIC_API_URL']) {
    if (process.env[name]) {
      mergedEnv[name] = process.env[name];
    }
  }

  console.log('\n2. Validating required secrets');
  validateRequiredVarsStructurally(mergedEnv);
  validateDistinctSecrets(mergedEnv);
  validateApiUrlConfig(mergedEnv);

  console.log('\n3. Running API environment validation');
  await runApiEnvValidation(mergedEnv);

  const skipHttp = process.env.SKIP_HTTP_CHECKS === '1';
  if (skipHttp) {
    console.log('\n4. Skipping HTTP checks (SKIP_HTTP_CHECKS=1)');
  } else {
    const timeoutMs = Number.parseInt(process.env.HTTP_TIMEOUT_MS || '10000', 10);
    const apiBase = (process.env.API_URL || mergedEnv.API_URL || 'http://localhost:4000').replace(
      /\/$/,
      '',
    );
    const webBase = (process.env.WEB_URL || 'http://localhost:3000').replace(/\/$/, '');

    console.log('\n4. Checking API and frontend endpoints');
    await checkEndpoint('API /health', `${apiBase}/health`, timeoutMs);
    await checkEndpoint('Frontend /senda-api/health', `${webBase}/senda-api/health`, timeoutMs);
  }

  console.log('\n==========================');
  if (failures.length > 0) {
    console.error(`Validation failed with ${failures.length} issue(s):`);
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exit(1);
  }

  console.log('All Docker startup checks passed.');
  process.exit(0);
}

main().catch((error) => {
  console.error('Unexpected validation error:', error instanceof Error ? error.message : error);
  process.exit(1);
});