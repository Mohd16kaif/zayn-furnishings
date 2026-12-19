import type { Hero3DProduct } from "./hero-3d-types";

const HERO3D_GATE_SCRIPT = `(function(){
  function init(){
    try{
      var root=document.querySelector("[data-hero3d-root]");
      var hero=document.querySelector(".zf-hero");
      var dataEl=document.getElementById("zf-hero3d-data");
      if(!root||!hero||!dataEl) return;
      var products;
      try{ products=JSON.parse(dataEl.textContent||"[]"); }catch(error){ return; }
      if(!Array.isArray(products)||products.length<4) return;
      var stage=root.parentElement;
      var fine=window.matchMedia("(pointer: fine)");
      var wide=window.matchMedia("(min-width: 1024px)");
      var reduce=window.matchMedia("(prefers-reduced-motion: reduce)");
      function eligible(){ return fine.matches && wide.matches && !reduce.matches; }
      if(!eligible()) return;
      var probe=document.createElement("canvas");
      var gl=null;
      try{ gl=probe.getContext("webgl2"); }catch(error){}
      if(!gl) return;
      try{ var lose=gl.getExtension("WEBGL_lose_context"); if(lose) lose.loseContext(); }catch(error){}
      var started=false, inView=false, idle=false, interacted=false, idleScheduled=false, cleaned=false, dispose=null, observer=null, mutation=null;
      function cleanupGate(){
        if(observer){ observer.disconnect(); observer=null; }
        if(mutation){ mutation.disconnect(); mutation=null; }
        window.removeEventListener("pointerdown", onInteract, true);
        window.removeEventListener("keydown", onInteract, true);
        window.removeEventListener("touchstart", onInteract, true);
        if(fine.removeEventListener) fine.removeEventListener("change", onMedia);
        if(wide.removeEventListener) wide.removeEventListener("change", onMedia);
        if(reduce.removeEventListener) reduce.removeEventListener("change", onMedia);
      }
      function abort(){
        if(cleaned) return;
        cleaned=true;
        cleanupGate();
        if(dispose){ try{ dispose(); }catch(error){} dispose=null; }
      }
      function onMedia(){ if(!eligible()) abort(); }
      function scheduleIdle(){
        if(idleScheduled||cleaned||!inView) return;
        idleScheduled=true;
        if(typeof window.requestIdleCallback==="function"){
          window.requestIdleCallback(function(){ idle=true; maybeStart(); }, {timeout:1200});
        } else {
          window.setTimeout(function(){ idle=true; maybeStart(); }, 300);
        }
      }
      function maybeStart(){
        if(started||cleaned) return;
        if(!eligible()){ abort(); return; }
        if(!inView) return;
        if(!(idle||interacted)) return;
        started=true;
        cleanupGate();
        import("/hero-3d.js").then(function(mod){
          if(cleaned) return;
          if(!mod||typeof mod.mountHero3D!=="function") return;
          var api=null;
          try{
            api=mod.mountHero3D({
              root:root,
              hero:hero,
              products:products,
              onReady:function(){ if(stage&&!cleaned) stage.setAttribute("data-hero3d-ready","1"); }
            });
          }catch(error){ api=null; }
          if(typeof api!=="function") return;
          dispose=api;
          mutation=new MutationObserver(function(){
            if(!root.isConnected||!hero.isConnected){
              abort();
              if(stage) stage.removeAttribute("data-hero3d-ready");
            }
          });
          if(document.body) mutation.observe(document.body,{childList:true,subtree:true});
        }).catch(function(){});
      }
      function onInteract(){ interacted=true; maybeStart(); }
      window.addEventListener("pointerdown", onInteract, true);
      window.addEventListener("keydown", onInteract, true);
      window.addEventListener("touchstart", onInteract, true);
      if(fine.addEventListener) fine.addEventListener("change", onMedia);
      if(wide.addEventListener) wide.addEventListener("change", onMedia);
      if(reduce.addEventListener) reduce.addEventListener("change", onMedia);
      if("IntersectionObserver" in window){
        observer=new IntersectionObserver(function(entries){
          for(var i=0;i<entries.length;i++){
            if(entries[i].target===hero){
              inView=entries[i].isIntersecting;
              if(inView) scheduleIdle();
            }
          }
          maybeStart();
        },{threshold:0.04});
        observer.observe(hero);
      } else {
        inView=true;
        scheduleIdle();
      }
      maybeStart();
    }catch(error){}
  }
  if(document.readyState==="loading"){
    document.addEventListener("DOMContentLoaded",init,{once:true});
  } else {
    init();
  }
})();`;

export function HeroEnhancement({ products }: { products: Hero3DProduct[] }) {
  if (products.length < 4) return null;
  const cards = products.slice(0, 4);

  return (
    <>
      <div className="zf-hero-3d" data-hero3d-root aria-hidden="true" />
      <div className="zf-hero-css" aria-hidden="true">
        {cards.map((product) => (
          <div className="zf-hero-css__card" key={product.slug}>
            <img
              src={product.imageUrl}
              alt=""
              width={product.width}
              height={product.height}
              loading="lazy"
              decoding="async"
            />
          </div>
        ))}
      </div>
    </>
  );
}

export function HeroEnhancementScripts({
  products,
}: {
  products: Hero3DProduct[];
}) {
  if (products.length < 4) return null;
  const safeJson = JSON.stringify(products).replace(/</g, "\\u003c");

  return (
    <>
      <script
        type="application/json"
        id="zf-hero3d-data"
        dangerouslySetInnerHTML={{ __html: safeJson }}
      />
      <script dangerouslySetInnerHTML={{ __html: HERO3D_GATE_SCRIPT }} />
    </>
  );
}
