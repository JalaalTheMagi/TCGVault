/* TCG Vault Pro v16 — multi-region OCR + independent name/number catalog search.
   Loaded after app.js and v14.js. Manual printing confirmation remains required. */
(() => {
  "use strict";
  const API = "https://api.tcgdex.net/v2/en";
  const cleanNumber = s => String(s || "").toUpperCase().replace(/[OQ]/g,"0").replace(/[IL|]/g,"1").replace(/[^A-Z0-9]/g,"");
  function parsePairs(text) {
    const out=[];
    for (const line of String(text||"").split(/\n/)) {
      // Correct common OCR confusions only inside the numeric fraction.
      const re=/([A-Z]{0,3})\s*([0-9OQIL|]{1,3})\s*[\/.\\|]\s*([0-9OQIL|]{1,3})/gi;
      let m; while((m=re.exec(line))!==null){
        const n=cleanNumber(m[2]),d=cleanNumber(m[3]);
        if(!/^\d{1,3}$/.test(n)||!/^\d{1,3}$/.test(d))continue;
        const ni=Number(n),di=Number(d);if(!di||di>500||ni>500)continue;
        out.push({prefix:m[1]||"",localId:String(ni),printed:`${m[2]}/${m[3]}`,denominator:di,raw:line.trim()});
      }
    }
    return out;
  }
  const normId=v=>{const s=String(v||"").toUpperCase().replace(/[^A-Z0-9]/g,"");const m=s.match(/^([A-Z]*)(\d+)$/);return m?m[1]+String(Number(m[2])):s};
  function choosePair(metadata) {
    const reads=[...(metadata.footerReads||[]),metadata.lowerText||""];
    const all=reads.flatMap((t,i)=>parsePairs(t).map(p=>({...p,readIndex:i})));
    if(!all.length)return null;
    const counts=new Map();for(const p of all){const k=`${p.localId}/${p.denominator}`;counts.set(k,(counts.get(k)||0)+1)}
    all.sort((a,b)=>(counts.get(`${b.localId}/${b.denominator}`)||0)-(counts.get(`${a.localId}/${a.denominator}`)||0)||Number(b.denominator>=10)-Number(a.denominator>=10));
    const best=all[0],votes=counts.get(`${best.localId}/${best.denominator}`)||0;
    return {...best,votes,independentReads:votes};
  }
  function plausibleName(s){s=String(s||"").trim().replace(/[^\p{L}\p{N}' -]/gu," ").replace(/\s+/g," ");if(s.length<4||s.length>32||/\d/.test(s))return false;if(/\b(weakness|resistance|retreat|damage|search your deck|opponent|discard|energy|pokemon|trainer|ability|illustrator|rule box|stage|basic)\b/i.test(s))return false;const w=s.split(" ");return w.length<=4&&w.some(x=>x.length>=4)&&/[aeiouy]/i.test(s)}
  function nameQueries(text,metadata){const lines=[metadata.nameRead||"",...String(text||"").split(/\n/)];const seen=new Set(),out=[];for(let s of lines){s=s.trim().replace(/[^\p{L}\p{N}' -]/gu," ").replace(/\s+/g," ");if(!plausibleName(s))continue;for(const q of [s,s.replace(/\b(ex|v|vmax|vstar|gx|break|radiant|tera)\b/ig,"").replace(/\s+/g," ").trim()])if(q.length>=4&&!seen.has(q.toLowerCase())){seen.add(q.toLowerCase());out.push(q)}}return out.slice(0,5)}
  async function fetchList(path){const r=await fetch(API+path,{headers:{Accept:"application/json"}});if(!r.ok)return[];const j=await r.json();return Array.isArray(j)?j:[]}
  async function mapLimit(items,n,fn){const out=new Array(items.length);let k=0;await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(true){const i=k++;if(i>=items.length)return;try{out[i]=await fn(items[i])}catch{out[i]=null}}}));return out.filter(Boolean)}
  function modern(c){const id=String(c?.set?.id||c?.id||"").toLowerCase(),date=String(c?.set?.releaseDate||"");return /^(swsh|sv|me)/.test(id)||!!c?.regulationMark||(date&&date>="2020-01-01")}
  function denominatorMatch(c,p){const v=c?.set?.cardCount;return !!p&&[v?.total,v?.official,v?.printed,v].map(Number).some(n=>Number.isFinite(n)&&n===p.denominator)}
  async function getFull(briefs){const ids=[...new Set(briefs.map(x=>x?.id).filter(Boolean))].slice(0,120);return mapLimit(ids,10,async id=>{const r=await fetch(API+"/cards/"+encodeURIComponent(id),{headers:{Accept:"application/json"}});if(!r.ok)return null;const c=await r.json();return modern(c)?c:null})}
  async function findV16(text,photo,metadata={}){
    const pair=choosePair(metadata)||metadata.collectorNumberPair||null;
    if(pair){metadata.collectorNumberPair=pair;metadata.collectorNumber=pair.localId;metadata.collectorNumberPrinted=pair.printed}
    const names=nameQueries(text,metadata),byId=new Map();
    // Name and collector number are searched independently; neither can suppress the other.
    const jobs=[];
    for(const q of names)jobs.push(fetchList("/cards?name="+encodeURIComponent(q)));
    if(pair){const ids=[String(Number(pair.localId)),String(pair.localId).padStart(3,"0")];jobs.push(fetchList("/cards?localId="+encodeURIComponent("eq:"+[...new Set(ids)].join("|"))))}
    const lists=await Promise.all(jobs);
    for(const list of lists)for(const b of list||[])if(b?.id&&!byId.has(b.id))byId.set(b.id,b);
    if(!byId.size)return[];
    const cards=await getFull([...byId.values()]);if(!cards.length)return[];
    const ranked=await mapLimit(cards,5,async c=>{
      const number=!!pair&&normId(c.localId)===normId(pair.localId),denom=denominatorMatch(c,pair);
      const nameScore=typeof window.nameTextScore==="function"?window.nameTextScore(c.name,[metadata.nameRead||"",text].join("\n")):0;
      const visual=photo&&c.image&&typeof window.visualSimilarity==="function"?await window.visualSimilarity(photo,c.image+"/low.webp"):0;
      const symbol=metadata.symbolCrop&&c.set?.symbol&&typeof window.symbolSimilarity==="function"?await window.symbolSimilarity(metadata.symbolCrop,c.set.symbol):0;
      const feedback=photo&&typeof window.savedFeedbackScore==="function"?await window.savedFeedbackScore(photo,c.id):0;
      // A single noisy fraction cannot outweigh a clear name/artwork disagreement.
      const score=Math.min(1,visual*.38+nameScore*.32+(number?.13:0)+(denom?.05:0)+(symbol>.62?.05:0)+feedback*.12);
      return {card:c,score,number,denom,visual,nameScore,symbol,feedback,exact:number&&denom};
    });
    ranked.sort((a,b)=>b.score-a.score||Number(b.number)-Number(a.number)||Number(b.denom)-Number(a.denom));
    return ranked.slice(0,12).map(x=>({...window.normalizeCard(x.card,x.score,{numberMatch:x.number,symbolConfidence:x.symbol}),numberMatch:x.number,denominatorMatch:x.denom,exactFractionMatch:x.exact,visualConfidence:x.visual,nameConfidence:x.nameScore,feedbackConfidence:x.feedback,printedCollectorNumber:pair?.printed||""}));
  }
  window.findPokemonMatches=findV16;
  console.info("TCG Vault Pro v16 multi-region OCR/search patch loaded");
})();
<script src="v17.js?v=17.0"></script>
