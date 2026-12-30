import { Stamp } from './Details'

function Plum() {
  return <>
    <path fill="#633626" d="M-32 122Q30 62 55 61L79 48L131 44L89 51L56 68Q35 71-27 144Z"/>
    <path d="M30 82L58 29L92 11M51 43L51 21M77 51L111 55L132 70M14 87L16 29L28 11M19 62L34 39" fill="none" stroke="#743826" strokeWidth="2.2"/>
    {[[55,29,1],[16,37,.86],[83,49,.94],[112,55,.66],[50,68,1.3],[22,86,1],[83,16,.56],[34,41,.52],[124,43,.64],[130,69,.45],[27,11,.48],[54,11,.38]].map(([x,y,s],i)=>
      <g key={x} transform={`translate(${x} ${y}) scale(${s}) rotate(${i*22})`}>
        <g className="seal-flower" style={{animationDelay:(.18+i*.037)+'s'}}>
          {[0,72,144,216,288].map(a=><ellipse key={a} cx="0" cy="-7" rx="5.7" ry="6.9" transform={'rotate('+a+')'} fill={i%3?'url(#op-petal)':'#c13b27'} />)}
          <circle r="3" fill="#f9bb46"/>
          {[0,72,144,216,288].map(a=><circle key={a} cy="-5" r="1" transform={'rotate('+a+')'} fill="#fff1bc"/>)}
        </g>
      </g>)}
  </>
}
const cloud='M0 0h77a6 6 0 0 1 0 12H34a3 3 0 0 1 0-6h35M34 12H-8a6 6 0 0 0 0 12h69a6 6 0 0 0 0-12M51 24h66a5 5 0 1 1 0 10H87'
export default function Seal() {
  return <>
    <defs>
      <linearGradient id="op-silk" x2="1" y2=".04">
        <stop stopColor="#852518"/><stop offset=".06" stopColor="#bd3621"/><stop offset=".56" stopColor="#db4831"/>
        <stop offset=".93" stopColor="#bc2e20"/><stop offset="1" stopColor="#962013"/>
      </linearGradient>
      <linearGradient id="op-petal" x2="0" y2="1">
        <stop stopColor="#ff9471"/><stop offset="1" stopColor="#cf3b2b"/>
      </linearGradient>
      <pattern id="op-thread" width="6" height="6" patternUnits="userSpaceOnUse">
        <path d="M0 3L3 0L6 3L3 6Z" fill="none" stroke="#ffce97" strokeWidth=".5"/>
      </pattern>
      <pattern id="op-wave" width="40" height="20" patternUnits="userSpaceOnUse">
        {[0,20,40].map(x=><g key={x} transform={'translate('+x+' '+(x===20?30:20)+')'}>
          {[6,11,16,20].map(r=><circle key={r} r={r} stroke="#ad7848" fill="#fae5c7" strokeWidth=".85"/>)}
        </g>)}
      </pattern>
    </defs>
    <path fill="url(#op-wave)" d="M-61 719Q63 782 134 771T254 791Q333 756 451 720V970H-61Z" opacity=".3"/>
    <g fill="none" stroke="#c68d43" strokeWidth="1" opacity=".59">
      <path d={cloud} transform="translate(-21 294)"/><path d={cloud} transform="translate(314 420) scale(1.17)"/>
      <circle cx="195" cy="360" r="158"/><circle cx="195" cy="360" r="164" strokeDasharray="2 5"/>
    </g>
    <g className="seal-tag">
      <path fill="#7e3017" opacity=".1" transform="translate(5 10)" d="M145-430H245V493L195 452L145 493Z"/>
      <path fill="url(#op-silk)" d="M145-430H245V493L195 452L145 493Z"/>
      <path fill="url(#op-thread)" opacity=".23" d="M145-430H245V493L195 452L145 493Z"/>
      <path d="M152-430V478L195 443L238 478V-430" stroke="#ffc786" strokeWidth="1.3" strokeDasharray="4 2" fill="none"/>
      <g fill="none" stroke="#ffdc95" strokeWidth="1.4">
        <path d="M195-430V147M195 153L215 173L195 193L175 173Z M195 164L204 173L195 182L186 173Z"/>
        <circle cx="195" cy="173" r="3.5" fill="#ffdf97"/>
        <circle cx="195" cy="389" r="20"/>
        <path d="M195 397q-7-6-13-5v-13q9 1 13 5q4-4 13-5v13q-6-1-13 5v-13"/>
      </g>
      <g fill="#fff1c2" stroke="#fff1c2" strokeWidth=".8" textAnchor="middle" fontSize="54" fontFamily="ZYKai,KaiTi,serif">
        <text x="195" y="262" className="op-word">读</text><text className="op-word" x="195" y="331">书</text>
      </g>
    </g>
    <g transform="translate(394 147) scale(-1 1) rotate(8)"><Plum/></g>
    <g transform="translate(-18 436) rotate(12) scale(1.14)"><Plum/></g>
    <Stamp x={182} y={552} size={26}/>
    {[[66,172],[107,377],[309,310],[249,521],[326,570],[140,594],[285,144],[54,399],[293,436]].map(([x,y],i)=>
      <g key={x} transform={`translate(${x} ${y}) rotate(${i*3-15})`}>
        <g className="seal-drift" style={{animationDelay:-i*.51+'s'}}>
          <path className="seal-petal" d="M0 0Q-10-6-4-11Q6-12 0 0Z" fill="url(#op-petal)"/>
        </g>
      </g>)}
  </>
}
