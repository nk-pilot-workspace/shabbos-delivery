// Build offline. The app must gate click-through with organization approval of Maps disclosure.
// Do not prefetch these URLs, log them, or include names, contact details, or notes.
function url(origin, points){
  const u=new URL('https://www.google.com/maps/dir/');
  u.searchParams.set('api','1');
  if(origin) u.searchParams.set('origin',origin);
  u.searchParams.set('destination',points.at(-1));
  u.searchParams.set('travelmode','driving');
  if(points.length>1) u.searchParams.set('waypoints',points.slice(0,-1).join('|'));
  return u.href;
}
export function mapsRoute(input){
  const points=input.map(p=>typeof p==='string'?p.trim():'');
  if(!points.length||points.some(p=>!p)) return {error:'Add all route addresses first.'};
  if(points.some(p=>/[|\x00-\x1f\x7f]/.test(p))) return {error:'A route address has unsupported characters.'};
  const max=2048, fullCandidate=points.length<=10?url(undefined,points):null;
  const full=fullCandidate&&fullCandidate.length<=max?fullCandidate:null;
  const parts=[];
  for(let start=0;start<points.length;){
    let len=Math.min(points.length-start,4), candidate;
    while(len>0&&((candidate=url(points[start-1],points.slice(start,start+len))).length>max)) --len;
    if(!len) return {error:'A route address is too long for Maps. Keep the in-app checklist and open stops individually.'};
    parts.push(candidate);
    start+=len;
  }
  return {full,fullReliableOnMobileBrowser:Boolean(full&&points.length<=4),parts,order:[...points]};
}
