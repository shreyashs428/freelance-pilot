import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

/**
 * sha256 hashes (CSP source expressions) of every inline <script> without a src attribute.
 * Browsers hash the script text after the HTML parser has turned CR LF and lone CR into LF, so the
 * text is normalised the same way first: a Windows checkout (Git's autocrlf) has CR LF line ends
 * in index.html, and hashing those bytes as they are gives a hash the browser never matches, which
 * blocks the inline theme script.
 */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = []
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const attrs = m[1] ?? ''
    if (/\bsrc\s*=/.test(attrs)) continue
    const text = (m[2] ?? '').replace(/\r\n?/g, '\n')
    hashes.push(`'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`)
  }
  return hashes
}

/** Origin of an absolute API URL ("https://api.example.com/v1" → "https://api.example.com"), else null. */
export function apiOrigin(apiUrl: string | undefined): string | null {
  if (!apiUrl) return null
  try {
    return new URL(apiUrl).origin
  } catch {
    return null
  }
}

/**
 * The Content-Security-Policy for the built app. Scripts are limited to our own files plus the
 * hashed theme bootstrap; styles allow inline because motion and sonner set them at runtime.
 * frame-ancestors / X-Frame-Options cannot be set from a meta tag — the server (nginx in Docker,
 * or helmet on the API) sends those as headers.
 */
export function buildCsp({ scriptHashes, connect = [] }: { scriptHashes: string[]; connect?: string[] }): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", ...scriptHashes],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...connect],
    'worker-src': ["'self'", 'blob:'],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  }
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${[...new Set(v)].join(' ')}`)
    .join('; ')
}

/** Injects the CSP as a <meta http-equiv> tag into index.html at build time (not in dev, where HMR needs inline scripts). */
export function cspPlugin({ apiUrl, enabled = true }: { apiUrl?: string; enabled?: boolean } = {}): Plugin {
  return {
    name: 'freelancepilot:csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!enabled) return html
        const origin = apiOrigin(apiUrl)
        const csp = buildCsp({ scriptHashes: inlineScriptHashes(html), connect: origin ? [origin] : [] })
        return {
          html,
          tags: [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }],
        }
      },
    },
  }
}
