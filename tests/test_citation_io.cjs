// SPDX-License-Identifier: MIT
const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const context=vm.createContext({window:{}});
const load=name=>new vm.Script(fs.readFileSync(path.join(__dirname,"..",name+".js"),"utf8"),{filename:name+".js"}).runInContext(context);
load("scholar-results");load("citation-io");
const {parse,format}=context.window.SkyCitation;
const plain=v=>JSON.parse(JSON.stringify(v));
const paper={title:'Pole "A", a 20% increase in CH_4 & {CO} #2',authors:"García, José; 李明",year:"2024",date:"2024-02-29",doi:"10.1000/a_b",arxivId:"astro-ph/0301234",venue:"Astronomy & Astrophysics"};
const extra={id:"local-confidential",aliases:["private-key"],note:"secret-note",star:true,tags:["private-tag"],abstract:"confidential-text",links:{pdf:"file:///secret.pdf"},events:[{other:"private-data"}]};
const undated={title:"没有日期的手工题录",authors:"",year:"",date:"",doi:"",arxivId:"",venue:""};
for(const extension of ["csv","bib","ris","json"])test(extension+" round trip includes only citation metadata",()=>{
  const output=format([{...paper,...extra},{...undated,...extra}],"."+extension);
  assert.doesNotMatch(output,/private|secret|confidential|file:|local-|star/i);
  const parsed=plain(parse(output,"citations."+extension.toUpperCase()));
  assert.deepEqual(parsed,[paper,undated]);
});
test("CSL and Zotero arrays, wrappers, literal names, URL and incomplete dates",()=>{
  const data={items:[
    {"title":"A new comet",author:[{family:"Doe",given:"John"},{literal:"NASA Team"}],issued:{"date-parts":[[2023,12]]},"container-title":"Journal",DOI:"https://doi.org/10.1000/Abc",URL:"https://arxiv.org/pdf/2312.12345v2.pdf"},
    {data:{title:"中文题名",date:"2009年4月15日",publicationTitle:"月刊",creators:[{creatorType:"author",firstName:"明",lastName:"王"},{creatorType:"editor",name:"No"}],extra:"arXiv: astro-ph/0312345"}},
    {itemType:"attachment",url:"file:///ignore.pdf"}
  ]};
  const [a,b]=plain(parse(JSON.stringify(data),"zotero"));
  assert.deepEqual(a,{title:"A new comet",authors:"Doe, John; NASA Team",year:"2023",date:"2023-12",venue:"Journal",doi:"10.1000/abc",arxivId:"2312.12345"});
  assert.equal(b.authors,"王, 明");assert.equal(b.date,"2009-04-15");assert.equal(b.arxivId,"astro-ph/0312345");
});
test("BibTeX nested braces, quoted values, macros, escaped ampersands and comments",()=>{
  const input=[
    '% @article{x, title = {ignore}}',
    '@string{astro = "Astro"}',
    '@comment{comment with {nested} braces}',
    '@article{T, title = {Discovery of {67P}, phases {A} \\& {B}},',
    'author = "Snow, A. and Ice, B.", journal=astro # " Letters",',
    'eprint={2406.12345v4},year=2024,doi="10.1000/Abcd"}',
    '@phdthesis(n, title="A quoted {Title}", school={School Name},date={2020-01})'
  ].join("\n");
  const [a,b]=plain(parse(input,"bibtex"));
  assert.equal(a.title,"Discovery of 67P, phases A & B");
  assert.equal(a.authors,"Snow, A.; Ice, B.");assert.equal(a.year,"2024");assert.equal(a.venue,"Astro Letters");
  assert.equal(a.arxivId,"2406.12345");assert.equal(b.venue,"School Name");assert.equal(b.date,"2020-01");
});
test("RIS continuation lines, alternate fields and identifier links",()=>{
  const text="TY  - JOUR\nT1  - A multiline\n      title\nA1  - Team A\nA1  - Team B\nJO  - Icarus\nY1  - 2020/02/29/\nUR  - https://doi.org/10.1000/ABC\nUR  - https://arxiv.org/abs/2002.10005v2\nER  -\n";
  const [row]=parse(text,"ris");
  assert.equal(row.authors,"Team A; Team B");assert.equal(row.venue,"Icarus");
  assert.equal(row.title,"A multiline title");assert.equal(row.date,"2020-02-29");
  assert.equal(row.arxivId,"2002.10005");assert.equal(row.doi,"10.1000/abc");
});
test("CSV neutralizes formulas in all exported fields, preserves quotes and accepts Chinese headers",()=>{
  const fields={title:'=HYPERLINK("https://example.invalid","click")',authors:"+SUM(1)",venue:"@venue"};
  const output=format([fields],"csv");
  assert.match(output,/"'=HYPERLINK/);assert.match(output,/"'\+SUM/);assert.match(output,/"'@venue/);
  assert.equal(parse(output,"csv")[0].title,fields.title);
  const [row]=parse('题名;作者;年份;期刊;DOI\r\n"引号""与\n换行";王明;2008;光学;10.1000/abc\r\n',"csv");
  assert.equal(row.title,'引号"与 换行');assert.equal(row.venue,"光学");assert.equal(row.year,"2008");
});
test("reject malformed files, empty lists and accidental private backup imports",()=>{
  for(const [text,ext] of [['@misc{a,title={unclosed}',"bib"],['title,author\n"bad',"csv"],["???","ris"],["{}","json"],["{","json"],
    ['{"format":"sky-reading-v1","records":[{"title":"private"}]}',"json"],["abc","xml"]])
    assert.throws(()=>parse(text,ext));
  assert.throws(()=>format([],"csv"));assert.throws(()=>format([paper],"html"));
});
test("exports carry known publication types and skip Zotero notes and attachments",()=>{
  const thesis={...paper,publicationType:"dissertation",degree:"doctor"};
  assert.match(format([thesis],"bib"),/@phdthesis\{ref1/);
  assert.match(format([thesis],"bib"),/school = /);
  assert.match(format([thesis],"ris"),/TY  - THES/);
  assert.equal(JSON.parse(format([thesis],"json"))[0].type,"thesis");
  const records=[paper,{itemType:"note",title:"internal note"},{data:{itemType:"attachment",title:"not a work"}}];
  assert.equal(parse(JSON.stringify(records),"json").length,1);
  const macros=['@string{n0="ab"}',...Array.from({length:24},(_,i)=>'@string{n'+(i+1)+'=n'+i+'#n'+i+'}')];
  assert.throws(()=>parse(macros.join("\n"),"bib"),/字段过长/);
});
test("institutional authors containing and stay together in BibTeX",()=>{
  const r={...paper,authors:"School of Astronomy and Space Sciences; Smith, A."};
  assert.equal(parse(format([r],"bib"),"bib")[0].authors,r.authors);
  assert.equal(parse("@article{a,title={A},author={{Salt and Ice Group} and Vega, M.}}","bib")[0].authors,"Salt and Ice Group; Vega, M.");
});
