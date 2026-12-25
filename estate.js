(() => {
  const all = selector => Array.from(document.querySelectorAll(selector));
  const one = selector => document.querySelector(selector);
  const header = one('.mast');
  const menu = one('.menu');
  const nav = all('#navigation a');
  const tour = one('#tour');
  const chapters = nav.map(a => one(a.hash));
  const form = one('#request');
  const modal = one('#lightbox');
  const label = n => String(n).padStart(2,'0');
  const view = one('.viewer');
  const shots = [
    [1,'The residence','The villa and the olive trees on the mountain slope.'],
    [50,'Entrance','A timber door opening into the stone entry hall.'],
    [86,'Living room','A corner hearth with low sofas overlooking the lake.'],
    [124,'Kitchen & dining','Timber cabinets and a sculptural stone island beside the dining table.'],
    [169,'Bedroom','Sunlight across a timber wall and white linen.'],
    [204,'Bathroom','Freestanding bath, glass shower and stone vanity.'],
    [252,'Sun terrace','Loungers and the infinity pool viewed through the open doors.'],
    [300,'Infinity pool','The pool facing the villa at the edge of the valley.']
  ];
  const file = (n,uhd=false) => (uhd?'frames-4k/':'frames/')+String(n).padStart(3,'0')+'.webp';
  const dispatch = (event,detail) => document.dispatchEvent(new CustomEvent('villa:'+event,{detail}));

  function toggleMenu(open) {
    header.classList.toggle('open',open);
    menu.setAttribute('aria-expanded',String(open));
    menu.setAttribute('aria-label',open?'Close menu':'Open menu');
  }
  menu.addEventListener('click',()=>toggleMenu(!header.classList.contains('open')));
  document.addEventListener('click',e=>{
    if (!menu.contains(e.target)) toggleMenu(false);
  });
  header.addEventListener('focusout',e=>{
    if (!header.contains(e.relatedTarget)) toggleMenu(false);
  });
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && header.classList.contains('open')) {
      toggleMenu(false);
      menu.focus();
    }
  });
  let currentSection;
  function updateHeader(){
    const rect = tour.getBoundingClientRect();
    const onPage = rect.bottom <= header.offsetHeight+2;
    const away = !onPage && rect.top < -100;
    header.classList.toggle('solid',onPage);
    header.classList.toggle('away',away);
    if (away && header.classList.contains('open')) toggleMenu(false);
    const pos = !onPage ? 0 : one('#enquire').getBoundingClientRect().top <= innerHeight*.35
      ? -1 : chapters.findLastIndex(section=>section.getBoundingClientRect().top <= innerHeight*.35);
    if (currentSection===pos) return;
    currentSection=pos;
    nav.forEach((a,i)=>{
      if (i===pos) a.setAttribute('aria-current','location');
      else a.removeAttribute('aria-current');
    });
  }
  window.addEventListener('scroll',updateHeader,{passive:true});
  window.addEventListener('resize',updateHeader);
  updateHeader();

  function enter(n){
    if (modal.open) modal.close();
    if (location.hash && location.protocol!=='file:') history.replaceState(null,'',location.pathname+location.search);
    dispatch('seek',n);
  }
  for (const control of all('[data-seek]')) {
    control.addEventListener('click',()=>enter(Number(control.dataset.seek)));
  }

  const sectionPhoto = one('.space-photo button');
  const room = sectionPhoto.querySelector('img');
  for (const section of all('details[data-photo]')){
    section.addEventListener('toggle',()=>{
      if (!section.open) return;
      const id = Number(section.dataset.photo);
      const [n,title,alt] = shots[id];
      for (const other of all('.space-list details')) if(other!==section) other.open=false;
      sectionPhoto.dataset.gallery = id;
      sectionPhoto.setAttribute('aria-label','Expand photograph of '+title.toLowerCase());
      room.alt = alt;
      room.srcset = file(n)+' 1920w, '+file(n,true)+' 3840w';
      room.src = file(n);
    });
  }

  let selected = 0;
  let slideRequest = 0;
  const strip=one('.photo-strip');
  const zoomButton=one('.zoom');
  function zoom(active) {
    view.classList.toggle('zoomed',active);
    zoomButton.setAttribute('aria-pressed',String(active));
    zoomButton.setAttribute('aria-label',active?'Zoom out':'Zoom in');
    view.scrollLeft=(view.scrollWidth-view.clientWidth)/2;
    view.scrollTop=(view.scrollHeight-view.clientHeight)/2;
  }
  zoomButton.addEventListener('click',()=>zoom(!view.classList.contains('zoomed')));
  let drag, moved;
  view.addEventListener('pointerdown',e=>{
    moved=false;
    if (!view.classList.contains('zoomed') || e.pointerType==='touch') return;
    view.setPointerCapture(e.pointerId);
    drag=[e.clientX,e.clientY,view.scrollLeft,view.scrollTop];
  });
  view.addEventListener('pointermove',e=>{
    if (!drag) return;
    const dx=e.clientX-drag[0], dy=e.clientY-drag[1];
    if (Math.abs(dx)+Math.abs(dy)>4) moved=true;
    view.scrollTo(drag[2]-dx,drag[3]-dy);
  });
  view.addEventListener('lostpointercapture',()=>{drag=null});
  view.addEventListener('click',()=>{if (!moved) zoom(!view.classList.contains('zoomed'));});
  const thumbs=shots.map(([n,title],i)=>{
    const button=document.createElement('button');
    button.setAttribute('aria-label','Show '+title);
    button.addEventListener('click',()=>showPhoto(i));
    const thumb=new Image();
    thumb.alt='';
    thumb.loading='lazy';
    thumb.src=file(n);
    button.append(thumb);
    strip.append(button);
    return button;
  });
  one('.photo-count').textContent = '('+shots.length+')';
  async function showPhoto(i){
    const token = ++slideRequest;
    zoom(false);
    selected = (i+shots.length)%shots.length;
    thumbs.forEach((el,j)=>el.setAttribute('aria-pressed',String(selected===j)));
    const thumb=thumbs[selected];
    strip.scrollLeft+=thumb.getBoundingClientRect().left-strip.getBoundingClientRect().left+
      (thumb.offsetWidth-strip.clientWidth)/2;
    const [n,title,alt] = shots[selected];
    one('.caption span').textContent=label(selected+1)+' / '+label(shots.length);
    one('.caption strong').textContent=title;
    const image=one('.view-image');
    image.alt=alt;
    image.src=file(n);
    const high=new Image();
    high.src=file(n,true);
    try {
      await high.decode();
      if (modal.open && token===slideRequest) image.src=high.src;
    } catch { /* Keep the ordinary full-width photograph. */ }
  }
  for(const button of all('[data-gallery]')){
    button.addEventListener('click',()=>{
      dispatch('pause');
      modal.showModal();
      showPhoto(Number(button.dataset.gallery));
    });
  }
  one('.close-lightbox').addEventListener('click',()=>modal.close());
  one('.previous').addEventListener('click',()=>showPhoto(selected-1));
  one('.next').addEventListener('click',()=>showPhoto(selected+1));
  one('.enter-scene').addEventListener('click',()=>enter(shots[selected][0]));
  modal.addEventListener('keydown',e=>{
    if (e.key==='ArrowRight' || e.key==='ArrowLeft') {
      e.preventDefault();
      showPhoto(selected+(e.key==='ArrowRight'?1:-1));
    }
  });
  let start;
  view.addEventListener('touchstart',e=>{
    start=e.touches.length===1 && !view.classList.contains('zoomed') ? e.touches[0] : null;
  },{passive:true});
  view.addEventListener('touchend',e=>{
    if (!start) return;
    const dx=e.changedTouches[0].clientX-start.clientX;
    const dy=e.changedTouches[0].clientY-start.clientY;
    if (Math.abs(dx)>46 && Math.abs(dx)>Math.abs(dy)*1.5) showPhoto(selected+(dx<0?1:-1));
    start=null;
  },{passive:true});

  const status=form.querySelector('[role=status]');
  const submit=form.querySelector('button');
  // Use the same address for the direct link and the populated draft.
  // On the preview server, local intake is only a fallback for an unlisted address.
  const recipient=one('#agent-email')?.href;
  const localServer=!recipient && form.dataset.endpoint;
  if(localServer) submit.firstChild.textContent='Submit enquiry ';
  else if(!recipient) status.textContent='Create an email draft to share with your property agent.';
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    if(localServer) {
      submit.disabled=true;
      try {
        const response=await fetch(localServer,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
        if(!response.ok) throw Error('Unavailable');
        form.reset();
        status.textContent='Thank you. Your enquiry has been recorded for Villa Aurea.';
      } catch {
        status.textContent='Your enquiry could not be saved. Please try again.';
      } finally { submit.disabled=false; }
      return;
    }
    const requests={
      'A private viewing':'I’d like to arrange a private viewing of Villa Aurea.',
      'Price and property details':'Could you send me the price and property details for Villa Aurea?',
      'Floor plans':'Could you send me the floor plans for Villa Aurea?'
    };
    const body=['Hello,',requests[data.interest],data.message.trim(),
      'Kind regards,\n'+data.name.trim()+'\n'+data.email].filter(Boolean).join('\n\n').replace(/\r?\n/g,'\r\n');
    const subject='Villa Aurea — '+data.interest;
    const draft=document.createElement('a');
    draft.href=(recipient || 'mailto:')+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
    draft.click();
    status.textContent=recipient?'Review and send the draft in your email app. If it didn’t open, copy the email address on this page.':'Add your agent’s address in your email app and send the draft.';
  });
})();
