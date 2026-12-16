const X=require('xlsx'),P=require('../src/parser.js');
const r=P.parseWorkbook(X,X.readFile(process.argv[2],{cellStyles:true,cellDates:true,cellFormula:true}));
const want=['Okoro Chinedu Paul','Ramos Ana Lisa','Mensah Kwame Kofi','Biscocho, Apolinario','DAMILIG RANDY GALINDO','Liberona Lorca Jorge Eduardo De La Cruz Santos','Ballado Renan Cagayat','Tan Wei Ming','Newman Kelly Ann','Malto Alex Molina','Dias Anthony'];
const m={};r.blocks.forEach(b=>m[b.key]=b.title);
want.forEach(w=>{const e=r.entries.filter(e=>e.name.startsWith(w));console.log((e.length&&e.every(x=>!x.lead)?'OK  ':'BAD ')+w.padEnd(48)+' -> '+(e.length?e.map(x=>(x.lead?'[LEAD] ':'')+'"'+m[x.blockKey].slice(0,30)+'"'+(x.tags.length?' tags:'+x.tags:'')).join(' | '):'NOT FOUND'));});
console.log('total',r.entries.filter(e=>!e.lead).length,'crew; warnings:',r.warnings);
