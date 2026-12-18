import {div,svg} from "gpui-kit";
import {h_flex} from "gpui-base";
import {exec,home,notify,theme} from "herdr";

export function mic(owner,input){
  const t=theme(),v=owner.voice;
  const hint=v?.busy?"Transcribing locally…":v?"Stop dictation":"Dictate locally · click again to stop";
  return h_flex().id(input===owner.sideInput?"dictate-side":"dictate").size(26).rounded(7).items_center().justify_center().flex_none()
    .cursor_pointer().text_color(v?t.blocked:t.muted).tooltip(hint).hover(s=>s.bg(t.hover))
    .on_click((e,cx)=>{
      cx.stop_propagation();
      const tool=home()+"/.local/bin/ws-dictate";
      if(owner.voice){
        if(owner.voice.busy)return;
        owner.voice.busy=true;
        const key=owner.voice.key;
        cx.spawn(async cx=>{try{await exec(tool,["stop",key]);}catch{notify({title:"Unable to stop dictation",level:"error"});}});
      }else{
        const key=Date.now()+"-"+Math.random().toString(36).slice(2);
        const address=owner.sourceAddress;
        const active=()=>owner.voice?.key===key&&owner.sourceAddress===address;
        owner.voice={key};
        let last=input.value(),start=last.length,inserted=false;
        const apply=text=>{
          if(!active()||!text||input.value()!==last)return;
          input.set_selected_range({start,end:last.length});
          input.replace((start&&!/\s$/.test(last.slice(0,start))?" ":"")+text);
          last=input.value();inserted=true;
        };
        cx.spawn(async cx=>{
          while(active()&&!owner.voice.busy){
            await new Promise(done=>cx.timer.after(420,()=>done()));
            if(!active()||owner.voice.busy)break;
            try{
              const r=await exec(tool,["partial",key],{timeout:1500});
              if(!r.code&&active()&&!owner.voice.busy&&r.stdout.trim()){apply(r.stdout.trim());cx.notify();}
            }catch{}
          }
        });
        cx.spawn(async cx=>{
          try{
            const r=await exec(tool,["record",key],{timeout:150000});
            if(r.code||!r.stdout.trim())throw Error();
            if(active()){
              if(!inserted)last=input.value(),start=last.length;
              apply(r.stdout.trim());
              input.focus();
            }
          }catch{notify({title:inserted?"Check the partial transcript":"No dictation added",body:"Check your microphone or try speaking again.",level:"warning"});}
          finally{owner.voice=null;cx.notify();}
        });
      }
      cx.notify();
    }).child(!v?svg("mods/workspace-plus/mic.svg").size(15):v.busy?div().child("…"):div().size(11).rounded(2).bg(t.blocked));
}
