'use strict'

const iconv = require('iconv-lite')
const cheerio = require('cheerio')

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

function encodeParam(text, charset) {
  const enc = (charset || 'utf-8').toLowerCase().replace('gb2312', 'gbk')
  const buf = iconv.encode(String(text), enc)
  let out = ''
  for (const b of buf) {
    const ch = String.fromCharCode(b)
    if (/[A-Za-z0-9\-_.!~*'()]/.test(ch)) out += ch
    else out += '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }
  return out
}

function absoluteUrl(href, base) {
  if (!href) return ''
  try {
    return new URL(href, base).toString()
  } catch (e) {
    return href
  }
}

function splitRegex(rule) {
  const idx = rule.indexOf('##')
  if (idx < 0) return { selector: rule, regex: '' }
  return { selector: rule.slice(0, idx), regex: rule.slice(idx) }
}

function applyRegex(value, regexPart) {
  if (!regexPart) return value
  const onlyOne = regexPart.endsWith('###')
  const body = onlyOne ? regexPart.slice(2, -1) : regexPart.slice(2)
  const idx = body.indexOf('##')
  if (idx < 0) return value
  const pattern = body.slice(0, idx)
  const replacement = body.slice(idx + 2)
  try {
    const re = new RegExp(pattern, onlyOne ? '' : 'g')
    return String(value).replace(re, replacement)
  } catch (e) {
    return value
  }
}

function getValue($el, attr) {
  switch (attr) {
    case 'text':
      return $el.text().replace(/\s+/g, ' ').trim()
    case 'ownText':
      return $el.contents().filter((i, n) => n.type === 'text').text().replace(/\s+/g, ' ').trim()
    case 'html':
      return $el.html() || ''
    case 'href':
      return $el.attr('href') || ''
    case 'src':
      return $el.attr('src') || ''
    case 'all':
      return $el.text().trim()
    default:
      return $el.text().replace(/\s+/g, ' ').trim()
  }
}

function resolveCss($, root, selectorWithAttr) {
  let selector = selectorWithAttr
  let attr = 'text'
  const at = selectorWithAttr.lastIndexOf('@')
  if (at > 0) {
    selector = selectorWithAttr.slice(0, at)
    attr = selectorWithAttr.slice(at + 1)
  }
  let els
  if (root) els = $(root).find(selector)
  else els = $(selector)
  if (!els || !els.length) return []
  return els.map((i, el) => getValue($(el), attr)).get()
}

function resolveDefault($, root, rule) {
  const parts = rule.split('@').filter(Boolean)
  let current = [root ? $(root) : $('body')]
  const valueAttrs = ['text', 'ownText', 'html', 'href', 'src', 'all']
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (valueAttrs.includes(part)) {
      return current.map(el => getValue(el, part))
    }
    const [type, name, posRaw] = part.split('.')
    const pos = posRaw === undefined ? null : parseInt(posRaw, 10)
    const next = []
    for (const cur of current) {
      let found
      if (type === 'class') found = cur.find('.' + name)
      else if (type === 'id') found = cur.find('#' + name)
      else if (type === 'tag') found = cur.find(name)
      else if (type === 'children') found = cur.children()
      else if (type === 'text') found = cur.find('*').filter((j, e) => $(e).text().includes(name))
      else found = cur.find('*')
      if (pos !== null && !Number.isNaN(pos)) {
        if (found.length > pos) next.push(found.eq(pos))
      } else {
        found.each((j, e) => next.push($(e)))
      }
    }
    current = next
    if (!current.length) return []
  }
  return current.map(el => getValue(el, 'text'))
}

function applyRule($, root, rule, ctx) {
  if (!rule) return ''
  const { selector, regex } = splitRegex(rule)
  let values = []
  if (selector.startsWith('@css:')) {
    values = resolveCss($, root, selector.slice(5))
  } else if (selector.startsWith('//') || selector.startsWith('@XPath:')) {
    values = []
  } else if (selector.startsWith('@json:') || selector.startsWith('$.')) {
    values = []
  } else if (selector.startsWith('{{')) {
    const expr = selector.slice(2, -2)
    if (expr === '$.') values = [ctx && ctx.url ? ctx.url : '']
    else values = ['']
  } else {
    values = resolveDefault($, root, selector)
  }
  if (!values.length) return ''
  const cleaned = values.map(v => applyRegex(v, regex)).filter(v => v !== '' && v != null)
  if (['bookList', 'chapterList'].includes(ctx && ctx.field)) return cleaned
  return cleaned.join('\n')
}

function parseList($, bookListRule, fields, baseUrl, fieldName) {
  const listRule = bookListRule.startsWith('@css:') ? bookListRule.slice(5) : bookListRule
  let nodes
  try {
    nodes = $(listRule)
  } catch (e) {
    nodes = $()
  }
  const result = []
  nodes.each((i, el) => {
    const item = {}
    for (const key of Object.keys(fields)) {
      const rule = fields[key]
      if (!rule) {
        item[key] = ''
        continue
      }
      item[key] = applyRule($, el, rule, { url: baseUrl, field: key })
    }
    if (item.bookUrl) item.bookUrl = absoluteUrl(item.bookUrl, baseUrl)
    if (item.chapterUrl) item.chapterUrl = absoluteUrl(item.chapterUrl, baseUrl)
    if (item.coverUrl) item.coverUrl = absoluteUrl(item.coverUrl, baseUrl)
    result.push(item)
  })
  if (fieldName === 'search') {
    return result.filter(x => x.name && x.bookUrl)
  }
  return result.filter(x => x.chapterName && x.chapterUrl)
}

function resolveSearchUrl(source, key, page) {
  let tpl = source.searchUrl || ''
  let charset = 'utf-8'
  const comma = tpl.lastIndexOf(',{')
  if (comma > 0) {
    try {
      const opt = JSON.parse(tpl.slice(comma + 1))
      if (opt.charset) charset = opt.charset
      tpl = tpl.slice(0, comma)
    } catch (e) { /* ignore */ }
  }
  let url = tpl.replace(/\{\{key\}\}/g, encodeParam(key, charset))
  url = url.replace(/\{\{page\}\}/g, String(page || 1))
  url = absoluteUrl(url, source.bookSourceUrl)
  return { url, charset }
}

function parseSearch(html, source, baseUrl) {
  const $ = cheerio.load(html)
  const sr = source.ruleSearch || {}
  return parseList($, sr.bookList || 'div.item', {
    name: sr.name,
    author: sr.author,
    kind: sr.kind,
    wordCount: sr.wordCount,
    lastChapter: sr.lastChapter,
    intro: sr.intro,
    coverUrl: sr.coverUrl,
    bookUrl: sr.bookUrl
  }, baseUrl, 'search')
}

function parseExplore(html, source, baseUrl) {
  const $ = cheerio.load(html)
  const er = source.ruleExplore || {}
  return parseList($, er.bookList || 'div.item', {
    name: er.name,
    author: er.author,
    kind: er.kind,
    wordCount: er.wordCount,
    lastChapter: er.lastChapter,
    intro: er.intro,
    coverUrl: er.coverUrl,
    bookUrl: er.bookUrl
  }, baseUrl, 'search')
}

function parseBookInfo(html, source, baseUrl) {
  const $ = cheerio.load(html)
  const br = source.ruleBookInfo || {}
  const out = {}
  for (const key of ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'intro', 'coverUrl', 'tocUrl']) {
    out[key] = applyRule($, null, br[key] || '', { url: baseUrl, field: key })
  }
  out.coverUrl = absoluteUrl(out.coverUrl, baseUrl)
  out.tocUrl = out.tocUrl ? absoluteUrl(out.tocUrl, baseUrl) : baseUrl
  out.bookUrl = baseUrl
  return out
}

function parseToc(html, source, baseUrl) {
  const $ = cheerio.load(html)
  const tr = source.ruleToc || {}
  const chapters = parseList($, tr.chapterList || '#list li', {
    chapterName: tr.chapterName || 'a@text',
    chapterUrl: tr.chapterUrl || 'a@href'
  }, baseUrl, 'toc')
  return {
    chapters,
    nextUrl: tr.nextTocUrl ? applyRule($, null, tr.nextTocUrl, { url: baseUrl, field: 'nextTocUrl' }) : ''
  }
}

function parseContent(html, source, baseUrl) {
  const $ = cheerio.load(html)
  const cr = source.ruleContent || {}
  let content = applyRule($, null, cr.content || 'div.con@html', { url: baseUrl, field: 'content' })
  if (cr.replaceRegex) content = applyRegex(content, cr.replaceRegex)
  const title = applyRule($, null, cr.title || '', { url: baseUrl, field: 'title' })
  let nextUrl = ''
  if (cr.nextContentUrl) {
    const raw = applyRule($, null, cr.nextContentUrl, { url: baseUrl, field: 'nextContentUrl' })
    if (raw) {
      const next = absoluteUrl(raw.split('\n')[0], baseUrl)
      if (next && next !== baseUrl) nextUrl = next
    }
  }
  return { title, content, nextUrl }
}

module.exports = {
  UA,
  encodeParam,
  absoluteUrl,
  resolveSearchUrl,
  parseSearch,
  parseExplore,
  parseBookInfo,
  parseToc,
  parseContent
}
