// Only noises made by the coating follow the chosen shell. The exposed fruit
// and the fingertip lifting from it retain the current toy's sound.
export function pickSoundProfile(toyId, coatingId, gesture) {
  if ((gesture === 'tap' || gesture === 'crack') && (coatingId === 'sugar' || coatingId === 'chocolate')) {
    return coatingId;
  }
  return toyId;
}
