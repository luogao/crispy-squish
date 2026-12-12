import {toys, revealLabel} from '../toys.js';
import {coatings} from '../coatings.js';

// Ink printed on cream price tags and natural wood.
const ink = '#422f37';
const berryInk = '#a3354c';
const coral = '#c5495b';
const cream = '#fff9e9';
const teal = '#245c53';
const muted = '#685549';
const shelfInk = '#365849';
const tables = {berry:'#f6e2dd', custard:'#f4ebcf', matcha:'#e0ecdd'};

function rounded(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function label(ctx, text, x, y, size, {color = ink, bold = false, align = 'left', maxWidth} = {}) {
  ctx.fillStyle = color;
  ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (maxWidth) ctx.fillText(text, x, y, maxWidth);
  else ctx.fillText(text, x, y);
}

function imageFit(ctx, image, x, y, w, h) {
  if (!image?.width || !image.height) return;
  const fit = Math.min(w / image.width, h / image.height);
  const iw = image.width * fit, ih = image.height * fit;
  ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

function capsule(ctx, x, y, w, h, r, fill) {
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function dot(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function mark(ctx, id, x, y, size, color = ink) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.9;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (id === 'turn') {
    ctx.moveTo(-9, 0);
    ctx.bezierCurveTo(-9, -6, 1, -9, 7, -4);
    ctx.lineTo(9, -2);
    ctx.moveTo(9, -7);
    ctx.lineTo(9, -2);
    ctx.lineTo(4, -1);
    ctx.moveTo(9, 1);
    ctx.bezierCurveTo(8, 7, -2, 9, -7, 5);
    ctx.lineTo(-9, 3);
    ctx.moveTo(-9, 8);
    ctx.lineTo(-9, 3);
    ctx.lineTo(-4, 2);
  } else if (id === 'reset') {
    ctx.moveTo(-9, -1);
    ctx.lineTo(-2, -5);
    ctx.lineTo(8, -1);
    ctx.lineTo(1, 3);
    ctx.closePath();
    ctx.moveTo(-8, 0);
    ctx.lineTo(-8, 6);
    ctx.lineTo(1, 10);
    ctx.lineTo(8, 6);
    ctx.lineTo(8, -1);
    ctx.moveTo(1, 3);
    ctx.lineTo(1, 9);
    ctx.moveTo(5, -9);
    ctx.lineTo(5, -5);
    ctx.moveTo(3, -7);
    ctx.lineTo(7, -7);
  } else if (id === 'sound') {
    ctx.moveTo(-9, -3);
    ctx.lineTo(-5, -3);
    ctx.lineTo(0, -7);
    ctx.lineTo(0, 7);
    ctx.lineTo(-5, 3);
    ctx.lineTo(-9, 3);
    ctx.closePath();
    ctx.moveTo(3, -4);
    ctx.quadraticCurveTo(7, 0, 3, 4);
    ctx.moveTo(6, -7);
    ctx.quadraticCurveTo(13, 0, 6, 7);
  } else if (id === 'haptic') {
    rounded(ctx, -4, -8, 8, 16, 2.5);
    ctx.moveTo(-8, -5);
    ctx.quadraticCurveTo(-11, 0, -8, 5);
    ctx.moveTo(8, -5);
    ctx.quadraticCurveTo(11, 0, 8, 5);
    ctx.moveTo(-1, 5);
    ctx.lineTo(1, 5);
  } else if (id === 'share') {
    ctx.moveTo(-8, -1);
    ctx.lineTo(-8, 8);
    ctx.lineTo(8, 8);
    ctx.lineTo(8, -1);
    ctx.moveTo(0, 3);
    ctx.lineTo(0, -9);
    ctx.moveTo(-5, -4);
    ctx.lineTo(0, -9);
    ctx.lineTo(5, -4);
  }
  ctx.stroke();
  ctx.restore();
}

function row(ids, x, y, width, height, gap = 2) {
  const size = (width - gap * (ids.length - 1)) / ids.length;
  return ids.map((id, i) => ({id, x:x + i * (size + gap), y, w:size, h:height}));
}

export function hudLayout(info, menu, collection = 'dessert', canShare = false) {
  const w = info.windowWidth, h = info.windowHeight, safe = info.safeArea || {};
  const inset = Math.max(8, Math.min(16, w * .029));
  const safeLeft = safe.left || 0, safeRight = Math.min(w, safe.right || w);
  const width = Math.min(safeRight - safeLeft - inset * 2, h < w ? 760 : 475);
  const left = safeLeft + (safeRight - safeLeft - width) / 2;
  const bottomInset = safe.bottom ? Math.max(0, (info.screenHeight || h) - safe.bottom) : 0;
  const bottom = h - bottomInset - 5;
  const buttonLeft = safeLeft + inset;
  const status = Math.max(safe.top || 0, info.statusBarHeight || 0);
  const buttonSize = h < 520 ? 48 : 54;
  // WeChat's capsule usually sits on the right; only move down if the actual
  // two occupied rectangles overlap, including left-handed/embedded layouts.
  const rightButtonEdge = buttonLeft + buttonSize * (canShare ? 2 : 1) + (canShare ? 5 : 0);
  const capsuleLeft = menu?.left ?? safeRight - 105;
  const header = (rightButtonEdge > capsuleLeft && (menu?.right ?? safeRight) > buttonLeft)
    ? Math.max(status + 4, (menu?.bottom || status + 36) + 4) : status + 4;
  const soundToggle = {id:'sound',x:buttonLeft,y:header,w:buttonSize,h:buttonSize};
  const shareToggle = canShare ? {id:'share',x:buttonLeft+buttonSize+5,y:header,w:buttonSize,h:buttonSize} : null;

  const wide = h < w && width >= 466;
  const shelfWidth = wide ? Math.min(width*.46,284) : width;
  const shelfHeight = wide ? Math.min(h*.28, shelfWidth*.46) : Math.min(shelfWidth*.46,h*.208);
  const shelfX = wide ? left + width - shelfWidth : left;
  const shelfY = wide ? bottom - shelfHeight - 18 : bottom - 44 - 18 - shelfHeight;
  const shelf = {x:shelfX,y:shelfY,w:shelfWidth,h:shelfHeight};
  const controlsWidth = wide ? width - shelfWidth - 7 : width;
  const controlsY = wide ? shelfY+5 : shelfY - 44;
  const choices = row(['dessert','fruit',...coatings.map(c=>c.id)], left+3,controlsY,controlsWidth-6,44);
  const handleWidth = Math.min(96, controlsWidth * .22);
  const wingWidth = (controlsWidth - handleWidth - 8) / 2;
  const bar = row(['turn','reset'],left+2,bottom-44,wingWidth,44);
  const menuToggle = {id:'menu', x:left+4+wingWidth, y:bottom-44, w:handleWidth, h:44};
  bar.push({id:'haptic', x:menuToggle.x+handleWidth+2, y:bottom-44, w:wingWidth, h:44});
  const tray = {id:'panel',x:left,y:Math.min(shelfY,controlsY),w:width,h:bottom-Math.min(shelfY,controlsY)};
  const hintY = tray.y - 16;
  const playArea = {top:header+buttonSize+4,bottom:hintY-19};
  const gaugeH = Math.min(120,Math.max(76,(playArea.bottom-playArea.top)*.31));
  const gauge = {x:safeLeft+inset-1, y:(playArea.top+playArea.bottom-gaugeH)/2,w:24,h:gaugeH};
  const gaugeTrack = {x:gauge.x+6,y:gauge.y+22,w:5,h:gauge.h-31};
  // The top of the maple shelf and its painted label rail are part of the artwork.
  const footY = shelfY + shelfHeight*.72;
  const cards = toys.filter(toy=>toy.collection===collection).map((toy,i) => ({
    id:toy.id,x:shelfX+shelfWidth*(.18+i*.32-.147),y:shelfY+shelfHeight*.18,
    w:shelfWidth*.294,h:shelfHeight*.77
  }));
  return {w,h,left,width,header,soundToggle,shareToggle,menuToggle,playArea,hintY,shelf,footY,gauge,gaugeTrack,tray,
    collections:choices.slice(0,2),coatings:choices.slice(2),cards,bar,
    receipt:{x:shelfX+6,y:shelfY+shelfHeight,w:shelfWidth-12,h:18},
    retry:{id:'retry',x:w/2-58,y:h/2+10,w:116,h:46}};
}

function paper(ctx, image, x, y, w, h) {
  if (image) ctx.drawImage(image,x,y,w,h);
  else capsule(ctx,x,y,w,h,6,cream);
}

// Sample the undecorated paper between the gingham tape and strawberry.
function stock(ctx, tag, x, y, w, h) {
  if (!tag?.width || !tag.height) { capsule(ctx,x,y,w,h,5,cream); return; }
  ctx.save();
  rounded(ctx,x,y,w,h,5); ctx.clip();
  ctx.drawImage(tag,tag.width*.23,0,tag.width*.46,tag.height,x,y,w,h);
  ctx.restore();
}

function topSticker(ctx, b, image, tag, model) {
  const sound = b.id === 'sound', mutedSound = sound && !model.sound;
  const cx = b.x+b.w/2, pressed = model.pressed === b.id ? 2 : 0;
  ctx.save();
  if (mutedSound) ctx.globalAlpha = .66;
  const size = b.h-10;
  if (image) imageFit(ctx,image,cx-size/2,b.y+pressed,size,size);
  else mark(ctx,b.id,cx,b.y+size/2+pressed,size*.56,ink);
  ctx.restore();
  stock(ctx,tag,cx-19,b.y+b.h-16+pressed,38,16);
  label(ctx,sound ? (mutedSound?'声音关':'声音开') : '分享',cx,b.y+b.h-8+pressed,10,
    {bold:true,align:'center',color:mutedSound?muted:ink});
}

// Visible pixel bounds of the alpha thumbnails, in their shared 128px frame.
// Placing the opaque bottom on the shelf prevents short/wide toys from hovering.
const silhouettes = {berry:[7,24,114,80],custard:[7,12,114,104],matcha:[7,17,114,94],
  mandarin:[7,20,114,89],peach:[10,7,108,114],strawberry:[14,7,100,114]};
function shelfItem(ctx, b, toy, selected, pressed, image, tag, layout) {
  const cx = b.x+b.w/2, {footY,shelf} = layout;
  if (image?.width && image.height) {
    const [sx,sy,sw,sh] = silhouettes[toy.id] || [0,0,128,128];
    const scale = Math.min(b.w*.81/sw,(footY-b.y-3)/sh);
    const width = sw*scale, height = sh*scale;
    ctx.drawImage(image,sx*image.width/128,sy*image.height/128,sw*image.width/128,sh*image.height/128,
      cx-width/2,footY-height+(pressed?1:0),width,height);
  }
  const tagW = Math.min(b.w-8,76), tagH = Math.min(24,shelf.h*.16);
  const cy = shelf.y + shelf.h*.87;
  if (selected) capsule(ctx,cx-tagW/2,cy-tagH/2,tagW,tagH,5,shelfInk);
  else stock(ctx,tag,cx-tagW/2,cy-tagH/2,tagW,tagH);
  label(ctx,toy.name,cx,cy,Math.min(12,tagH*.67),
    {align:'center',bold:selected,color:selected?cream:ink,maxWidth:tagW-8});
}

export function createHud(host, redraw) {
  const wx = host.wx;
  let canvas, ctx;
  try {
    canvas = wx.createOffscreenCanvas?.({type: '2d', width: 1, height: 1});
    ctx = canvas?.getContext('2d');
  } catch {
    /* Older clients create an extra canvas directly. */
  }
  if (!ctx) {
    canvas = wx.createCanvas();
    ctx = canvas.getContext('2d');
  }
  if (!ctx) throw new Error('无法创建游戏界面画布');
  const overlay = {canvas, version: 0, background: tables.berry, handBox:null, handShift:0, progressBox:null, remaining:1};
  const images = new Map();
  const reducedMotion = host.reducedMotion ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  let info, menu, layout,
    ratio,
    model,
    hits = [],
    alive = true, guideTimer = null;
  function animateHand() {
    if (!overlay.handBox || model.visible === false || reducedMotion) {
      clearInterval(guideTimer);
      guideTimer = null;
      overlay.handShift = 0;
    } else if (guideTimer === null) {
      const start = Date.now();
      guideTimer = setInterval(() => {
        overlay.handShift = .5 - .5 * Math.cos((Date.now() - start) * .0045);
        redraw();
      }, 100);
    }
  }
  function paint() {
    if (!model || !alive) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(ratio, ratio);
    const toy = toys.find(t => t.id === model.toy);
    overlay.background = tables[toy.id] || toy.light;
    hits = [layout.soundToggle, layout.menuToggle];
    overlay.handBox = overlay.progressBox = null;
    if (model.menuOpen) drawControls(toy);
    drawShelfHandle();
    if (model.mode === 'ready') {
      drawGauge();
      drawHint(toy);
    }
    topSticker(ctx,layout.soundToggle,images.get('speaker'),images.get('tag'),model);
    if (layout.shareToggle && model.mode === 'ready') {
      const b = layout.shareToggle;
      topSticker(ctx,b,images.get('share'),images.get('tag'),model);
      hits.push(b);
      if (model.shareHint) imageFit(ctx,images.get('hand'),b.x+b.w-3,b.y+b.h-16,32,32);
    }
    animateHand();
    if (model.mode === 'error') drawError();
    ctx.restore();
    overlay.version++;
    redraw();
  }
  // Keep a transparent gutter around the sprite so its movement never shifts nearby ink.
  function drawGuideHand() {
    const image = images.get('hand');
    if (!image || model.visible === false) return;
    const {playArea, w, h} = layout;
    const space = playArea.bottom - playArea.top;
    if (space < 44) return;
    const size = Math.min(64, Math.max(46, w * .155), space * .34);
    // Aim at the right cheek so the hand approaches the shell without covering the face.
    const x = w / 2 + Math.min(w, space) * .14, y = (playArea.top + playArea.bottom) / 2 + space * .09;
    imageFit(ctx, image, x, y, size, size);
    overlay.handBox = [(x - 10) / w, (y - 10) / h, (x + size + 10) / w, (y + size + 10) / h];
  }
  function drawGauge() {
    const {gauge:g,gaugeTrack:t,w,h} = layout;
    // A hanging paper ruler. Its rectangle is deliberately absent from hits.
    ctx.save();
    ctx.translate(g.x+g.w,g.y); ctx.rotate(Math.PI/2);
    stock(ctx,images.get('tag'),0,0,g.h,g.w);
    ctx.restore();
    label(ctx,'剥开',g.x+g.w/2,g.y+12,9,{align:'center',bold:true,color:ink});
    ctx.fillStyle='#eadbbd'; ctx.fillRect(t.x,t.y,t.w,t.h);
    ctx.fillStyle='#9c7f68';
    for (let i=0;i<=4;i++) ctx.fillRect(t.x+t.w+2,t.y+t.h*i/4,i%2===0?5:3,1);
    overlay.progressBox=[t.x/w,t.y/h,(t.x+t.w)/w,(t.y+t.h)/h];
  }

  function progressBand(state) {
    if (state.completed || state.percent > 50) return '';
    return state.percent <= 15 ? '剩最后几片，翻面找一找' : '已剥开一半，试着翻面';
  }
  function drawHint(toy) {
    let text, emphasized = false;
    if (model.coatingError) text = model.menuOpen ? model.coatingError : '外壳加载失败，打开货架重试';
    else if (model.menuOpen && model.pendingCoating) text = '正在换壳…';
    else if (model.completed) {
      text = revealLabel(toy);
      emphasized = true;
    } else if (model.guide === 'ready' || model.guide === 'hold') {
      if (model.guide === 'ready') drawGuideHand();
      text = model.guide === 'hold' ? '按住捏捏，直到脆壳裂开' : '点一下捏捏';
      emphasized = true;
    } else if (model.guide === 'wait') return;
    else if (model.menuOpen) {
      let hint = model.percent < 100 ? '按露出的软芯，或换处剥壳' : '双指向内捏 · 长按碎壳';
      if (model.phase === 'soft') hint = '按住轻推，揉出指印';
      else if (model.phase === 'crack') hint = '这里裂开了，继续按住';
      text = hint + ' · 拖空白翻转';
    } else text = progressBand(model);
    if (!text) return;
    const x=layout.left+layout.width/2, y=layout.hintY;
    const size=emphasized ? 14 : 12;
    // Keep the tail prompt between the gingham tape and the berry illustration.
    const prompt = model.completed && toy.id === 'peach';
    const width=Math.min(layout.width-9,text.length*size+(prompt ? 72 : 39));
    paper(ctx,images.get('tag'),x-width/2,y-17,width,34);
    label(ctx,text,x,y+1,size,{align:'center',bold:true,color:emphasized?berryInk:ink,maxWidth:width-25});
  }

  function drawShelfHandle() {
    const b=layout.menuToggle, cx=b.x+b.w/2, down=model.pressed==='menu'?2:0;
    const y=b.y+down;
    paper(ctx,images.get('tag'),b.x-1,y+3,b.w+2,38);
    const dir=model.menuOpen?1:-1;
    ctx.strokeStyle=berryInk; ctx.lineWidth=1.6; ctx.lineCap='round';
    ctx.beginPath(); ctx.moveTo(cx-4,y+13-2*dir); ctx.lineTo(cx,y+13+2*dir);
    ctx.lineTo(cx+4,y+13-2*dir); ctx.stroke();
    label(ctx,model.menuOpen?'收起货架':'逛货架',cx,y+25,12,
      {bold:true,align:'center',color:berryInk,maxWidth:b.w-9});
  }

  function drawControls(toy) {
    const {cards,bar,shelf,receipt,tray,collections,coatings:chips}=layout;
    const ready = model.mode === 'ready';
    const shop = images.get('shelf'), tag = images.get('tag');
    if (shop) ctx.drawImage(shop,shelf.x,shelf.y,shelf.w,shelf.h);
    else {
      ctx.fillStyle='#f4e5c9'; ctx.fillRect(shelf.x,shelf.y,shelf.w,shelf.h);
      ctx.fillStyle='#b78560'; ctx.fillRect(shelf.x,layout.footY,shelf.w,6);
    }
    const first=collections[0], last=collections[collections.length-1];
    stock(ctx,tag,first.x,first.y+6,last.x+last.w-first.x,32);
    for (const b of collections) {
      const active=b.id===model.collection, cy=b.y+22, cx=b.x+b.w/2;
      if (active || model.pressed===b.id) capsule(ctx,b.x+3,cy-12,b.w-6,24,7,active?shelfInk:'#e0dcc8');
      label(ctx,b.id==='fruit'?'水果':'点心',cx,cy,12,{align:'center',color:active?cream:ink,bold:active});
    }
    const firstChip=chips[0], lastChip=chips[chips.length-1];
    stock(ctx,tag,firstChip.x+3,firstChip.y+6,lastChip.x+lastChip.w-firstChip.x-3,32);
    for (const [i,b] of chips.entries()) {
      const active=b.id===model.coating, sample=i===0?images.get(toy.id):images.get('swatches');
      const cy=b.y+22, cx=b.x+b.w/2-16;
      if (active || model.pressed===b.id) capsule(ctx,b.x+5,cy-12,b.w-9,24,6,'#f0dfce');
      dot(ctx,cx,cy,6.5,active?berryInk:'#aa9278');
      dot(ctx,cx,cy,5,i===0?toy.shell:i===1?'#f7d2b2':'#735046');
      if (sample?.width && sample.height) {
        const sw=i===0?sample.width/5:sample.width/2, sx=i===0?(sample.width-sw)/2:(i-1)*sw;
        const sh=i===0?sample.height/5:sample.height, sy=(sample.height-sh)/2;
        ctx.save(); ctx.beginPath(); ctx.arc(cx,cy,5,0,Math.PI*2); ctx.clip();
        ctx.drawImage(sample,sx,sy,sw,sh,cx-5,cy-5,10,10); ctx.restore();
      }
      label(ctx,coatings[i].name,cx+9,cy,11,{bold:active,color:active?berryInk:ink,maxWidth:Math.min(35,b.w-22)});
    }
    for (const b of cards) {
      const item=toys.find(t=>t.id===b.id);
      shelfItem(ctx,b,item,item===toy,model.pressed===item.id,images.get(item.id),tag,layout);
    }
    const cy=receipt.y+receipt.h/2;
    ctx.fillStyle='rgba(255,247,222,.89)'; ctx.fillRect(receipt.x,receipt.y,receipt.w,receipt.h);
    const status=ready?'脆壳 '+model.percent+'%':model.mode==='error'?'加载失败':'正在拆盒…';
    label(ctx,toy.name+' · '+toy.flavor.split(' × ')[1],receipt.x+5,cy,10,{color:ink,maxWidth:receipt.w-117});
    label(ctx,'已捏 '+model.presses+' 次',receipt.x+receipt.w-61,cy,10,{align:'right',color:muted});
    label(ctx,status,receipt.x+receipt.w-5,cy,10,{align:'right',color:berryInk,bold:true});
    const captions={turn:'翻面',reset:'换新',
      haptic:model.canVibrate?(model.haptic?'震动开':'震动关'):'无震动'};
    for (const b of bar) {
      stock(ctx,tag,b.x,b.y+4,b.w,36);
      const haptic = b.id === 'haptic';
      const disabled = haptic ? !model.canVibrate : !ready;
      const cx=b.x+b.w/2, color=disabled?muted:model.pressed===b.id?berryInk:ink;
      if (!disabled && model.pressed===b.id) capsule(ctx,b.x+4,b.y+7,b.w-8,30,5,'#ead6c0');
      mark(ctx,b.id,cx,b.y+15,14,color);
      if (haptic && model.haptic && !disabled) dot(ctx,cx+10,b.y+12,2,coral);
      label(ctx,captions[b.id],cx,b.y+29,10,{color,align:'center',bold:true,maxWidth:b.w-10});
    }
    hits.push(...collections,...chips,...bar,...cards,tray);
  }
  function drawError() {
    const {w,h,retry} = layout;
    capsule(ctx,w/2-103,h/2-39,206,102,24,cream);
    label(ctx,'玩具没能打开',w/2,h/2-13,16,{bold:true,align:'center'});
    capsule(ctx,retry.x,retry.y,retry.w,retry.h,23,model.pressed==='retry'?teal:coral);
    label(ctx,'重新加载',w/2,retry.y+retry.h/2,14,{color:cream,bold:true,align:'center'});
    hits.unshift(retry);
  }

  function resize() {
    info = host.getWindowInfo();
    menu = undefined;
    try {
      menu = wx.getMenuButtonBoundingClientRect?.();
    } catch {
      /* Use safeArea. */
    }
    layout = hudLayout(info, menu, model?.collection, model?.canShare);
    overlay.playArea = layout.playArea;
    ratio = Math.min(Math.max(info.pixelRatio || 1, 1), 2);
    canvas.width = Math.round(layout.w * ratio);
    canvas.height = Math.round(layout.h * ratio);
    paint();
  }
  resize();
  const assets = [
    ['backdrop', 'art/milkbar-portrait.jpg'],
    ['hand', 'art/milk-paw.png'],
    ['speaker','art/sticker-speaker.png'], ['share','art/sticker-share.png'],
    ['tag','art/sticker-tag.png'], ['shelf','art/zakkashelf.png'],
    ['swatches', 'art/shell-swatches.jpg'],
    ...toys.map(toy => [toy.id, 'thumbs/' + toy.id + '.png'])
  ];
  for (const [id, path] of assets) {
    const image = wx.createImage?.();
    if (!image) continue;
    image.onload = () => {
      if (alive) {
        if (id === 'backdrop') overlay.backdrop = image;
        else images.set(id, image);
        paint();
      }
    };
    image.src = path;
  }
  return {
    overlay,
    resize,
    update(next) {
      if (model && Object.keys(next).every((k) => next[k] === model[k])) return;
      if (model?.collection !== next.collection || model?.canShare !== next.canShare) {
        layout = hudLayout(info, menu, next.collection, next.canShare);
      }
      // Update the collapsed menu only when its visible content changes.
      const repaint = !model || model.menuOpen || next.menuOpen || model.pressed !== next.pressed ||
        model.mode !== next.mode || model.canShare !== next.canShare || model.toy !== next.toy || model.coatingError !== next.coatingError ||
        model.guide !== next.guide || model.visible !== next.visible || model.sound !== next.sound ||
        model.completed !== next.completed || model.shareHint !== next.shareHint || progressBand(model) !== progressBand(next);
      overlay.remaining = next.percent / 100;
      model = {...next};
      if (repaint) paint();
    },
    hit(x, y) {
      return hits.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.id;
    },
    dispose() {
      alive = false;
      clearInterval(guideTimer);
      images.clear();
    }
  };
}
