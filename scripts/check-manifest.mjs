// Lint step for things TypeScript cannot see: the manifest's permissions and CSP,
// version consistency, and HTML pages that would need unsafe CSP. Exits 1 on any problem.
import { readFile, readdir } from 'node:fs/promises';

const problems = [];
const fail = (msg) => problems.push(msg);

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));

if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
if (manifest.version !== pkg.version) {
  fail(`manifest.json version ${manifest.version} differs from package.json version ${pkg.version}`);
}

const ALLOWED_PERMISSIONS = new Set(['storage', 'alarms', 'notifications', 'offscreen']);
for (const p of manifest.permissions || []) {
  if (!ALLOWED_PERMISSIONS.has(p)) fail(`permission "${p}" is not on the reviewed list in scripts/check-manifest.mjs`);
}
const ALLOWED_HOSTS = new Set(['https://api.notion.com/*']);
for (const h of manifest.host_permissions || []) {
  if (!ALLOWED_HOSTS.has(h)) fail(`host permission "${h}" is not on the reviewed list in scripts/check-manifest.mjs`);
}
for (const key of ['content_scripts', 'externally_connectable', 'web_accessible_resources', 'optional_host_permissions']) {
  if (manifest[key]) fail(`"${key}" widens the extension's attack surface; review it and update this check`);
}

const csp = manifest.content_security_policy?.extension_pages;
if (!csp) {
  fail('content_security_policy.extension_pages must be set');
} else {
  const directives = Object.fromEntries(
    csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
      const [name, ...values] = d.split(/\s+/);
      return [name, values];
    })
  );
  if (JSON.stringify(directives['script-src']) !== JSON.stringify(["'self'"])) fail("CSP script-src must be exactly 'self'");
  if (JSON.stringify(directives['object-src']) !== JSON.stringify(["'none'"])) fail("CSP object-src must be 'none'");
  if (!directives['connect-src']) fail('CSP must restrict connect-src');
  if (/unsafe-(eval|inline)|wasm-unsafe-eval|\bhttp:|\*/.test(csp.replace(/https:\/\/api\.notion\.com/, ''))) {
    fail('CSP must not allow unsafe-eval, unsafe-inline, http: or wildcards');
  }
}

// Inline scripts and event-handler attributes are blocked by the CSP, so they would silently break.
for (const file of (await readdir('.')).filter((f) => f.endsWith('.html'))) {
  const html = await readFile(file, 'utf8');
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail(`${file}: inline <script> found`);
  if (/\son[a-z]+\s*=/i.test(html)) fail(`${file}: inline event handler attribute found`);
  if (/<script[^>]+src=["']https?:/i.test(html)) fail(`${file}: remote script found`);
}

if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}
console.log('✓ manifest, CSP and HTML checks passed');
