export default function Impeller() {
  return <svg className="impeller" viewBox="0 0 320 260" fill="none" stroke="currentColor" aria-hidden="true">
    <path d="M10 130H310M160 0V260" strokeDasharray="8 4 2 4" opacity=".5"/>
    <g transform="translate(160 130)">
      {[119,99,94,77,30,24,12].map(r => <circle key={r} r={r} strokeWidth={r===94?2:1}/>)}
      {Array.from({length:60},(_,i) => <path key={i} transform={"rotate("+i*6+")"} d={i%5?"M0-113v4":"M0-117v11"}/>)}
      {Array.from({length:8},(_,i) => <g key={i} transform={"rotate("+i*45+")"}>
        <circle cy="-86" r="4"/><circle cy="-86" r="2"/>
        <path d="M0-30 Q42-31 55-54 Q43-20 11-28Z" fill="currentColor" fillOpacity=".25"/>
        <path d="M0-30 Q42-31 55-54" strokeWidth="2"/>
      </g>)}
    </g>
    <path d="M224 66l33-33h54M68 162l-45 45H4M141 130h38M160 111v38"/>
    <circle cx="224" cy="66" r="3" fill="currentColor"/>
  </svg>;
}
