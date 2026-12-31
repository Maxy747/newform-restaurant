// Build step: tightens the customer page's Content-Security-Policy (the meta tag in index.html). That tag has
// to say 'unsafe-inline' for the dev server, which would also let injected code run. The published page
// instead allows the two small scripts written inside index.html by their exact content, worked out
// here on every build so an edit to them never breaks the page.
import { createHash } from 'node:crypto';

const LOOSE = "script-src 'self' 'unsafe-inline'";

export function inlineScriptHashes(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(match => `'sha256-${createHash('sha256').update(match[1].replace(/\r\n?/g, '\n')).digest('base64')}'`);
}
export function tightenPolicy(html) {
  if (!html.includes(LOOSE)) throw new Error('index.html is missing the security policy this step tightens');
  return html.replace(LOOSE, `script-src 'self' ${inlineScriptHashes(html).join(' ')}`);
}
export function pageSecurity() {
  return {
    name: 'newform-page-security', apply: 'build',
    transformIndexHtml: { order: 'post', handler: (html, { path }) => path === '/index.html' ? tightenPolicy(html) : html },
  };
}
