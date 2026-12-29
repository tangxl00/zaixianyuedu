import { readerStorage as localStorage } from '../account/storage'
import { getCloudVoices } from '../cloud-tts'
// ===== TTS 听书 =====
// 将较长段落按标点拆分为短句，限制单次合成时间，并保留朗读语调。
const TTS_CHUNK_MAX = 120
// 行末无终止标点时补句号：换行/段落边界在 TTS 里几乎不产生停顿，
// 不补的话下一段会被连读，段落感丢失。逗号顿号本身带短停顿，不补。
const TTS_END_STOP_RE = /[。！？!?…；;：:.]$/
const TTS_END_SOFT_RE = /[，,、—~～·]$/
function terminateTtsText(text: string): string {
  if (!text) return text
  const end = text.replace(/[”’」』"'\s]+$/, '')
  if (TTS_END_STOP_RE.test(end) || TTS_END_SOFT_RE.test(end)) return text
  return text + '。'
}
function splitTtsText(text: string): string[] {
  const out: string[] = []
  const speakable = /[\u3400-\u9fffA-Za-z0-9\u3040-\u30ff\uac00-\ud7af]/
  for (const sentence of text.match(/[^。！？!?；;]+[。！？!?；;]*/g) || []) {
    let rest = sentence.trim()
    while (rest.length > TTS_CHUNK_MAX) {
      const head = rest.slice(0, TTS_CHUNK_MAX)
      const split = head.search(/[，,、：:][^，,、：:]*$/)
      // 尽可能在停顿处断开，硬切时保留完整的 UTF-16 字符。
      const end = split >= TTS_CHUNK_MAX / 3 ? split + 1 : head.length - (/[\uD800-\uDBFF]$/.test(head) ? 1 : 0)
      const piece = rest.slice(0, end).trim()
      if (speakable.test(piece)) out.push(piece)
      rest = rest.slice(end).trim()
    }
    if (speakable.test(rest)) out.push(rest)
  }
  return out
}

// 朗读时会去掉引号、折叠空格、补句号。用原文的 UTF-16 偏移定位，重复句从上一句末尾继续找。
export function locateSpeechRanges(raw: string, pieces: {text: string}[]) {
  const ignore = /[\s"“”‘’「」『』']/
  const positions: number[] = []
  let normalized = ''
  for (let i = 0; i < raw.length; i++) {
    if (ignore.test(raw[i])) continue
    normalized += raw[i]
    positions.push(i)
  }
  let cursor = 0
  return pieces.map(({ text }, index) => {
    let key = text.replace(/[\s"“”‘’「」『』']/g, '')
    let start = normalized.indexOf(key, cursor)
    if (start < 0 && index === pieces.length - 1 && key.endsWith('。')) {
      key = key.slice(0, -1)
      start = normalized.indexOf(key, cursor)
    }
    if (start < 0 || !key) return null
    cursor = start + key.length
    return { from: positions[start], to: positions[cursor - 1] + 1 }
  })
}

// ===== 分角色朗读：参考番茄小说，按对话引导词识别说话人并锁定音色 =====
// 规则：① "某某说/道/问/答/喊/笑道：" 等引导词后，引号内对话归该角色；
//       ② 角色名首次出现时从音色池分配一个固定 sid，全章稳定（同一角色不会变声）；
//       ③ 代词（他/她/众人…）跟随最近角色，不新建；无引导词的引号对话也跟随最近角色；
//       ④ 旁白用用户选的默认音色；引号符号不送合成（模型会读成停顿/噪声）。
// 引导词只匹配动词短语，角色名从动词位置向前回溯提取。
// 旧正则把角色名吞进捕获组，导致「因笑道」→「因」、「宝玉便问道」→「宝玉便」、
// 「只见王熙凤说道」→「只见王熙凤」，同一角色被分到多个音色而跳变。
const ROLE_VERB_RE = /(?:低声|大声|轻声|喃喃|嘟囔|冷笑|微笑|笑道|喝道|吼道|叫道|喊道|问道|答道|说道|说|道|问|答|喊|叫|笑|喝|吼)(?:道)?[：:，,]?\s*$/
// 副词/虚词前缀：以这些词开头的候选不是人名，剥离后再校验。
const ROLE_NAME_PREFIX_RE = /^(?:只见得|只见|却见|但见|随即|随后|于是|然后|接着|忽然|突然|连忙|急忙|悄悄|缓缓|慢慢|淡淡|冷冷|微微|低声|大声|轻声|喃喃|嘟囔|冷笑|微笑|一面|一边|因为|因|便|就|遂|乃|又|却|即|方|才|忙|急|那|这)/
// 候选名尾部粘连的副词：如「宝玉便问道」回溯到「宝玉便」。
// 同时覆盖动作单字结尾（「李景隆压低声音」回溯到「李景隆压」→ 剥离「压」），
// 这些字几乎不会出现在中文人名末字，避免同一人物被拆成多个角色而换音色。
const ROLE_NAME_SUFFIX_RE = /(?:便|就|遂|乃|又|却|即|方|才|忙|急|也|都|还|已|正|压|看|望|盯|瞧|瞥|指|拍|摇|点|皱|咬|哼|笑|喊|叫|问|答|说|道|嘟|囔|愣|挑|眉|转|抬|低|着|了)$/
// 主语后常跟动作尾巴，如「宝玉看罢，因笑道」，剥离后得到「宝玉」。
const ROLE_ACTION_TAIL_RE = /(?:看罢|听了|说完|走后|回来|进去|出来|起身|点头|摇头|叹道|回道|答道|喝道|喊道|叫道|问道|说道)$/
function normalizeRoleName(raw: string): string {
  let n = raw.trim()
  let prev = ''
  while (n !== prev) { prev = n; n = n.replace(ROLE_NAME_PREFIX_RE, '') }
  prev = ''
  while (n !== prev) { prev = n; n = n.replace(ROLE_ACTION_TAIL_RE, '') }
  prev = ''
  while (n !== prev) { prev = n; n = n.replace(ROLE_NAME_SUFFIX_RE, '') }
  // 中文人名通常 2-4 字；1 字候选（「因」「便」）丢弃，超长多半是整句误吞。
  return /^[\u3400-\u9fff]{2,4}$/.test(n) ? n : ''
}
/** 从动词起点向前回溯连续汉字取候选；近处只有副词时跨一个标点再找主语。 */
function roleNameBefore(text: string, verbStart: number): string {
  let i = verbStart
  while (i > 0 && /[\u3400-\u9fff]/.test(text[i - 1])) i--
  const near = normalizeRoleName(text.slice(i, verbStart))
  if (near) return near
  let j = i
  while (j > 0 && !/[\u3400-\u9fff]/.test(text[j - 1])) j--
  let k = j
  while (k > 0 && /[\u3400-\u9fff]/.test(text[k - 1])) k--
  return normalizeRoleName(text.slice(k, j))
}
const PRONOUN_RE = /^(他|她|它|他们|她们|它们|这人|那人|对方|两人|众人|有人|自己|双方)$/
const QUOTE_STRIP_RE = /[""“”‘’「」『』'']/g
function isOpenQuote(c: string): boolean { return c === '"' || c === '“' || c === '‘' || c === '「' || c === '『' }
function isCloseQuote(c: string, open: string): boolean {
  const pairs: Record<string, string> = { '"': '"', '“': '”', '‘': '’', '「': '」', '『': '』' }
  return c === (pairs[open] || open)
}
type RoleState = { map: Map<string, number>; cursor: number; lastSid: number; key: string }

// 角色→音色映射按书持久化：跨章、重新进入阅读器、重新点朗读都复用同一分配，
// 从根本上消除「同一人物忽男忽女」。key 含书 URL 与音色表指纹，音色表变化时自然作废。
const ROLE_MAP_KEY = 'zyyue.ttsRoleMap.v1'
function roleMapStorageKey(bookUrl:string): string {
  const sig = getCloudVoices().map(v => v.sid + ':' + v.gender).join('|')
  return bookUrl + '::' + sig
}
function loadRoleMap(key: string): Map<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(ROLE_MAP_KEY) || '{}') as Record<string, Record<string, number>>
    const m = all[key]
    return m && typeof m === 'object' ? new Map(Object.entries(m)) : new Map()
  } catch { return new Map() }
}
function saveRoleMap(key: string, map: Map<string, number>): void {
  try {
    const all = JSON.parse(localStorage.getItem(ROLE_MAP_KEY) || '{}') as Record<string, Record<string, number>>
    all[key] = Object.fromEntries(map)
    localStorage.setItem(ROLE_MAP_KEY, JSON.stringify(all))
  } catch { /* ignore */ }
}

/** 同一角色的长短称呼（凤姐/凤姐儿）共用音色，避免变声。映射持久化到本机。 */
function findRoleSid(name: string, voicePool: number[], st: RoleState): number {
  const hit = st.map.get(name)
  if (hit !== undefined) return hit
  for (const [existing, sid] of st.map) {
    if (existing === name || Math.abs(existing.length - name.length) > 2) continue
    if (name.startsWith(existing) || existing.startsWith(name)) {
      st.map.set(name, sid)
      saveRoleMap(st.key, st.map)
      return sid
    }
  }
  const assigned = voicePool[st.cursor % voicePool.length]
  st.cursor++
  st.map.set(name, assigned)
  saveRoleMap(st.key, st.map)
  return assigned
}

/** 从一段文本里切出带音色标记的短句。roleState 跨段落共享以保证全章音色稳定。 */
function splitTtsTextWithRoles(text: string, narratorSid: number, voicePool: number[], st: RoleState,roleRead:boolean): { text: string; sid: number }[] {
  const segments: { text: string; sid: number }[] = []
  const append = (part: string, sid: number) => {
    const clean = part.replace(QUOTE_STRIP_RE, '')
    if (!clean) return
    const prev = segments[segments.length - 1]
    if (prev?.sid === sid) prev.text += clean
    else segments.push({ text: clean, sid })
  }

  // 只有紧邻成对引号的引导语才参与分配。姓名和“说道”等仍由旁白连续读出。
  let cursor = 0
  if (roleRead && voicePool.length) {
    for (let i = 0; i < text.length; i++) {
      if (!isOpenQuote(text[i])) continue
      let end = i + 1
      while (end < text.length && !isCloseQuote(text[end], text[i])) end++
      if (end === text.length) break
      const lead = text.slice(cursor, i)
      const verb = ROLE_VERB_RE.exec(lead)
      if (verb) {
        const name = roleNameBefore(lead, verb.index)
        if (name && !PRONOUN_RE.test(name)) st.lastSid = findRoleSid(name, voicePool, st)
      }
      append(lead, narratorSid)
      append(text.slice(i + 1, end), st.lastSid)
      cursor = end + 1
      i = end
    }
  }
  append(text.slice(cursor), narratorSid)
  return segments.flatMap(({ text, sid }) => splitTtsText(text).map(t => ({ text: t, sid })))
}

export type SpeechCue = {
  text: string; sid: number; page: number; idx: number; sent: number
  range: { from: number; to: number } | null
  // 同一句恰好跨页时，高亮有多个位置，合成仍然只发一个完整句子。
  sentenceLength: number
}

export function speechQueue(pages: string[], from: number, bookUrl: string, narrator: number, roles: boolean) {
  const voices = getCloudVoices()
  const gender = voices.find(v => v.sid === narrator)?.gender
  const others = voices.filter(v => v.sid !== narrator)
  const opposite = others.filter(v => gender && v.gender && v.gender !== gender)
  const pool = (opposite.length ? opposite : others).map(v => v.sid)
  const key = roleMapStorageKey(bookUrl)
  const map = loadRoleMap(key)
  const state: RoleState = { map, cursor: map.size, lastSid: narrator, key }
  const cues: SpeechCue[] = []
  let raw = ''
  const parts: {page: number; idx: number; start: number; end: number}[] = []
  function flush() {
    if (!parts.length) return
    const clean = raw.replace(/\s+/g, ' ').trim()
    const pieces = splitTtsTextWithRoles(terminateTtsText(clean), narrator, pool, state, roles)
    const ranges = locateSpeechRanges(raw, pieces)
    let part = 0
    pieces.forEach(({ text, sid }, sent) => {
      const range = ranges[sent]
      if (!range) {
        const { page, idx } = parts[part]
        cues.push({ text, sid, page, idx, sent, range, sentenceLength: text.length })
        return
      }
      let rest = text
      while (part + 1 < parts.length && parts[part].end <= range.from) part++
      for (let j = part; j < parts.length && parts[j].start < range.to; j++) {
        const { page, idx, start, end } = parts[j]
        const a = Math.max(range.from, start)
        const b = Math.min(range.to, end)
        if (a >= b) continue
        // 依据原文字数找到合成文本中的分页点，忽略被剔除的引号和折叠的空白。
        let count = raw.slice(a, b).replace(QUOTE_STRIP_RE, '').replace(/\s/g, '').length
        let k = 0
        if (b === range.to) k = rest.length
        else while (count > 0 && k < rest.length) { if (!/\s/.test(rest[k++])) count-- }
        if (!k) continue
        cues.push({ text: rest.slice(0, k), sid, page, idx, sent, range: { from: a - start, to: b - start },
          sentenceLength: rest === text ? text.length : 0 })
        rest = rest.slice(k)
      }
    })
    raw = ''
    parts.length = 0
  }
  for (let page = from; page < pages.length; page++) {
    const doc = new DOMParser().parseFromString(pages[page], 'text/html')
    doc.body.querySelectorAll('p').forEach((p, idx) => {
      if (!p.classList.contains('p-continuation')) flush()
      const start = raw.length
      raw += p.textContent || ''
      parts.push({ page, idx, start, end: raw.length })
    })
  }
  flush()
  return cues
}

// 高亮与下载分离。保留原始标点，不在页尾或每个短句重新启动播放器。
export function speechBatch(queue: SpeechCue[], start: number) {
  const sid = queue[start].sid
  let text = ''
  let end = start
  while (end < queue.length && queue[end].sid === sid) {
    const item = queue[end]
    if (end > start && item.sentenceLength && (text.length >= 80 || text.length + item.sentenceLength > TTS_CHUNK_MAX)) break
    text += item.text
    end++
  }
  return { text, sid, end }
}

export {terminateTtsText,splitTtsText,splitTtsTextWithRoles,roleMapStorageKey,loadRoleMap,saveRoleMap,type RoleState}
