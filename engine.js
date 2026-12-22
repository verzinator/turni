const WEEK=['Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato','Domenica'];
const dow=d=>(new Date(d+'T12:00:00').getDay()+6)%7;
const shiftDate=(d,n)=>{const a=new Date(d+'T12:00:00');a.setDate(a.getDate()+n);return dateKey(a)};
const dateKey=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const weekKey=d=>shiftDate(d,-dow(d));
function days(m){let d=m+'-01',a=[];while(d.slice(0,7)===m){a.push(d);d=shiftDate(d,1)}return a}
function minutes(s){if(!/^\d{1,2}:\d{2}$/.test(s))return NaN;let [h,m]=s.split(':').map(Number);return h<=24&&m<60&&(h<24||m===0)?h*60+m:NaN}
function ranges(s){if(!s.trim())return [];const a=s.trim().split(/\s*\+\s*/).map(z=>z.split(/\s*[-–]\s*/).map(minutes));if(a.some(z=>z.length!==2||!z.every(Number.isFinite)||z[0]>=z[1]))throw Error('Usa un orario valido come 09:00-13:00 + 14:00-18:00.');a.sort((x,y)=>x[0]-y[0]);if(a.some((z,i)=>i&&a[i-1][1]>z[0]))throw Error('Le fasce di un turno non possono sovrapporsi.');return a}
const hrs=r=>r.reduce((n,[a,b])=>n+b-a,0);
const covers=(r,a,b)=>r.some(([x,y])=>x<=a&&y>=b);
function slotsFor(list,rs){const pts=[...new Set([...list.map(x=>[x.a,x.b]),...rs].flat())].sort((a,b)=>a-b);return pts.slice(0,-1).flatMap((a,i)=>{const b=pts[i+1],n=Math.max(0,...list.filter(x=>x.a<=a&&x.b>=b).map(x=>x.n));return n?[{a,b,n}]:[]})}
function evaluate(dates,people,data,requirements){let issues=[],cost=0,weekendPreference=0;let shifts=new Map(), peopleIds=new Set(people.map(p=>p.id));const get=(d,p)=>{const k=d+'/'+p.id;if(!shifts.has(k))shifts.set(k,ranges(data[d]?.[p.id]?.t||''));return shifts.get(k)};
for(const d of dates){let r=Object.entries(data[d]||{}).filter(([id,c])=>!c.away&&(c.guest||peopleIds.has(id))).map(([,c])=>ranges(c.t||''));let first=null;for(const s of slotsFor(requirements(d),r.flat())){const n=r.filter(x=>covers(x,s.a,s.b)).length;if(n<s.n){cost+=(s.n-n)*(s.b-s.a)*5;if(!first)first={...s,missing:s.n-n};}}if(first)issues.push({d,type:'coverage',...first});}
for(const p of people){if(p.historical)continue;const w={};let free=[0,0],weekendDays=[0,0],teamDays=0;for(const d of dates){const r=get(d,p),k=weekKey(d);if(!inTeam(p,d)){if(r.length){cost+=10000;issues.push({type:'absence',d,p})}continue}teamDays++;if(dow(d)>=5)weekendDays[dow(d)-5]++;w[k]??={days:0,mins:0,working:0};w[k].days++;w[k].mins+=hrs(r);w[k].working+=+!!r.length;if(!r.length&&dow(d)>=5){free[dow(d)-5]++;if(!unavailable(p,d)&&requirements(d).length)weekendPreference++;}if(r.length&&unavailable(p,d)){cost+=10000;issues.push({type:'absence',d,p});}}
for(const [d,z] of Object.entries(w)){if(z.days!==7)continue;const delta=z.mins-hoursOn(p,d)*60,miss=Math.max(0,p.rest-(7-z.working));cost+=Math.abs(delta)+miss*2500;if(delta||miss)issues.push({type:'week',d,p,delta,miss});}
if(!teamDays)continue;const sat=Math.max(0,Math.min(p.sat,weekendDays[0])-free[0]),sun=Math.max(0,Math.min(p.sun,weekendDays[1])-free[1]);cost+=(sat+sun)*3500;if(sat||sun)issues.push({type:'weekend',p,sat,sun});}
return {cost,issues,weekendPreference}}
const inTeam=(p,d)=>!p.end||d<=p.end;
function hoursOn(p,d){const t=p.targets||{}, m=d.slice(0,7), k=Object.keys(t).filter(k=>k<=m).sort().at(-1);return k?t[k]:p.hours}
function unavailable(p,d){return !inTeam(p,d)||(p.fixed||[]).includes(dow(d))||(p.absent||[]).includes(d)}
function solve(dates,people,previous,templates,requirements,attempts=25){if(!dates.length)return {};const parsed=templates.map(t=>({t:t.t,r:ranges(t.t)})).filter(t=>t.r.length), pieces=parsed.flatMap(t=>t.r), slots=Object.fromEntries(dates.map(d=>[d,slotsFor(requirements(d),pieces)]));
const weekSizes=Object.fromEntries(people.map(p=>{const w={};for(const d of dates)if(inTeam(p,d))w[weekKey(d)]=(w[weekKey(d)]||0)+1;return [p.id,w]}));
let best=null;for(let run=0;run<attempts;run++){let out={},tot={},wk={},use={},dayCount={};for(const p of people){tot[p.id]=[0,0];wk[p.id]={};use[p.id]=0}
for(const d of dates){let w=weekKey(d);dayCount[w]=(dayCount[w]||0)+1;out[d]=Object.fromEntries(Object.entries(previous[d]||{}).filter(([,c])=>c.guest));for(const p of people){let z=wk[p.id][w]??={min:0,work:0};const cell=previous[d]?.[p.id];if(cell?.locked&&inTeam(p,d)){out[d][p.id]={...cell};const m=hrs(ranges(cell.t));z.min+=m;z.work+=+!!m;use[p.id]+=+!!m;if(m&&dow(d)>=5)tot[p.id][dow(d)-5]++;}}}
const weekends=Object.fromEntries(people.map(p=>[p.id,[5,6].map(k=>dates.filter(d=>dow(d)===k&&inTeam(p,d)).length)]));
let order=[...dates];if(run%3===1)order=[...order.filter(d=>dow(d)>=5),...order.filter(d=>dow(d)<5)];if(run%3===2)order.reverse();
for(const d of order){const w=weekKey(d),day=dow(d),ss=slots[d];let count=ss.map(s=>Object.values(out[d]).filter(c=>!c.away&&covers(ranges(c.t),s.a,s.b)).length);
const available=people.filter(p=>!out[d][p.id]&&!unavailable(p,d));while(available.length){let win=null;for(const [i,p] of available.entries()){const z=wk[p.id][w];if(z.work>=7-p.rest||day>=5&&tot[p.id][day-5]>=weekends[p.id][day-5]-(day===5?p.sat:p.sun))continue;for(const t of parsed){let m=hrs(t.r);const benefit=ss.reduce((a,s,j)=>a+(count[j]<s.n&&covers(t.r,s.a,s.b)?s.b-s.a:0),0);const eligible=weekSizes[p.id][w]||0;const target=hoursOn(p,d)*60*eligible/7;
const deficit=Math.min(m,Math.max(0,target-z.min));const excess=Math.max(0,z.min+m-target)-Math.max(0,z.min-target);
const useful=ss.reduce((a,s)=>a+(covers(t.r,s.a,s.b)?s.b-s.a:0),0);
if(!benefit&&(!useful||!deficit)||!useful)continue;
let score=benefit*5+deficit*.65-excess*1.15-(m-useful)*.6-use[p.id]*3+(run?Math.random()*180:0);
if(score>25&&(!win||score>win.score))win={i,p,t,score,m};}}
if(!win)break;const {i,p,t,m}=win;available.splice(i,1);out[d][p.id]={t:t.t,locked:false};const z=wk[p.id][w];z.min+=m;z.work++;use[p.id]++;if(day>=5)tot[p.id][day-5]++;count=count.map((n,j)=>n+ +covers(t.r,ss[j].a,ss[j].b));}}
let e=evaluate(dates,people,out,requirements);if(!best||e.cost<best.cost||e.cost===best.cost&&e.weekendPreference<best.weekendPreference)best={...e,out};if(!e.cost&&!e.weekendPreference)break}
return best.out}
if(typeof module!=='undefined')module.exports={hrs,days,ranges,solve,evaluate,minutes,dow,slotsFor};
