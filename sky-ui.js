// Offline artwork. Draw a small, deterministic sky once per page, independent
// of the data loader. Only the visible section's larger illustration is needed.
(() => {
  "use strict";
  const root=document.documentElement.style;
  const params=new URLSearchParams(location.search), section=params.get("topic")||(params.has("week")||params.has("q")||location.hash.startsWith("#paper-")?"comet":"library");
  const chart=section==="charts"||section==="coverage", reader=["library","objects"].includes(section);
  function surface(width,height,draw) {
    const c=document.createElement("canvas");
    c.width=width*2;c.height=height*2;
    const g=c.getContext("2d");
    if(!g)return;
    g.scale(2,2);
    let seed=231223;
    const random=()=>((seed=seed*16807%2147483647)-1)/2147483646;
    const circle=(x,y,r,fill)=>{
      g.fillStyle=fill;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill();
    };
    function gradient(shape,stops) {
      stops.forEach((color,i)=>shape.addColorStop(i/(stops.length-1),color));
      return shape;
    }
    const halo=(x,y,r,color)=>circle(x,y,r,gradient(g.createRadialGradient(x,y,0,x,y,r),
      [color+"bc",color+"43",color+"13",color+"00"]));
    const star=(x,y,r,color="#cceaff")=>{
      halo(x,y,r*4,color);
      g.fillStyle=color;g.beginPath();
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4,k=i%2?r*.19:r;
        g.lineTo(x+Math.cos(a)*k,y+Math.sin(a)*k*1.36);
      }
      g.closePath();g.fill();circle(x,y,r*.24,"#ffffff");
    };
    const orbit=(x,y,a,b,rot,start,end,color,thickness=.65)=>{
      g.strokeStyle=color;g.lineWidth=thickness;g.beginPath();g.ellipse(x,y,a,b,rot,start,end);g.stroke();
    };
    draw({g,circle,random,gradient,star,halo,orbit});
    return 'url("'+c.toDataURL()+'")';
  }
  root.setProperty("--stars",surface(480,192,({g,circle,random,star})=>{
    for(let i=0;i<285;i++) {
      g.globalAlpha=.15+random()*.78;
      circle(480*random(),192*random(),.25+random()**3*.88,i%5?"#bcdbff":"#fff4d6");
    }
    g.globalAlpha=.85;star(283,134,2.7);star(35,85,2.2,"#fff3c9");star(168,39,1.8);
  }));
  if(reader||chart||section==="theses") {
    root.setProperty("--planet",surface(280,182,({g,circle,random,gradient,orbit,star,halo})=>{
      g.translate(148,92);g.rotate(-.42);
      halo(-14,-8,104,"#3687af");
      const ring=(a,b)=>{
        for(let i=0;i<32;i++){
          if(i===22||i===23)continue;
          orbit(0,0,74+i,14+i*.2,0,a,b,
            i%3===0?"#c9eee9b0":i%3===1?"#64bacdc0":"#92b2e975",.75);
        }
        for(const r of [65,111,131])orbit(0,0,r,r*.19,0,a,b,"#b1dfef9a",.65);
      };
      ring(Math.PI,2*Math.PI);
      g.save();
      circle(0,0,49,gradient(g.createRadialGradient(-26,-32,0,-21,-24,75),
        ["#e3fff9","#93d9e0","#478eb6","#1e5174","#0c243f"]));
      g.clip();
      for(let i=0;i<142;i++){
        let y=random()*105-55;
        g.strokeStyle=i%4===0?"#1130572b":i%5===0?"#a9faea2a":"#ceeff41c";
        g.lineWidth=.2+random()*1.6;g.beginPath();g.moveTo(-65,y);g.quadraticCurveTo(0,y+17,65,y-2);g.stroke();
      }
      circle(18,16,58,gradient(g.createLinearGradient(-12,-12,30,16),
        ["#102a4600","#09204448","#071e3bb1"]));
      orbit(0,0,49,49,0,3.2,5.6,"#e3ffffab",2);
      g.restore();
      ring(0,Math.PI);
      halo(-65,-54,14,"#ffd586");circle(-65,-54,4.6,"#ffd797");star(70,-32,4.3);star(-75,36,2.8);
    }));
  }
  if(!["theses","charts","library","lunar"].includes(section)){
    root.setProperty("--comet",surface(380,165,({g,circle,random,gradient,halo,star,orbit})=>{
      orbit(180,126,246,68,-.36,3.25,6.25,"#98c9ef54");
      orbit(192,112,238,40,-.35,.1,2.64,"#91dfe876");
      g.save();g.translate(97,113);g.rotate(-.355);
      for(const [w,c,offset] of [[35,"#3c98ee",12],[20,"#89e4f4",3],[9,"#e7ffff",0],[1,"#efeaca",-2]]){
        g.fillStyle=gradient(g.createLinearGradient(0,0,230,0),[c+"ca",c+"3b",c+"0c",c+"00"]);
        g.beginPath();g.moveTo(-7,0);g.quadraticCurveTo(0,-9,250,-w+offset-22);g.lineTo(250,w+offset);
        g.quadraticCurveTo(25,13,-7,0);g.fill();
      }
      for(let i=0;i<1200;i++){
        let x=random()**2*235;
        g.globalAlpha=(1-x/235)*random()*.84;
        circle(x,(random()-.5)*(12+x*.27)-x*.013,.18+random()*.66,i%4?"#b0eefc":"#fff3c6");
      }
      g.globalAlpha=1;
      halo(0,0,58,"#52ebdf");halo(0,0,26,"#9effeb");halo(0,0,14,"#ffffff");
      circle(0,0,5.6,"#ffffef");g.restore();star(233,95,4,"#ffdcac");star(64,46,3.7);
    }));
  }
  if(section==="lunar"){
    // The simulation filter can be changed in place. The same lunar disc
    // gains a wireframe and a schematic trajectory when that filter is active.
    root.setProperty("--mesh",surface(350,170,({g,orbit,circle})=>{
      g.save();g.translate(176,122);g.rotate(-.36);
      for(let i=0;i<6;i++){
        const a=i*Math.PI/12;
        orbit(0,0,87*Math.cos(a),87,0,-Math.PI/2,Math.PI/2,"#98fcfa85",.85);
      }
      for(let i=-5;i<4;i++){
        const a=i*Math.PI/12, w=87*Math.cos(a);
        orbit(0,87*Math.sin(a),w,w*.14,0,0,Math.PI/2,"#90ffff9c",.9);
      }
      g.restore();
      g.beginPath();g.moveTo(127,75);g.quadraticCurveTo(181,-7,301,53);
      g.strokeStyle="#ffdc9fde";g.lineWidth=1.3;g.setLineDash([5,5]);g.stroke();
      circle(301,53,3,"#ffce86");circle(301,53,1.5,"white");
    }));
    root.setProperty("--moon",surface(350,170,({g,circle,random,gradient,halo,orbit,star})=>{
      const x=176,y=122,r=87;
      halo(x-10,y-32,125,"#7eacd3");g.save();
      circle(x,y,r,gradient(g.createRadialGradient(x-44,y-65,1,x-35,y-45,132),
        ["#f1f4ea","#b7c9d5","#839ab3","#3d5678","#192a47"]));g.clip();
      for(let i=0;i<1750;i++){
        const a=x-r+random()*r*2,b=y-r+random()*r*2,s=.2+random()**9*12;
        circle(a,b,s,"#10244423");orbit(a,b,s,s,0,.28,2.7,"#f3f7f749",.4+s*.08);
      }
      circle(x+47,y+29,100,gradient(g.createRadialGradient(x+48,y+26,74,x+48,y+26,101),["#0b1a33ee","#0e213fce","#20375500"]));
      orbit(x,y,r,r,0,2.7,5.52,"#ddf7ffbc",2.5);g.restore();
      orbit(x,119,139,38,-.5,0,3.44,"#beeaff8a");
      star(127,75,10,"#ffdeb0");star(270,45,3);star(57,98,2.9);
      halo(127,75,26,"#ffe9c5");
    }));
  }
  if(chart)root.setProperty("--constellation",surface(305,120,({g,star,circle,orbit})=>{
    const pts=[[16,80],[59,38],[105,57],[141,77],[192,45],[246,53],[278,17],[195,98],[112,13]];
    orbit(167,100,153,69,-.23,3,6,"#9bc9d455");
    g.lineWidth=1;g.strokeStyle="#8abbe19c";
    for(const chain of [[0,1,2,3,4,5,6],[1,8,2],[3,7,5],[4,7]]){
      g.beginPath();for(const i of chain)g.lineTo(...pts[i]);g.stroke();
    }
    pts.forEach(([x,y],i)=>i%3===1?star(x,y,5,i===4?"#ffcc8c":"#a7ffea"):circle(x,y,i%2?2:2.6,"#e0f7ff"));
  }));
  // Monochrome icons inherit text colour and remain legible without a font download.
  const paths={
    library:"M4 4v16M8 4v16m5-15 5 14M3 8h6M3 16h6m4-7 5-2",
    object:"M17.5 12A5.5 5.5 0 1 1 6.5 12a5.5 5.5 0 0 1 11 0M5 12C-3 21 6 21 15 15S24 2 15 6",
    chart:"M4 3v17h17M9 15V9m5 6V5m5 10v-3",
    comet:"M21 3 9 9m12-2-8 7m7-3-8 8M12.5 15.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0",
    degree:"m1.5 9 10.5-5 10.5 5L12 14ZM6 11.5V17q6 5 12 0v-5.5M22 9v7",
    moon:"M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12M17 3v6m-3-3h6",
    sim:"M9 3h6m-5 0v7l-7 10q0 1 1 1h16q1 0 1-1l-7-10V3M7 15h10M11 18h.1",
    search:"M18 10a7.6 7.6 0 1 1-15.2 0A7.6 7.6 0 0 1 18 10ZM16 16l5 5",
    author:"M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2q0-6 8-6t8 6v2",
    book:"M12 6Q6 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1 5-3 10-1M12 6v14",
    page:"M6 3h8l5 5v13H5V3h1M14 3v6h5M9 13h6m-6 4h4",
    calendar:"M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 3h2",
    stars:"M11 3q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9M19 3v5m-2.5-2.5h5",
    school:"M2 8 12 3l10 5ZM5 12v5m5-5v5m4-5v5m5-5v5M3 21h18",
    scope:"m3 8 14-5 3 7-14 3zM12 12l-5 9m5-9 5 9M2 11l2 4",
    arrow:"m5 9 7 7 7-7"
  };
  for(const [name,path] of Object.entries(paths)) {
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
    root.setProperty("--i-"+name,'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")');
  }
})();
