declare module 'pino-roll' {
  import type {SonicBoom} from 'sonic-boom';
  export default function createTransport(options:{file:string;size?:string|number;frequency?:string|number;mode?:number;limit?:{count:number;removeOtherLogFiles?:boolean}}):Promise<SonicBoom>;
}
