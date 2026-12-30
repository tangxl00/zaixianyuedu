import { Spark, Wordmark } from './Details'

function Pages() {
  return <>
    <path fill="#283e80" stroke="#edc475" strokeWidth="2" d="M0-4Q-25-16-111-15L-91-77Q-35-77 0-57Z"/>
    <path fill="#7294ed" d="M0-7Q-34-23-105-19L-85-82Q-38-84 0-62Z"/>
    <path fill="url(#op-pages)" d="M0-10Q-36-31-103-23L-83-89Q-32-87 0-64Z"/>
    <path fill="url(#op-pages)" d="M0-11Q-49-40-96-27L-78-95Q-34-94 0-65Z"/>
    <path fill="url(#op-leaf)" d="M0-11Q-41-41-90-33L-72-101Q-29-102 0-65Z"/>
    <path fill="none" stroke="#789cca" opacity=".58" strokeWidth="1.1" d="M-64-86Q-35-85-12-70M-67-77Q-39-77-12-61M-69-68Q-39-68-13-52M-71-59Q-42-60-29-53"/>
  </>
}
const stars = Array.from({length:95},(_,i)=>[
  (i*141.431)%386, 27+(i*i*24.8)%557, .48+i%4*.25
])
export default function Moon() {
  return <>
    <defs>
      <radialGradient id="op-aura">
        <stop stopColor="#ffdb7d" stopOpacity=".48"/><stop offset=".47" stopColor="#ffb347" stopOpacity=".13"/>
        <stop offset="1" stopColor="#ffb94c" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id="op-moon" x2=".35" y2="1">
        <stop stopColor="#fffde0"/><stop offset=".75" stopColor="#ffdb89"/><stop offset="1" stopColor="#ffb75f"/>
      </linearGradient>
      <linearGradient id="op-pages" x2="0" y2="1">
        <stop stopColor="#dcf4ff"/><stop offset=".92" stopColor="#a8cdff"/><stop offset="1" stopColor="#6d8dd9"/>
      </linearGradient>
      <linearGradient id="op-leaf" x2="1" y2=".25">
        <stop stopColor="#b7dfff"/><stop offset=".27" stopColor="#effbff"/><stop offset=".87" stopColor="#fff7de"/><stop offset="1" stopColor="#d3af77"/>
      </linearGradient>
    </defs>
    <g fill="#fff5cc" className="moon-stars">
      {stars.map(([x,y,r],i)=><circle key={i} cx={x} cy={y} r={r} opacity={.2+.1*(i%6)}/>)}
    </g>
    <g fill="none" stroke="#f9d381" strokeWidth=".85">
      <path className="moon-arc" pathLength="1" d="M82 353A126 126 0 1 1 310 347" opacity=".6"/>
      <path className="moon-arc" pathLength="1" d="M61 335A141 141 0 0 1 245 146" strokeDasharray="1.4 6" opacity=".38"/>
      <path className="moon-thread" d="M103 209v81m182-83v51M260 183v20" opacity=".75"/>
    </g>
    <g fill="#ffd682">
      <circle cx="103" cy="248" r="2.2"/><circle cx="285" cy="225" r="2.2"/>
      <Spark x={103} y={290} s={1.2}/><Spark x={285} y={263}/><Spark x={260} y={206} s={.7}/>
      <Spark x={74} y={173} s={.68}/><Spark x={321} y={132} s={.9}/><Spark x={52} y={369} s={.78}/>
      <Spark x={244} y={273} s={.7} delay={-.4}/><Spark x={158} y={191} s={.65}/>
    </g>
    <g className="moon-lift">
      <circle cx="190" cy="277" r="126" fill="url(#op-aura)"/>
      <path fill="url(#op-moon)" d="M213 213A55 55 0 1 0 242 298A50 50 0 0 1 213 213"/>
      <path fill="#e99d60" opacity=".35" d="M166 243a9 9 0 1 0 .1 0m14 34a5 5 0 1 0 .1 0m-17-9a3 3 0 1 0 .1 0"/>
      <g fill="#fff4b5"><Spark x={219} y={251} s={1.3}/><Spark x={230} y={227} s={.45}/></g>
    </g>
    <g className="moon-arrive">
      <g className="moon-book">
        <ellipse cx="195" cy="400" rx="169" ry="120" fill="url(#op-aura)"/>
        <g transform="translate(195 455)">
          <path fill="#f9c875" d="M-12-8Q0 5 12-8Z"/>
          <Pages/><g transform="scale(-1 1)"><Pages/></g>
          <path fill="#e4944a" d="M-45-26l-4 28 8-6 6 8 3-26z"/>
          {[0,1,2].map(n=><path key={n} className="moon-turn" style={{animationDelay:n*.17+'s'}}
            fill="url(#op-leaf)" stroke="#ffedbe" strokeWidth=".8" d="M0-11Q-41-41-90-33L-72-101Q-29-102 0-65Z"/>)}
        </g>
      </g>
    </g>
    <g fill="#ffdd91">
      {[[134,334],[178,360],[239,338],[258,311],[87,319],[303,366],[202,335],[158,311]].map(([x,y],i)=>
        <g className="moon-dust" style={{animationDelay:-i*.22+'s'}} key={x}><Spark x={x} y={y} s={.25+(i%3)*.16}/></g>)}
    </g>
    <Wordmark y={553} color="#ffebba"/>
  </>
}
