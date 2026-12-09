const $=id=>document.getElementById(id),DB="tcg-vault-android",STORE="cards";
const TCGDEX="https://api.tcgdex.net/v2/en";let db,inventory=[],queue=[];
const openDB=()=>new Promise((ok,no)=>{let r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE,{keyPath:"id",autoIncrement:true});r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const all=()=>new Promise((ok,no)=>{let r=db.transaction(STORE).objectStore(STORE).getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const add=x=>new Promise((ok,no)=>{let r=db.transaction(STORE,"readwrite").objectStore(STORE).add(x);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const remove=id=>new Promise((ok,no)=>{let r=db.transaction(STORE,"readwrite").objectStore(STORE).delete(id);r.onsuccess=ok;r.onerror=()=>no(r.error)});
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cash=v=>Number(v)>0?"$"+Number(v).toFixed(2):"—";
function toast(s){let t=$("toast");t.textContent=s;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2600)}
function status(s){$("scanStatus").textContent=s}
function render(){let q=$("filter").value.toLowerCase(),rows=inventory.filter(c=>(c.name+" "+c.game+" "+c.set).toLowerCase().includes(q));$("count").textContent=inventory.length;$("value").textContent=cash(inventory.reduce((a,c)=>a+(Number(c.price)||0),0));$("inventory").innerHTML=rows.length?rows.map(c=>`<div class="inv-row"><img src="${esc(c.image)}" alt=""><div><h3>${esc(c.name)}</h3><p>${esc(c.game)} · ${esc(c.set||"Set unconfirmed")} · #${esc(c.number||"?")} · ${esc(c.condition)}</p></div><div><div class="price">${cash(c.price)}</div><button class="small-button" data-del="${c.id}">Remove</button></div></div>`).join(""):'<div class="empty">No cards saved yet. Scan your first card above.</div>';$ ("inventory").querySelectorAll("[data-del]").forEach(b=>b.onclick=async()=>{await remove(+b.dataset.del);await reload();toast("Removed")})}
async function reload(){inventory=await all();render()}
const toData=f=>new Promise((ok,no)=>{let r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f)});
const dataUrlBlob=data=>{let [head,b64]=data.split(",");let mime=(head.match(/data:(.*?);base64/)||[])[1]||"image/jpeg";let bin=atob(b64),a=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);return new Blob([a],{type:mime})};
const waitForOpenCV=()=>new Promise((resolve,reject)=>{let tries=0;const tick=()=>{if(window.cv&&window.cv.Mat&&window.cv.findContours)return resolve(window.cv);if(++tries>180)return reject(Error("Card detector did not load. Check your internet connection and try again."));setTimeout(tick,100)};tick()});
const loadImage=src=>new Promise((ok,no)=>{let im=new Image();im.onload=()=>ok(im);im.onerror=no;im.src=src});
function orderQuad(points){let p=points.map(p=>({x:p.x,y:p.y}));let sum=p.map(q=>q.x+q.y),diff=p.map(q=>q.x-q.y);return [p[sum.indexOf(Math.min(...sum))],p[diff.indexOf(Math.max(...diff))],p[sum.indexOf(Math.max(...sum))],p[diff.indexOf(Math.min(...diff))]]}
function overlap(a,b){let x1=Math.max(a.x,b.x),y1=Math.max(a.y,b.y),x2=Math.min(a.x+a.w,b.x+b.w),y2=Math.min(a.y+a.h,b.y+b.h),inter=Math.max(0,x2-x1)*Math.max(0,y2-y1);return inter/(a.w*a.h+b.w*b.h-inter||1)}
async function detectAndCropCards(dataUrl){
 // Mobile-safe detector: analyze a small preview, inspect only outer contours,
 // and reuse that same reduced image for perspective crops.
 const cv=await waitForOpenCV();
 const img=await loadImage(dataUrl);
 const maxSide=900,scale=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
 const w=Math.max(1,Math.round(img.naturalWidth*scale)),h=Math.max(1,Math.round(img.naturalHeight*scale));
 const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext("2d",{willReadFrequently:true});
 if(!ctx)throw Error("This browser could not prepare the photo. Please try again.");
 ctx.drawImage(img,0,0,w,h);
 let src=null,gray=null,blur=null,edges=null,hier=null,contours=null,kernel=null;
 const found=[];
 try{
  src=cv.imread(canvas);gray=new cv.Mat();blur=new cv.Mat();edges=new cv.Mat();hier=new cv.Mat();
  contours=new cv.MatVector();kernel=cv.Mat.ones(3,3,cv.CV_8U);
  cv.cvtColor(src,gray,cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray,blur,new cv.Size(3,3),0);
  cv.Canny(blur,edges,55,145);
  cv.dilate(edges,edges,kernel);
  cv.findContours(edges,contours,hier,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE);
  const total=Math.min(contours.size(),100);
  for(let i=0;i<total;i++){
   let c=null,approx=null;
   try{
    c=contours.get(i);const peri=cv.arcLength(c,true);approx=new cv.Mat();
    cv.approxPolyDP(c,approx,.025*peri,true);
    if(approx.rows!==4||!cv.isContourConvex(approx))continue;
    const area=Math.abs(cv.contourArea(approx)),pts=[];
    for(let j=0;j<4;j++){const pt=approx.intPtr(j,0);pts.push({x:pt[0],y:pt[1]})}
    const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y),bw=Math.max(...xs)-Math.min(...xs),bh=Math.max(...ys)-Math.min(...ys);
    const ratio=Math.min(bw,bh)/Math.max(bw,bh);
    if(area>w*h*.012&&area<w*h*.88&&ratio>.52&&ratio<.86&&bw>35&&bh>45){
     found.push({x:Math.min(...xs),y:Math.min(...ys),w:bw,h:bh,area,pts:orderQuad(pts)});
    }
   }finally{if(approx)approx.delete();if(c)c.delete()}
  }
  found.sort((a,b)=>b.area-a.area);
  const selected=[];
  for(const r of found){if(selected.every(x=>overlap(r,x)<.48)){selected.push(r);if(selected.length===6)break}}
  if(!selected.length)throw Error("No clear card outlines detected. Place 2–6 cards fully in frame with small gaps, then retake the photo.");
  selected.sort((a,b)=>{const tol=Math.min(a.h,b.h)*.35;if(Math.abs(a.y-b.y)>tol)return a.y-b.y;return a.x-b.x});
  const results=[];
  for(let i=0;i<selected.length;i++){
   const r=selected[i],pts=r.pts,outW=315,outH=440;
   let srcPts=null,dstPts=null,M=null,warped=null;
   try{
    srcPts=cv.matFromArray(4,1,cv.CV_32FC2,[pts[0].x,pts[0].y,pts[1].x,pts[1].y,pts[2].x,pts[2].y,pts[3].x,pts[3].y]);
    dstPts=cv.matFromArray(4,1,cv.CV_32FC2,[0,0,outW-1,0,outW-1,outH-1,0,outH-1]);
    M=cv.getPerspectiveTransform(srcPts,dstPts);warped=new cv.Mat();
    cv.warpPerspective(src,warped,M,new cv.Size(outW,outH),cv.INTER_LINEAR,cv.BORDER_REPLICATE);
    const out=document.createElement("canvas");out.width=outW;out.height=outH;cv.imshow(out,warped);
    results.push({image:out.toDataURL("image/jpeg",.82),fileName:`batch-card-${i+1}.jpg`,batchIndex:i+1});
   }finally{if(srcPts)srcPts.delete();if(dstPts)dstPts.delete();if(M)M.delete();if(warped)warped.delete()}
  }
  return results;
 }catch(e){
  if(e&&e.message)throw e;
  throw Error("The phone could not process this photo. Try a smaller, brighter photo with fewer cards.");
 }finally{
  for(const m of [src,gray,blur,edges,hier,contours,kernel])if(m&&typeof m.delete==="function")m.delete();
 }
}
function guess(t){let lines=t.split(/\n/).map(s=>s.trim()).filter(s=>s.length>2&&!/^(basic|stage|pokemon|trainer|supporter|item|energy|weakness|resistance|retreat|attack|damage|hp|©|[0-9/ -]+)$/i.test(s)&&s.length<38);return lines.sort((a,b)=>b.length-a.length)[0]||""}
function getRawUsd(c){const p=c?.pricing?.tcgplayer||{};for(const key of ["normal","holofoil","reverse","reverse-holofoil","1st-edition","1st-edition-holofoil","unlimited","unlimited-holofoil"]){const v=p[key];if(v){const n=Number(v.marketPrice||v.midPrice||v.lowPrice||0);if(n>0)return n}}return 0}
function normalizeCard(c,visualScore=0,meta={}){return {id:c.id,name:c.name,set:c.set?.name||"",setCode:c.set?.id||"",number:String(c.localId||""),rarity:c.rarity||"",regulationMark:c.regulationMark||"",setSymbol:c.set?.symbol||"",imageUrl:c.image?c.image+"/low.webp":"",price:getRawUsd(c),priceUpdated:c.pricing?.tcgplayer?.updated||null,source:"TCGdex (free catalog)",confidence:visualScore,numberMatch:!!meta.numberMatch,symbolConfidence:meta.symbolConfidence||0}}
async function tcgFetch(path){const r=await fetch(TCGDEX+path,{headers:{Accept:"application/json"}});if(!r.ok)throw Error(`TCGdex request failed (${r.status})`);return r.json()}
function imageFeature(src){return loadImage(src).then(im=>{const c=document.createElement("canvas");c.width=32;c.height=44;const x=c.getContext("2d",{willReadFrequently:true});x.drawImage(im,0,0,32,44);const d=x.getImageData(0,0,32,44).data,v=[];let mean=0;for(let i=0;i<d.length;i+=4){let g=.299*d[i]+.587*d[i+1]+.114*d[i+2];v.push(g);mean+=g}mean/=v.length;let variance=Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/v.length)||1;return v.map(n=>(n-mean)/variance)})}
async function visualSimilarity(photoUrl,cardUrl){try{const [a,b]=await Promise.all([imageFeature(photoUrl),imageFeature(cardUrl)]);let diff=0;for(let i=0;i<a.length;i++)diff+=Math.min(4,Math.abs(a[i]-b[i]));return Math.max(0,1-diff/a.length/2.2)}catch{return 0}}
function ocrQueries(text){
 const skip=/^(basic|stage ?[12]?|pokemon|pok[eé]mon|trainer|supporter|item|energy|weakness|resistance|retreat|attack|damage|hp|illustrator|rule|ability|ancient|future|tera|evolves from)$/i;
 const seen=new Set(),out=[];
 for(const raw of String(text||"").split(/\n/)){
  const line=raw.trim().replace(/[^\p{L}\p{N}' -]/gu," ").replace(/\s+/g," ").trim();
  if(line.length<3||line.length>28||skip.test(line)||/^hp\s*\d+/i.test(line)||/^\d+[\s/\d]*$/.test(line)||/\b(weakness|resistance|retreat|damage|discard|search your deck|your opponent)\b/i.test(line))continue;
  const key=line.toLowerCase();if(!seen.has(key)){seen.add(key);out.push(line)}
 }
 return out.slice(0,7);
}
function nameTextScore(name,text){
 const clean=s=>String(s||"").toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g," ").replace(/\s+/g," ").trim();
 const n=clean(name),t=clean(text);if(!n||!t)return 0;if(t.includes(n))return 1;
 const words=n.split(" ").filter(w=>w.length>1);if(!words.length)return 0;
 return words.filter(w=>t.includes(w)).length/words.length;
}
async function lookup(game,name,photo){let q=encodeURIComponent(name);if(game==="pokemon"){
 const brief=await tcgFetch(`/cards?name=${q}`);
 if(!Array.isArray(brief))throw Error("The Pokémon catalog returned an unexpected response. Please retry.");
 const ids=[...new Set(brief.map(x=>x.id).filter(Boolean))].slice(0,14);
 const full=await Promise.all(ids.map(id=>tcgFetch(`/cards/${encodeURIComponent(id)}`)));
 const scored=await Promise.all(full.map(async c=>{const visual=photo&&c.image?await visualSimilarity(photo,c.image+"/low.webp"):0;return {card:c,score:visual}}));
 return scored.sort((a,b)=>b.score-a.score).slice(0,10).map(x=>normalizeCard(x.card,x.score));
 }
 try{if(game==="magic"){let r=await fetch(`https://api.scryfall.com/cards/named?fuzzy=${q}`);if(!r.ok)return[];let x=await r.json();return[{name:x.name,set:x.set_name||"",number:x.collector_number||"",price:x.prices?.usd||x.prices?.usd_foil||"",source:"Scryfall (free public API)"}]}if(game==="yugioh"){let r=await fetch(`https://db.ygoprodeck.com/api/v7/cardinfo.php?fname=${q}`);if(!r.ok)return[];return((await r.json()).data||[]).slice(0,7).map(x=>({name:x.name,set:"Catalog match",number:"",price:x.card_prices?.[0]?.tcgplayer_price||"",source:"YGOPRODeck (free public API)"}))}}catch(e){console.warn(e)}return[]}
function normalizedCollectorNumber(s){return String(s||"").toUpperCase().replace(/[^A-Z0-9]/g,"").replace(/[OQ]/g,"0").replace(/[Il|]/g,"1")}
function parseCollectorNumber(text){
 const t=String(text||"").toUpperCase().replace(/[|]/g,"1").replace(/[OQ]/g,"0");
 const patterns=[/\b([A-Z]{0,2}\s*\d{1,3})\s*[\/\\|]\s*(\d{1,3})\b/g,/\b((?:TG|GG|SVP|SWSH|PR|RC|SH)\s*\d{1,3})\b/g];
 for(const re of patterns){const m=re.exec(t);if(m)return normalizedCollectorNumber(m[1])}
 return "";
}
async function readPokemonBottomMetadata(photo,logger){
 const im=await loadImage(photo),w=im.naturalWidth,h=im.naturalHeight;
 const canvas=document.createElement("canvas");canvas.width=w;canvas.height=Math.max(1,Math.round(h*.27));
 const ctx=canvas.getContext("2d");ctx.drawImage(im,0,Math.round(h*.73),w,canvas.height,0,0,w,canvas.height);
 const lowerText=(await Tesseract.recognize(canvas.toDataURL("image/jpeg",.94),"eng",{logger})).data.text||"";
 // Keep a separate crop of the lower-left printed set mark. It is used only as
 // supporting evidence; uncertain icon reads never eliminate a catalog result.
 const icon=document.createElement("canvas");icon.width=Math.max(1,Math.round(w*.32));icon.height=Math.max(1,Math.round(h*.19));
 icon.getContext("2d").drawImage(im,0,Math.round(h*.79),icon.width,icon.height,0,0,icon.width,icon.height);
 return {lowerText,collectorNumber:parseCollectorNumber(lowerText),symbolCrop:icon.toDataURL("image/jpeg",.92)};
}
async function symbolSimilarity(cropUrl,symbolBase){
 if(!cropUrl||!symbolBase)return 0;
 const urls=[symbolBase.endsWith(".webp")?symbolBase:symbolBase+".webp",symbolBase.endsWith(".png")?symbolBase:symbolBase+".png"];
 for(const u of urls){try{return await visualSimilarity(cropUrl,u)}catch{}}
 return 0;
}
function isModernPokemonCard(card){
 const setId=String(card?.set?.id||card?.id||"").toLowerCase();
 const date=String(card?.set?.releaseDate||"");
 return !!card?.regulationMark||/^(swsh|sv|me)/.test(setId)||/^2020-/.test(date)||/^(202[1-9]|203\d)-/.test(date);
}
async function findPokemonMatches(text,photo,metadata={}){
 const queries=ocrQueries(text);if(!queries.length)return[];
 // Search by name first, without filtering on regulationMark at the list endpoint.
 // Card-list summaries do not include regulationMark; apply the modern-era check
 // only after fetching each full card record, where that field is available.
 const lists=await Promise.all(queries.slice(0,5).map(async q=>({q,cards:await tcgFetch(`/cards?name=${encodeURIComponent(q)}`)})));
 const candidates=new Map();for(const result of lists){if(!Array.isArray(result.cards))continue;for(const c of result.cards){if(c?.id&&!candidates.has(c.id))candidates.set(c.id,{...c,ocrQuery:result.q})}}
 const ids=[...candidates.keys()].slice(0,50);if(!ids.length)return[];
 const fetched=await Promise.all(ids.map(async id=>{try{return await tcgFetch(`/cards/${encodeURIComponent(id)}`)}catch{return null}}));
 const modern=fetched.filter(c=>c&&isModernPokemonCard(c));
 const ranked=await Promise.all(modern.map(async card=>{
  const visual=photo&&card.image?await visualSimilarity(photo,card.image+"/low.webp"):0;
  const textScore=nameTextScore(card.name,text);
  const numberMatch=!!metadata.collectorNumber&&normalizedCollectorNumber(card.localId)===metadata.collectorNumber;
  const symbolScore=metadata.symbolCrop&&card.set?.symbol?await symbolSimilarity(metadata.symbolCrop,card.set.symbol):0;
  // Metadata is additive evidence, never a hard filter: OCR/icon uncertainty
  // must not suppress a legitimate printing.
  const confidence=Math.min(1,Math.max(visual,textScore*.78)+(numberMatch?.22:0)+(symbolScore>.62?.08:0));
  return {card,confidence,numberMatch,symbolScore};
 }));
 return ranked.sort((a,b)=>b.confidence-a.confidence).slice(0,10).map(x=>normalizeCard(x.card,x.confidence,{numberMatch:x.numberMatch,symbolConfidence:x.symbolScore}));
}
function renderQueue(){ $("queue").innerHTML=queue.map((x,i)=>`<article class="scan-card"><img class="thumb" src="${x.image}" alt="Card photo"><div class="scan-info"><h3>Photo ${i+1}</h3><p>${esc(x.fileName)}</p><p>${esc(x.statusText|| (x.text?"OCR complete":"Waiting for recognition"))}</p><input data-name="${i}" placeholder="Card name" value="${esc(x.name||"")}"><div class="match-list" id="match-${i}"></div><label class="field-label">Condition</label><select data-cond="${i}"><option>Needs grading</option><option>Near Mint</option><option>Lightly Played</option><option>Moderately Played</option><option>Heavily Played</option><option>Damaged</option></select><button class="save" data-save="${i}" ${x.chosen||x.manualConfirmed?"":"disabled"}>${x.chosen?"Save verified card":"Save manually (confirm name first)"}</button></div></article>`).join("");$("queue").querySelectorAll("[data-name]").forEach(e=>e.oninput=()=>{let x=queue[+e.dataset.name];x.name=e.value;x.manualConfirmed=false;x.manualNameEdited=true;x.manualSearchVersion=(x.manualSearchVersion||0)+1;let b=document.querySelector(`[data-save="${e.dataset.name}"]`);if(b)b.disabled=true});$("queue").querySelectorAll("[data-name]").forEach(e=>e.onchange=async()=>{let i=+e.dataset.name,x=queue[i];x.name=e.value;x.manualConfirmed=!!e.value.trim();x.manualNameEdited=true;x.manualSearchVersion=(x.manualSearchVersion||0)+1;const searchVersion=x.manualSearchVersion;if(x.game==="pokemon"&&x.name){try{const found=await findPokemonMatches(x.name,x.image,x.metadata||{});if(x.manualSearchVersion===searchVersion){x.matches=found;x.statusText=x.matches.length?"Manual name results · choose the exact printing":"No modern catalog results; manual confirmation only"}}catch(err){if(x.manualSearchVersion===searchVersion){x.matches=[];x.statusText="Catalog lookup failed: "+err.message}}renderQueue();matches(i)}let b=document.querySelector(`[data-save="${i}"]`);if(b){b.disabled=!x.manualConfirmed;b.textContent="Save manually (unverified)"}});$("queue").querySelectorAll("[data-save]").forEach(e=>e.onclick=()=>save(+e.dataset.save))}
function matches(i){let x=queue[i],el=$("match-"+i);if(!el)return;el.innerHTML=x.matches.length?x.matches.map((m,j)=>`<button class="match" data-m="${i}:${j}"><b>${esc(m.name)}</b>${esc(m.set)} · #${esc(m.number)}${m.rarity?" · "+esc(m.rarity):""}${m.regulationMark?" · Regulation "+esc(m.regulationMark):""}<span>${m.price?cash(m.price)+" raw est.":"No USD raw quote"}</span>${m.numberMatch?"<small>Collector number matched</small>":""}${m.symbolConfidence>.62?"<small>Set-symbol visual support</small>":""}${m.confidence?`<small>Combined match score ${Math.round(m.confidence*100)}%</small>`:""}</button>`).join(""):'<p>No database candidates. Check the name or retake a clearer photo.</p>';el.querySelectorAll("[data-m]").forEach(b=>b.onclick=()=>{let[a,j]=b.dataset.m.split(":").map(Number),z=queue[a];z.chosen=z.matches[j];z.name=z.chosen.name;z.price=z.chosen.price;z.set=z.chosen.set;z.number=z.chosen.number;z.manualConfirmed=false;renderQueue();matches(a)})}
async function scan(){for(let i=0;i<queue.length;i++){let x=queue[i];if(x.done||x.busy)continue;const manualSearchVersionAtScanStart=x.manualSearchVersion||0;x.busy=true;renderQueue();try{if(!window.Tesseract)throw Error("OCR library unavailable. Reload the page and try again.");status(`Reading card ${i+1} of ${queue.length}…`);const logger=m=>{if(m.status==="recognizing text")status(`Reading card ${i+1}: ${Math.round(m.progress*100)}%`)};const r=await Tesseract.recognize(x.image,"eng",{logger});x.text=r.data.text||"";if(x.game==="pokemon"){
 const source=await loadImage(x.image),crop=document.createElement("canvas");crop.width=Math.max(1,Math.round(source.naturalWidth));crop.height=Math.max(1,Math.round(source.naturalHeight*.42));const cx=crop.getContext("2d");cx.drawImage(source,0,0,source.naturalWidth,source.naturalHeight,0,0,crop.width,crop.height);const top=await Tesseract.recognize(crop.toDataURL("image/jpeg",.92),"eng",{logger});x.titleText=top.data.text||"";x.metadata=await readPokemonBottomMetadata(x.image,logger);x.text=x.titleText+"\n"+x.text+"\n"+x.metadata.lowerText;
 }x.ocrName=ocrQueries(x.titleText||x.text)[0]||guess(x.text);if(x.game==="pokemon"){x.statusText="OCR complete · searching free card catalog and comparing card images";renderQueue();const ocrMatches=await findPokemonMatches(x.text,x.image,x.metadata||{});if(!x.manualNameEdited&&(x.manualSearchVersion||0)===manualSearchVersionAtScanStart){x.matches=ocrMatches;if(x.matches.length){const best=x.matches[0];x.statusText=(best.confidence||0)>.82?"Strong visual similarity + OCR catalog candidates · confirm exact printing":"Catalog candidates found · compare artwork, set and collector number"}else{x.statusText="No reliable catalog match · enter the card name to search manually"}}}else if(x.ocrName){x.name=x.ocrName;x.matches=await lookup(x.game,x.ocrName,x.image);x.statusText=x.matches.length?"OCR name found · confirm catalog result":"No catalog match · confirm the name manually"}else{x.statusText="OCR did not find a clear card name · enter it manually"}x.done=true}catch(e){x.error=e.message;if(!x.manualNameEdited)x.statusText=e.message;x.done=true}x.busy=false;renderQueue();matches(i)}status("Recognition finished. Verify every printing before saving.")}
async function save(i){let x=queue[i];if(!x||(!x.chosen&&!x.manualConfirmed)){toast("Select a match or confirm a manual name first.");return}let condition=document.querySelector(`[data-cond="${i}"]`).value;await add({name:x.chosen?.name||x.name||"Unknown card",game:x.game,set:x.chosen?.set||x.set||"",number:x.chosen?.number||x.number||"",price:Number(x.chosen?.price??x.price)||0,condition,image:x.image,source:x.chosen?.source||"Manual / unverified",cardId:x.chosen?.id||"",rarity:x.chosen?.rarity||"",regulationMark:x.chosen?.regulationMark||"",setCode:x.chosen?.setCode||"",collectorNumber:x.chosen?.number||"",savedAt:new Date().toISOString(),ocr:x.text||"",recognitionDecision:x.decision||"manual"});queue.splice(i,1);renderQueue();await reload();status("Saved to your collection.");toast("Card saved")}
async function files(fs){let chosen=[...fs].filter(x=>x.type.startsWith("image/"));for(let f of chosen){if(queue.length>=24)break;queue.push({image:await toData(f),fileName:f.name,game:$("game").value,matches:[],done:false})}renderQueue();$("cameraInput").value="";$("galleryInput").value="";scan()}
$("cameraInput").onchange=e=>files(e.target.files);$("galleryInput").onchange=e=>files(e.target.files);$("filter").oninput=render;
$("exportBtn").onclick=()=>{let h=["Name","Game","Set","Number","Price USD","Condition","Source","Card ID","Saved"],rows=inventory.map(c=>[c.name,c.game,c.set,c.number,c.price,c.condition,c.source,c.cardId,c.savedAt]);let csv=[h,...rows].map(r=>r.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\n"),a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="tcg-vault-inventory.csv";a.click();URL.revokeObjectURL(a.href)};
(async()=>{try{db=await openDB();await reload();try{await tcgFetch("/sets");$("connection").textContent="Free catalog connected · no API key"}catch{$("connection").textContent="Offline · local vault"}}catch(e){status("Local storage unavailable in this browser")}})();
if("serviceWorker"in navigator&&location.protocol.startsWith("http"))navigator.serviceWorker.register("./sw.js").catch(()=>{});
if(!navigator.onLine)$("connection").textContent="Offline · local vault";window.addEventListener("online",()=>$ ("connection").textContent="Online lookup");window.addEventListener("offline",()=>$ ("connection").textContent="Offline · local vault");
