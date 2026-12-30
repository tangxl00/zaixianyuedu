import Ink from './Ink'
import Moon from './Moon'
import Seal from './Seal'
import Flight from './Flight'
import type { Opening } from './scenes'
import './opening.css'

type Props = { mode: Opening; night: boolean; leaving?: boolean; status: string; progress: number }
const pictures = { ink: Ink, moon: Moon, seal: Seal, flight: Flight }

export default function OpeningView({mode,night,leaving,status,progress}: Props) {
  const Scene = mode === 'classic' ? null : pictures[mode]
  return <div className={['splash', 'opening-' + mode, night && 'splash-night', leaving && 'splash-leave'].filter(Boolean).join(' ')}
    aria-label="正在打开读书">
    {Scene ? <svg className="opening-art" viewBox="0 0 390 844" aria-hidden="true">
      <Scene/>
    </svg> : <>
      <div className="splash-glow" />
      <div className="splash-emblem">
        <div className="splash-book">
          <span className="splash-page splash-page-l" />
          <span className="splash-page splash-page-r" />
        </div>
      </div>
      <div className="splash-title">读书</div>
    </>}
    <div className="splash-sub" role="status">{status}</div>
    <div className="splash-progress" role="progressbar" aria-label="准备阅读" aria-valuenow={progress || undefined} aria-valuemax={3}>
      <i style={progress ? {animation:'none', width:progress*100/3+'%', transition:'width .25s'} : undefined}/>
    </div>
  </div>
}
