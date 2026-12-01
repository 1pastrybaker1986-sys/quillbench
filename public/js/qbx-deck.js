/* Quillbench one-screen deck (preview r5). Vanilla JS. No cookies, no storage, no network. */
(function(){
  var d=document,root=d.documentElement;
  var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function sliders(){
    [].forEach.call(d.querySelectorAll(".qbm-ba"),function(el){
      var r=el.querySelector("input[type=range]");if(!r||r.__qb)return;r.__qb=1;
      function set(v){var f=el.querySelector(".qbm-ba-frame")||el;f.style.setProperty("--p",v+"%");}
      r.addEventListener("input",function(){set(r.value);});set(r.value);
      el.__wiggle=function(){
        if(reduce||el.__done)return;el.__done=1;var t0=null;
        function step(ts){if(!t0)t0=ts;var k=Math.min(1,(ts-t0)/1800);var v=50+Math.sin(k*Math.PI*2)*-32*(1-k*.35);if(k>=1)v=50;r.value=Math.round(v);set(v);if(k<1)requestAnimationFrame(step);}
        setTimeout(function(){requestAnimationFrame(step);},500);
      };
    });
  }
  try{
    sliders();
    var deck=d.getElementById("qbx");
    if(!root.classList.contains("qbx-on")||!deck){window.__qbx=1;return;}
    var track=deck.querySelector(".qbx-track"),panels=[].slice.call(deck.querySelectorAll(".qbx-p")),
        tabs=[].slice.call(deck.querySelectorAll(".qbx-tabs button")),segs=[].slice.call(deck.querySelectorAll(".qbx-progress span")),
        prev=deck.querySelector(".qbx-prev"),next=deck.querySelector(".qbx-next"),view=deck.querySelector(".qbx-view"),cur=0;
    deck.querySelector(".qbx-tabs").setAttribute("role","tablist");
    tabs.forEach(function(t,k){t.setAttribute("role","tab");t.id="qbx-t"+(k+1);t.setAttribute("aria-controls",panels[k].id);});
    panels.forEach(function(p,k){p.setAttribute("role","tabpanel");p.setAttribute("aria-labelledby","qbx-t"+(k+1));});
    function go(i,focusTab,fromLoad){
      i=Math.max(0,Math.min(panels.length-1,i));
      var changed=i!==cur;cur=i;
      track.style.transform="translate3d("+(-100*i)+"%,0,0)";
      panels.forEach(function(p,k){
        var on=k===i;p.classList.toggle("is-on",on);p.setAttribute("aria-hidden",on?"false":"true");
        if(on){p.removeAttribute("inert");}else{p.setAttribute("inert","");p.classList.remove("is-enter");}
        if(on&&changed&&!fromLoad&&!reduce){p.classList.remove("is-enter");void p.offsetWidth;p.classList.add("is-enter");}
      });
      tabs.forEach(function(t,k){t.setAttribute("aria-selected",k===i?"true":"false");t.tabIndex=k===i?0:-1;});
      segs.forEach(function(s,k){s.classList.toggle("done",k<=i);});
      prev.disabled=i===0;next.disabled=i===panels.length-1;
      if(focusTab)tabs[i].focus();
      var id=panels[i].id;
      if(history.replaceState)history.replaceState(null,"",i===0?location.pathname+location.search:"#"+id);
      if(i===0){var ba=panels[0].querySelector(".qbm-ba");if(ba&&ba.__wiggle)ba.__wiggle();}
    }
    tabs.forEach(function(t,k){t.addEventListener("click",function(){go(k);});});
    prev.addEventListener("click",function(){go(cur-1);});
    next.addEventListener("click",function(){go(cur+1);});
    d.querySelector(".qbx-tabs").addEventListener("keydown",function(e){
      if(e.key==="ArrowRight"){e.preventDefault();go(cur+1,true);}else if(e.key==="ArrowLeft"){e.preventDefault();go(cur-1,true);}
      else if(e.key==="Home"){e.preventDefault();go(0,true);}else if(e.key==="End"){e.preventDefault();go(panels.length-1,true);}
    });
    d.addEventListener("keydown",function(e){
      if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey)return;
      var t=e.target;if(t&&(t.closest&&(t.closest("input,textarea,select,.qbx-tabs,.qb-site-nav.qb-open"))))return;
      if(e.key==="ArrowRight"||e.key==="PageDown"||e.key==="ArrowDown"){e.preventDefault();go(cur+1);}
      else if(e.key==="ArrowLeft"||e.key==="PageUp"||e.key==="ArrowUp"){e.preventDefault();go(cur-1);}
      else if(/^[1-6]$/.test(e.key)){go(+e.key-1);}
    });
    /* swipe (stories style). Never starts on the compare slider. */
    var sx=0,sy=0,st=0,on=false;
    view.addEventListener("pointerdown",function(e){if(e.target.closest("input[type=range],.qbx-cards"))return;on=true;sx=e.clientX;sy=e.clientY;st=Date.now();},{passive:true});
    view.addEventListener("pointerup",function(e){if(!on)return;on=false;var dx=e.clientX-sx,dy=e.clientY-sy;
      if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.2&&Date.now()-st<900){go(cur+(dx<0?1:-1));}
      else if(Math.abs(dy)>60&&Math.abs(dy)>Math.abs(dx)*1.5&&Date.now()-st<900&&e.pointerType!=="mouse"){go(cur+(dy<0?1:-1));}},{passive:true});
    view.addEventListener("pointercancel",function(){on=false;});
    /* wheel / trackpad: one screen per gesture */
    var lock=0;
    view.addEventListener("wheel",function(e){
      var dl=Math.abs(e.deltaY)>Math.abs(e.deltaX)?e.deltaY:e.deltaX;if(Math.abs(dl)<18)return;e.preventDefault();
      var now=Date.now();if(now<lock)return;lock=now+700;go(cur+(dl>0?1:-1));
    },{passive:false});
    /* segmented toggles: how it works, price, about */
    [].forEach.call(deck.querySelectorAll(".qbx-seg"),function(seg){
      var bs=[].slice.call(seg.querySelectorAll("button")),scope=seg.parentNode,key=bs[0].dataset.flow?"flow":(bs[0].dataset.plan?"plan":"about");
      bs.forEach(function(b){b.addEventListener("click",function(){
        var v=b.dataset[key];bs.forEach(function(x){var o=x===b;x.classList.toggle("on",o);x.setAttribute("aria-pressed",o?"true":"false");});
        if(key==="flow"){[].forEach.call(scope.querySelectorAll("ol[data-flow]"),function(o){
          var show=o.dataset.flow===v;o.classList.toggle("on",show);
          if(show&&!reduce){[].forEach.call(o.children,function(li,k){li.style.animation="none";void li.offsetWidth;li.style.animation="qbx-pop .4s var(--qbm-ease,ease) "+(k*.08)+"s both";});}
        });}
        else if(key==="about"){[].forEach.call(scope.querySelectorAll(".qbx-ab"),function(a){a.classList.toggle("on",a.dataset.about===v);});}
        else{[].forEach.call(scope.querySelectorAll(".qbx-plan"),function(p){p.classList.toggle("on",p.dataset.plan===v);});}
      });});
    });
    /* panel 3: story card stack */
    var cards=[].slice.call(deck.querySelectorAll(".qbx-card")),dots=[].slice.call(deck.querySelectorAll(".qbx-cdots i")),ci=0;
    function cardsTo(i){ci=(i+cards.length)%cards.length;
      cards.forEach(function(c,k){var o=(k-ci+cards.length)%cards.length;c.style.setProperty("--o",Math.min(o,3));c.classList.toggle("is-top",o===0);c.setAttribute("aria-hidden",o===0?"false":"true");
        c.querySelectorAll("a").forEach(function(a){a.tabIndex=o===0?0:-1;});});
      dots.forEach(function(x,k){x.classList.toggle("on",k===ci);});}
    cardsTo(0);
    deck.querySelector(".qbx-cnext").addEventListener("click",function(){cardsTo(ci+1);});
    deck.querySelector(".qbx-cprev").addEventListener("click",function(){cardsTo(ci-1);});
    var box=deck.querySelector(".qbx-cards"),cx=0,cy=0,cdown=false;
    box.addEventListener("pointerdown",function(e){cdown=true;cx=e.clientX;cy=e.clientY;},{passive:true});
    box.addEventListener("pointerup",function(e){if(!cdown)return;cdown=false;var dx=e.clientX-cx,dy=e.clientY-cy;
      if(e.target.closest("a"))return;
      if(Math.abs(dx)<10&&Math.abs(dy)<10){cardsTo(ci+1);}else if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)){cardsTo(ci+(dx<0?1:-1));}},{passive:true});
    /* start on the screen in the link, if any */
    var start=0,h=(location.hash||"").slice(1);
    panels.forEach(function(p,k){if(p.id===h)start=k;});
    cur=start;go(start,false,true);
    window.addEventListener("hashchange",function(){var h=(location.hash||"").slice(1);panels.forEach(function(p,k){if(p.id===h)go(k);});});
    window.__qbx=1;
  }catch(err){
    root.classList.remove("qbx-on");
    try{
      [].forEach.call(d.querySelectorAll(".qbx-p"),function(p){p.removeAttribute("inert");p.removeAttribute("aria-hidden");p.removeAttribute("role");p.removeAttribute("aria-labelledby");p.classList.remove("is-on","is-enter");});
      [].forEach.call(d.querySelectorAll(".qbx-card"),function(c){c.removeAttribute("aria-hidden");c.style.removeProperty("--o");});
      [].forEach.call(d.querySelectorAll(".qbx-card a"),function(a){a.removeAttribute("tabindex");});
      var tr=d.querySelector(".qbx-track");if(tr)tr.style.transform="";
    }catch(e2){}
    window.__qbx=1;
  }
})();
