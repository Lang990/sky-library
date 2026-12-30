// SPDX-License-Identifier: MIT
const test=require("node:test");
const assert=require("node:assert/strict");
require("../weekly-presets.js");
const E=require("../weekly-engine.js");
const topic=(title,abstract="",keywords)=>E.classify({title,abstract},keywords)?.topic;

test("clinical subtypes and astronomical designations have different contexts",()=>{
  for(const title of ["A blinded trial of treatment for muscular dystrophy 2I/R9",
    "Subtype 2I/R9", "肢带型肌营养不良 2I/R9 的诊断", "Genetic disorders of type 2I/R10",
    "Microtubule comets in patients with genetic disorders"])
    assert.equal(topic(title),undefined,title);
  for(const title of ["Dust photometry of 2I/Borisov", "Outgassing of 1I/ʻOumuamua",
    "Observations of 4I/Unknown", "Orbital elements for 4I/R9", "3I/ATLAS at perihelion",
    "An eruption on 902P/Example", "A/2027 Q2"])
    assert.equal(topic(title),"comet",title);
  assert.equal(topic("Clinical trial 2I/R9","",{custom:["2I/R9"]}),"custom");
});

test("reject incidental mentions while preserving independent evidence",()=>{
  const pairs=[
    ["Exoplanet transit", "The rocky exoplanet sheds a comet-like tail of dust."],
    ["Short arcs of main-belt asteroids","No catalogued asteroid or comet matched."],
    ["Disclinations in soft matter","Flow around comet disclinations in active nematics."],
    ["Binary star light curves","Related outputs: transit timing and a comet candidate."],
    ["Threat intelligence tools","A software catalogue including 3I/ATLAS predictions."]
  ];
  for(const [title,abstract] of pairs) {
    assert.equal(topic(title,abstract),undefined,title);
    assert.equal(topic(title, "We measure cometary outgassing. "+abstract),"comet",title);
  }
  assert.equal(topic("Exocomets and exoplanets",pairs[0][1]),"comet");
  assert.equal(topic("Comet-like tails of active asteroids"),"comet");
  assert.equal(topic("A soft matter study",pairs[2][1],{custom:["disclinations"]}),"custom");
});

test("routine circular descriptions cannot make every MPEC a comet",()=>{
  const boilerplate="The Minor Planet Electronic Circulars contain information on minor planets, comets and satellites.";
  assert.equal(topic("MPEC 2027-A99 : 2025 AB3",boilerplate),undefined);
  assert.equal(topic("MPEC 2027-A98 : DAILY ORBIT UPDATE",boilerplate),undefined);
  assert.equal(topic("MPEC 2027-A97 : C/2027 A1",boilerplate),"comet");
  assert.equal(topic("MPEC 2027-A96 : 2025 AB3",boilerplate+" Observers report a distinct dust tail."),"comet");
});

test("recognise active candidates and preserve lunar modelling across languages",()=>{
  for(const title of ["DECam observations of a Saturn-crossing Centaur",
    "A transverse acceleration in 2023 AB123","Non-gravitational acceleration of a near-Earth object",
    "Dust activity on main-belt asteroids","Centaur ring systems","Activity on a minor planet",
    "A survey of active main-belt asteroids","Searching asteroids for activity"])
    assert.equal(topic(title),"comet",title);
  assert.equal(topic("Spacecraft activity near Earth","An asteroid interception mission."),undefined);
  for(const title of ["月面インパクトフラッシュのシミュレーション","月球撞击亮闪模拟","Numerical modeling of impact flashes on the Moon"]) {
    const hit=E.classify({title});
    assert.equal(hit?.topic,"lunar",title);
    assert.equal(hit?.simulation,true,title);
  }
});

test("incidental or instrumental matches are flagged without losing real targets or custom searches",()=>{
  const check=(title,abstract,topic="comet")=>E.reviewReason({title,abstract,topic,source:"datacite"});
  assert.match(check("Validation of a sub-Neptune","A 2026 AB follow-up orbit uses SMARTS/CHIRON FITS spectra."),/光谱仪/);
  assert.match(check("Social identity and belief","A UFO group discussed the appearance of comet Hale-Bopp."),/文化背景/);
  assert.match(check("Leftover planetesimals","Several orbital paths end with sungrazing losses."),/掠日/);
  assert.equal(check("Photometry of (2060) Chiron","We reduced CHIRON FITS spectra of the Centaur."),"");
  assert.equal(check("Observations of a distant Centaur","CHIRON spectra and occultation data reveal cometary activity."),"");
  assert.equal(check("Historical report","A UFO group discussed the appearance of comet Hale-Bopp.","custom"),"");
});

test("software experiments with a namesake and real astronomical image tools remain distinct",()=>{
 const row={source:"datacite",topic:"comet",publicationType:"software",title:"Image analysis"};
 assert.match(E.reviewReason({...row,abstract:"ClearML offline training. Comet marks failed trainings."}),/实验跟踪/);
 assert.equal(E.reviewReason({...row,abstract:"Analysis of cometary morphology, coma and jets."}),"");
});

test("bulk ebook names and artists are flagged, astronomy edition and user topic preserved",()=>{
 const check=(title,abstract,topic="comet")=>E.reviewReason({title,abstract,topic,source:"datacite"});
 assert.match(check("Editions 12-the-comet-fr.epub","Filenames include 12-the-comet-fr.epub"),/电子书/);
 assert.match(check("A graphic novel","Created by comic artist Dr Comet aka a pen name."),/艺名/);
 assert.equal(check("Comet photometry 2026","This astronomy ebook includes comet measurements."),"");
 assert.equal(check("Editions 12-the-comet-fr.epub","Filenames include 12-the-comet-fr.epub","custom"),"");
});
