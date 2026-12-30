import OpeningView from './opening/Opening'
import type { Opening } from './opening/scenes'
import { useEffect, useState, type ReactNode } from 'react'
import { metric } from '../health'

export type SplashProgress = (text: string, step: number, night?: boolean) => void
interface Props {
  mode: Opening
  prepare: (progress: SplashProgress) => Promise<ReactNode>
  onError: (error: unknown) => void
}

export default function Splash({ mode, prepare, onError }: Props) {
  const [content, setContent] = useState<ReactNode>(null)
  const [night, setNight] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [progress, setProgress] = useState(0)
  const [status, setStatus] = useState('开卷 · 即刻启程')
  const [leaving, setLeaving] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    let active = true, finished = false
    let fade = 0, close = 0
    const start = performance.now()
    const progress: SplashProgress = (text, step, dark) => {
      if (!active || finished) return
      if (dark !== undefined) setNight(dark)
      setStatus(text)
      setProgress(step)
    }
    void prepare(progress).then(app => {
      if (!active || !app) return
      progress('准备就绪', 3)
      finished = true
      setContent(app)
      fade = window.setTimeout(() => {
        setLeaving(true)
        close = window.setTimeout(() => {
          metric('启动', start)
          setDone(true)
          window.dispatchEvent(new Event('reader-ready'))
        }, 300)
      }, Math.max(0, 1100 - (performance.now() - start)))
    }).catch(error => { if (active) onError(error) })
    return () => { active = false; clearTimeout(fade); clearTimeout(close) }
  }, [prepare, onError])

  return <>
    {content}
    {!done && <OpeningView mode={mode} night={night} leaving={leaving} status={status} progress={progress}/>}
  </>
}
