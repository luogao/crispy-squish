import {toys} from '../toys.js';

const ink = '#583f38';
const shades = {
  berry: {table: '#fbe2db', top: '#fff2ea', face: '#f9c3cb', edge: '#df99a6', side: '#be7d89', text: '#773e51'},
  custard: {table: '#faebd3', top: '#fff5db', face: '#f4d39d', edge: '#d5a263', side: '#ba894e', text: '#774f2e'},
  matcha: {table: '#e9efd9', top: '#f4f7e2', face: '#cedcaf', edge: '#a3b88c', side: '#839a70', text: '#4d6341'}
};
const biscuit = {top: '#fff8e9', face: '#f6dfc5', edge: '#e2bd9e', side: '#c99d81', text: ink};
const quiet = {top: '#eaded4', face: '#dbcdc1', edge: '#c3b2a7', side: '#ae9a8d', text: '#76665e'};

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
function fill(ctx, color) {
  ctx.fillStyle = color;
  ctx.fill();
}
function pill(ctx, x, y, w, h, r, color) {
  rounded(ctx, x, y, w, h, r);
  fill(ctx, color);
}
function dot(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  fill(ctx, color);
}
function oval(ctx, x, y, rx, ry, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  dot(ctx, 0, 0, 1, color);
  ctx.restore();
}
function glint(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + 1, y - 1, x + size, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
  ctx.quadraticCurveTo(x - 1, y + 1, x - size, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
  fill(ctx, color);
}
function gradient(ctx, x, y, w, h, stops) {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  stops.forEach(([at, color]) => g.addColorStop(at, color));
  return g;
}
function label(ctx, text, x, y, size, color = ink, bold = false, align = 'left') {
  ctx.fillStyle = color;
  ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

// The face moves toward its fixed base when touched. The top-left reflection and
// the shadow beneath the overhang give controls the same light direction as the toy.
function candy(ctx, b, p, r, {pressed = false, lift = 0, depth = 4} = {}) {
  const {x, w, h} = b,
    y = b.y - lift + (pressed ? depth - 1 : 0);
  const baseY = b.y + depth,
    faceH = h - depth;
  ctx.save();
  ctx.shadowColor = 'rgba(112,67,48,.19)';
  ctx.shadowBlur = pressed ? 2 : 5 + lift;
  ctx.shadowOffsetY = pressed ? 1 : 3;
  pill(ctx, x + 1, baseY - 1, w - 1, faceH, r, p.side);
  ctx.restore();
  pill(ctx, x, b.y + depth - lift * 0.2, w, faceH, r, p.side);
  pill(ctx, x, y + 2, w, faceH, r, p.edge);
  pill(
    ctx,
    x,
    y,
    w,
    faceH,
    r,
    gradient(ctx, x, y, Math.min(4, w * 0.04), faceH, [
      [0, p.top],
      [0.44, p.face],
      [1, p.edge]
    ])
  );
  rounded(ctx, x + 0.6, y + 0.6, w - 1.2, faceH - 1.2, r - 0.5);
  ctx.strokeStyle = 'rgba(128,82,62,.15)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,246,.8)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 5, y + r - 2);
  ctx.quadraticCurveTo(x + 7, y + 3, x + r + 3, y + 3);
  ctx.lineTo(x + Math.min(w * 0.4, r + 18), y + 3);
  ctx.stroke();
  return y;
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
  } else if (id === 'shell') {
    ctx.moveTo(-8, 4);
    ctx.bezierCurveTo(-12, -3, -5, -8, -1, -6);
    ctx.bezierCurveTo(4, -11, 11, -4, 8, 3);
    ctx.quadraticCurveTo(3, 10, -5, 7);
    ctx.quadraticCurveTo(-7, 6, -8, 4);
    ctx.moveTo(1, -5);
    ctx.lineTo(-1, -1);
    ctx.lineTo(2, 0);
    ctx.lineTo(0, 4);
  }
  ctx.stroke();
  ctx.restore();
}

export function hudLayout(info, menu) {
  const w = info.windowWidth,
    h = info.windowHeight,
    safe = info.safeArea || {};
  const pad = Math.max(11, Math.min(22, w * 0.037));
  const left = (safe.left || 0) + pad,
    width = Math.min(w, safe.right || w) - pad - left;
  // Some WeChat tool/device pairs omit the capsule or report it in status-bar coordinates.
  const statusBarBottom = Math.max(safe.top || 0, info.statusBarHeight || 0);
  const header = Math.max(statusBarBottom + 44, (menu?.bottom || 0) + 6);
  // A game embedded below system chrome can have a shorter window, while
  // safeArea.bottom is still measured from the top of the physical screen.
  const bottomInset = safe.bottom ? Math.max(0, (info.screenHeight || h) - safe.bottom) : 0;
  const bottom = Math.min(h - bottomInset, safe.bottom || h) - 9;
  const cardsY = bottom - 64,
    barY = cardsY - 55;
  const inner = 8,
    gap = 6,
    rowW = width - inner * 2;
  const row = (ids, y, height) =>
    ids.map((id, i) => {
      const size = (rowW - gap * (ids.length - 1)) / ids.length;
      return {id, x: left + inner + i * (size + gap), y, w: size, h: height};
    });
  return {
    w,
    h,
    left,
    width,
    header,
    hintY: barY - 19,
    tray: {x: left, y: barY - 8, w: width, h: bottom - barY + 11},
    cards: row(
      toys.map((t) => t.id),
      cardsY,
      59
    ),
    bar: row(['turn', 'reset', 'sound', 'haptic'], barY, 46),
    retry: {id: 'retry', x: w / 2 - 58, y: h / 2 + 10, w: 116, h: 46}
  };
}

function margins(ctx, layout, p) {
  const {w, header, bar} = layout;
  // Keep all desk grain in the margins outside the touchable silhouette.
  const top = header + 65,
    bottom = bar[0].y - 33;
  for (let i = 0, y = top + 15; y < bottom; y += 19, i++) {
    const x = i % 2 === 0 ? 7 : 12;
    dot(ctx, x, y, 1, p.edge);
    dot(ctx, w - x, bottom - (y - top), 0.9, p.edge);
  }
  if (bottom - top > 130) {
    glint(ctx, 18, top + (bottom - top) * 0.28, 4, p.edge);
    glint(ctx, w - 17, top + (bottom - top) * 0.7, 3, p.edge);
  }
}

function headerPiece(ctx, l, toy, state, p) {
  const meterW = Math.max(91, Math.min(119, l.width * 0.32));
  const name = {x: l.left, y: l.header, w: l.width - meterW - 8, h: 56};
  const meter = {x: name.x + name.w + 8, y: l.header + 3, w: meterW, h: 51};
  candy(ctx, name, p, 19);
  const stampX = name.x + 23,
    stampY = name.y + 25;
  dot(ctx, stampX + 1, stampY + 2, 13, p.edge);
  dot(
    ctx,
    stampX,
    stampY,
    13,
    gradient(ctx, stampX - 9, stampY - 12, 12, 24, [
      [0, '#fff8ec'],
      [1, p.face]
    ])
  );
  mark(ctx, 'shell', stampX, stampY, 19, p.text);
  label(ctx, '脆皮捏捏', name.x + 44, name.y + 19, name.w < 190 ? 18 : 20, p.text, true);
  label(ctx, toy.name + ' · ' + toy.flavor.split(' × ')[1], name.x + 44, name.y + 38, name.w < 190 ? 9 : 11, p.text);
  candy(ctx, meter, biscuit, 17, {depth: 3});
  const mx = meter.x + 11,
    my = meter.y + 14;
  const status =
    state.mode === 'ready' ? '脆壳 ' + state.percent + '%' : state.mode === 'error' ? '加载失败' : '正在拆盒…';
  label(ctx, status, mx, my, 11, ink, true);
  pill(ctx, mx, my + 9, meter.w - 22, 5, 3, '#cfaa91');
  if (state.percent > 0) pill(ctx, mx + 0.7, my + 9.5, ((meter.w - 23) * state.percent) / 100, 3.7, 2, p.side);
  label(ctx, '已捏 ' + state.presses + ' 次', mx, my + 23, 10, '#795f52');
}

function shelfCard(ctx, b, toy, selected, pressed, image) {
  const p = shades[toy.id],
    lift = selected ? 3 : 0;
  const y = candy(ctx, b, selected ? p : biscuit, 13, {lift, pressed, depth: 4});
  const cx = b.x + b.w / 2;
  // A pleated paper cup and contact shadow seat each real Blender thumbnail in its own slot.
  const w = Math.min(57, b.w - 22),
    rimY = y + 29;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, rimY);
  ctx.lineTo(cx - w * 0.39, rimY + 9);
  ctx.quadraticCurveTo(cx, rimY + 13, cx + w * 0.39, rimY + 9);
  ctx.lineTo(cx + w / 2, rimY);
  ctx.closePath();
  fill(
    ctx,
    gradient(ctx, cx - w / 2, rimY, w, 8, [
      [0, p.edge],
      [0.45, p.top],
      [1, p.edge]
    ])
  );
  ctx.lineWidth = 1;
  ctx.strokeStyle = p.edge;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(cx + (i * w) / 6, rimY + 1);
    ctx.lineTo(cx + (i * w) / 7, rimY + 9);
    ctx.stroke();
  }
  oval(ctx, cx, rimY, w / 2, 4, p.edge);
  oval(ctx, cx, rimY - 1, w * 0.44, 2.7, p.face);
  oval(ctx, cx, rimY, 17, 3, 'rgba(97,65,45,.17)');
  if (image) ctx.drawImage(image, cx - 19, y - 4, 38, 38);
  else {
    oval(ctx, cx, rimY - 7, 13, 10, p.face);
    oval(ctx, cx - 4, rimY - 11, 4, 2, p.top);
  }
  label(ctx, toy.name, cx, y + 47, b.w < 98 ? 11 : 12, p.text, selected, 'center');
  if (selected) {
    ctx.strokeStyle = p.side;
    ctx.lineWidth = 1.4;
    rounded(ctx, b.x + 1, y + 0.7, b.w - 2, b.h - 5.4, 12.2);
    ctx.stroke();
    dot(ctx, b.x + b.w - 10, y + 10, 5.2, p.side);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#fff9ef';
    ctx.beginPath();
    ctx.moveTo(b.x + b.w - 12.5, y + 10);
    ctx.lineTo(b.x + b.w - 10.8, y + 11.6);
    ctx.lineTo(b.x + b.w - 7.7, y + 8.7);
    ctx.stroke();
  }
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
  const overlay = {canvas, version: 0, background: shades.berry.table};
  const images = new Map();
  let layout,
    ratio,
    model,
    hits = [],
    alive = true;
  function paint() {
    if (!model || !alive) return;
    const {w, h, hintY, cards, bar, retry, tray} = layout;
    const toy = toys.find((t) => t.id === model.toy),
      p = shades[toy.id],
      ready = model.mode === 'ready';
    overlay.background = p.table;
    ctx.save();
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, w, h);
    margins(ctx, layout, p);
    headerPiece(ctx, layout, toy, model, p);
    if (ready) {
      const hint = model.percent === 0 ? '揉软芯留指印' : model.percent < 100 ? '换处捏脆壳' : '按住捏脆壳';
      label(ctx, hint + '  ·  拖空白翻转', w / 2, hintY - 1, 12, '#725a50', false, 'center');
    }
    candy(ctx, tray, biscuit, 21, {depth: 5});
    const captions = {
      turn: '翻面',
      reset: '换新',
      sound: model.sound ? '声音开' : '声音关',
      haptic: model.canVibrate ? (model.haptic ? '震动开' : '震动关') : '无震动'
    };
    for (const b of bar) {
      const toggle = b.id === 'sound' || b.id === 'haptic';
      const disabled = (b.id === 'haptic' && !model.canVibrate) || (!toggle && !ready);
      const off = toggle && !model[b.id],
        palette = disabled || off ? quiet : toggle ? p : biscuit;
      const y = candy(ctx, b, palette, 13, {pressed: model.pressed === b.id && !disabled, depth: 4});
      const cx = b.x + b.w / 2;
      mark(ctx, b.id, cx, y + 14, 18, palette.text);
      label(ctx, captions[b.id], cx, y + 33, 11, palette.text, true, 'center');
      if (toggle) dot(ctx, cx + 12, y + 9, 2.3, disabled || off ? '#a0958e' : p.side);
    }
    cards.forEach((b, i) =>
      shelfCard(ctx, b, toys[i], toys[i] === toy, model.pressed === b.id, images.get(toys[i].id))
    );
    hits = [...bar, ...cards];
    if (model.mode === 'error') {
      const panel = {x: w / 2 - 85, y: h / 2 - 35, w: 170, h: 102};
      candy(ctx, panel, biscuit, 20);
      label(ctx, '玩具没能打开', w / 2, h / 2 - 12, 15, ink, true, 'center');
      const y = candy(ctx, retry, p, 14, {pressed: model.pressed === 'retry'});
      label(ctx, '重新加载', w / 2, y + 20, 14, p.text, true, 'center');
      hits.push(retry);
    }
    ctx.restore();
    overlay.version++;
    redraw();
  }

  function resize() {
    const info = host.getWindowInfo();
    let menu;
    try {
      menu = wx.getMenuButtonBoundingClientRect?.();
    } catch {
      /* Use safeArea. */
    }
    layout = hudLayout(info, menu);
    ratio = Math.min(Math.max(info.pixelRatio || 1, 1), 2);
    canvas.width = Math.round(layout.w * ratio);
    canvas.height = Math.round(layout.h * ratio);
    paint();
  }
  resize();
  for (const toy of toys) {
    const image = wx.createImage?.();
    if (!image) continue;
    image.onload = () => {
      if (alive) {
        images.set(toy.id, image);
        paint();
      }
    };
    image.src = 'thumbs/' + toy.id + '.png';
  }
  return {
    overlay,
    resize,
    update(next) {
      if (model && Object.keys(next).every((k) => next[k] === model[k])) return;
      model = {...next};
      paint();
    },
    hit(x, y) {
      return hits.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.id;
    },
    dispose() {
      alive = false;
      images.clear();
    }
  };
}
