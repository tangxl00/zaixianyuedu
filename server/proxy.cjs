'use strict'

const express = require('express')
const path = require('path')
const fs = require('fs')
const iconv = require('iconv-lite')
const { fetch, ProxyAgent, Agent } = require('undici')
const src = require('./source.cjs')

const SOURCES = require('../src/booksource/suduguu.json')
const DEFAULT_SOURCE = SOURCES[0]

const PROXY_URL = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || ''
const dispatcher = PROXY_URL
  ? new ProxyAgent({ uri: PROXY_URL, requestTls: { rejectUnauthorized: false }, proxyTls: { rejectUnauthorized: false } })
  : new Agent({ connect: { rejectUnauthorized: false } })

function decode(buf, charset) {
  if (!charset) charset = 'utf-8'
  const c = charset.toLowerCase().replace('gb2312', 'gbk')
  if (c === 'utf-8' || c === 'utf8') return buf.toString('utf8')
  try {
    return iconv.decode(buf, c)
  } catch (e) {
    return buf.toString('utf8')
  }
}

async function requestText(url, charset) {
  const resp = await fetch(url, {
    dispatcher,
    headers: {
      'User-Agent': src.UA,
      'Referer': 'https://www.suduguu.com/',
      'Accept-Language': 'zh-CN,zh;q=0.9'
    },
    maxRedirections: 5
  })
  if (!resp.ok) throw new Error('HTTP ' + resp.status + ' ' + url)
  const buf = Buffer.from(await resp.arrayBuffer())
  return decode(buf, charset)
}

function wrap(fn) {
  return (req, res) => {
    Promise.resolve(fn(req, res)).catch(err => {
      res.status(500).json({ error: String(err && err.message || err) })
    })
  }
}

function createApp() {
  const app = express()
  app.use(express.json({ limit: '1mb' }))

  app.get('/api/health', (req, res) => res.json({ ok: true, sources: SOURCES.length }))

  app.get('/api/raw', wrap(async (req, res) => {
    const url = String(req.query.url || '')
    const charset = String(req.query.charset || 'utf-8')
    if (!url) return res.status(400).send('missing url')
    const html = await requestText(url, charset)
    res.set('Content-Type', 'text/html; charset=utf-8')
    res.send(html)
  }))

  app.get('/api/sources', (req, res) => {
    res.json(SOURCES.map(s => ({
      name: s.bookSourceName,
      url: s.bookSourceUrl,
      group: s.bookSourceGroup,
      hasSearch: !!s.searchUrl,
      hasExplore: !!s.exploreUrl
    })))
  })

  app.get('/api/search', wrap(async (req, res) => {
    const key = String(req.query.key || '').trim()
    if (!key) return res.json([])
    const target = src.resolveSearchUrl(DEFAULT_SOURCE, key, 1)
    const html = await requestText(target.url, 'utf-8')
    res.json(src.parseSearch(html, DEFAULT_SOURCE, DEFAULT_SOURCE.bookSourceUrl))
  }))

  app.get('/api/explore', wrap(async (req, res) => {
    const url = String(req.query.url || '')
    if (!url) return res.json([])
    const html = await requestText(src.absoluteUrl(url, DEFAULT_SOURCE.bookSourceUrl), 'utf-8')
    res.json(src.parseExplore(html, DEFAULT_SOURCE, DEFAULT_SOURCE.bookSourceUrl))
  }))

  app.get('/api/book', wrap(async (req, res) => {
    const url = String(req.query.url || '')
    if (!url) return res.status(400).json({ error: 'missing url' })
    const full = src.absoluteUrl(url, DEFAULT_SOURCE.bookSourceUrl)
    const html = await requestText(full, 'utf-8')
    res.json(src.parseBookInfo(html, DEFAULT_SOURCE, full))
  }))

  app.get('/api/toc', wrap(async (req, res) => {
    const url = String(req.query.url || '')
    if (!url) return res.status(400).json({ error: 'missing url' })
    const full = src.absoluteUrl(url, DEFAULT_SOURCE.bookSourceUrl)
    const html = await requestText(full, 'utf-8')
    res.json(src.parseToc(html, DEFAULT_SOURCE, full))
  }))

  app.get('/api/content', wrap(async (req, res) => {
    const url = String(req.query.url || '')
    if (!url) return res.status(400).json({ error: 'missing url' })
    const full = src.absoluteUrl(url, DEFAULT_SOURCE.bookSourceUrl)
    const html = await requestText(full, 'utf-8')
    res.json(src.parseContent(html, DEFAULT_SOURCE, full))
  }))

  const dist = path.join(__dirname, '..', 'dist')
  if (fs.existsSync(dist)) {
    app.use(express.static(dist))
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) return res.status(404).json({ error: 'not found' })
      res.sendFile(path.join(dist, 'index.html'))
    })
  }

  return app
}

function startServer(port) {
  const app = createApp()
  return new Promise(resolve => {
    const server = app.listen(port || 8787, '127.0.0.1', () => {
      resolve({ server, port: server.address().port })
    })
  })
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787)
  startServer(port).then(({ port: p }) => {
    console.log('[zaixianyuedu api] http://127.0.0.1:' + p)
  })
}

module.exports = { createApp, startServer }
