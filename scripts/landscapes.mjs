// Six small, resolution-independent views. Reuse the same details in each landscape.
const repeat=(n,draw)=>Array.from({length:n},(_,i)=>draw(i)).join('');
const group=(x,y,scale,body,opacity=1)=>`<g transform="translate(${x} ${y}) scale(${scale})" opacity="${opacity}">${body}</g>`;
const eaves=(w,h)=>`<path d="M-${w} -3 Q-${w-5} 3 -${w*0.43} -${h} H${w*0.43} Q${w-5} 3 ${w} -3 L${w-4} 2 H-${w-4}Z"/><path d="M-${w-3} 0H${w-3}" stroke="#fff" opacity=".6"/>`;
const hall=(x,y,k,w=36)=>group(x,y,k,`
  <path d="M-${w} 0H${w}L${w-5} -4H-${w-5}Z"/>
  <rect x="-${w-7}" y="-24" width="${2*w-14}" height="20" fill="white" opacity=".7"/>
  ${repeat(7,i=>`<rect x="${-w+6+i*(2*w-15)/6}" y="-24" width="3" height="20"/>`)}
  <path d="M-10 -4v-14h20v14Z" opacity=".75"/>
  ${group(0,-21,1,eaves(w+3,10))}${group(0,-30,.84,eaves(w,12))}
  <path d="M-19 -45Q-18 -42 -13 -42H13Q18 -42 19 -45L17 -40H-17Z"/>`);
const tower=(x,y,k,n=5)=>group(x,y,k,`
  <path d="M-2 -${n*15+4}L0 -${n*15+22}L2 -${n*15+4}Z"/>
  ${repeat(n,i=>group(0,-i*15,1-i*.054,`
    <path d="M-17 1V-16H17V1Z"/>
    ${repeat(5,j=>`<path d="M${j*6-13} -4v-6h2v6Z" fill="white" opacity=".76"/>`)}
    ${group(0,-12,1,eaves(23,8))}
    <path d="M-20 -1H20" stroke="white" opacity=".68"/>`))}
`);
const bridge=(x,y,k)=>group(x,y,k,`<path fill-rule="evenodd" d="M-70 0V-6Q-35 -7 -22 -19Q0 -34 22 -19Q35 -7 70 -6V0H18A18 18 0 0 0 -18 0Z"/>
<path d="M-68 -10Q-39 -10 -20 -25Q0 -36 20 -25Q39 -10 68 -10" stroke="currentColor" fill="none" stroke-width="1.6"/>
${repeat(13,i=>`<path d="M${(i-6)*10} ${-11-21*Math.exp(-((i-6)**2)/10)}v8" stroke="currentColor" stroke-width="1.6"/>`)}`);
const pine=(x,y,k)=>group(x,y,k,'<path d="M0 -36l-7 15 4 -1 -7 11 5 -1 -8 10 12 -2v5h2v-5l12 2 -8 -10 5 1 -7 -11 4 1Z"/>');
const scenes={
  zhejiang:'<path d="M135 126Q166 122 178 118L196 114H224L240 121 260 126Z"/>'+
    tower(209,116,.93)+bridge(88,126,.83)+hall(292,121,.5)+pine(171,122,.61)+pine(239,122,.67),
  shandong:`<path d="M0 133L70 122 86 113 117 109 139 88H215L243 111 310 122 340 121V158H0Z"/>
    ${hall(177,89,1.12)}${pine(130,97,.8)}${pine(231,105,1.15)}
    <path d="M168 91H185L206 151H133Z" fill="#fff" opacity=".5"/>
    ${repeat(12,i=>`<path d="M${166-i*2.6} ${93+i*4.5}h${20+i*4.3}" stroke="currentColor"/>`)}`,
  henan:'<path d="M33 126L90 121 128 123 153 117H186L240 124 280 126Z"/>'+hall(105,124,.57)+tower(166,120,.88,7)+tower(229,125,.63,5)+pine(189,127,1.2)+pine(132,127,.72),
  jiangsu:`<path d="M0 118L65 110 85 116H122L126 126H0Z"/>${hall(88,119,.93)}${bridge(194,126,1.11)}
    ${hall(291,125,.6)}${pine(45,119,1.1)}
    <path d="M173 127a21 21 0 0 0 42 0" fill="none" stroke="currentColor" opacity=".25" stroke-width="5"/>`,
  sichuan:`<path d="M0 122L58 120 97 90 120 88 132 81 174 82 205 107 242 106 289 130 340 113V159H0Z"/>
    ${hall(147,82,.85)}${group(147,19,1,'<path d="M-8 22L0 0 8 22Z"/><circle cy="3" r="3"/>')}
    ${pine(107,97,1.1)}${pine(196,104,.8)}${pine(226,111,1.35)}
    <path d="M152 84Q181 94 155 100T183 119Q197 122 160 134Q180 120 161 118T152 99Q174 94 152 84" fill="white" opacity=".59"/>`,
  liaoning:`<path d="M12 131V114H85V103H254V114H327V131Z"/>
    ${hall(169,106,1.12,49)}${hall(74,116,.71)}${hall(264,116,.71)}
    <path d="M158 131V118a11 11 0 1 1 22 0V131Z" fill="white" opacity=".8"/>
    <path d="M82 109H256M25 119H75M265 119H315" stroke="white" opacity=".65"/>`
};

export function landscape({key,color},index){
  const water=['zhejiang','jiangsu','henan'].includes(key);
  const flip=index%2 ? 'translate(340 0) scale(-1 1)' : '';
  return `<svg viewBox="0 0 340 158" aria-hidden="true" fill="currentColor" style="color:${color}">
    <defs>
      <linearGradient id="sky${index}" x2="0" y2="1">
        <stop stop-color="${color}" stop-opacity=".18"/><stop offset=".86" stop-color="${color}" stop-opacity=".035"/>
      </linearGradient>
      <linearGradient id="haze${index}" x2="0" y2="1">
        <stop stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white" stop-opacity=".82"/>
      </linearGradient>
    </defs>
    <rect width="340" height="158" fill="url(#sky${index})"/>
    <g transform="${flip}">
      <circle cx="${[104,80,242,119,229,92][index]}" cy="56" r="28" fill="#fff" opacity=".86"/>
      <path d="M0 82Q30 73 46 76T109 67Q127 68 149 78T210 70L255 61 302 72 340 52V152H0Z" opacity=".12"/>
      <path d="M0 63L38 85 63 81Q98 74 130 92T207 99L266 76 296 86 340 64V152H0Z" opacity=".18"/>
      <path d="M0 97Q17 87 42 94T116 108L155 113Q203 118 252 101T340 87V152H0Z" opacity=".33"/>
      <path d="M59 33q4 -1 6 3 2 -4 6 -4m3 -7q3 0 4 2 1 -3 4 -3m-34 19q3 0 4 2 1 -3 4 -3" stroke="currentColor" stroke-width="1.3" fill="none" opacity=".77"/>
    </g>
    <rect y="81" width="340" height="52" fill="url(#haze${index})"/>
    <g opacity=".9">${scenes[key]}</g>
    ${repeat(2,i=>
      `<g transform="${i?'translate(340 0) scale(-1 1)':''}" opacity=".72">
      <path d="M0 110Q42 108 74 125L135 129H0Z"/>${pine(21,117,1.32)}${pine(35,120,.9)}${pine(52,121,.57)}</g>`)}
    ${water?`<path d="M0 126H340V158H0Z" fill="white"/><path d="M0 126H340V158H0Z" opacity=".16"/>
      ${repeat(10,i=>`<path d="M${(i*101)%307-8} ${130+(i*7)%24}h${25+i*4}" stroke="white" stroke-width="2" opacity=".75"/>`)}`:
      '<path d="M0 115Q105 150 208 126T340 109V158H0Z" opacity=".42"/>'}
    <rect y="121" width="340" height="38" fill="url(#haze${index})"/>
  </svg>`.replace(/\s+/g,' ');
}
