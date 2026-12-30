import { Spark, Wordmark } from './Details'

function Cloud({x,y,scale=1}:{x:number;y:number;scale?:number}) {
  return <g transform={`translate(${x} ${y}) scale(${scale} ${Math.abs(scale)})`}>
    <path fill="url(#op-cloud)" d="M-88 0A34 34 0 0 1-54-34A55 55 0 0 1 49-48A37 37 0 0 1 92-26A26 26 0 0 1 124 0Z"/>
    <path fill="white" opacity=".82" d="M-85-11A33 33 0 0 1-54-34A55 55 0 0 1 49-48A36 36 0 0 1 92-26Q78-47 46-41C36-91-45-86-50-28Q-72-31-85-11"/>
  </g>
}

export default function Flight() {
  return <>
    <defs>
      <linearGradient id="op-cloud" x2=".1" y2="1">
        <stop stopColor="#fff"/><stop offset=".68" stopColor="#f0ffff"/><stop offset="1" stopColor="#e5ffff" stopOpacity="0"/>
      </linearGradient>
      <linearGradient id="op-plane" x2=".9" y2="1">
        <stop stopColor="#fff"/><stop offset=".46" stopColor="#fffef9"/><stop offset="1" stopColor="#afdefb"/>
      </linearGradient>
      <linearGradient id="op-fold" x2="1" y2="0">
        <stop stopColor="#91c5ee"/><stop offset="1" stopColor="#ffffff"/>
      </linearGradient>
      <linearGradient id="op-light" x2=".1" y2="1">
        <stop stopColor="#fffbc9"/><stop offset="1" stopColor="#ffbf56"/>
      </linearGradient>
    </defs>
    <g className="sky-sun">
      <circle cx="124" cy="257" r="65" fill="#fff" opacity=".18"/>
      <circle cx="124" cy="257" r="56" fill="url(#op-light)" stroke="#ffffda" strokeWidth="2"/>
      <g stroke="#fffbdd" strokeWidth="3" strokeLinecap="round">
        {[-93,-62,-34,-8,18,43,68,93].map(a=><path key={a} d="M124 180v-12" transform={'rotate('+a+' 124 257)'}/>)}
      </g>
    </g>
    <g className="sky-far">
      <Cloud x={57} y={345} scale={1.08}/><Cloud x={350} y={207} scale={-.6}/>
      <Cloud x={410} y={485} scale={-1.32}/><Cloud x={6} y={553} scale={1.2}/>
    </g>
    <g className="sky-near">
      <Cloud x={-24} y={368} scale={.77}/><Cloud x={440} y={553} scale={-1.33}/>
      <Cloud x={34} y={604} scale={.77}/><Cloud x={316} y={614} scale={-.49}/>
    </g>
    <g transform="translate(205 333)">
      <g className="sky-plane">
        <g className="sky-glide">
          <path d="M-106-12L102-71L-54 9Z" fill="#fffdf6"/>
          <path d="M-54 9L102-71L-32 27L-35 77Z" fill="#87bef3"/>
          <path d="M-35 77L-32 27L102-71Z" fill="#4377bc"/>
          <path d="M-32 27L102-71L27 56Z" fill="url(#op-plane)"/>
          <path d="M-32 27L102-71L-24 31Z" fill="url(#op-fold)"/>
          <path d="M102-71L-4 41L-14 36Z" fill="#ff784c"/>
        </g>
      </g>
    </g>
    <path d="M-28 402C24 478 111 468 102 426C94 394 45 426 78 449C108 469 140 434 149 403"
      stroke="white" strokeLinecap="round" strokeDasharray="6 7" fill="none" strokeWidth="2.4" className="sky-trail"/>
    <g fill="#fff">
      <Spark x={305} y={376}/><Spark x={281} y={398} s={.5}/><Spark x={124} y={387} s={.7}/><Spark x={235} y={178} s={.78}/>
    </g>
    <Wordmark y={534} color="#154779"/>
  </>
}
