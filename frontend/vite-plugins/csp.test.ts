import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { apiOrigin, buildCsp, cspPlugin, inlineScriptHashes } from './csp.ts'

describe('CSP build plugin', () => {
  const html = `<head><script>console.log('theme')</script><script type="module" src="/assets/index.js"></script></head>`

  it('hashes only inline scripts', () => {
    const expected = createHash('sha256').update("console.log('theme')").digest('base64')
    expect(inlineScriptHashes(html)).toEqual([`'sha256-${expected}'`])
  })

  it('hashes the script text as the browser sees it, with Windows (CR LF) line ends turned into LF (round 15)', () => {
    const lf = '<script>\n  var t = 1;\n  document.title = t;\n</script>'
    const expected = createHash('sha256').update('\n  var t = 1;\n  document.title = t;\n').digest('base64')
    expect(inlineScriptHashes(lf)).toEqual([`'sha256-${expected}'`])
    expect(inlineScriptHashes(lf.replace(/\n/g, '\r\n'))).toEqual([`'sha256-${expected}'`])
    expect(inlineScriptHashes(lf.replace(/\n/g, '\r'))).toEqual([`'sha256-${expected}'`])
  })

  it('builds a strict policy with optional API origin', () => {
    const csp = buildCsp({ scriptHashes: ["'sha256-abc'"], connect: ['https://api.example.com'] })
    expect(csp).toContain("script-src 'self' 'sha256-abc'")
    expect(csp).toContain("connect-src 'self' https://api.example.com")
    expect(csp).toContain("object-src 'none'")
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/)
  })

  it('derives the API origin safely', () => {
    expect(apiOrigin('https://api.example.com/v1/')).toBe('https://api.example.com')
    expect(apiOrigin('')).toBeNull()
    expect(apiOrigin('not a url')).toBeNull()
  })

  it('injects a meta tag at build time only', () => {
    const plugin = cspPlugin({ apiUrl: 'http://localhost:3000' })
    expect(plugin.apply).toBe('build')
    const hook = plugin.transformIndexHtml as unknown as { handler: (html: string) => { tags: { attrs: Record<string, string> }[] } }
    const out = hook.handler(html)
    expect(out.tags[0].attrs['http-equiv']).toBe('Content-Security-Policy')
    expect(out.tags[0].attrs.content).toContain('connect-src \'self\' http://localhost:3000')
  })
})
