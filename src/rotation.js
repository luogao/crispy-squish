import { Quaternion, Vector3 } from 'three';

const axis = new Vector3();
const turn = new Quaternion();
const offset = new Vector3();

// The two axes stay attached to the screen even when the toy is upside down.
export function turnInView(orientation, view, horizontal, vertical) {
  const angle = Math.hypot(horizontal, vertical);
  if (!angle) return;
  axis.set(vertical / angle, horizontal / angle, 0).applyQuaternion(view);
  orientation.premultiply(turn.setFromAxisAngle(axis, angle)).normalize();
}

export function poseAboutCenter(rig, center, compression) {
  const x = 1 + 0.13 * compression;
  const y = 1 - 0.23 * compression;
  rig.scale.set(x, y, 1 / (x * y));
  // Keep the scaled model's centre in place. At its initial orientation its
  // underside still sits on the table as the filling spreads.
  rig.position.copy(center).multiply(rig.scale);
  rig.position.sub(offset.copy(rig.position).applyQuaternion(rig.quaternion));
  rig.updateMatrixWorld(true);
}
