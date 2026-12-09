// 书源网络配置。
// 当前站点 www.sudugu520.com 直连稳定，默认直连；
// 旧站 suduguu.com 在部分运营商网络下 TLS 握手会被重置，作为兜底保留服务端中转。
export const RELAY_BASE = 'https://suduguu-relay.app.workbuddy.host'
export const RELAY_CODE = '4IPYOT3MKX'

// TTS 模型内置下载地址：走中转国内缓存（支持 Range 断点续传），云端 app-config 可随时覆盖。
// 旧 GitHub 直链在国内出口仅 42KB/s 且易触发 iOS NSURLErrorNetworkConnectionLost(-1005)，不再作为兜底。
export const TTS_MODEL_URL =
  RELAY_BASE +
  '/api/model?name=kokoro-multi-lang-v1_1.tar.bz2&sharecode=' +
  encodeURIComponent(RELAY_CODE)

// 云端神经语音（Edge TTS）：中转合成并缓存 MP3，App 预取后本地播放。
// ratePct 为倍速换算后的百分比（25 = +25%）；音频结果不可变，可长期缓存。
export function cloudTtsUrl(text: string, voiceId: string, ratePct: number): string {
  return (
    RELAY_BASE +
    '/api/tts?text=' +
    encodeURIComponent(text) +
    '&voice=' +
    encodeURIComponent(voiceId) +
    '&rate=' +
    Math.round(ratePct) +
    '&sharecode=' +
    encodeURIComponent(RELAY_CODE)
  )
}

// 建议反馈：POST 纯文本，中转转发到 Telegram Bot。
export const FEEDBACK_URL = RELAY_BASE + '/api/feedback?sharecode=' + encodeURIComponent(RELAY_CODE)

export function relayRawUrl(url: string, charset: string): string {
  return (
    RELAY_BASE +
    '/api/raw?sharecode=' +
    encodeURIComponent(RELAY_CODE) +
    '&url=' +
    encodeURIComponent(url) +
    '&charset=' +
    encodeURIComponent(charset)
  )
}

export function relayProbeUrl(url: string): string {
  return (
    RELAY_BASE +
    '/api/probe?sharecode=' +
    encodeURIComponent(RELAY_CODE) +
    '&url=' +
    encodeURIComponent(url)
  )
}

// 七猫 API 需要服务端签发专属请求头，浏览器端无法直连（CORS + 签名头），
// 由中转站 /api/qimao 代发并保持签名有效。
export function relayQimaoUrl(url: string): string {
  return (
    RELAY_BASE +
    '/api/qimao?sharecode=' +
    encodeURIComponent(RELAY_CODE) +
    '&url=' +
    encodeURIComponent(url)
  )
}
