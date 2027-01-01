// HTML 檢視器：在 sandbox iframe 內，收到父頁送來的 HTML 後整頁寫入。
// sandbox 來源下 localStorage 會丟例外，這裡先換成記憶體版，讓頁面的「記住設定」不會讓程式中斷。
'use strict';
(function () {
  // 不在 sandbox 裡（有真實來源）就不收內容：別的網站直接嵌這一頁時，不能借這個網址執行程式
  if (self.origin !== 'null') return;
  const HOME = new URL(location.href).origin;   // 這個檔的網址來源，就是 App 的來源：只收它送的，也只回給它
  const SHIM = '<script>(function(){function s(){var m=new Map();return{get length(){return m.size},key:function(i){return Array.from(m.keys())[i]||null},getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(String(k))},clear:function(){m.clear()}}}'
    + 'try{window.localStorage.getItem("x")}catch(e){try{Object.defineProperty(window,"localStorage",{value:s(),configurable:true})}catch(e2){}}'
    + 'try{window.sessionStorage.getItem("x")}catch(e){try{Object.defineProperty(window,"sessionStorage",{value:s(),configurable:true})}catch(e2){}}})();<\/script>';
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent || ev.origin !== HOME || !ev.data || ev.data.type !== 'om-html') return;
    let html = String(ev.data.html);
    // 明暗：App 選了淺色或深色就預先寫進頁面讀的設定（om-docs:theme）；連結：不是頁內 # 的一律交給 App 處理
    // （這個框沒有 allow-same-origin，自己開不了 repo 裡的其他檔，外部網址也不該在框裡打開）
    const T = ev.data.theme === 'light' || ev.data.theme === 'dark' ? ev.data.theme : '';
    const Y = Math.round(Number(ev.data.y)) || 0, SH = Math.round(Number(ev.data.sh)) || 0;
    const LINKS = '<script>(function(){' + (T ? 'try{localStorage.setItem("om-docs:theme","' + T + '")}catch(e){}' : '')
      + 'document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;'
      + 'var h=a.getAttribute("href");if(!h||/^javascript:/i.test(h))return;'
      // 頁內 #：瀏覽器預設的跳轉會連 App 外層一起捲，改成只捲框裡（扣掉頁面設的 scroll-margin-top）
      + 'if(h.charAt(0)==="#"){var id=h.slice(1);try{id=decodeURIComponent(id)}catch(x){}'
      + 'var el=id?(document.getElementById(id)||document.getElementsByName(id)[0]):null;if(id&&!el)return;e.preventDefault();'
      + 'var m=el?parseFloat(getComputedStyle(el).scrollMarginTop)||0:0;window.scrollTo(0,el?el.getBoundingClientRect().top+window.scrollY-m:0);return;}'
      + 'e.preventDefault();parent.postMessage({type:"om-link",href:h},' + JSON.stringify(HOME) + ');},true);'
      // 回到頂端：框裡捲到哪回報給 App（每個畫格至多一次），App 的「回到頂端」按下去時叫這裡捲回最上面
      + 'var pend=0;function rep(){pend=0;parent.postMessage({type:"om-scroll",y:window.scrollY,vh:window.innerHeight,sh:document.documentElement.scrollHeight},' + JSON.stringify(HOME) + ')}'
      + 'window.addEventListener("scroll",function(){if(!pend){pend=1;requestAnimationFrame(rep)}},{passive:true});'
      + 'window.addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.type==="om-top")window.scrollTo(0,0)});'
      // 打開時的位置：網址帶 # 就到那個錨點（頁面自己已經捲到的不再動）；上一頁回來則捲回離開時的位置（版面一樣高才還原）
      + 'window.addEventListener("load",function(){setTimeout(function(){var id=location.hash.slice(1);try{id=decodeURIComponent(id)}catch(x){}'
      + 'var el=id?document.getElementById(id):null;if(el){var t=el.getBoundingClientRect().top;if(t<-4||t>window.innerHeight/2)window.scrollTo(0,t+window.scrollY-(parseFloat(getComputedStyle(el).scrollMarginTop)||0));}'
      + 'else if(' + Y + '&&document.documentElement.scrollHeight===' + SH + ')window.scrollTo(0,' + Y + ');},0)});'
      + '})();<\/script>';
    // shim 插在 <head> 最前面，讓頁面自己的腳本執行前就生效
    if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => m + SHIM + LINKS);
    else html = SHIM + LINKS + html;
    document.open();
    document.write(html);
    document.close();
  });
})();
