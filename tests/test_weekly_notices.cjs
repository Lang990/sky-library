// SPDX-License-Identifier: MIT
// Synthetic directory pages. No remote services or private library required.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const window={};
for(const file of ["scholar-results","weekly-presets","weekly-engine","weekly-notices"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..",file+".js"),"utf8"),{window,URL,URLSearchParams});
}
const n=window.SkyNotices,engine=window.SkyWeeklyEngine,results=window.SkyResults;
const span={start:"2026-12-28",end:"2027-01-03"};
const task=(source,options={})=>engine.plan({...span,sources:[source],...options})[0];
const mpc="https://www.minorplanetcenter.net";
const cb="https://cbat.eps.harvard.edu";
const at="https://www.astronomerstelegram.org/";
const mpec=(packed,number,when,title)=>'<p><li><a href="/mpec/'+packed.slice(0,3)+'/'+packed+'.html">'+
  '<i>MPEC</i> '+number+'</a> ('+when+')\n   <ul>\n   <li>'+title+'\n   </ul>\n';
const cbet=(number,when,title)=>'<li> CBET   '+number+' : '+when+' : <a href="/iau/cbet/009900/CBET00'+number+'.txt">'+title+'</a>\n';
const atel=(number,when,title)=>'<TR valign=top><TD  class="num"  >'+number+'</TD><TD class="title">'+
  '<A HREF="'+at+'?read='+number+'">'+title+'</A></TD><TD class="author" valign=top>A. Example  <BR><EM> '+
  when+'; 23:59 UT </EM></TD></TR>\n';

test("catalogues follow the provider and custom-only settings, and accept only exact public GET targets",()=>{
  const all=n.plan(span);
  assert.deepEqual(Array.from(all,t=>t.source),["mpec","cbet","atel"]);
  for(const t of all) {
    assert.ok(n.allowed(t.url,t.source));
    for(const suffix of ["?next=elsewhere","?","/../","#x"," "]) assert.equal(n.allowed(t.url+suffix,t.source),false);
    assert.equal(n.allowed(t.url,"arxiv"),false);
    assert.equal(n.allowed(t.url.replace("https://","https://somebody@"),t.source),false);
  }
  assert.equal(n.plan({...span,customOnly:true}).length,0);
  assert.equal(n.plan({...span,keywords:{custom:["orbit"]}}).length,0);
  assert.equal(task("mpec",{keywords:{custom:["orbit"]},customOnly:true}),undefined);
  assert.equal(n.plan({...span,sources:[]}).length,0);
  assert.throws(()=>n.parse(task("mpec"),"<html>Verification required</html>"),/未读到/);
  assert.throws(()=>n.parse({...task("mpec"),url:at},""),/无效/);
});

test("persistent identifiers check the record host, directory and packed sequence including lowercase digits",()=>{
  assert.equal(n.noticeId(mpc+"/mpec/K26/K26XA3.html"),"MPEC 2026-X103");
  assert.equal(n.noticeId(mpc+"/mpec/K26/K26Xa3.html"),"MPEC 2026-X363");
  assert.equal(n.noticeId(mpc+"/mpec/J99/J99A01.html"),"MPEC 1999-A01");
  assert.equal(n.noticeId(cb+"/iau/cbet/009900/CBET009921.txt"),"CBET 9921");
  assert.equal(n.noticeId(at+"?read=457"),"ATel 457");
  for(const url of [mpc+"/mpec/K25/K26XA3.html", cb+"/iau/cbet/009800/CBET009921.txt",
      at+"?read=457&x=1",at+"?read=457#other","http://www.astronomerstelegram.org/?read=457",
      "https://cbat.eps.harvard.edu.invalid/iau/cbet/009900/CBET009921.txt", "javascript:void(0)"])
    assert.equal(n.noticeId(url),"");
});

test("MPC recent + archive includes the exact boundary day, keeps separate circulars for identical subjects",()=>{
  const recent=mpec("K27A04","2027-A04","2027 January 4","COMET C/2027 A1")+
    mpec("K27A03","2027-A03","2027 January 3","OBSERVATIONS AND ORBITS OF COMETS")+
    mpec("K27A02","2027-A02","2027 January 3","OBSERVATIONS AND ORBITS OF COMETS")+
    mpec("K26YB5","2026-Y115","2026 December 28","A/2026 Y2");
  const parsed=engine.parse(task("mpec"),recent);
  assert.equal(parsed.scanned,3);
  assert.equal(parsed.rows.length,3);
  assert.equal(results.merge(parsed.rows).length,3);
  assert.equal(parsed.rows[2].date,"2026-12-28");
  assert.equal(parsed.rows[2].kind,"天文通报（非同行评议）");
  assert.equal(parsed.rows[2].publicationType,"circular");
  assert.equal(parsed.rows[2].doi,"");
  assert.equal(results.sourceURL(parsed.rows[2]),mpc+"/mpec/K26/K26YB5.html");
  assert.equal(parsed.next.url,"https://mpec.jostjahn.de/MPECS-LIST.tsv");
  assert.ok(n.allowed(parsed.next.url,"mpec"));
  const tsv="MPEC\tURL\tTitle\tIssued\r\n"+
    "2027-A02\t"+mpc+"/mpec/K27/K27A02.html\tOBSERVATIONS AND ORBITS OF COMETS\t2027-01-03 14:42\r\n"+
    "2026-Y115\t"+mpc+"/mpec/K26/K26YB5.html\tA/2026 Y2\t2026-12-28 09:59\r\n"+
    "2026-Y114\t"+mpc+"/mpec/K26/K26YB4.html\t2026 XX8\t2026-12-28 02:00\r\n"+
    "2026-Y113\t"+mpc+"/mpec/K26/K26YB3.html\tCOMET C/2026 X1\t2026-12-28 00:00\r\n"+
    "2026-Y112\t"+mpc+"/mpec/K26/K26YB2.html\tCOMET C/2026 W1\t2026-12-27 23:59\r\n";
  const archive=engine.parse(parsed.next,tsv);
  assert.equal(archive.next,null);
  assert.equal(archive.truncated,false);
  assert.equal(archive.scanned,2);
  assert.equal(archive.rows.length,1);
  assert.equal(archive.rows[0].noticeId,"MPEC 2026-Y113");
  assert.match(archive.rows[0].reason,/历史索引/);
  const limited=engine.parse(task("mpec",{maxPages:1}),recent);
  assert.equal(limited.next,null);
  assert.equal(limited.truncated,true);
  assert.equal(limited.deferred.url,parsed.next.url);
});

test("CBET uses only the issue date and matching record number, preserving custom exclusions and gaps",()=>{
  const raw=cbet(9924,"20270102","METEOR STREAM FROM\nCOMET 991P/EXAMPLE")+
    cbet(9923,"20270101","SUPERNOVA IN A DISTANT GALAXY")+
    cbet(9922,"20261231","COMET C/2026 Y1").replace("CBET009922","CBET009921")+
    cbet(9921,"20261230","COMET C/2026 Y1").replace("/iau/","https://invalid.example/iau/")+
    cbet(9920,"20261228","COMET C/2026 Y1")+
    cbet(9919,"20261227","COMET C/2026 X1");
  const page=engine.parse(task("cbet"),raw);
  assert.equal(page.scanned,3);
  assert.equal(page.rows.length,2);
  assert.equal(page.rows[0].date,"2027-01-02");
  assert.equal(page.rows[0].datePrecision,"day");
  assert.equal(page.rows[0].publicationType,"telegram");
  assert.match(page.rows[0].title,/FROM COMET/);
  assert.equal(page.rows[0].url,cb+"/iau/cbet/009900/CBET009924.txt");
  assert.match(page.warning,/2027-01-02/);
  assert.match(page.warning,/2 条/);
  const excluded=engine.parse(task("cbet"),raw,{categories:["comet"],exclude:["METEOR STREAM"]});
  assert.deepEqual(Array.from(excluded.rows,r=>r.noticeId),["CBET 9920"]);
  const early=engine.parse(task("cbet"),cbet(9924,"20270104","COMET C/2027 A2"));
  assert.equal(early.truncated,true);
  assert.match(early.warning,/起始日期/);
});

test("ATel archive keeps UT dates, skips sidebar repeats, strips markup and ignores embedded scripts",()=>{
  const recent=engine.parse(task("atel"),atel(302,"4 Jan 2027","COMET C/2027 A1"));
  assert.equal(recent.rows.length,0);
  assert.equal(recent.next.url,at+"?displayall");
  const raw=atel(301,"3 Jan 2027","<i>Lunar</i> impact flash &amp; optical detection")+
    atel(300,"31 Dec 2026","A new nova")+
    atel(299,"30 Dec 2026","New comet C/2026 X9")+
    atel(299,"30 Dec 2026","New comet C/2026 X9").replace('"num"','"rnum"')+
    "<script>"+atel(298,"29 Dec 2026","Comet C/2026 X8")+"</script>"+
    atel(297,"27 Dec 2026","Comet C/2026 X8");
  const page=engine.parse(recent.next,raw);
  assert.equal(page.next,null);
  assert.equal(page.truncated,false);
  assert.equal(page.scanned,3);
  assert.deepEqual(Array.from(page.rows,r=>r.topic),["lunar","comet"]);
  assert.equal(page.rows[0].authors,"A. Example");
  assert.equal(page.rows[0].date,"2027-01-03");
  assert.equal(page.rows[0].title,"ATel 301 : Lunar impact flash & optical detection");
  assert.equal(page.rows[0].url,at+"?read=301");
  assert.equal(page.rows[1].noticeId,"ATel 299");
});
