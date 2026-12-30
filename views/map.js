// Web Mercator. Only the tile indices, never the employee or exact coordinates,
// are requested from the tile server.
class MarkMap extends HTMLElement {
  connectedCallback() {
    this.zoom=12;
    this.lat=Number(this.dataset.lat);
    this.lon=Number(this.dataset.lon);
    this.innerHTML=`<div class="geo-main"></div><div class="geo-mini"></div>
      <span class="geo-label">${this.lat.toFixed(5)}, ${this.lon.toFixed(5)}</span>
      <div class="geo-controls"><button type="button" aria-label="Acercar mapa">+</button><button type="button" aria-label="Alejar mapa">−</button></div>
      <a class="geo-open" href="https://www.openstreetmap.org/?mlat=${this.lat}&amp;mlon=${this.lon}#map=17/${this.lat}/${this.lon}" target="_blank" rel="noopener noreferrer">Ampliar ↗</a>
      <a class="geo-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>`;
    this.main=this.querySelector('.geo-main');
    this.mini=this.querySelector('.geo-mini');
    const [plus,minus]=this.querySelectorAll('button');
    const change=step=>{
      this.zoom+=step;
      plus.disabled=this.zoom>=18;
      minus.disabled=this.zoom<=7;
      this.draw(this.main,this.zoom);
    };
    plus.onclick=()=>change(1);
    minus.onclick=()=>change(-1);
    if (!window.IntersectionObserver || !window.ResizeObserver) return;
    this.resize=new ResizeObserver(()=>{
      this.draw(this.main,this.zoom);
      this.draw(this.mini,6);
    });
    this.visibility=new IntersectionObserver(([entry])=>{
      if(entry.isIntersecting) this.resize.observe(this);
      else this.resize.disconnect();
    });
    this.visibility.observe(this);
  }
  disconnectedCallback(){
    this.visibility?.disconnect();
    this.resize?.disconnect();
  }
  draw(layer,z){
    const w=layer.clientWidth,h=layer.clientHeight;
    if(!w || !h) return;
    const key=[w,h,z].join('/');
    if(layer.dataset.key===key) return;
    layer.dataset.key=key;
    layer.replaceChildren();
    const n=2**z;
    const x0=Math.round((this.lon+180)/360*n*256-w/2);
    const y0=Math.round((1-Math.asinh(Math.tan(this.lat*Math.PI/180))/Math.PI)*128*n-h/2);
    for(let y=Math.max(0,Math.floor(y0/256));y<Math.min(n,(y0+h)/256);y++){
      for(let x=Math.floor(x0/256);x<(x0+w)/256;x++){
        const img=new Image();
        img.alt='';
        img.style.left=(x*256-x0)+'px';
        img.style.top=(y*256-y0)+'px';
        img.onerror=()=>{
          if(img.parentNode!==layer) return;
          layer.textContent='Mapa no disponible';
          layer.classList.add('geo-failed');
        };
        layer.classList.remove('geo-failed');
        img.referrerPolicy='strict-origin-when-cross-origin';
        img.src='https://tile.openstreetmap.org/'+z+'/'+((x+n)%n)+'/'+y+'.png';
        layer.append(img);
      }
    }
  }
}
customElements.define('mark-map',MarkMap);
