// No network, package install, or real notebook. Node lacks DOMParser, so
// adapt a standard-library XML parser to the read-only DOM fields used here.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const vm=require("node:vm"), fs=require("node:fs"), path=require("node:path");

class DOMParser {
  parseFromString(input,format) {
    assert.equal(format,"application/xml");
    assert.doesNotMatch(input,/DOCTYPE|ENTITY|xml-stylesheet/i);
    const xml=String.raw`
import json,sys,xml.etree.ElementTree as ET
def tree(node):
    return dict(localName=node.tag.rsplit("}",1)[-1],textContent="".join(node.itertext()),
                children=[tree(c) for c in node])
try:
    print(json.dumps(tree(ET.fromstring(sys.stdin.buffer.read()))))
except ET.ParseError:
    print('{"localName":"parsererror"}')
`;
    const root=JSON.parse(execFileSync(process.env.PYTHON || (process.platform==="win32"?"python":"python3"),
      ["-B","-c",xml],{input,encoding:"utf8"}));
    root.getElementsByTagName=name=>root.children.filter(node=>node.localName===name);
    return {documentElement:root};
  }
}
const window={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"..","scholar-results.js"),"utf8"),{window,DOMParser});
const {arxiv,crossref,merge}=window.SkyResults;
const mock=(...items)=>JSON.stringify({message:{"total-results":55,items}});
const title="A study of planetary atmospheres";
const article={title:[title],DOI:"10.1000/Example.51",type:"journal-article",
  "published-online":{"date-parts":[[2025,3]]},"published-print":{"date-parts":[[2025,4,1]]},
  author:[{family:"Lee",given:"Ada"},{name:"Survey team"}],"container-title":["Test journal"],
  abstract:"<jats:p>First &#x3b1; &amp; &#946;</jats:p><jats:p>Second <em>text</em></jats:p>",
  URL:"javascript:ignored()"};
const xml=entry=>`<feed xmlns="http://www.w3.org/2005/Atom"
   xmlns:o="http://a9.com/-/spec/opensearch/1.1/" xmlns:a="http://arxiv.org/schemas/atom">
   <o:totalResults>12</o:totalResults><entry>${entry}</entry></feed>`;
const record=`<title> ${title} </title><published>2024-02-29T00:01:02Z</published>
  <updated>2024-03-26T00:01:02Z</updated><author><name>Ada Lee</name></author>
  <summary>First &amp; second</summary><id>http://arxiv.org/abs/2402.12345v2</id>
  <a:journal_ref>Test journal</a:journal_ref><a:doi>10.1000/EXAMPLE.51</a:doi>`;
const pub=crossref(mock(article)).rows[0], pre=arxiv(xml(record)).rows[0];

test("Crossref retains date precision and publication type without trusting URLs or JATS",()=>{
  const result=crossref(mock(null,{},article,
    {title:["数据"],type:"dataset",issued:{"date-parts":[[2023]]},DOI:"javascript:x"},
    {title:["论文"],type:"dissertation",issued:{"date-parts":[[2024,2,30]]}},
    {title:["报告"],type:"proceedings-article",URL:"file:///bad"},
    {title:["版本"],type:"posted-content",subtype:"preprint",DOI:"10.48550/arXiv.2402.12345v2"}));
  assert.equal(result.total,55);
  assert.equal(result.rows.length,5);
  assert.equal(pub.date,"2025-03");assert.equal(pub.dateLabel,"在线出版");
  assert.equal(pub.kind,"期刊论文");assert.equal(pub.authors,"Ada Lee, Survey team");
  assert.equal(pub.abstract,"First α & β Second text");
  assert.equal(pub.url,"https://doi.org/10.1000/example.51");
  assert.equal(result.rows[1].date,"2023");assert.equal(result.rows[1].url,"");
  assert.equal(result.rows[2].kind,"学位论文");assert.equal(result.rows[2].date,"");
  assert.equal(result.rows[3].kind,"会议论文");assert.equal(result.rows[3].url,"");
  assert.equal(result.rows[4].kind,"预印本");assert.equal(result.rows[4].arxivId,"2402.12345");
  assert.throws(()=>crossref("<html>"),/Crossref/);
  assert.throws(()=>crossref("{}"),/Crossref/);
});
test("Atom handles versioned and legacy IDs, distinguishes first submission and revision",()=>{
  assert.equal(pre.submitted,"2024-02-29");assert.equal(pre.updated,"2024-03-26");
  assert.equal(pre.published,"");assert.equal(pre.journalRef,"Test journal");
  assert.equal(pre.url,"https://arxiv.org/abs/2402.12345");
  assert.equal(pre.authors,"Ada Lee");assert.equal(pre.abstract,"First & second");
  const response=arxiv(xml(record.replace("2402.12345v2","astro-ph/0510001v3")));
  assert.equal(response.total,12);assert.equal(response.rows[0].arxivId,"astro-ph/0510001");
  for(const bad of ["<bad>","<html/>","<!DOCTYPE feed><feed/>",xml("<title>Error</title>"),
                    xml(record.replace("http://arxiv.org/abs/","https://bad.example/abs/"))]) {
    assert.throws(()=>arxiv(bad),/arXiv/);
  }
  assert.equal(arxiv("<feed><totalResults>0</totalResults></feed>").rows.length,0);
});
test("Reconcile versions, retain both links, and match library event identifiers",()=>{
  const known={id:"test-paper",title:"Different earlier title",events:[{arxivId:"2402.12345v1"}]};
  for(const rows of [[pub,pre],[pre,pub]]) {
    const merged=merge(rows,[known]);
    assert.equal(merged.length,1);
    const w=merged[0];
    assert.equal(w.localId,known.id);assert.equal(w.sources.length,2);
    assert.equal(w.date,"2025-03");assert.equal(w.submitted,"2024-02-29");
    assert.equal(w.doiUrl,pub.url);assert.equal(w.arxivUrl,pre.url);
  }
  assert.equal(merge([pub,{...pre,title:title.toUpperCase()+"!",doi:""}]).length,1);
  assert.equal(merge([pub,{...pre,doi:"10.1000/other"}]).length,2);
  assert.equal(merge([pub,{...pre,title:"Erratum: "+title}]).length,2);
  assert.equal(merge([pub,{...pre,title:"勘误"}]).length,2);
  assert.equal(merge([pub,{...pre,kind:"学位论文"}]).length,2);
  assert.equal(merge([pub,{...pre,doi:"",authors:"Jane Doe"}]).length,2);
  assert.equal(merge([pub],[{id:"1",title},{id:"2",title}])[0].localId,"");
  assert.equal(merge([pub],[{id:"3",title,doi:"10.1000/other"}])[0].localId,"");
  assert.equal(merge([pub],[{id:"4",title:"another",doi:"https://doi.org/10.1000/EXAMPLE.51"}])[0].localId,"4");
});
