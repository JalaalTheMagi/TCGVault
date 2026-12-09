/* TCG Vault Pro v13: higher-resolution card preparation and targeted Pokémon OCR.
   This add-on leaves app.js and the IndexedDB database/schema untouched. */
(() => {
  "use strict";
  const originalScan = window.scan;
  const originalRenderQueue = window.renderQueue;

  function highResolutionCardCrop(dataUrl) {
    return new Promise(async resolve => {
      const cv = window.cv;
      if (!cv || !cv.Mat || !cv.findContours) return resolve(null);
      let src=null,gray=null,blur=null,edges=null,hier=null,contours=null,kernel=null;
      try {
        const img = await loadImage(dataUrl);
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w=Math.max(1,Math.round(img.naturalWidth*scale));
        const h=Math.max(1,Math.round(img.naturalHeight*scale));
        const canvas=document.createElement("canvas"); canvas.width=w; canvas.height=h;
        const ctx=canvas.getContext("2d",{willReadFrequently:true});
        if (!ctx) return resolve(null);
        ctx.drawImage(img,0,0,w,h);
        src=cv.imread(canvas); gray=new cv.Mat(); blur=new cv.Mat(); edges=new cv.Mat(); hier=new cv.Mat();
        contours=new cv.MatVector(); kernel=cv.Mat.ones(3,3,cv.CV_8U);
        cv.cvtColor(src,gray,cv.COLOR_RGBA2GRAY);
        cv.GaussianBlur(gray,blur,new cv.Size(3,3),0);
        cv.Canny(blur,edges,45,135); cv.dilate(edges,edges,kernel);
        cv.findContours(edges,contours,hier,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE);
        const found=[];
        for(let i=0;i<Math.min(contours.size(),140);i++){
          let contour=null,approx=null;
          try{
            contour=contours.get(i); approx=new cv.Mat();
            const perimeter=cv.arcLength(contour,true);
            cv.approxPolyDP(contour,approx,.025*perimeter,true);
            if(approx.rows!==4||!cv.isContourConvex(approx)) continue;
            const area=Math.abs(cv.contourArea(approx)),pts=[];
            for(let j=0;j<4;j++){const pt=approx.intPtr(j,0);pts.push({x:pt[0],y:pt[1]});}
            const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);
            const bw=Math.max(...xs)-Math.min(...xs),bh=Math.max(...ys)-Math.min(...ys);
            const ratio=Math.min(bw,bh)/Math.max(bw,bh);
            if(area>w*h*.10&&area<w*h*.97&&ratio>.52&&ratio<.86&&bw>120&&bh>160){
              found.push({area,pts:orderQuad(pts)});
            }
          } finally { if(approx)approx.delete(); if(contour)contour.delete(); }
        }
        found.sort((a,b)=>b.area-a.area);
        if(!found.length) return resolve(null);
        const pts=found[0].pts, outW=630, outH=880;
        let srcPts=null,dstPts=null,M=null,warped=null;
        try{
          srcPts=cv.matFromArray(4,1,cv.CV_32FC2,[pts[0].x,pts[0].y,pts[1].x,pts[1].y,pts[2].x,pts[2].y,pts[3].x,pts[3].y]);
          dstPts=cv.matFromArray(4,1,cv.CV_32FC2,[0,0,outW-1,0,outW-1,outH-1,0,outH-1]);
          M=cv.getPerspectiveTransform(srcPts,dstPts); warped=new cv.Mat();
          cv.warpPerspective(src,warped,M,new cv.Size(outW,outH),cv.INTER_CUBIC,cv.BORDER_REPLICATE);
          const out=document.createElement("canvas");out.width=outW;out.height=outH;cv.imshow(out,warped);
          resolve(out.toDataURL("image/jpeg",.94));
        } finally { for(const m of [srcPts,dstPts,M,warped])if(m)m.delete(); }
      } catch(err) { console.warn("v13 card crop fallback:",err); resolve(null); }
      finally { for(const m of [src,gray,blur,edges,hier,contours,kernel])if(m&&typeof m.delete==="function")m.delete(); }
    });
  }

  function cropForOCR(image, rect, scale, mode) {
    const w=image.naturalWidth,h=image.naturalHeight;
    const sx=Math.max(0,Math.round(w*rect.x)),sy=Math.max(0,Math.round(h*rect.y));
    const sw=Math.max(1,Math.min(w-sx,Math.round(w*rect.w)));
    const sh=Math.max(1,Math.min(h-sy,Math.round(h*rect.h)));
    const c=document.createElement("canvas");c.width=sw*scale;c.height=sh*scale;
    const ctx=c.getContext("2d",{willReadFrequently:true});
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
    ctx.drawImage(image,sx,sy,sw,sh,0,0,c.width,c.height);
    const frame=ctx.getImageData(0,0,c.width,c.height),d=frame.data;
    for(let i=0;i<d.length;i+=4){
      let v=.299*d[i]+.587*d[i+1]+.114*d[i+2];
      v=Math.max(0,Math.min(255,(v-128)*1.55+128));
      if(mode==="binary") v=v>158?255:0;
      d[i]=d[i+1]=d[i+2]=v;
    }
    ctx.putImageData(frame,0,0);
    return c.toDataURL("image/png");
  }

  window.files = async function(fs) {
    const chosen=[...fs].filter(f=>f.type.startsWith("image/"));
    for(const f of chosen){
      if(queue.length>=24)break;
      const original=await toData(f);
      let image=original, preprocessNote="Original photo used";
      const cropped=await highResolutionCardCrop(original);
      if(cropped){image=cropped;preprocessNote="Card outline isolated · perspective corrected · 630 × 880 px";}
      else preprocessNote="No confident card outline found · original photo retained";
      queue.push({image,fileName:f.name,game:$("game").value,matches:[],done:false,preprocessNote});
    }
    renderQueue();$("cameraInput").value="";$("galleryInput").value="";scan();
  };

  window.scan = async function() {
    if(queue.some(x=>!x.done&&x.game!=="pokemon") && typeof originalScan==="function"){
      return originalScan();
    }
    for(let i=0;i<queue.length;i++){
      const x=queue[i]; if(x.done||x.busy)continue;
      const manualSearchVersionAtScanStart=x.manualSearchVersion||0;
      x.busy=true;renderQueue();
      try{
        if(!window.Tesseract)throw Error("OCR library unavailable. Reload the page and try again.");
        status(`Preparing card ${i+1} of ${queue.length}…`);
        x.statusText="Preparing high-resolution card image…";renderQueue();
        const source=await loadImage(x.image);
        status(`Reading card ${i+1}: full-card pass…`);
        x.statusText="Reading full card…";renderQueue();
        const full=await Tesseract.recognize(x.image,"eng",{logger:m=>{if(m.status==="recognizing text")status(`Reading card ${i+1}: ${Math.round(m.progress*100)}%`);}});
        const fullText=full.data.text||"";

        x.statusText="Reading Pokémon name from the top header…";renderQueue();
        const titleImage=cropForOCR(source,{x:.02,y:.018,w:.96,h:.165},4,"gray");
        const title=await Tesseract.recognize(titleImage,"eng",{});
        const titleTextA=title.data.text||"";

        x.statusText="Checking the title with stronger contrast…";renderQueue();
        const titleBinary=cropForOCR(source,{x:.02,y:.018,w:.96,h:.165},4,"binary");
        const title2=await Tesseract.recognize(titleBinary,"eng",{});
        const titleTextB=title2.data.text||"";
        x.titleText=[titleTextA,titleTextB].filter(Boolean).join("\n");

        x.statusText="Reading collector number from the lower-left corner…";renderQueue();
        const numberImage=cropForOCR(source,{x:.015,y:.895,w:.57,h:.095},5,"gray");
        const numberResult=await Tesseract.recognize(numberImage,"eng",{});
        const lowerText=numberResult.data.text||"";
        x.metadata={lowerText,collectorNumber:parseCollectorNumber(lowerText),symbolCrop:""};
        x.text=[x.titleText,fullText,lowerText].filter(Boolean).join("\n");
        x.ocrName=guess(x.titleText)||guess(fullText);
        x.statusText=`OCR finished · name: ${x.ocrName||"not clear"} · number: ${x.metadata.collectorNumber||"not read"}`;
        renderQueue();

        if(x.game==="pokemon"){
          x.statusText="Searching the free Pokémon catalog and checking modern printings…";renderQueue();
          const found=await findPokemonMatches(x.text,x.image,x.metadata||{});
          x.autoPrediction=found[0]||null;x.predictedCardId=x.autoPrediction?.id||"";
          if(!x.manualNameEdited&&(x.manualSearchVersion||0)===manualSearchVersionAtScanStart){
            x.matches=found;
            if(found.length){
              const best=found[0];
              x.statusText=(best.confidence||0)>.82
                ?"Strong image similarity + OCR candidate · confirm exact printing"
                :"Catalog candidates found · compare name, artwork and collector number";
            } else {
              x.statusText="No reliable catalog match · check the OCR fields or enter the card name manually";
            }
          }
        }
        x.done=true;
      } catch(e) {
        x.error=e?.message||String(e);
        if(!x.manualNameEdited)x.statusText="Scan error: "+x.error;
        x.done=true;
      }
      x.busy=false;renderQueue();matches(i);
    }
    status("Recognition finished. Verify every printing before saving.");
  };

  console.info("TCG Vault Pro v13 recognition improvements loaded.");
})();
