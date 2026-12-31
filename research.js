// SPDX-License-Identifier: MIT
// Optional tools operate on the merged catalogue and the existing private stores.
(() => {
  "use strict";
  const core=window.SkyResearchCore, $=id=>document.getElementById(id);
  const el=(name,text,cls)=>{
    const node=document.createElement(name);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  const line=(...children)=>{const l=el("div",null,"rt-line");l.append(...children);return l;};
  const btn=(label,fn,cls)=>{
    const b=el("button",label,cls);b.type="button";
    b.onclick=async()=>{try{await fn(b);}catch(e){say(e.message||"操作未完成",true);}};
    return b;
  };
  const input=(label,type="text")=>{
    const f=el("input");f.type=type;f.placeholder=label;f.setAttribute("aria-label",label);return f;
  };
  const select=(label,values)=>{
    const s=el("select");s.setAttribute("aria-label",label);
    for(const [key,text] of values)s.add(new Option(text,key));
    return s;
  };
  const link=w=>{
    const a=el("a",w.zhTitle||w.title);
    a.href="?topic=library&id="+encodeURIComponent(w.id);
    a.onclick=e=>{if(blocked()){e.preventDefault();say(blocked(),true);}};
    return a;
  };
  const detail=(label,body)=>{
    const d=el("details");d.append(el("summary",label),body);return d;
  };
  const trash="系统/回收站";
  const dlg=el("dialog"),top=el("header"),nav=el("nav"),body=el("section"),foot=el("footer");
  dlg.id="researchDialog";dlg.setAttribute("aria-label","文献工具");
  foot.setAttribute("role","status");
  let book,rows,current="",inProgress=false,halt=false,draft="",reloadNeeded=false;
  const busy=()=>inProgress?"请等待文献工具完成操作。":draft?"请保存或清空页码批注。":"";
  const blocked=()=>busy()||window.SkyWeeklyActivity?.()||(window.SkyDesk?.busy?.()?"请先保存笔记。":"")||
    ($("scholarDialog")?.dataset.state==="loading"?"请等待联网检索完成。":"");
  const say=(text,error=false)=>{
    foot.classList.toggle("rt-error",error);
    foot.replaceChildren(text);
    if(reloadNeeded)foot.append(btn("重新载入",()=>{
      if(blocked())return say(blocked(),true);
      location.reload();
    },"rt-primary"));
  };
  const close=btn("关闭",()=>{if(!busy())dlg.close();else say(busy(),true);});
  close.id="researchClose";
  top.append(el("h2","文献工具"),close);
  dlg.append(top,nav,body,foot);
  document.body.append(dlg);
  dlg.oncancel=e=>{if(busy()){e.preventDefault();say(busy(),true);}};
  const start=async fn=>{
    if(inProgress)return;
    halt=false;inProgress=true;
    try{await fn();}finally{inProgress=false;}
  };
  const quiet=()=>!halt;
  function open(name="health"){
    if(!window.SkyDesk?.book){
      if(document.body.classList.contains("deskview"))return;
      if(blocked())return;
      location.href="?topic=library&tools="+encodeURIComponent(name);
      return;
    }
    book=SkyDesk.book;rows=SkyDesk.rows;
    if(!dlg.open)dlg.showModal();
    if(SkyDesk.busy()){body.replaceChildren();return say("请先关闭文献工具并保存当前笔记。",true);}
    show(name);
  }
  function show(name){
    if(busy())return say(busy(),true);
    if(!Object.hasOwn(tabs,name))name="health";
    current=name;
    body.replaceChildren();body.scrollTop=0;
    for(const b of nav.children)b.setAttribute("aria-pressed",String(b.dataset.tab===name));
    say(reloadNeeded?"本机资料已保存，重新载入后显示。":"仅在本机处理。");
    tabs[name][1]();
  }
  async function saveText(name,text){
    if(new TextEncoder().encode(text).length>32*1024*1024)throw Error("导出内容超过 32 MiB，请分批选择。");
    const mac=window.webkit?.messageHandlers?.exportText;
    if(mac)return mac.postMessage({name,text});
    if(location.hostname==="reader.sky-library.invalid"&&window.chrome?.webview){
      const win=window.chrome.webview;
      return new Promise((resolve,reject)=>{
        const handle=e=>{
          if(e.data?.type!=="sky-export-text")return;
          win.removeEventListener("message",handle);
          if(e.data.error)reject(Error(e.data.error));else resolve(e.data.ok);
        };
        win.addEventListener("message",handle);
        try{win.postMessage({type:"sky-export-text",name,text});}
        catch(e){win.removeEventListener("message",handle);reject(e);}
      });
    }
    const a=el("a");a.href=URL.createObjectURL(new Blob([text],{type:"application/octet-stream"}));
    a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    return true;
  }
  function health(){
    const {counts:c,groups,unknown,missing}=core.diagnostics(rows,book);
    const values=[["馆藏",c.works],["记录事件",c.events],["有笔记",c.notes],["已收藏",c.stars],["有附件",c.pdfs],["未匹配记录",c.unmatched]];
    const metrics=el("div",null,"rt-metrics");
    for(const [label,count] of values){const box=el("div");box.append(el("strong",count.toLocaleString()),label);metrics.append(box);}
    const flags={notebook:!window.SkyNotebookLoadError,personal:!window.SkyWeeklyLoadError,ready:window.skyStorageHealthy===true};
    const healthText=flags.ready?"题录和个人资料已载入":"有存储组件未就绪，请先检查页面提示";
    body.append(line(el("h3",healthText),btn("导出诊断摘要",()=>start(async()=>{
      const s=await SkyUpdates.status();
      const record={version:"0.3.4",platform:window.SkyPrivate?"personal":location.protocol==="skylibrary:"?"mac":
        location.hostname==="reader.sky-library.invalid"?"windows":"web",checked:new Date().toISOString(),
        stores:flags,feed:{batch:s.seq,issue:!!s.warning||!!s.canReset},counts:c};
      say(await saveText("SkyLibrary-check.json",JSON.stringify(record,null,2))?"已导出数量与状态，未包含个人内容。":"已取消。");
    }))),metrics,el("p","相同题名可能来自不同电报或版本。以下只列线索，保留所有题录。缺少直接标识也可能有 ADS 题名检索链接。"));
    const similar=el("div");
    for(const group of groups){
      similar.append(el("h4",({doi:"DOI",arxiv:"arXiv",title:"题名"})[group.field]+" 相同"));
      for(const w of group.works)similar.append(line(w.date||"日期待核",link(w)));
    }
    body.append(detail("相同标识或题名 · "+c.similar+" 组",similar));
    for(const [label,list] of [["存在未分类事件",unknown],["缺少 DOI、arXiv 编号及原始页面",missing]]){
      const box=el("div");for(const w of list)box.append(line(w.date||"—",link(w)));
      body.append(detail(label+" · "+list.length+" 项",box));
    }
    body.append(line(btn("核对预印本与待核状态",()=>show("review"),"rt-primary"),
      el("small","诊断摘要仅含版本、数量和组件状态。")));
  }
  const state={range:"180",todo:[],hits:[],fail:[],done:0};
  function review(){
    const all=core.candidates(rows);
    const range=select("核对时间",[[30,"近 30 天"],[180,"近半年"],[365,"近一年"],["doi","全部已有 DOI"],["all","全部年份"]]);
    range.value=state.range;
    const targets=()=>all.filter(w=>range.value==="doi"?!!w.doi:range.value==="all"||Date.parse(w.date)>=Date.now()-Number(range.value)*86400000);
    const box=el("div"),progress=el("p"),apply=btn("补入勾选的发表事件",()=>start(async()=>{
      const picked=state.hits.filter(x=>x.picked);
      if(!picked.length)return say("请先核对来源并勾选。");
      let n=0;
      await SkyLocal.edit(s=>{const before=s.items.length;SkyLocal.append(s.items,picked.map(x=>x.row),rows);n=s.items.length-before;});
      reloadNeeded||=n>0;
      state.hits=state.hits.filter(x=>!x.picked);render();
      say("已补入 "+n+" 条发表记录，跳过 "+(picked.length-n)+" 条重复或不满足条件的候选。");
    }),"rt-primary");
    const go=btn("开始核对",()=>start(async()=>{
      if(!state.todo.length){
        state.todo=state.fail.length?state.fail.splice(0):targets().filter(w=>!state.hits.some(x=>x.id===w.id));
        state.done=0;
      }
      go.disabled=range.disabled=apply.disabled=true;stop.hidden=false;
      try{
        while(quiet()&&state.todo.length){
          const w=state.todo[0];
          progress.textContent="待核 "+state.todo.length+" · "+w.title;
          try{
            const r=await core.review(w,quiet);
            if(halt)break;
            if(r){
              const match=SkyLocal.classify(r,rows);
              if(match.add&&match.match===w.id&&match.formal&&!state.hits.some(x=>x.id===w.id))state.hits.push({row:r,id:w.id,picked:false});
            }
          }catch{if(halt)break;state.fail.push(w);}
          state.todo.shift();state.done++;render();
          if(state.fail.length>=4&&state.fail.length===state.done)break;
        }
      }finally{
        stop.hidden=true;go.disabled=range.disabled=apply.disabled=false;render();
        say(state.todo.length?"已暂停，当前会话内可续查。":"核对结束。没有确切上线日期的条目仍保留原状态。");
      }
    }),"rt-primary");
    const stop=btn("暂停",()=>{halt=true;say("正在等待当前请求结束…");});stop.hidden=true;
    function render(){
      progress.textContent="范围内 "+targets().length+" 项 · 已查 "+state.done+" · 待续 "+state.todo.length+" · 请求失败 "+state.fail.length+" · 可核对 "+state.hits.length;
      go.textContent=state.todo.length?"继续核对":state.fail.length?"重试失败项":"开始核对";
      apply.hidden=!state.hits.length;
      box.replaceChildren();
      for(const hit of state.hits){
        const r=hit.row,c=input(r.title,"checkbox");c.checked=hit.picked;c.onchange=()=>hit.picked=c.checked;
        const title=el("label");title.append(c," "+r.title);
        const a=el("a",r.doi+" ↗");a.href=SkyResults.doiURL(r.doi);a.target="_blank";a.rel="noopener noreferrer";
        box.append(title,line(r.date,r.journal,a));
      }
      if(state.fail.length)box.append(detail("查询失败的题录",el("p",state.fail.map(w=>w.title).join(" · "))));
    }
    range.onchange=()=>{Object.assign(state,{range:range.value,todo:[],fail:[],done:0,hits:[]});render();};
    body.append(el("h3","核对正式发表日期"),el("p","点击后用 DOI 或 arXiv 编号向 Crossref 和 arXiv 核对。仅列出题名一致且有期刊上线日的候选。请打开来源确认正式版本，已接收稿暂不勾选。"),
      line(range,go,stop),progress,box,apply);
    render();
  }
  function project(){
    const selected=new Set(), search=input("按题名、作者、编号、标签筛选","search");
    const list=el("div"),count=el("span"),pager=el("div");
    const tags=[...new Set(rows.flatMap(w=>book.get(w.id).tags))].sort();
    const filter=select("筛选项目",[["","全部文献"],["*","已收藏"],["#","附有 PDF"],["!","回收站"],...tags.filter(x=>x!==trash).map(t=>["tag:"+t,t])]);
    const chosen=()=>rows.filter(w=>selected.has(w.id));
    let matches=[],page=0;
    function status(){count.textContent="命中 "+matches.length+" · 已选 "+selected.size;}
    function draw(){
      list.replaceChildren();pager.replaceChildren();status();
      for(const w of matches.slice(page*40,page*40+40)){
        const check=input(w.title,"checkbox");check.checked=selected.has(w.id);
        check.onchange=()=>{if(check.checked)selected.add(w.id);else selected.delete(w.id);status();};
        const label=el("label");label.append(check," ",w.title);list.append(label,el("small",[w.date,w.doi,...book.get(w.id).tags].filter(Boolean).join(" · ")));
      }
      if(page>0)pager.append(btn("上一页",()=>{page--;draw();}));
      if(matches.length>40)pager.append(" "+(page+1)+" / "+Math.ceil(matches.length/40)+" ");
      if((page+1)*40<matches.length)pager.append(btn("下一页",()=>{page++;draw();}));
    }
    function query(){
      const q=search.value.toLowerCase().trim(),f=filter.value;
      matches=rows.filter(w=>{
        const m=book.get(w.id);
        if(m.tags.includes(trash)!==(f==="!")||f==="*"&&!m.star||f==="#"&&!m.pdf||f.startsWith("tag:")&&!m.tags.includes(f.slice(4)))return false;
        return !q||[w.title,w.zhTitle,w.authors,w.doi,w.arxivId,...m.tags].join(" ").toLowerCase().includes(q);
      });
      page=0;selected.clear();draw();
    }
    search.oninput=filter.onchange=query;
    const tag=input("项目名或标签"),style=select("标签类型",[["项目/","项目"],["","标签"]]);
    const edit=(remove,toTrash=false)=>start(async()=>{
      const value=toTrash?trash:style.value+tag.value.trim();
      if(!selected.size)return say("请先选择文献。");
      if(!toTrash&&(!tag.value.trim()||value.length>48||/[,，\n]/.test(value)||value===trash))throw Error("请输入单个名称，含前缀不超过 48 字符。");
      const updates=chosen().map(w=>({w,t:book.get(w.id).tags})).filter(x=>x.t.includes(value)===remove);
      if(!remove&&updates.some(x=>x.t.length>=32))throw Error("部分文献已有 32 个标签，请减少标签再试。");
      let n=0;
      try{
        for(const {w,t} of updates){await book.save(w.id,{tags:remove?t.filter(x=>x!==value):[...t,value]});n++;}
      }catch(e){throw Error("已处理 "+n+" 项，剩余未处理。"+e.message);}
      finally{SkyDesk.refreshAfterEdit();projectRefresh();}
      say("已更新 "+n+" 项。文献和个人内容均保留。");
    });
    function projectRefresh(){body.replaceChildren();project();}
    const format=select("导出格式",[["bib","BibTeX"],["ris","RIS"],["csv","CSV"],["json","CSL JSON · Zotero"]]);
    const exportSelected=btn("导出所选题录",()=>start(async()=>{
      if(!selected.size)return say("请先勾选题录。");
      const ext=format.value, text=SkyCitation.format(chosen(),ext);
      say(await saveText("SkyLibrary."+ext,text)?"题录已导出，不含笔记与附件。":"已取消。");
    }));
    const upload=input("选择题录文件","file");upload.accept=".ris,.bib,.csv,.json";
    const preview=el("div");
    upload.onchange=async()=>{
      const file=upload.files[0];preview.replaceChildren();if(!file)return;
      try{
        if(file.size>16*1024*1024)throw Error("请拆分为不超过 16 MiB 的 UTF-8 文件。");
        const items=SkyCitation.parse(await file.text(),file.name);
        if(!items.length||items.length>10000)throw Error("请选择 1 到 10,000 条题录。");
        const stat=SkyLocal.importCitations([],items,rows);
        preview.append(el("p","预计新增 "+stat.added+" · 已有 "+stat.duplicates+" · 无效 "+stat.invalid),
          el("p",items.slice(0,3).map(i=>i.title).join(" / ")),btn("确认导入本机",()=>start(async()=>{
            let result;
            await SkyLocal.edit(s=>{result=SkyLocal.importCitations(s.items,items,rows);});
            reloadNeeded||=result.added>0;preview.replaceChildren();upload.value="";
            say("本机新增 "+result.added+" 项，已跳过 "+result.duplicates+" 项重复题录和 "+result.invalid+" 项无效题录。");
          }),"rt-primary"));
      }catch(e){say(e.message,true);}
    };
    body.append(line(search,filter),line(count,btn("选择全部匹配项",()=>{for(const w of matches)selected.add(w.id);draw();}),btn("清空选择",()=>{selected.clear();draw();})),
      line(style,tag,btn("加入",()=>edit(false)),btn("移除",()=>edit(true)),btn("移至回收站",()=>edit(false,true)),btn("恢复",()=>edit(true,true))),
      el("small","回收站只在个人书架隐藏题录，保留笔记、收藏、附件和原周报。更换筛选条件会清空选择。"),
      line(format,exportSelected),detail("从文件导入题录 · BibTeX、RIS、CSV 或 CSL JSON",line(upload,preview)),
      pager,list);query();
  }
  let pdfSupport;
  function pdfModule(){
    const load=name=>new Promise((ok,fail)=>{
      const script=el("script");script.src="./"+name+"?v=sky-0.3.4";script.onload=ok;
      script.onerror=()=>fail(Error("无法读取随附的 PDF 组件。"));document.head.append(script);
    });
    return pdfSupport??=load("pdf-worker.js").then(()=>load("pdf-core.js")).catch(e=>{pdfSupport=null;throw e;});
  }
  async function readPdf(file,consume){
    await pdfModule();
    if(!window.pdfjsLib||!window.pdfjsWorker?.WorkerMessageHandler)throw Error("此系统无法使用 PDF 文本组件。");
    const task=pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,
      useWorkerFetch:false,disableFontFace:true,useWasm:false,stopAtErrors:false,verbosity:0});
    try{
      const doc=await task.promise;
      for(let i=1;i<=doc.numPages;i++){
        const page=await doc.getPage(i);
        const content=await page.getTextContent();
        const value=content.items.map(t=>(t.str||"")+(t.hasEOL?"\n":" ")).join("");
        page.cleanup();
        if(consume(value,i)===false)break;
        if(i%4===0)await new Promise(r=>setTimeout(r,0));
      }
    }finally{await task.destroy();}
  }
  function chooser(initial,change){
    const search=input("按题名或编号选择文献","search"),options=select("文献",[]);
    function fill(){
      const q=search.value.trim().toLowerCase();
      const optionsRows=rows.filter(w=>[w.title,w.zhTitle,w.doi,w.arxivId].some(v=>v?.toLowerCase().includes(q))).slice(0,100);
      if(!q&&initial&&!optionsRows.includes(initial))optionsRows.unshift(initial);
      options.replaceChildren(...optionsRows.map(w=>new Option(w.title,w.id)));
      if(!q&&initial)options.value=initial.id;
      options.onchange();
    }
    options.onchange=()=>change(rows.find(w=>w.id===options.value));search.oninput=fill;fill();
    const l=line(search,options);l.classList.add("rt-chooser");return l;
  }
  function active(){
    const selected=document.querySelector('#dkRows [data-open][aria-pressed="true"]');
    return rows.find(w=>w.id===selected?.dataset.open)||rows[0];
  }
  function pdf(){
    const upload=input("批量关联 PDF","file");upload.accept=".pdf";upload.multiple=true;
    const previews=el("div"),matches=el("div"),results=el("div");
    const entry=el("textarea"),page=input("页码","number"),query=input("检索关联 PDF 的文本","search");
    let target;
    page.min="1";page.max="99999";
    entry.placeholder="记录引文、页码或自己的批注，追加到本篇笔记。";entry.maxLength=49000;
    const noteTarget=el("strong");
    const pick=chooser(active(),w=>{target=w;noteTarget.textContent=w?.title||"未选择文献";});
    entry.oninput=()=>{draft=entry.value;for(const x of pick.children)x.disabled=!!draft;};
    const add=btn("追加到笔记",()=>start(async()=>{
      if(!target||!entry.value.trim()||!page.value||!page.checkValidity())return say("请选定题录，填写有效页码和批注。");
      const before=book.get(target.id);
      const text=[before.note,"[PDF 第 "+page.value+" 页] "+entry.value.trim()].filter(Boolean).join("\n\n");
      if(text.length>50000)throw Error("超过 5 万字，原笔记保留。");
      entry.disabled=true;
      try{
        await book.save(target.id,{note:text},{expected:before});
        entry.value="";entry.oninput();SkyDesk.refreshAfterEdit();say("页码批注已保存，可从笔记历史回看旧版。");
      }finally{entry.disabled=false;}
    }),"rt-primary");
    const stop=btn("停止检索",()=>{halt=true;});stop.hidden=true;
    const scope=select("全文范围",[["selected","所选论文"],["all","全部已关联 PDF"]]);
    const search=btn("全文检索",()=>start(async()=>{
      const term=query.value.trim().toLowerCase();
      if(!term)return say("请输入要查找的词。");
      if(draft)return say("请先保存批注。");
      const docs=(scope.value==="all"?rows:[target]).filter(w=>w&&book.get(w.id).pdf);
      if(!docs.length)return say("所选范围没有已关联的 PDF。");
      results.replaceChildren();let hit=0,bad=0,done=0,empty=0;
      stop.hidden=false;
      try{
        for(const w of docs){
          if(halt||hit>=200)break;
          say("本机检索 "+(done+1)+" / "+docs.length+" · 已命中 "+hit+" 页");
          let hasText=false;
          try{
            await readPdf(await book.getPdf(w.id),(text,n)=>{
              if(halt)return false;
              const t=text.replace(/\s+/g," ");hasText||=!!t.trim();
              const i=t.toLowerCase().indexOf(term);
              if(i>=0){
                hit++;
                const excerpt=t.slice(Math.max(i-64,0),i+term.length+95);
                results.append(line(link(w),btn("引用第 "+n+" 页",()=>{
                  if(draft||inProgress)return say("请先完成检索并保存已有批注。");
                  pick.firstChild.value="";
                  pick.lastChild.replaceChildren(new Option(w.title,w.id));
                  pick.lastChild.onchange();page.value=n;entry.value=excerpt;entry.oninput();entry.focus();
                })),el("p",excerpt));
              }
              return hit<200;
            });
            if(!hasText)empty++;
          }catch(e){if(/取消/.test(e?.message||String(e))){halt=true;break;}bad++;results.append(line("未能解析",link(w)));}
          done++;
        }
      }finally{stop.hidden=true;}
      say((halt?"已停止 · ":hit>=200?"仅展示前 200 页 · ":"")+"处理 "+done+" 份，命中 "+hit+" 页，无文本 "+empty+" 份，读取失败 "+bad+" 份。");
    }),"rt-primary");
    upload.onchange=()=>{
      previews.replaceChildren();matches.replaceChildren();
      const files=Array.from(upload.files);
      if(!files.length)return;
      if(files.length>100)return say("每批最多选择 100 份。",true);
      const queue=[];
      const index=new Map();
      for(const w of rows)for(const id of [w.title,w.zhTitle,w.arxivId,w.doi]){
        const key=core.normalized(id);
        if(key.length<5)continue;
        if(!index.has(key))index.set(key,new Set());index.get(key).add(w);
      }
      for(const file of files){
        let target;
        const key=core.normalized(file.name.replace(/\.pdf$/i,"").replace(/^(?:arxiv|doi)[- _:]*/i,""));
        const hit=index.get(key),w=hit?.size===1?[...hit][0]:null;
        const check=input("确认关联 "+file.name,"checkbox");
        const row={file,check};
        const selector=chooser(w,selected=>{target=selected;row.work=selected;check.checked=false;check.disabled=!selected||!!book.get(selected.id).pdf;});
        if(!w){
          selector.lastChild.add(new Option("请选择对应题录",""),0);
          selector.lastChild.selectedIndex=0;selector.lastChild.onchange();
        }
        const label=el("label");label.append(check," ",file.name,w?"":" · 请手动选择");
        matches.append(label,selector);queue.push(row);
      }
      previews.append(btn("关联已确认的 PDF",()=>start(async()=>{
        let n=0,failed=0;
        const entries=queue.filter(x=>x.check.checked&&!x.check.disabled).map(x=>({...x}));
        for(const x of entries){
          try{await book.batchAttach(x.work.id,x.file);n++;x.check.disabled=true;x.check.checked=false;}
          catch{failed++;}
        }
        SkyDesk.refreshAfterEdit();say("已关联 "+n+" 份，跳过 "+failed+" 份。已有文件均保留。");
      }),"rt-primary"));
    };
    body.append(detail("批量关联 PDF · 按题名、DOI 或 arXiv 编号匹配",line(upload,
      el("small","每份最多 32 MiB。确认配对后勾选，不覆盖已有附件。"),matches,previews)),
      pick,noteTarget,line(query,scope,search,stop),el("small","仅在本机逐页提取可选文字，不上传文件。扫描件和加密文件可能无法检索。"),
      entry,line(page,add),results);
  }
  function related(){
    const box=el("div"),ref=el("div");
    let target;
    const pick=chooser(active(),w=>{
      target=w;box.replaceChildren();ref.replaceChildren();if(!w)return;
      const other=core.related(rows,w);
      for(const item of other)box.append(line(link(item.work),el("small",item.shared.join(" · "))));
      if(!other.length)box.append("暂无共同天体或主题。");
    });
    body.append(pick,line(btn("通过 DOI 查参考文献",()=>start(async()=>{
      const w=target;if(!w?.doi)return say("当前文献没有 DOI。");
      say("正在向 Crossref 查询该 DOI 的参考文献。");
      const ids=await core.references(w,quiet);if(w!==target)return;
      const set=new Set(ids),local=rows.filter(r=>r.id!==w.id&&set.has(SkyResults.doiKey(r.doi)));
      ref.replaceChildren(el("h4","来源含 "+ids.length+" 个参考 DOI · 库内匹配 "+local.length+" 项"));
      for(const x of local)ref.append(line(link(x)));
      say("仅显示来源列出的直接引用，未提供参考表时无法判断。");
    }),"rt-primary"),el("small","仅发送当前 DOI。")),ref,el("h3","相同天体或主题"),el("p","按共有天体和研究主题排序，与引用关系分开显示。"),box);
  }
  const tabs={health:["馆藏检查",health],review:["发表核对",review],project:["项目与导入导出",project],pdf:["PDF 与批注",pdf],related:["关联文献",related]};
  for(const [key,[name]] of Object.entries(tabs)){const b=btn(name,()=>show(key));b.dataset.tab=key;nav.append(b);}
  $("researchButton").onclick=()=>open();
  function onReady(){
    const tab=new URLSearchParams(location.search).get("tools");
    if(tab&&Object.hasOwn(tabs,tab))open(tab);
  }
  window.SkyResearch=Object.freeze({open,onReady,busy,readPdf,apply:core.apply});
})();
