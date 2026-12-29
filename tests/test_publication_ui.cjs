const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
assert.match(source, /这不代表该周没有相关论文/);

const functions = source.slice(source.indexOf('function escapeHtml'), source.indexOf('function normalizeSearchValue'))
  + source.slice(source.indexOf('function renderLinks'), source.indexOf('function publicationStatus'))
  + source.slice(source.indexOf('function publicationStatus'), source.indexOf('function renderInnovation'));
const context = vm.createContext({});
vm.runInContext(functions, context);

assert.equal(context.publicationStatus({source:'arXiv', journal:'arXiv（期刊状态待核）'}).kind, 'unknown');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'journal-article'}).kind, 'published');
assert.equal(context.publicationStatus({source:'Crossref',publicationType:'accepted-manuscript',doi:'10.1/example'}).kind, 'accepted');
assert.match(context.publicationStatus({source:'Zenodo',publicationType:'software'}).label, /科研软件/);
assert.match(context.publicationStatus({source:'CBET',publicationType:'telegram'}).label, /天文电报/);
assert.equal(context.publicationStatus({source:'ADS', publicationType:'journal-article', journal:'Proceedings of the National Academy of Sciences'}).label, '期刊正式发表');
assert.equal(context.publicationStatus({source:'ADS', publicationType:'journal-article', publicationSubtype:'proceedings-supplement', journal:'Acta Physica Polonica B Proceedings Supplement'}).label, '期刊增刊正式发表');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'book-chapter'}).label, '图书／章节');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'book', journal:'专著（arXiv 公开版，出版版本待核）'}).label, '图书／章节');
assert.equal(context.publicationStatus({source:'Crossref', publicationType:'proceedings-article'}).kind, 'conference');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'dissertation'}).kind, 'thesis');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'white-paper'}).kind, 'whitepaper');
assert.equal(context.publicationStatus({source:'ADS', publicationType:'circular', journal:'IAU Circular'}).label, '天文通报 · 非期刊论文');
assert.equal(context.publicationStatus({source:'ADS', publicationType:'conference-report'}).label, '会议报道 · 非原创研究论文');
assert.equal(context.publicationStatus({source:'ADS', publicationType:'conference-abstract', sourceEvents:[{kind:'formal'}]}).label, '会议摘要 · 非完整期刊论文');
assert.equal(context.publicationStatus({source:'ADS', publicationType:'research-note'}).label, '研究简报（RNAAS）');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'accepted-manuscript', journal:'AJ 已接收 arXiv'}).kind, 'accepted');
assert.equal(context.publicationStatus({source:'arXiv', publicationType:'popular-article'}).label, '科普评论 · 非研究论文');
assert.equal(context.publicationStatus({source:'arXiv', journal:'学位论文（arXiv 公开版）'}).label, '学位论文 · arXiv 版');
assert.equal(context.publicationStatus({source:'arXiv', journal:'预印本，未同行评议'}).kind, 'preprint');

const month=context.renderPublicationMeta({source:'arXiv',eventType:'arXiv首发',currentPublicationMetadata:{published:{date:'2024-02-01',precision:'month'}}});
assert.match(month, /出版日期：2024-02（精确到月）/);
assert.doesNotMatch(month, /2024-02-01/);
const year=context.renderPublicationMeta({currentPublicationMetadata:{published:{date:'2024-01-01',precision:'year'}}});
assert.match(year, /出版日期：2024（精确到年）/);
assert.match(month, /本周记录：arXiv首发/);
const clonedFormal={eventType:'DOI正式上线',sourceVersionNote:'按首次提交日期归周；题名与摘要为本次读取的最新公开版本。',tags:['主带彗星','arXiv首发'],publicationType:'journal-article'};
assert.match(context.renderPublicationMeta(clonedFormal), /本条按已核实的期刊公开事件日期归周/);
assert.doesNotMatch(context.renderPublicationMeta(clonedFormal), /按首次提交日期归周/);
assert.equal(JSON.stringify(context.weeklyTags(clonedFormal)), JSON.stringify(['主带彗星']));
const originalFirst={...clonedFormal,eventType:'arXiv首发',publicationHistory:[{kind:'formal'}]};
assert.match(context.renderPublicationMeta(originalFirst), /按首次提交日期归周/);
assert.equal(JSON.stringify(context.weeklyTags(originalFirst)), JSON.stringify(['主带彗星','arXiv首发']));
const correction=context.renderLinks({original:'https://www.astronomerstelegram.org/?read=17984',correction:'https://www.astronomerstelegram.org/?read=17996'});
assert.match(correction, /read=17996/);
assert.match(correction, /勘误原文/);
assert.doesNotMatch(context.renderLinks({correction:'javascript:alert(1)'}), /href/);
const publisherLinks=context.renderLinks({publisher:'https://pmo.cas.cn/issue',pdf:'https://pmo.cas.cn/paper.pdf',bookChapter:'https://doi.org/10.test/chapter'});
assert.match(publisherLinks, /期刊官网/);
assert.match(publisherLinks, /图书章节/);
assert.match(publisherLinks, /PDF 原文/);
assert.doesNotMatch(context.renderLinks({publisher:'javascript:alert(1)',pdf:'file:///example.pdf'}), /href/);
assert.match(context.renderLinks({source:'https://www.imcce.fr/research'}), /来源说明/);
assert.doesNotMatch(context.renderLinks({source:'javascript:alert(1)'}), /href/);
const listing=context.renderPublicationMeta({eventType:'期刊官网公开目录（首次上线日待核）',currentPublicationMetadata:{published:{date:'2025-03',precision:'month'}}});
assert.match(listing, /出版日期：2025-03（精确到月）/);
assert.match(listing, /首次上线日待核/);
console.log("Publication types, date precision and source links verified.");
