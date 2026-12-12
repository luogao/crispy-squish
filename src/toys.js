export const toys = [
  { id:'berry', secret:'奶油珍珠贝', collection:'dessert', name:'莓浪海兔', en:'Berry Ripple', flavor:'莓糖脆壳 × 奶霜软芯', shell:'#dc829c', core:'#fff2dc', thumb:'#efc5c3', light:'#ffe8e2' },
  { id:'custard', secret:'温泉小黄鸭', collection:'dessert', name:'烤糖水豚', en:'Caramel Capybara', flavor:'烤糖脆壳 × 焦奶软芯', shell:'#c08955', core:'#ffe3af', thumb:'#e8c594', light:'#fff0d9' },
  { id:'matcha', secret:'荷叶小蝌蚪', collection:'dessert', name:'茶伞雨蛙', en:'Matcha Parasol', flavor:'抹茶脆壳 × 豆乳软芯', shell:'#95ab72', core:'#dcebc3', thumb:'#bfd1a7', light:'#eaf0db' },
  { id:'mandarin', secret:'打盹橘猫', collection:'fruit', name:'蜜橘', en:'Honey Mandarin', flavor:'橘皮脆壳 × 蜜橘果肉', shell:'#eb963e', core:'#ffc563', thumb:'#efd09b', light:'#fff0d5' },
  { id:'peach', secret:'小睡狐', collection:'fruit', name:'奶桃软糖', en:'Milky Peach', flavor:'奶桃脆壳 × 白桃果肉', shell:'#e5a19f', core:'#fff0d1', thumb:'#edc5b9', light:'#fff0e6' },
  { id:'strawberry', secret:'抱莓小兔', collection:'fruit', name:'红草莓', en:'Red Strawberry', flavor:'草莓脆壳 × 莓红果肉', shell:'#d55b59', core:'#f58b82', thumb:'#e7b2a8', light:'#ffe4db' },
];

export function revealLabel(toy) {
  if (toy.id === 'peach') return '揉揉小睡狐的尾巴';
  return '发现了' + toy.secret + '，揉揉它吧';
}
