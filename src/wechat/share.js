import {coatings} from '../coatings.js';
import {toys} from '../toys.js';

const catalog = new Map(toys.map(toy => [toy.id, toy]));

const shells = new Map(coatings.map(shell => [shell.id, shell]));

function recipe(options) {
  const id = options?.query?.toy;
  if (!catalog.has(id)) return null;
  return {id, coating:shells.get(options.query.coating)?.id || 'default'};
}

export function createWechatShare(wx, getToyId, getCoating = () => 'default') {
  let initial = null;
  try { initial = recipe(wx.getLaunchOptionsSync?.()); } catch { /* Normal launch without a card. */ }
  let previous = initial, hidden = false, outgoing = false, disposed = false;
  const supported = typeof wx.shareAppMessage === 'function';

  function card() {
    const toy = catalog.get(getToyId()) || toys[0];
    const shell = shells.get(getCoating()) || coatings[0];
    const extra = shell.id === 'default' ? '' : '&coating=' + encodeURIComponent(shell.id);
    const title = '给你留了' + (toy.collection === 'fruit' ? '一颗' : '一只') + (extra ? shell.name + '的' : '') + toy.name + '，捏开看看';
    return {title, query: 'toy=' + encodeURIComponent(toy.id) + extra,
      imageUrl: 'thumbs/' + toy.id + '.png', toCurrentGroup: false};
  }
  function fromMenu() {
    if (disposed) return;
    outgoing = true;
    return card();
  }
  try {
    if (wx.onShareAppMessage) {
      wx.onShareAppMessage(fromMenu);
      wx.showShareMenu?.({menus: ['shareAppMessage'], withShareTicket: false});
    }
  } catch { /* Playing and explicit sharing work independently of the native menu. */ }

  return {
    initialToyId: initial?.id || null, initialCoating: initial?.coating || 'default', supported,
    open() {
      if (disposed || !supported) return false;
      outgoing = true;
      try {
        wx.shareAppMessage(card());
        return true;
      } catch {
        outgoing = false;
        return false;
      }
    },
    onHide() { hidden = true; },
    onShow(options) {
      if (disposed) return null;
      const entry = recipe(options);
      // Cold start and onShow can describe the same card. Returning from our
      // own share sheet can also echo the previous entry, even after switching toys.
      const sameCard = entry?.id === previous?.id && entry?.coating === previous?.coating;
      const ignore = sameCard && (!hidden || outgoing);
      previous = entry;
      hidden = false;
      outgoing = false;
      if (!entry || ignore) return null;
      return entry.coating === 'default' ? {id:entry.id, sameCard} : {...entry, sameCard};
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      wx.offShareAppMessage?.(fromMenu);
    }
  };
}
