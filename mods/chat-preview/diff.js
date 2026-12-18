// Display the recorded patch. Number lines only when the tool supplied a hunk range.
import {div} from "gpui-kit";
import {h_flex,v_flex,TextView} from "gpui-base";
import {settings} from "herdr";

const cache=new WeakMap();
export function diffLines(file){
  const raw=(file.diff??"").replace(/\r\n/g,"\n");
  const saved=cache.get(file);
  if(saved?.raw===raw)return saved.lines;
  const lines=[];
  const patch=raw.split("\n");
  if(patch.at(-1)==="")patch.pop();
  let old=null,next=null,body=false;
  const headers=raw.startsWith("diff --git ") || patch.some(line=>line.startsWith("@@"));
  for(const [i,text] of patch.entries()){
    if(headers&&!body&&(/^diff --git |^index /.test(text)||
      (text.startsWith("--- ")&&patch[i+1]?.startsWith("+++ "))||
      (text.startsWith("+++ ")&&patch[i-1]?.startsWith("--- "))))continue;
    if(text.startsWith("@@")){
      const m=/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(text);
      old=m?Number(m[1]):null;
      next=m?Number(m[2]):null;
      body=true;
      const context=m?m[3].trim():text.replace(/^@@\s*/,"").trim();
      if(lines.length||context)lines.push({kind:"hunk",text:context||"⋯"});
      continue;
    }
    if(text.startsWith("\\ No newline")||(!body&&/^(?:new file mode|deleted file mode|old mode|new mode|similarity index|rename from|rename to|Binary files) /.test(text))){
      lines.push({kind:"note",text});continue;
    }
    body=true;
    const add=text[0]==="+",del=text[0]==="-";
    const number=del?old:next;
    if(!add&&old!=null)old++;
    if(!del&&next!=null)next++;
    lines.push({kind:add?"added":del?"removed":"context",number,text:/^[+ -]/.test(text)?text.slice(1):text});
  }
  if(!lines.length)lines.push({kind:"note",text:file.oldPath?"Renamed from "+file.oldPath:"No patch recorded."});
  cache.set(file,{raw,lines});
  return lines;
}

function literal(s){
  return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/\t/g,"    ").replace(/ {2,}|^ /g,m=>"&nbsp;".repeat(m.length))||"&nbsp;";
}

export function patchView(id,lines,t){
  const {dark,font_family}=settings();
  const digits=lines.reduce((n,r)=>r.number==null?n:Math.max(n,String(r.number).length),0);
  const plus=dark?"#8cdeb1":"#17673b",minus=dark?"#ffb5b5":"#a12934";
  return v_flex().w_full().min_w(0).flex_none().children(lines.map(({kind,number,text},i)=>{
    const add=kind==="added",del=kind==="removed",meta=kind==="note"||kind==="hunk";
    const ink=add?plus:del?minus:meta?t.muted:t.foreground;
    const bg=add?(dark?"#18352a":"#e7f7ed"):del?(dark?"#412429":"#fdeced"):meta?t.chrome:t.background;
    return h_flex().w_full().min_w(0).items_start().flex_none().gap(8).px(10).py(3).bg(bg)
      .when(digits>0,r=>r.child(div().w(9*digits+4).text_right().flex_none().text_size(11.5).line_height("20px").text_color(t.muted).child(number==null?"":String(number))))
      .child(div().w(12).flex_none().text_center().text_size(14).line_height("20px").font_medium().text_color(ink).child(add?"+":del?"−":""))
      .child(div().flex_1().min_w(0).text_size(13).line_height("20px").text_color(ink)
        .child(TextView.html(id+"-"+i,"<span>"+literal(text)+"</span>").selectable(true).text_size(meta?12:13).line_height("20px").text_color(ink)
          .when(Boolean(font_family),e=>e.font_family(font_family))));
  }));
}
