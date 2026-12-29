// SPDX-License-Identifier: MIT
// Fictional exports, no online requests or local database.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const window={};
for(const file of ["scholar-results","weekly-presets","weekly-engine","weekly-ads"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..",file+".js"),"utf8"),{window,URL,URLSearchParams,TextEncoder});
}
const week={start:"2026-12-28",end:"2027-01-03"};
const review=(raw,rows=[],works=[])=>window.SkyAds.review(raw,week,window.SkyWeeklyPresets,rows,works);

test("ADS quoted titles, nested braces, author accents, abstract, DOI and arXiv version normalize",()=>{
  const raw='@ARTICLE{2026A&A...777A.999Z,\n'+
    ' author = {{M{\\"u}ller}, H. and {Other}, V.},\n'+
    ' title = "{The {C/2026 X2} dust \\"feature\\" \\& its origin}",\n'+
    ' abstract = {The {cometary} dust production of comet C/2026~X2.},\n'+
    ' year = 2026, month = dec, number = 29, pages = {31},\n'+
    ' DOI = {https://doi.org/10.1234/One\\_Two}, archivePrefix = {arXiv}, eprint = {2612.12345v3},\n'+
    ' adsurl = {https://ui.adsabs.harvard.edu/abs/2026A%26A...777A.999Z}\n}';
  const r=review(raw);
  assert.equal(r.scanned,1);
  assert.equal(r.invalid,0);
  const item=r.items[0];
  assert.equal(item.title,'The C/2026 X2 dust "feature" & its origin');
  assert.equal(item.authors,"Müller, H.; Other, V.");
  assert.equal(item.abstract,"The cometary dust production of comet C/2026 X2.");
  assert.equal(item.doi,"10.1234/one_two");
  assert.equal(item.arxivId,"2612.12345");
  assert.equal(item.bibcode,"2026A&A...777A.999Z");
  assert.equal(item.url,"https://doi.org/10.1234/one_two");
  assert.equal(item.date,"2026-12");
  assert.equal(item.datePrecision,"month");
  assert.match(item.reason,/仅有月份/);
  assert.doesNotMatch(item.reason,/未命中/);
});

test("day checks are inclusive across a year boundary; volume, number, pages, URL date and bibcode do not assign a week",()=>{
  const r=review([
    "@article(a, title={Left edge}, date={2026-12-28})",
    "@article{b, title={Right edge}, year=2027, month={January}, day=3}",
    "@article{c, title={Outside left}, date={2026-12-27}}",
    "@article{d, title={Outside right}, date={2027-01-04}}",
    "@article{e, title={Invalid day}, year={2026}, month=12, day=32}",
    "@article{f, title={January}, pubdate={2027-01-00}}",
    "@article{g, title={Publication year}, year=2026, volume=12, number=30, pages={28-29}}",
    "@article{2026A&A...777A.999Z, title={Unknown day}, urldate={2026-12-30}}",
    "@article{i, title={Outside month}, year=2027, month=feb}",
    "@article{j, title={Outside year}, year=2025}"
  ].join("\n"));
  assert.equal(r.scanned,10);
  assert.equal(r.outside,4);
  assert.deepEqual(Array.from(r.items,x=>x.date),["2026-12-28","2027-01-03","2026-12","2027-01","2026",""]);
  assert.equal(r.items[5].url,"https://ui.adsabs.harvard.edu/abs/2026A%26A...777A.999Z/abstract");
  assert.match(r.items[0].reason,/未命中本机关键词/);
});

test("compares every pending row, older local versions and ADS bibcodes without modifying either input",()=>{
  const rows=Object.freeze([
    Object.freeze({title:"Pending one",doi:"10.1234/found"}),
    Object.freeze({title:"Pending two",arxivId:"astro-ph/0611223v1"})
  ]);
  const works=Object.freeze([
    Object.freeze({id:"a",title:"Local body",publicationType:"dataset",events:[{doi:"10.2345/linked"}]}),
    Object.freeze({id:"b",title:"Local name",links:{ads:"https://ui.adsabs.harvard.edu/abs/2026A%26A...777A.999Z/abstract"}}),
    Object.freeze({id:"c",title:"Recurrent activity of main-belt object C",authors:"Other, V."})
  ]);
  const before=JSON.stringify([rows,works]);
  const r=review([
    "@article{a,title={One},doi={10.1234/FOUND}}",
    "@misc{b,title={Two},eprint={astro-ph/0611223v4}}",
    "@article{c,title={Three},doi={10.2345/linked}}",
    "@article{2026A&A...777A.999Z,title={Four}}",
    "@article{e,title={Recurrent Activity of Main Belt Object C},author={{Other}, V.}}",
    "@article{f,title={Unseen},eprint={2612.00011v2}}",
    "@article{g,title={Unseen},eprint={2612.00011v3}}"
  ].join("\n"),rows,works);
  assert.equal(r.scanned,7);
  assert.equal(r.matched,5);
  assert.equal(r.duplicates,1);
  assert.equal(r.items.length,1);
  assert.equal(r.items[0].url,"https://arxiv.org/abs/2612.00011");
  assert.equal(JSON.stringify([rows,works]),before);
});

test("a new DOI on an old arXiv entry is a publication lead, not a silent match",()=>{
  const raw="@article{a,title={Different wording},eprint={2512.12345v2},doi={10.3210/new},year=2027,month=jan}";
  const work={id:"p",publicationType:"preprint",arxivId:"2512.12345",title:"Previous wording"};
  const r=review(raw,[],[work]);
  assert.equal(r.items.length,1);
  assert.match(r.items[0].reason,/可能正式发表/);
  assert.equal(review(raw,[],[{...work,events:[{doi:"10.3210/new"}]}]).matched,1);
});

test("malformed entries cannot swallow the next record or pass untrusted URLs, executable markup or non-arXiv eprints",()=>{
  const r=review([
    "@string{unused = {some macro}}",
    "@preamble{\"\\input{ignore}\"}",
    "@comment{ignored}",
    "@misc{missing, author={Anonymous}}",
    "@article{bad,title={Broken",
    "@article{safe,title={\\href{javascript:alert(1)}{Safe} <img src=x onerror=oops>},",
    " doi={javascript:alert(2)}, url={file:///invalid}, eprint={2612.55555}, archivePrefix={other},",
    " adsurl={https://ui.adsabs.harvard.edu.invalid/abs/2026A&A...777A.999Z}}",
    "@article{key, title={Known} # \" bibcode\", adsurl={https://scixplorer.org/abs/2026A%26A...777A.999Z/abstract}}"
  ].join("\n"));
  assert.equal(r.scanned,4);
  assert.equal(r.invalid,2);
  assert.equal(r.items[0].title,"Safe");
  assert.equal(r.items[0].arxivId,"");
  assert.equal(r.items[0].doi,"");
  assert.equal(r.items[0].bibcode,"");
  assert.match(r.items[0].url,/^https:\/\/ui\.adsabs\.harvard\.edu\/search\//);
  assert.equal(r.items[1].title,"Known bibcode");
  assert.equal(r.items[1].bibcode,"2026A&A...777A.999Z");
  assert.throws(()=>review("Not an export"),/BibTeX/);
  assert.throws(()=>review("月".repeat(1500000)),/4 MiB/);
  assert.throws(()=>review("@article{key,title={Title}}\n".repeat(2001)),/2,000/);
});
