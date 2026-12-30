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
      if(!calls++)throw Error('offline');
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
    window.reviewed=true;
  } finally { window.SkyNetwork=real; }
})().catch(e=>window.testProblem=String(e));
void 0;
