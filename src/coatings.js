export const coatings = [
  { id: 'default', name: '原壳', path: null, firstPeel: 0.49, interval: 0.22,
    lift: .105, angle: 1.26, cascade: [1,1,2], rim: [1,.76,.48,.007] },
  { id: 'sugar', name: '冰糖壳', path: 'art/sugar.jpg', toyPaths: {mandarin: 'art/mandarin-sugar.jpg', peach: 'art/peach-sugar.jpg', strawberry: 'art/strawberry-sugar.jpg'}, opacity: 0.34, roughness: 0.08, firstPeel: 0.37, interval: 0.15,
    lift: .085, angle: 1.44, cascade: [1,2,3], rim: [1,.93,.81,-.015] },
  { id: 'chocolate', name: '巧克力壳', path: 'art/chocolate.jpg', toyPaths: {mandarin: 'art/mandarin-chocolate.jpg', peach: 'art/peach-chocolate.jpg', strawberry: 'art/strawberry-chocolate.jpg'}, opacity: 0.995, roughness: 0.68, firstPeel: 0.62, interval: 0.31,
    lift: .145, angle: 1.04, cascade: [1,1,1], rim: [.32,.105,.047,.033] },
];
