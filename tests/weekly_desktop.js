// SPDX-License-Identifier: MIT
// Only run by the desktop tests with a disposable profile and synthetic data.
(async()=>{
  const q=s=>document.querySelector(s), real=window.SkyNetwork;
  const wait=async fn=>{
    for(let i=0;i<160;i++){
      if(fn())return;
      await new Promise(r=>setTimeout(r,50));
    }
    throw Error(q('#wkNote').textContent+' '+q('#wkLog').textContent);
  };
  await wait(()=>!q('#wkRun').disabled);
  await wait(()=>window.skyStorageHealthy===true);
  q('#wkClose').click();
  q('#researchButton').click();
  await wait(()=>q('#researchDialog')?.open&&q('#researchClose'));
  const {counts}=SkyResearchCore.diagnostics(SKY_CATALOG.works,SkyDesk.book);
  if(!counts.works||counts.works!==SKY_CATALOG.works.length||counts.events!==SKY_CATALOG.eventCount)
    throw Error('research diagnostics differ from the catalogue');
  const metrics=[...document.querySelectorAll('#researchDialog .rt-metrics strong')].map(e=>e.textContent);
  if([counts.works,counts.events,counts.notes,counts.stars,counts.pdfs,counts.unmatched]
    .some((n,i)=>metrics[i]!==n.toLocaleString()))throw Error('research dashboard counts');
  const parts=['%PDF-1.4\n'];
  const offsets=[];
  const stream='BT /F1 12 Tf 10 40 Td (SkyLibrary test) Tj ET';
  for (const data of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream']) {
    offsets.push(parts.join('').length);
    parts.push(offsets.length+' 0 obj\n'+data+'\nendobj\n');
  }
  const offset=parts.join('').length;
  parts.push('xref\n0 6\n0000000000 65535 f \n'+offsets.map(i=>String(i).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n');
  let text='';
  await SkyResearch.readPdf(new Blob(parts,{type:'application/pdf'}),s=>{text+=s;});
  if(!text.includes('SkyLibrary test'))throw Error('PDF text layer');
  for(const section of ['review','project','pdf','related','health']){
    SkyResearch.open(section);
    if(!q('#researchDialog section').children.length)throw Error('missing tools '+section);
  }
  SkyResearch.open('project');
  const control=label=>Array.from(document.querySelectorAll('#researchDialog section button')).find(x=>x.textContent===label);
  const box=q('#researchDialog section input[type=checkbox]');
  const work=SkyDesk.rows[0],original=SkyDesk.book.get(work.id);
  box.click();
  q('#researchDialog section input[type=text]').value='Test';
  control('加入').click();
  await wait(()=>!SkyResearch.busy());
  const changed=SkyDesk.book.get(work.id);
  if(!changed.tags.includes('项目/Test')||changed.note!==original.note||changed.star!==original.star)
    throw Error('project tag changed reading record');
  q('#researchDialog section input[type=checkbox]').click();
  q('#researchDialog section input[type=text]').value='Test';
  control('移除').click();
  await wait(()=>!SkyResearch.busy());
  if(SkyDesk.book.get(work.id).tags.includes('项目/Test'))throw Error('project removal');
  q('#researchClose').click();
  await wait(()=>!q('#researchDialog').open);
  q('#weeklyButton').click();
  await wait(()=>q('#weeklyDialog').open&&!q('#wkRun').disabled);
  if(q('#wkLimit').value!=='0'||document.querySelectorAll('#wkSources input:checked').length!==8||
     !window.SkySpecial||!window.SkyNotices||!window.SkyAds||document.querySelectorAll('#wkADS a').length<2||
     !q('#wkFilter option[value=inspect]'))throw Error('weekly sources or review filters');
  q('#wkBib').value='@article{probe,title={Comet SkyReaderDemo123},year={'+q('#wkDate').value.slice(0,4)+'}}';
  q('#wkCompare').click();
  if(!q('#wkCompared').textContent.includes('SkyReaderDemo123'))throw Error('ADS comparison');
  q('#wkClear').click();
  let calls=0;
  try {
    window.SkyNetwork={...real,queue:async(k,job)=>job.fetch(),download:async()=>{
      calls++;
      if(calls===1||calls===4)throw Error('offline');
      const items=[{title:['Photometry of skytestquasar'],type:'journal-article',
        DOI:'10.1234/weekly-test',published:{'date-parts':[[2026,12,22]]}}];
      if(calls>2)items.push({...items[0],title:['Spectra of skytestquasar'],DOI:'10.1234/weekly-second'});
      return JSON.stringify({message:{items,'total-results':items.length}});
    }};
    q('#wkDate').value='2026-12-23';q('#wkOnly').click();q('#wkKeywords').value='skytestquasar';
    for(const n of document.querySelectorAll('#wkSources input'))n.checked=n.value==='crossref';
    q('#wkRun').click();
    await wait(()=>!q('#wkResume').hidden&&!q('#wkResume').disabled);
    q('#wkResume').click();
    await wait(()=>q('#wkRows input')&&!q('#wkRun').disabled);
    q('#wkRows input').click();q('#wkAdd').click();
    await wait(()=>!q('#wkView').hidden&&!q('#wkView').disabled);
    const v=await SkyLocal.read();
    if(v.items.length!==1||v.items[0].week.id!=='2026-w52'||v.keywords.custom[0]!=='skytestquasar'||calls!==2)
      throw Error('weekly save');
    q('#wkRun').click();
    await wait(()=>calls===3&&!q('#wkRun').disabled);
    q('#wkHistory').open=true;
    await wait(()=>q('#wkHistorySummary .wk-history-delta'));
    const saved=await SkyLocal.read();
    if(saved.history.length!==1||saved.items.length!==1||saved.run.rows.length!==2||
       !q('#wkHistoryList').textContent.includes('Spectra of skytestquasar')||
       q('#wkHistoryList').textContent.includes('Photometry of skytestquasar'))
      throw Error('weekly history or personal import');
    q('#wkHistoryLimit').value='30';q('#wkHistoryMiB').value='3';q('#wkHistorySave').click();
    await wait(()=>q('#wkNote').textContent.includes('已保存只读历史容量'));
    async function replace(date){
      q('#wkDate').value=date;q('#wkRun').click();
      await wait(()=>q('.wk-confirm .primary'));q('.wk-confirm .primary').click();
      await wait(()=>!q('#wkRun').disabled);
    }
    await replace('2026-12-30');
    if(calls!==4||q('#wkResume').hidden)throw Error('failed page missing');
    await replace('2026-12-23');
    if(calls!==5||q('#wkQueue').hidden||q('#wkSaved').options.length!==1)throw Error('weekly queue');
    q('#wkQueue').open=true;q('#wkSwitch').click();
    await wait(()=>!q('#wkSwitch').disabled&&!q('#wkResume').hidden);
    const switched=await SkyLocal.read();
    if(calls!==5||switched.run.week.id!=='2026-w53'||switched.queue[0].week.id!=='2026-w52'||
      switched.items.length!==1||switched.historyLimit!==30||switched.historyMiB!==3)
      throw Error('switch must restore the original job without network activity or data loss');
    q('#wkResume').click();
    await wait(()=>calls===6&&!q('#wkRun').disabled);
    if(!q('#wkResume').hidden||!q('#wkMore').textContent.includes('日期范围不符'))throw Error('weekly retry or diagnostics');
    window.reviewed=true;
  } finally { window.SkyNetwork=real; }
})().catch(e=>window.testProblem=String(e));
void 0;
