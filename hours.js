/* Hours are integer minutes. Confirmed overtime is a subset of work, not an addition. */
function turniWorked(cell){return hrs(ranges(cell?.t||''))}
function turniBreakdown(cell){
  const worked=turniWorked(cell), extra=Number.isInteger(cell?.overtime)?Math.max(0,Math.min(worked,cell.overtime)):0;
  const leave=!worked&&Number.isInteger(cell?.leave)?Math.max(0,Math.min(1440,cell.leave)):0;
  return {worked,extra,leave};
}
function turniTotals(person,dateKeys,monthPlans){
  const total={worked:0,extra:0,leave:0};
  for(const d of dateKeys){const amount=turniBreakdown(monthPlans[d.slice(0,7)]?.[d]?.[person]);for(const k of Object.keys(total))total[k]+=amount[k];}
  return total;
}
function turniTimeline(cells,people,needs){
  const rows=people.map(p=>({p,cell:cells[p.id],ranges:ranges(cells[p.id]?.away?'':cells[p.id]?.t||'')}));
  const all=rows.flatMap(row=>row.ranges), anchors=[...all.flat(),...needs.flatMap(x=>[x.a,x.b])];
  const start=anchors.length?Math.max(0,Math.floor(Math.min(...anchors)/60)*60):540;
  const end=anchors.length?Math.min(1440,Math.ceil(Math.max(...anchors)/60)*60):1140;
  const ticks=Array.from({length:5},(_,i)=>Math.round(start+(end-start)*i/4));
  const slices=slotsFor(needs,all).map(x=>({...x,present:rows.filter(r=>covers(r.ranges,x.a,x.b)).length}));
  return {rows,start,end,ticks,slices};
}
