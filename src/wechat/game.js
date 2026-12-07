import {createStage} from '../stage.js';
import {createWechatModelLoader} from './load-model.js';
import {createWechatGame} from './controller.js';

export function startWechatGame(host) {
  return createWechatGame(host, createStage, createWechatModelLoader(host.wx));
}
