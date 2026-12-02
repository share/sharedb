import type {Type} from './sharedb';

export const defaultType: Type & {name: string; uri: string} = require('ot-json0').type;
export const map: {[key: string]: Type} = Object.create(null);

export function register(type: Type): void {
  if (type.name) exports.map[type.name] = type;
  if (type.uri) exports.map[type.uri] = type;
}

exports.register(exports.defaultType);
