// 书源网络配置。
// 移动端直连 suduguu.com 在部分运营商网络下会在 TLS 握手阶段被重置，
// 因此默认走服务端中转；中转不可用时再回退到直连。
export const RELAY_BASE = 'https://suduguu-relay.app.workbuddy.host'
export const RELAY_CODE = '4IPYOT3MKX'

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
