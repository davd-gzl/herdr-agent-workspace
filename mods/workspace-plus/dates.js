export function remaining(at,now=Date.now()){
  if(!Number.isFinite(at)||at<=now)return "";
  const mins=Math.floor((at-now)/60000);
  if(mins<1)return "<1m";
  if(mins<60)return mins+"m";
  const hours=Math.floor(mins/60);
  return hours>=24?Math.floor(hours/24)+"d "+hours%24+"h":hours+"h "+mins%60+"m";
}
export function dayMonth(value){
  if(typeof value==="string")return value.replace(/^(\d{4})-(\d\d)-(\d\d)/,"$3/$2/$1");
  const d=new Date(value),pad=n=>String(n).padStart(2,"0");
  return Number.isFinite(d.getTime())?pad(d.getDate())+"/"+pad(d.getMonth()+1)+"/"+d.getFullYear():"—";
}
