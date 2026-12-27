declare module '*.css';
declare module '*?raw' {
  const text: string;
  export default text;
}
declare module '*core/zip.mjs' {
  export function crc32(bytes: Uint8Array): number;
}
