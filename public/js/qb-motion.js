/* Quillbench motion layer (preview). Vanilla JS, no cookies, no storage, no network. */
(function(){
  var d=document,root=d.documentElement;
  try{
    var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var fine=window.matchMedia&&window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    /* below-the-fold only: already-on-screen titles must stay visible from first paint */
    function belowFold(el){
      if(!el||!el.getBoundingClientRect)return false;
      return el.getBoundingClientRect().top>=(window.innerHeight-4);
    }

    /* before/after slider works with or without motion */
    function slider(el){
      var r=el.querySelector("input[type=range]");if(!r)return;
      function set(v){el.style.setProperty("--p",v+"%");}
      r.addEventListener("input",function(){set(r.value);});
      set(r.value);
      if(!reduce&&"IntersectionObserver" in window){
        var done=false,io=new IntersectionObserver(function(es){es.forEach(function(e){
          if(e.isIntersecting&&!done){done=true;io.disconnect();
            var t0=null,from=50;function step(ts){if(!t0)t0=ts;var k=Math.min(1,(ts-t0)/1800);
              var v=from+Math.sin(k*Math.PI*2)*-32*(1-k*.35);if(k>=1)v=50;r.value=Math.round(v);set(v);if(k<1)requestAnimationFrame(step);}
            setTimeout(function(){requestAnimationFrame(step);},350);}
        });},{threshold:.55});io.observe(el);
      }
    }
    [].forEach.call(d.querySelectorAll(".qbm-ba"),slider);

    if(reduce||!("IntersectionObserver" in window)){
      root.classList.add("qbm-done");
      window.__qbm=1;
      return;
    }
    root.classList.add("qbm-on");

    /* split headlines into words (text-only headings, below the fold only; never h1) */
    function split(h){
      if(h.children.length||!h.textContent.trim())return false;
      var words=h.textContent.trim().split(/\s+/),frag=d.createDocumentFragment();
      h.setAttribute("aria-label",h.textContent.trim());
      words.forEach(function(w,i){
        var o=d.createElement("span");o.className="w";o.setAttribute("aria-hidden","true");o.style.setProperty("--i",i);
        var s=d.createElement("span");s.textContent=w;o.appendChild(s);frag.appendChild(o);
        if(i<words.length-1)frag.appendChild(d.createTextNode(" "));
      });
      h.textContent="";h.appendChild(frag);h.classList.add("qbm-split");return true;
    }
    var heads=[].slice.call(d.querySelectorAll("h1,h2"));
    heads.forEach(function(h){
      if(h.tagName==="H1")return;
      if(!belowFold(h))return;
      split(h);
    });

    /* wrap cover images for depth and tilt */
    var covers=[].slice.call(d.querySelectorAll(".hero-sample picture,.samples picture,figure>picture,.covers img,.qb-price-card img"));
    var wrapped=[];
    covers.forEach(function(p){
      if(p.closest(".qbm-ba")||p.closest("nav"))return;
      var img=p.tagName==="IMG"?p:p.querySelector("img");if(!img)return;
      var alt=(img.alt||"")+" "+(img.src||"");if(/headshot/i.test(alt))return;
      var outer=d.createElement("span");outer.className="qbm-cover";
      var book=d.createElement("span");book.className="qbm-book";
      p.parentNode.insertBefore(outer,p);book.appendChild(p);outer.appendChild(book);
      wrapped.push(outer);
    });
    wrapped.forEach(function(o,i){
      if(!o.closest(".hero")&&belowFold(o)){o.classList.add("qbm-lift");var sib=o.closest("figure");var idx=sib&&sib.parentNode?[].indexOf.call(sib.parentNode.children,sib):0;o.style.setProperty("--d",(Math.max(0,idx)%3)*120+"ms");}
      var b=o.querySelector(".qbm-book");
      function move(x,y){var r=b.getBoundingClientRect();var px=(x-r.left)/r.width,py=(y-r.top)/r.height;
        b.style.transform="rotateY("+((px-.5)*16).toFixed(2)+"deg) rotateX("+((.5-py)*12).toFixed(2)+"deg) translateZ(10px)";
        b.style.setProperty("--gx",(px*100).toFixed(1)+"%");b.style.setProperty("--gy",(py*100).toFixed(1)+"%");}
      function reset(){o.classList.remove("tilt");b.style.transform="";}
      if(fine){
        o.addEventListener("pointermove",function(e){o.classList.add("tilt");move(e.clientX,e.clientY);});
        o.addEventListener("pointerleave",reset);
      }else{
        o.addEventListener("touchstart",function(e){var t=e.touches[0];o.classList.add("tilt");move(t.clientX,t.clientY);setTimeout(reset,650);},{passive:true});
      }
    });

    /* block reveals: skip anything already on the first screen, so titles never start hidden */
    var sel="body>p,body>a.btn,body>blockquote,body>ul,body>section,body>div:not(.samples):not(.qbm-ba),body>figure:not(.hero-sample),.hero .copy>*,.hero-follow>*,.box,.qb-price-card,.qb-first-step,section>p,section>ul,.qbm-ba";
    var blocks=[].slice.call(d.querySelectorAll(sel)).filter(function(el){
      if(el.closest("nav")||el.closest(".qbm-cover")||el.matches("script,style,.err,[role=alert],[aria-live],[hidden]")||el.querySelector(".qb-price-card"))return false;
      var cs=getComputedStyle(el);if(cs.transform&&cs.transform!=="none")return false;
      if(el.getClientRects().length===0&&!el.closest(".qb-price-cards"))return false;return true;});
    var last=null,n=0;
    blocks.forEach(function(el){
      if(el.parentNode&&el.parentNode.closest&&el.parentNode.closest(".qbm-r"))return;
      if(!belowFold(el))return;
      var title=el.querySelector&&el.querySelector("h1,h2");
      if(title&&!belowFold(title))return;
      el.classList.add("qbm-r");
      n=(el.parentNode===last)?n+1:0;last=el.parentNode;
      if(el.closest(".qb-price-cards"))el.style.setProperty("--d",Math.min(n,6)*90+"ms");
    });

    var io=new IntersectionObserver(function(es){es.forEach(function(e){
      if(e.isIntersecting){e.target.classList.add("in");io.unobserve(e.target);}});},{rootMargin:"0px 0px -4% 0px",threshold:0});
    d.querySelectorAll(".qbm-r,.qbm-split,.qbm-lift").forEach(function(el){io.observe(el);});

    /* scroll progress and subtle parallax */
    var bar=d.createElement("div");bar.className="qbm-progress";bar.setAttribute("aria-hidden","true");d.body.appendChild(bar);
    var hero=d.querySelector(".hero-sample .qbm-cover"),ticking=false;
    function onScroll(){
      var y=window.scrollY||0,h=root.scrollHeight-window.innerHeight;
      bar.style.transform="scaleX("+(h>0?Math.min(1,y/h):0).toFixed(4)+")";
      if(hero&&y<900)hero.style.transform="translate3d(0,"+(y*-0.08).toFixed(1)+"px,0)";
      ticking=false;
    }
    window.addEventListener("scroll",function(){if(!ticking){ticking=true;requestAnimationFrame(onScroll);}},{passive:true});
    onScroll();

    window.__qbm=1;
  }catch(e){
    root.classList.remove("qbm-on");
    root.classList.add("qbm-done");
  }
})();
